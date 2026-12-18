// KLib Reader: the main-thread side of the web/desktop offline voice engine
// (workers/local-voice.worker.ts). Engine files and voices come from the
// voice store as bytes and reach the worker as blob URLs or transferred
// buffers, so nothing loads from the network once they are installed.

import type { LocalVoiceModel } from './catalog';
import type { SynthesizedAudio } from './synth';

export interface WasmRuntimeUrls {
  ortMjs: string;
  ortGlueMjs: string;
  ortWasm: string;
  espeakJs: string;
  espeakWasm: ArrayBuffer;
}

export type LocalVoiceWorkerRequest =
  | { id: number; type: 'init'; runtime: WasmRuntimeUrls }
  | { id: number; type: 'load'; modelId: string; files: Record<string, ArrayBuffer> }
  | { id: number; type: 'synthesize'; modelId: string; text: string; sid: number }
  | { id: number; type: 'unload'; modelId: string }
  | { id: number; type: 'cancel'; target: number };

export type LocalVoiceWorkerResponse =
  | { id: number; type: 'done' }
  | { id: number; type: 'cancelled' }
  | { id: number; type: 'error'; message: string }
  | { id: number; type: 'audio'; samples: Float32Array; sampleRate: number };

export interface LocalVoiceEngine {
  synthesize(
    model: LocalVoiceModel,
    sid: number,
    text: string,
    signal: AbortSignal,
  ): Promise<SynthesizedAudio>;
  // Drops a model from memory (after it is deleted).
  unload(modelId: string): Promise<void>;
}

export interface WasmEngineSources {
  // The engine files, as URLs the worker can import, plus eSpeak's wasm bytes.
  runtime(): Promise<WasmRuntimeUrls>;
  // A model's files, by name inside its package.
  modelFiles(model: LocalVoiceModel): Promise<Record<string, ArrayBuffer>>;
}

const abortError = () => new DOMException('Aborted', 'AbortError');

export class WasmVoiceEngine implements LocalVoiceEngine {
  #sources: WasmEngineSources;
  #worker: Worker | null = null;
  #ready: Promise<void> | null = null;
  #loading = new Map<string, Promise<void>>();
  #pending = new Map<
    number,
    { resolve: (response: LocalVoiceWorkerResponse) => void; reject: (error: Error) => void }
  >();
  #nextId = 1;

  constructor(sources: WasmEngineSources) {
    this.#sources = sources;
  }

  #call(request: LocalVoiceWorkerRequest, transfer: Transferable[] = [], signal?: AbortSignal) {
    return new Promise<LocalVoiceWorkerResponse>((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const onAbort = () => {
        this.#worker?.postMessage({ id: this.#nextId++, type: 'cancel', target: request.id });
        this.#pending.delete(request.id);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#pending.set(request.id, {
        resolve: (response) => {
          signal?.removeEventListener('abort', onAbort);
          if (response.type === 'error') reject(new Error(response.message));
          else if (response.type === 'cancelled') reject(abortError());
          else resolve(response);
        },
        reject,
      });
      this.#worker!.postMessage(request, transfer);
    });
  }

  #start(): Promise<void> {
    this.#ready ??= (async () => {
      const worker = new Worker(
        new URL('../../../workers/local-voice.worker.ts', import.meta.url),
        {
          type: 'module',
        },
      );
      worker.onmessage = (event: MessageEvent<LocalVoiceWorkerResponse>) => {
        const pending = this.#pending.get(event.data.id);
        this.#pending.delete(event.data.id);
        pending?.resolve(event.data);
      };
      worker.onerror = (event) => {
        const error = new Error(event.message || 'Offline voice engine failed');
        for (const pending of this.#pending.values()) pending.reject(error);
        this.#pending.clear();
        this.#reset();
      };
      this.#worker = worker;
      const runtime = await this.#sources.runtime();
      await this.#call({ id: this.#nextId++, type: 'init', runtime }, [runtime.espeakWasm]);
    })().catch((error) => {
      this.#reset();
      throw error;
    });
    return this.#ready;
  }

  #reset() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = null;
    this.#loading.clear();
  }

  #load(model: LocalVoiceModel): Promise<void> {
    let loading = this.#loading.get(model.id);
    if (!loading) {
      loading = (async () => {
        const files = await this.#sources.modelFiles(model);
        await this.#call(
          { id: this.#nextId++, type: 'load', modelId: model.id, files },
          Object.values(files),
        );
      })().catch((error) => {
        this.#loading.delete(model.id);
        throw error;
      });
      this.#loading.set(model.id, loading);
    }
    return loading;
  }

  async synthesize(
    model: LocalVoiceModel,
    sid: number,
    text: string,
    signal: AbortSignal,
  ): Promise<SynthesizedAudio> {
    await this.#start();
    await this.#load(model);
    if (signal.aborted) throw abortError();
    const response = await this.#call(
      { id: this.#nextId++, type: 'synthesize', modelId: model.id, text, sid },
      [],
      signal,
    );
    if (response.type !== 'audio') throw new Error('No audio from the offline voice engine');
    return { samples: response.samples, sampleRate: response.sampleRate };
  }

  async unload(modelId: string): Promise<void> {
    if (!this.#worker || !this.#loading.has(modelId)) return;
    this.#loading.delete(modelId);
    await this.#call({ id: this.#nextId++, type: 'unload', modelId });
  }
}
