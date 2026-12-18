// KLib Reader: the offline voices as a SpeechProvider. Voices are the
// downloaded models' speakers ("<model>:<speaker>"); audio is synthesized on
// the device (sherpa-onnx on Android, onnxruntime-web elsewhere) at the
// voice's own pace and handed up as WAV, so the buffered client speeds it up
// with its pitch-keeping stretch like any other voice, and the per-book
// cache and chapter downloads work as they do for Edge.

import type { AppService } from '@/types/system';
import {
  LOCAL_VOICE_MODELS,
  localVoiceId,
  parseLocalVoiceId,
  type LocalVoiceModel,
} from '../local/catalog';
import { NativeVoiceEngine } from '../local/nativeEngine';
import { getLocalVoiceStore, type LocalVoiceStore } from '../local/voiceStore';
import { WasmVoiceEngine, type LocalVoiceEngine } from '../local/wasmEngine';
import { encodeWav } from '../local/wav';
import type { TTSVoice } from '../types';
import {
  type SpeechProvider,
  SpeechSynthesisPermanentError,
  type SpeechSynthesisRequest,
  type SpeechSynthesisResult,
} from './types';

export const LOCAL_TTS_PROVIDER_ID = 'klib-local';

export const localVoiceName = (model: LocalVoiceModel, sid: number): string =>
  `${model.speakers.find((speaker) => speaker.sid === sid)?.name ?? sid} (${model.label})`;

export class LocalVoiceProvider implements SpeechProvider {
  readonly id = LOCAL_TTS_PROVIDER_ID;
  readonly label = 'KLib offline voices';
  // A Portuguese book is never read with an English voice, or the reverse.
  readonly sameLanguageVoicesOnly = true;
  #store: LocalVoiceStore;
  #engine: LocalVoiceEngine;

  constructor(appService: AppService, store?: LocalVoiceStore, engine?: LocalVoiceEngine) {
    this.#store = store ?? getLocalVoiceStore(appService);
    this.#engine =
      engine ??
      (appService.isAndroidApp
        ? new NativeVoiceEngine(this.#store)
        : new WasmVoiceEngine(this.#store));
  }

  async init(): Promise<boolean> {
    return (await this.#store.installedModels()).length > 0;
  }

  async getAllVoices(): Promise<TTSVoice[]> {
    const installed = await this.#store.installedModels();
    return installed.flatMap((model) =>
      model.speakers.map((speaker) => ({
        id: localVoiceId(model, speaker.sid),
        name: localVoiceName(model, speaker.sid),
        lang: model.lang,
        gender: speaker.gender,
        literalName: true,
      })),
    );
  }

  // The fastest model reads by default: it keeps up at 2x on a phone.
  pickDefaultVoice(voices: TTSVoice[]): string | undefined {
    const order = (voice: TTSVoice) => {
      const parsed = parseLocalVoiceId(voice.id);
      return parsed ? LOCAL_VOICE_MODELS.indexOf(parsed.model) : LOCAL_VOICE_MODELS.length;
    };
    return [...voices].sort((a, b) => order(a) - order(b))[0]?.id;
  }

  async synthesize(
    req: SpeechSynthesisRequest,
    signal: AbortSignal,
  ): Promise<SpeechSynthesisResult> {
    const parsed = parseLocalVoiceId(req.voice);
    if (!parsed) throw new SpeechSynthesisPermanentError(`No offline voice for ${req.lang}`);
    const installed = await this.#store.installedModels();
    if (!installed.includes(parsed.model)) {
      throw new SpeechSynthesisPermanentError(`${parsed.model.label} is not downloaded`);
    }
    const { samples, sampleRate } = await this.#engine.synthesize(
      parsed.model,
      parsed.sid,
      req.text,
      signal,
    );
    if (samples.length === 0) throw new SpeechSynthesisPermanentError('Nothing to read');
    return { audio: encodeWav(samples, sampleRate), boundaries: [] };
  }

  // After a voice is deleted, free its memory.
  async forget(modelId: string): Promise<void> {
    await this.#engine.unload(modelId);
  }
}
