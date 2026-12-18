// KLib Reader: downloads, keeps and removes the offline voices. Everything
// lives under the app's data folder in klib-voices/: one folder per voice,
// one for the web engine, and installed.json listing what is complete. A
// voice is listed only after all its files are written, so an interrupted
// download is simply downloaded again.

import { downloadFile } from '@/libs/storage';
import { listArchive } from '@/services/klib/archives';
import { isWebAppPlatform } from '@/services/environment';
import type { AppService } from '@/types/system';
import type { ProgressHandler } from '@/utils/transfer';
import {
  LOCAL_VOICE_MODELS,
  LOCAL_VOICE_RELEASE_URL,
  localVoiceFiles,
  type LocalVoiceModel,
} from './catalog';
import type { WasmEngineSources, WasmRuntimeUrls } from './wasmEngine';

const ROOT = 'klib-voices';
const INDEX = `${ROOT}/installed.json`;
const ENGINE_DIR = `${ROOT}/engine`;

// The web/desktop engine: onnxruntime-web and eSpeak NG compiled to
// WebAssembly, pinned and checked by hash. Android reads voices natively.
const ENGINE_FILES = [
  {
    name: 'ort.wasm.min.mjs',
    url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/ort.wasm.min.mjs',
    bytes: 49856,
    sha256: '69751720f611e37d1ce2fa3c6ebaa80f949014752636c5f8887a63d40feadcc7',
  },
  {
    name: 'ort-wasm-simd-threaded.mjs',
    url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/ort-wasm-simd-threaded.mjs',
    bytes: 20321,
    sha256: '90a557d15c02bac4504d95b67f431d8594635ed2a0a62a7f2cd83d090ff91d3e',
  },
  {
    name: 'ort-wasm-simd-threaded.wasm',
    url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/ort-wasm-simd-threaded.wasm',
    bytes: 11905541,
    sha256: '45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15',
  },
  {
    name: 'espeak-ng.js',
    url: 'https://cdn.jsdelivr.net/npm/espeak-ng@1.0.2/dist/espeak-ng.js',
    bytes: 178386,
    sha256: '406c6655a6cacf34d84fc69dc4478c81b71518809080ce2d05df1b706d76429d',
  },
  {
    name: 'espeak-ng.wasm',
    url: 'https://cdn.jsdelivr.net/npm/espeak-ng@1.0.2/dist/espeak-ng.wasm',
    bytes: 18485010,
    sha256: '10d24bb7e4124e983aa9cd8cd96c52c8ea4b607d81956ec70846684e2827d532',
  },
];

export const ENGINE_BYTES = ENGINE_FILES.reduce((sum, file) => sum + file.bytes, 0);

interface InstalledIndex {
  engine?: boolean;
  models: Record<string, { installedAt: number }>;
}

export interface InstallProgress {
  stage: 'engine' | 'voice' | 'unpack';
  loaded: number;
  total: number;
}

const sha256 = async (data: ArrayBuffer): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

export class LocalVoiceStore implements WasmEngineSources {
  #appService: AppService;
  #index: InstalledIndex | null = null;
  #listeners = new Set<() => void>();
  #runtimeUrls: WasmRuntimeUrls | null = null;

  constructor(appService: AppService) {
    this.#appService = appService;
  }

  // Android reads voices with sherpa-onnx, which also needs eSpeak's data.
  get native(): boolean {
    return !!this.#appService.isAndroidApp;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async #readIndex(): Promise<InstalledIndex> {
    if (this.#index) return this.#index;
    try {
      if (await this.#appService.exists(INDEX, 'Data')) {
        const text = (await this.#appService.readFile(INDEX, 'Data', 'text')) as string;
        this.#index = { models: {}, ...JSON.parse(text) };
      }
    } catch (error) {
      console.warn('[KLib voices] could not read the voice list', error);
    }
    this.#index ??= { models: {} };
    return this.#index;
  }

  async #writeIndex(index: InstalledIndex) {
    await this.#appService.createDir(ROOT, 'Data', true);
    await this.#appService.writeFile(INDEX, 'Data', JSON.stringify(index));
    this.#index = index;
    for (const listener of this.#listeners) listener();
  }

  async installedModels(): Promise<LocalVoiceModel[]> {
    const index = await this.#readIndex();
    return LOCAL_VOICE_MODELS.filter((model) => index.models[model.id]);
  }

  async isEngineInstalled(): Promise<boolean> {
    return this.native || !!(await this.#readIndex()).engine;
  }

  // Bytes still to download for this model (and the engine, the first time).
  async downloadBytes(model: LocalVoiceModel): Promise<number> {
    return model.archiveBytes + ((await this.isEngineInstalled()) ? 0 : ENGINE_BYTES);
  }

  // Web pages cannot read GitHub's downloads directly (no CORS); KLib's own
  // server passes them through. The apps download natively.
  #archiveUrl(model: LocalVoiceModel): string {
    return isWebAppPlatform()
      ? `/api/tts/klib-voices?archive=${encodeURIComponent(model.archive)}`
      : `${LOCAL_VOICE_RELEASE_URL}/${model.archive}.tar.bz2`;
  }

  async #download(url: string, name: string, onProgress?: ProgressHandler): Promise<ArrayBuffer> {
    const dir = `${ROOT}/downloads`;
    await this.#appService.createDir(dir, 'Data', true);
    const dst = await this.#appService.resolveFilePath(`${dir}/${name}`, 'Data');
    try {
      // cfp names a cloud file; unused when a url is given.
      await downloadFile({ appService: this.#appService, dst, cfp: '', url, onProgress });
      return (await this.#appService.readFile(dst, 'None', 'binary')) as ArrayBuffer;
    } finally {
      await this.#appService.deleteFile(dst, 'None').catch(() => {});
    }
  }

  async #installEngine(onProgress: (progress: InstallProgress) => void) {
    if (await this.isEngineInstalled()) return;
    await this.#appService.createDir(ENGINE_DIR, 'Data', true);
    let done = 0;
    for (const file of ENGINE_FILES) {
      const data = await this.#download(file.url, file.name, ({ progress }) =>
        onProgress({ stage: 'engine', loaded: done + progress, total: ENGINE_BYTES }),
      );
      if ((await sha256(data)) !== file.sha256) {
        throw new Error(`The voice engine file ${file.name} did not download correctly`);
      }
      await this.#appService.writeFile(`${ENGINE_DIR}/${file.name}`, 'Data', data);
      done += file.bytes;
    }
    const index = await this.#readIndex();
    await this.#writeIndex({ ...index, engine: true });
  }

  async install(model: LocalVoiceModel, onProgress: (progress: InstallProgress) => void) {
    await this.#installEngine(onProgress);
    const data = await this.#download(this.#archiveUrl(model), `${model.archive}.tar.bz2`, (p) =>
      onProgress({ stage: 'voice', loaded: p.progress, total: p.total || model.archiveBytes }),
    );
    onProgress({ stage: 'unpack', loaded: 0, total: 1 });
    const entries = await listArchive(new File([data], `${model.archive}.tar.bz2`));
    const wanted = new Set(localVoiceFiles(model));
    const dir = `${ROOT}/${model.id}`;
    let written = 0;
    for (const entry of entries) {
      // Paths inside the package start with its folder name.
      const name = entry.path.split('/').slice(1).join('/');
      const isEspeakData = name.startsWith('espeak-ng-data/');
      if (!wanted.has(name) && !(this.native && isEspeakData)) continue;
      const parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
      await this.#appService.createDir(parent ? `${dir}/${parent}` : dir, 'Data', true);
      await this.#appService.writeFile(
        `${dir}/${name}`,
        'Data',
        await (await entry.read()).arrayBuffer(),
      );
      if (wanted.has(name)) written++;
    }
    if (written < wanted.size) throw new Error(`The ${model.label} download is incomplete`);
    const index = await this.#readIndex();
    await this.#writeIndex({
      ...index,
      models: { ...index.models, [model.id]: { installedAt: Date.now() } },
    });
  }

  async remove(model: LocalVoiceModel) {
    const index = await this.#readIndex();
    const { [model.id]: _removed, ...models } = index.models;
    await this.#writeIndex({ ...index, models });
    await this.#appService.deleteDir(`${ROOT}/${model.id}`, 'Data', true).catch(() => {});
  }

  // The folder sherpa-onnx reads a model from (Android).
  async modelDir(model: LocalVoiceModel): Promise<string> {
    return this.#appService.resolveFilePath(`${ROOT}/${model.id}`, 'Data');
  }

  async modelFiles(model: LocalVoiceModel): Promise<Record<string, ArrayBuffer>> {
    const files: Record<string, ArrayBuffer> = {};
    for (const name of localVoiceFiles(model)) {
      files[name] = (await this.#appService.readFile(
        `${ROOT}/${model.id}/${name}`,
        'Data',
        'binary',
      )) as ArrayBuffer;
    }
    return files;
  }

  async runtime(): Promise<WasmRuntimeUrls> {
    const read = async (name: string) =>
      (await this.#appService.readFile(`${ENGINE_DIR}/${name}`, 'Data', 'binary')) as ArrayBuffer;
    if (!this.#runtimeUrls) {
      const url = async (name: string, type: string) =>
        URL.createObjectURL(new Blob([await read(name)], { type }));
      this.#runtimeUrls = {
        ortMjs: await url('ort.wasm.min.mjs', 'text/javascript'),
        ortGlueMjs: await url('ort-wasm-simd-threaded.mjs', 'text/javascript'),
        ortWasm: await url('ort-wasm-simd-threaded.wasm', 'application/wasm'),
        espeakJs: await url('espeak-ng.js', 'text/javascript'),
        espeakWasm: new ArrayBuffer(0),
      };
    }
    // The wasm bytes are handed over (transferred), so read them each time.
    return { ...this.#runtimeUrls, espeakWasm: await read('espeak-ng.wasm') };
  }
}

let store: LocalVoiceStore | null = null;

export const getLocalVoiceStore = (appService: AppService): LocalVoiceStore => {
  store ??= new LocalVoiceStore(appService);
  return store;
};
