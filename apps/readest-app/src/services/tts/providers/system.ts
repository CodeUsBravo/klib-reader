// KLib Reader: Android's system voices (Google, Samsung and any other installed
// engine) as a SpeechProvider. Each sentence is written to a WAV file at the
// voice's normal pace (SystemVoiceSynth.kt) and handed up, so the buffered
// client speeds it up with its pitch-keeping stretch like Edge and KLib's own
// voices: Android's own speech rate slurs words above 1x. Word timings come
// from the engine's progress reports where it gives them.

import { invoke } from '@tauri-apps/api/core';
import type { TTSWordBoundary } from '@/libs/edgeTTS';
import { stubTranslation as _ } from '@/utils/misc';
import type { TTSVoice } from '../types';
import type { SpeechProvider, SpeechSynthesisRequest, SpeechSynthesisResult } from './types';

// NativeTTSClient's name: the voices and engine choices saved for it carry over.
export const SYSTEM_TTS_PROVIDER_ID = 'native-tts';

const TICKS_PER_SECOND = 10_000_000;

// [text start, text end, audio frame where the word starts]
type WordRange = [number, number, number];

interface SynthesizeResponse {
  wav?: string;
  sampleRate?: number;
  ranges?: WordRange[];
  cancelled?: boolean;
}

const abortError = () => new DOMException('Aborted', 'AbortError');

const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
};

// Sample frames in a PCM WAV file, 0 when it cannot be read.
export const wavFrameCount = (wav: ArrayBuffer): number => {
  const view = new DataView(wav);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x52494646) return 0; // RIFF
  let blockAlign = 0;
  for (let pos = 12; pos + 8 <= view.byteLength; ) {
    const id = view.getUint32(pos);
    const size = view.getUint32(pos + 4, true);
    if (id === 0x666d7420 && pos + 22 <= view.byteLength)
      blockAlign = view.getUint16(pos + 20, true);
    if (id === 0x64617461) {
      // Some engines leave the size unset while writing: count what is there.
      const remaining = view.byteLength - pos - 8;
      const bytes = size > 0 ? Math.min(size, remaining) : remaining;
      return blockAlign ? Math.floor(bytes / blockAlign) : 0;
    }
    pos += 8 + size + (size % 2);
  }
  return 0;
};

// Android says where each word starts in the audio; as Edge-style boundaries,
// each word lasts until the next one starts.
export const rangesToBoundaries = (
  text: string,
  ranges: WordRange[],
  sampleRate: number,
  totalFrames: number,
): TTSWordBoundary[] => {
  if (!sampleRate) return [];
  const words = ranges
    .filter(([start, end, frame]) => end > start && frame >= 0)
    .sort((a, b) => a[2] - b[2]);
  const ticks = (frames: number) => Math.round((frames / sampleRate) * TICKS_PER_SECOND);
  return words.map(([start, end, frame], i) => {
    const next = words[i + 1]?.[2] ?? Math.max(totalFrames, frame);
    return { offset: ticks(frame), duration: ticks(next - frame), text: text.slice(start, end) };
  });
};

export class SystemVoiceProvider implements SpeechProvider {
  readonly id = SYSTEM_TTS_PROVIDER_ID;
  readonly label = 'System TTS';
  #voices: TTSVoice[] = [];
  #nextId = 1;
  #canWriteAudio: Promise<boolean> | null = null;

  async init(): Promise<boolean> {
    try {
      const { success } = await invoke<{ success: boolean }>('plugin:native-tts|init');
      if (!success) return false;
      const { voices } = await invoke<{ voices: TTSVoice[] }>('plugin:native-tts|get_all_voices');
      this.#voices = voices.map((voice) => ({
        ...voice,
        name: voice.name.replace('NOT_SET', _('Default')),
      }));
      if (!this.#voices.length) return false;
      // An engine that cannot write speech to a file reads the old way instead.
      this.#canWriteAudio ??= this.#invoke({
        lang: this.#voices[0]!.lang,
        text: 'Hi.',
        voice: '',
        pitch: 1,
      })
        .then((result) => !!result.wav)
        .catch(() => false);
      const ok = await this.#canWriteAudio;
      if (!ok) this.#canWriteAudio = null;
      return ok;
    } catch {
      return false;
    }
  }

  async getAllVoices(): Promise<TTSVoice[]> {
    return this.#voices;
  }

  #invoke(req: SpeechSynthesisRequest, id = `klib-${this.#nextId++}`) {
    return invoke<SynthesizeResponse>('plugin:native-tts|system_voice_synthesize', {
      id,
      voice: req.voice,
      lang: req.lang,
      pitch: req.pitch,
      text: req.text,
    });
  }

  async synthesize(
    req: SpeechSynthesisRequest,
    signal: AbortSignal,
  ): Promise<SpeechSynthesisResult> {
    if (signal.aborted) throw abortError();
    const id = `klib-${this.#nextId++}`;
    const onAbort = () => {
      invoke('plugin:native-tts|system_voice_cancel', { id }).catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await this.#invoke(req, id);
      if (signal.aborted || result.cancelled) throw abortError();
      if (!result.wav) throw new Error('The system voice returned no audio');
      const audio = base64ToArrayBuffer(result.wav);
      return {
        audio,
        boundaries: rangesToBoundaries(
          req.text,
          result.ranges ?? [],
          result.sampleRate ?? 0,
          wavFrameCount(audio),
        ),
      };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
