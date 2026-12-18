// KLib Reader: the offline voices on Android, read by sherpa-onnx in the
// native-tts plugin (LocalVoiceEngine.kt), several times faster than the
// WebAssembly engine on a phone. One sentence per call, returned as 16-bit
// PCM; requests withdrawn before they start are dropped on the native side.

import { invoke } from '@tauri-apps/api/core';
import type { LocalVoiceModel } from './catalog';
import type { SynthesizedAudio } from './synth';
import type { LocalVoiceEngine } from './wasmEngine';

interface ModelDirs {
  modelDir(model: LocalVoiceModel): Promise<string>;
}

const abortError = () => new DOMException('Aborted', 'AbortError');

export const pcm16ToFloat = (bytes: Uint8Array): Float32Array => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
};

const base64ToBytes = (base64: string): Uint8Array => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export class NativeVoiceEngine implements LocalVoiceEngine {
  #dirs: ModelDirs;
  #nextId = 1;

  constructor(dirs: ModelDirs) {
    this.#dirs = dirs;
  }

  async synthesize(
    model: LocalVoiceModel,
    sid: number,
    text: string,
    signal: AbortSignal,
  ): Promise<SynthesizedAudio> {
    if (signal.aborted) throw abortError();
    const id = this.#nextId++;
    const onAbort = () => {
      invoke('plugin:native-tts|local_voice_cancel', { id }).catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await invoke<{ pcm: string; sampleRate: number; cancelled?: boolean }>(
        'plugin:native-tts|local_voice_synthesize',
        {
          id,
          dir: await this.#dirs.modelDir(model),
          kind: model.kind,
          modelFile: model.modelFile,
          sid,
          text,
        },
      );
      if (signal.aborted || result.cancelled) throw abortError();
      return { samples: pcm16ToFloat(base64ToBytes(result.pcm)), sampleRate: result.sampleRate };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async unload(modelId: string): Promise<void> {
    const { getLocalVoiceModel } = await import('./catalog');
    const model = getLocalVoiceModel(modelId);
    if (!model) return;
    await invoke('plugin:native-tts|local_voice_unload', {
      dir: await this.#dirs.modelDir(model),
    }).catch(() => {});
  }
}
