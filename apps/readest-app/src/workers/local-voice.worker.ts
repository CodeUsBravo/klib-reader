/// <reference lib="webworker" />
// KLib Reader: the offline voices' engine on the web and desktop apps. Runs
// onnxruntime-web and eSpeak NG (both WebAssembly, downloaded with the first
// voice) off the main thread, one sentence at a time. Requests not yet
// started can be withdrawn, so skipping ahead never waits on stale work.

import { getLocalVoiceModel } from '@/services/tts/local/catalog';
import type { Phonemize } from '@/services/tts/local/frontend';
import { LocalVoiceSynth, type OrtModule } from '@/services/tts/local/synth';
import type {
  LocalVoiceWorkerRequest,
  LocalVoiceWorkerResponse,
} from '@/services/tts/local/wasmEngine';

declare const self: DedicatedWorkerGlobalScope;

interface ESpeakModule {
  FS: {
    readFile(path: string, opts: { encoding: 'utf8' }): string;
    writeFile(path: string, data: string): void;
  };
}
type ESpeakFactory = (options: Record<string, unknown>) => Promise<ESpeakModule>;
interface OrtWebModule extends OrtModule {
  env: { wasm: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
}

const importUrl = (url: string): Promise<{ default?: unknown }> =>
  import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ url);

let ort: OrtWebModule | null = null;
let phonemize: Phonemize | null = null;
// Up to two models stay loaded (an English and a Portuguese voice in one book).
const synths = new Map<string, LocalVoiceSynth>();
const queue: LocalVoiceWorkerRequest[] = [];
let busy = false;

const reply = (message: LocalVoiceWorkerResponse, transfer: Transferable[] = []) =>
  self.postMessage(message, transfer);

const initRuntime = async (
  runtime: Extract<LocalVoiceWorkerRequest, { type: 'init' }>['runtime'],
) => {
  if (ort && phonemize) return;
  const ortModule = (await importUrl(runtime.ortMjs)) as unknown as OrtWebModule;
  ortModule.env.wasm.wasmPaths = { mjs: runtime.ortGlueMjs, wasm: runtime.ortWasm };
  ortModule.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1))
    : 1;
  ortModule.env.wasm.proxy = false;
  const espeak = (await importUrl(runtime.espeakJs)).default as ESpeakFactory;
  const espeakWasm = await WebAssembly.compile(runtime.espeakWasm);
  ort = ortModule;
  phonemize = async (text, voice) => {
    // The text goes in a file, so text starting with "-" is never an option.
    const module = await espeak({
      arguments: ['-q', '--ipa', '--phonout', 'out.txt', '-v', voice, '-f', 'in.txt'],
      preRun: [(m: ESpeakModule) => m.FS.writeFile('in.txt', text)],
      print: () => {},
      printErr: () => {},
      // Without it, eSpeak resolves its wasm file against its own address, a
      // blob URL, which is not a valid base. The wasm comes from below anyway.
      locateFile: (file: string) => file,
      instantiateWasm: (
        imports: WebAssembly.Imports,
        done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
      ) => {
        WebAssembly.instantiate(espeakWasm, imports).then((instance) => done(instance, espeakWasm));
        return {};
      },
    });
    return module.FS.readFile('out.txt', { encoding: 'utf8' })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  };
};

const handle = async (request: LocalVoiceWorkerRequest) => {
  switch (request.type) {
    case 'init':
      await initRuntime(request.runtime);
      return reply({ id: request.id, type: 'done' });
    case 'load': {
      if (synths.has(request.modelId)) return reply({ id: request.id, type: 'done' });
      const model = getLocalVoiceModel(request.modelId);
      if (!model || !ort || !phonemize) throw new Error('Engine not ready');
      if (synths.size >= 2) {
        const [oldest, synth] = synths.entries().next().value!;
        synths.delete(oldest);
        await synth.release();
      }
      synths.set(model.id, await LocalVoiceSynth.create(ort, phonemize, model, request.files));
      return reply({ id: request.id, type: 'done' });
    }
    case 'synthesize': {
      const synth = synths.get(request.modelId);
      if (!synth) throw new Error(`Voice ${request.modelId} is not loaded`);
      const { samples, sampleRate } = await synth.synthesize(request.text, request.sid);
      return reply({ id: request.id, type: 'audio', samples, sampleRate }, [samples.buffer]);
    }
    case 'unload': {
      const synth = synths.get(request.modelId);
      synths.delete(request.modelId);
      await synth?.release();
      return reply({ id: request.id, type: 'done' });
    }
    case 'cancel':
      return;
  }
};

const pump = async () => {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const request = queue.shift()!;
    try {
      await handle(request);
    } catch (error) {
      reply({ id: request.id, type: 'error', message: String((error as Error)?.message ?? error) });
    }
  }
  busy = false;
};

self.onmessage = (event: MessageEvent<LocalVoiceWorkerRequest>) => {
  const request = event.data;
  if (request.type === 'cancel') {
    const index = queue.findIndex((queued) => queued.id === request.target);
    if (index >= 0) {
      queue.splice(index, 1);
      reply({ id: request.target, type: 'cancelled' });
    }
    return;
  }
  queue.push(request);
  void pump();
};
