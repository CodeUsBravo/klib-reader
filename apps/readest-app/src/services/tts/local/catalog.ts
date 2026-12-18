// KLib Reader: the offline voices KLib can download and read with, with no
// internet once installed. Each model is a sherpa-onnx package from the
// sherpa-onnx "tts-models" release (https://github.com/k2-fsa/sherpa-onnx),
// read by sherpa-onnx itself on Android and by onnxruntime-web on the web and
// desktop (see wasmEngine.ts).

export type LocalVoiceKind = 'kitten' | 'piper';

export interface LocalVoiceSpeaker {
  // Speaker index inside the model (sherpa-onnx "sid").
  sid: number;
  name: string;
  gender: 'female' | 'male';
}

export interface LocalVoiceModel {
  // Stable: installed files and voice ids key off it.
  id: string;
  label: string;
  kind: LocalVoiceKind;
  lang: string;
  // eSpeak NG voice for the phonemes the model was trained on.
  espeakVoice: string;
  // The release package, without .tar.bz2.
  archive: string;
  archiveBytes: number;
  // The model file inside the package.
  modelFile: string;
  sampleRate: number;
  speakers: LocalVoiceSpeaker[];
  // Kitten only: the speed each speaker is trained to sound natural at
  // (1 is the model's own pace), from the package's ONNX metadata.
  speedPriors?: number[];
  // Fast enough to read aloud as you listen on a mid-range phone; slower
  // models prepare chapters ahead (Offline Audio) instead.
  live: boolean;
  licence: string;
}

export const LOCAL_VOICE_RELEASE_URL =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models';

// Kitten v0.8 speakers, in model order (expr-voice-2-m is sid 0), with the
// names KittenTTS gives them.
const KITTEN_SPEAKERS: LocalVoiceSpeaker[] = [
  { sid: 0, name: 'Jasper', gender: 'male' },
  { sid: 1, name: 'Bella', gender: 'female' },
  { sid: 2, name: 'Bruno', gender: 'male' },
  { sid: 3, name: 'Luna', gender: 'female' },
  { sid: 4, name: 'Hugo', gender: 'male' },
  { sid: 5, name: 'Rosie', gender: 'female' },
  { sid: 6, name: 'Leo', gender: 'male' },
  { sid: 7, name: 'Kiki', gender: 'female' },
];

const KITTEN = {
  kind: 'kitten',
  lang: 'en-US',
  espeakVoice: 'en-us',
  sampleRate: 24000,
  speakers: KITTEN_SPEAKERS,
  licence: 'Apache-2.0',
} as const;

export const LOCAL_VOICE_MODELS: LocalVoiceModel[] = [
  {
    ...KITTEN,
    id: 'kitten-nano-en',
    label: 'Kitten nano',
    archive: 'kitten-nano-en-v0_8-fp32',
    archiveBytes: 63815222,
    modelFile: 'model.fp32.onnx',
    speakers: [...KITTEN_SPEAKERS],
    speedPriors: [0.8, 0.8, 0.8, 0.8, 0.9, 0.8, 0.8, 0.8],
    live: true,
  },
  {
    ...KITTEN,
    id: 'kitten-micro-en',
    label: 'Kitten micro',
    archive: 'kitten-micro-en-v0_8',
    archiveBytes: 44423643,
    modelFile: 'model.onnx',
    speakers: [...KITTEN_SPEAKERS],
    live: true,
  },
  {
    ...KITTEN,
    id: 'kitten-mini-en',
    label: 'Kitten mini',
    archive: 'kitten-mini-en-v0_8',
    archiveBytes: 67547594,
    modelFile: 'model.onnx',
    speakers: [...KITTEN_SPEAKERS],
    live: false,
  },
  {
    id: 'piper-pt-pt-tugao',
    label: 'Piper (Portugal)',
    kind: 'piper',
    lang: 'pt-PT',
    espeakVoice: 'pt',
    archive: 'vits-piper-pt_PT-tugao-medium',
    archiveBytes: 67195014,
    modelFile: 'pt_PT-tugao-medium.onnx',
    sampleRate: 22050,
    speakers: [{ sid: 0, name: 'Tugão', gender: 'male' }],
    live: true,
    licence: 'CC0 data, trained from the Piper lessac voice',
  },
  {
    id: 'piper-pt-pt-dii',
    label: 'Piper (Portugal)',
    kind: 'piper',
    lang: 'pt-PT',
    espeakVoice: 'pt',
    archive: 'vits-piper-pt_PT-dii-high',
    archiveBytes: 67243408,
    modelFile: 'pt_PT-dii-high.onnx',
    sampleRate: 22050,
    speakers: [{ sid: 0, name: 'Dii', gender: 'female' }],
    live: true,
    licence: 'CC BY-NC-SA 4.0 (personal, non-commercial use)',
  },
];

export const getLocalVoiceModel = (id: string): LocalVoiceModel | undefined =>
  LOCAL_VOICE_MODELS.find((model) => model.id === id);

// Voice ids are "<model id>:<speaker index>".
export const localVoiceId = (model: LocalVoiceModel, sid: number): string => `${model.id}:${sid}`;

export const parseLocalVoiceId = (
  voiceId: string,
): { model: LocalVoiceModel; sid: number } | null => {
  const sep = voiceId.lastIndexOf(':');
  if (sep <= 0) return null;
  const model = getLocalVoiceModel(voiceId.slice(0, sep));
  const sid = Number(voiceId.slice(sep + 1));
  if (!model || !model.speakers.some((speaker) => speaker.sid === sid)) return null;
  return { model, sid };
};

// The files a model needs from its package. eSpeak NG's data is only needed
// where sherpa-onnx phonemizes (Android); the web engine carries its own.
export const localVoiceFiles = (model: LocalVoiceModel): string[] =>
  model.kind === 'kitten'
    ? [model.modelFile, 'tokens.txt', 'voices.bin']
    : [model.modelFile, `${model.modelFile}.json`, 'tokens.txt'];
