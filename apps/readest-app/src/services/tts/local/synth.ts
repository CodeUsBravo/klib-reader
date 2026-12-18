// KLib Reader: runs an offline voice model with onnxruntime (the web build in
// the browser and desktop apps). sherpa-onnx does the same on Android, so the
// two must stay in step: Kitten and Piper as sherpa-onnx 1.13 reads them.

import type { LocalVoiceModel } from './catalog';
import {
  kittenStyleRow,
  kittenTokenIds,
  parseTokens,
  phonemizeText,
  piperPhonemeIds,
  splitForSynthesis,
  type Phonemize,
} from './frontend';

// The slice of onnxruntime's API used here, so either build can be passed in.
export interface OrtTensor {
  data: unknown;
}
export interface OrtSession {
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release?(): Promise<void>;
}
export interface OrtModule {
  InferenceSession: { create(model: Uint8Array): Promise<OrtSession> };
  Tensor: new (
    type: 'int64' | 'float32',
    data: BigInt64Array | Float32Array,
    dims: readonly number[],
  ) => OrtTensor;
}

export interface LocalModelFiles {
  // File name inside the package -> contents.
  [name: string]: ArrayBuffer;
}

export interface SynthesizedAudio {
  samples: Float32Array;
  sampleRate: number;
}

// A short pause between the parts of a long sentence, like a comma's.
const PART_GAP_SEC = 0.12;

const textOf = (buffer: ArrayBuffer | undefined): string =>
  buffer ? new TextDecoder().decode(buffer) : '';

export class LocalVoiceSynth {
  #ort: OrtModule;
  #phonemize: Phonemize;
  #model: LocalVoiceModel;
  #session: OrtSession;
  #vocab: Map<string, number>;
  #idMap: Record<string, number[]> = {};
  #voices: Float32Array | null = null;
  #noiseScale = 0.667;
  #lengthScale = 1;
  #noiseW = 0.8;

  private constructor(
    ort: OrtModule,
    phonemize: Phonemize,
    model: LocalVoiceModel,
    session: OrtSession,
    files: LocalModelFiles,
  ) {
    this.#ort = ort;
    this.#phonemize = phonemize;
    this.#model = model;
    this.#session = session;
    this.#vocab = parseTokens(textOf(files['tokens.txt']));
    if (model.kind === 'kitten') {
      this.#voices = new Float32Array(files['voices.bin']!.slice(0));
    } else {
      const config = JSON.parse(textOf(files[`${model.modelFile}.json`]));
      this.#idMap = config.phoneme_id_map ?? {};
      this.#noiseScale = config.inference?.noise_scale ?? this.#noiseScale;
      this.#lengthScale = config.inference?.length_scale ?? this.#lengthScale;
      this.#noiseW = config.inference?.noise_w ?? this.#noiseW;
    }
  }

  static async create(
    ort: OrtModule,
    phonemize: Phonemize,
    model: LocalVoiceModel,
    files: LocalModelFiles,
  ): Promise<LocalVoiceSynth> {
    const bytes = files[model.modelFile];
    if (!bytes) throw new Error(`Missing ${model.modelFile}`);
    const session = await ort.InferenceSession.create(new Uint8Array(bytes));
    return new LocalVoiceSynth(ort, phonemize, model, session, files);
  }

  get model(): LocalVoiceModel {
    return this.#model;
  }

  async synthesize(text: string, sid: number): Promise<SynthesizedAudio> {
    const sampleRate = this.#model.sampleRate;
    const parts: Float32Array[] = [];
    for (const chunk of splitForSynthesis(text)) {
      const phonemes = await phonemizeText(chunk, this.#model.espeakVoice, this.#phonemize);
      if (!phonemes) continue;
      parts.push(
        this.#model.kind === 'kitten'
          ? await this.#runKitten(chunk, phonemes, sid)
          : await this.#runPiper(phonemes, sid),
      );
    }
    const gap = Math.round(PART_GAP_SEC * sampleRate);
    const total = parts.reduce((sum, part) => sum + part.length, 0) + gap * (parts.length - 1);
    const samples = new Float32Array(Math.max(0, total));
    let offset = 0;
    for (const part of parts) {
      samples.set(part, offset);
      offset += part.length + gap;
    }
    return { samples, sampleRate };
  }

  async #runKitten(text: string, phonemes: string, sid: number): Promise<Float32Array> {
    const ids = kittenTokenIds(phonemes, this.#vocab);
    const rows = this.#voices!.length / 256 / this.#model.speakers.length;
    const row = sid * rows + Math.min(kittenStyleRow(text), rows - 1);
    const style = this.#voices!.slice(row * 256, (row + 1) * 256);
    const speed = this.#model.speedPriors?.[sid] ?? 1;
    const T = this.#ort.Tensor;
    const out = await this.#session.run({
      input_ids: new T('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new T('float32', style, [1, 256]),
      speed: new T('float32', Float32Array.of(speed), [1]),
    });
    return Float32Array.from(out[this.#session.outputNames[0]!]!.data as Float32Array);
  }

  async #runPiper(phonemes: string, sid: number): Promise<Float32Array> {
    const ids = piperPhonemeIds(phonemes, this.#idMap);
    const T = this.#ort.Tensor;
    const feeds: Record<string, OrtTensor> = {
      input: new T('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new T('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
      scales: new T(
        'float32',
        Float32Array.of(this.#noiseScale, this.#lengthScale, this.#noiseW),
        [3],
      ),
    };
    if (this.#model.speakers.length > 1) {
      feeds['sid'] = new T('int64', BigInt64Array.of(BigInt(sid)), [1]);
    }
    const out = await this.#session.run(feeds);
    return Float32Array.from(out[this.#session.outputNames[0]!]!.data as Float32Array);
  }

  async release(): Promise<void> {
    await this.#session.release?.();
  }
}
