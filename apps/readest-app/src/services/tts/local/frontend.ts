// KLib Reader: text to model input for the offline voices, the same way each
// model was trained. Both read eSpeak NG phonemes; eSpeak drops punctuation,
// so the text is split at punctuation, each part phonemized, and the
// punctuation put back (the models pause and intone from it).

// Returns one phoneme string per clause eSpeak found.
export type Phonemize = (text: string, espeakVoice: string) => Promise<string[]>;

const PUNCTUATION_RUN = /(\s*[;:,.!?¡¿—…"«»“”()]+\s*)+/gu;

export const phonemizeText = async (
  text: string,
  espeakVoice: string,
  phonemize: Phonemize,
): Promise<string> => {
  let out = '';
  let last = 0;
  const words = async (part: string) =>
    part.trim() ? (await phonemize(part, espeakVoice)).join(' ') : part;
  for (const match of text.matchAll(PUNCTUATION_RUN)) {
    out += await words(text.slice(last, match.index));
    out += match[0];
    last = match.index + match[0].length;
  }
  out += await words(text.slice(last));
  return out.trim();
};

// sherpa-onnx tokens.txt: one "<symbol> <id>" per line (the symbol may be a space).
export const parseTokens = (tokensTxt: string): Map<string, number> => {
  const vocab = new Map<string, number>();
  for (const line of tokensTxt.split('\n')) {
    const row = line.replace(/\r$/, '');
    const sep = row.lastIndexOf(' ');
    if (sep < 0) continue;
    const id = Number(row.slice(sep + 1));
    if (Number.isInteger(id)) vocab.set(row.slice(0, sep), id);
  }
  return vocab;
};

// Kitten v0.8: words and punctuation separated by single spaces, then one id
// per character; start 0, end 10 ('…'), then a pad 0.
export const kittenTokenIds = (phonemes: string, vocab: Map<string, number>): number[] => {
  const pieces = phonemes.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) ?? [];
  const ids = [0];
  for (const ch of pieces.join(' ')) {
    const id = vocab.get(ch);
    if (id !== undefined) ids.push(id);
  }
  ids.push(10, 0);
  return ids;
};

// Kitten picks its style row from the text length, up to the last of 400 rows.
export const kittenStyleRow = (text: string): number => Math.min(text.length, 399);

// Piper: "^", then every phoneme followed by the pad "_", then "$". Phonemes
// are decomposed (NFD) so accents map to their own ids.
export const piperPhonemeIds = (phonemes: string, idMap: Record<string, number[]>): number[] => {
  const pad = idMap['_'] ?? [0];
  const ids = [...(idMap['^'] ?? [1]), ...pad];
  for (const ch of phonemes.normalize('NFD')) {
    const id = idMap[ch];
    if (id) ids.push(...id, ...pad);
  }
  ids.push(...(idMap['$'] ?? [2]));
  return ids;
};

// The models are read one sentence at a time, as sherpa-onnx does: Kitten
// picks its style from the text's length, and a whole paragraph read at once
// comes out much slower. A sentence longer than about 400 symbols (Kitten's
// limit) is read in parts split at punctuation, or at spaces when a clause is
// longer still.
export const MAX_CHUNK_CHARS = 280;

const SENTENCE_END = /[.!?…]+["'”’»)]*\s+/gu;
const ABBREVIATION =
  /(?:^|[\s("“«])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Sra|Srta|Dra|Jr|vs|etc|e\.g|i\.e|[A-Z])\.$/u;

export const splitSentences = (text: string): string[] => {
  const sentences: string[] = [];
  let start = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (ABBREVIATION.test(text.slice(start, end).trimEnd())) continue;
    sentences.push(text.slice(start, end).trim());
    start = end;
  }
  sentences.push(text.slice(start).trim());
  return sentences.filter(Boolean);
};

export const splitForSynthesis = (text: string, maxChars = MAX_CHUNK_CHARS): string[] =>
  splitSentences(text.replace(/\s+/g, ' ').trim()).flatMap((sentence) =>
    splitLongSentence(sentence, maxChars),
  );

const splitLongSentence = (clean: string, maxChars: number): string[] => {
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let current = '';
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const clause of clean.match(/[^;:,.!?—…]+[;:,.!?—…]*\s*/gu) ?? [clean]) {
    if (current.length + clause.length <= maxChars) {
      current += clause;
      continue;
    }
    push();
    if (clause.length <= maxChars) {
      current = clause;
      continue;
    }
    for (const word of clause.split(' ')) {
      if (current.length + word.length + 1 > maxChars) push();
      current += `${word} `;
    }
  }
  push();
  return chunks;
};
