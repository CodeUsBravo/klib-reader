import { describe, expect, test } from 'vitest';
import {
  kittenStyleRow,
  kittenTokenIds,
  parseTokens,
  phonemizeText,
  piperPhonemeIds,
  splitForSynthesis,
  splitSentences,
} from '@/services/tts/local/frontend';
import { LOCAL_VOICE_MODELS, parseLocalVoiceId } from '@/services/tts/local/catalog';

describe('offline voice text front end', () => {
  test('phonemizes between punctuation and keeps the punctuation', async () => {
    const calls: string[] = [];
    const phonemize = async (text: string) => {
      calls.push(text);
      return [text.toUpperCase()];
    };
    const out = await phonemizeText('Hello there, old friend. Bye!', 'en-us', phonemize);
    expect(calls).toEqual(['Hello there', 'old friend', 'Bye']);
    expect(out).toBe('HELLO THERE, OLD FRIEND. BYE!');
  });

  test('joins the clauses eSpeak returns with spaces', async () => {
    const out = await phonemizeText('a b', 'pt', async () => ['ɐ', 'bˈe']);
    expect(out).toBe('ɐ bˈe');
  });

  test('parses tokens.txt, including the space symbol', () => {
    const vocab = parseTokens('$ 0\n; 1\n  16\nA 17\r\nə 83\n');
    expect(vocab.get('$')).toBe(0);
    expect(vocab.get(' ')).toBe(16);
    expect(vocab.get('A')).toBe(17);
    expect(vocab.get('ə')).toBe(83);
  });

  test('Kitten ids: words and punctuation spaced, start 0, end 10 then pad', () => {
    const vocab = new Map([
      [' ', 16],
      [',', 3],
      ['h', 50],
      ['ə', 83],
      ['ˈ', 156],
    ]);
    // "həˈ, hə" -> "həˈ , hə"
    expect(kittenTokenIds('həˈ, hə', vocab)).toEqual([0, 50, 83, 156, 16, 3, 16, 50, 83, 10, 0]);
  });

  test('Kitten style row follows the text length, up to row 399', () => {
    expect(kittenStyleRow('abc')).toBe(3);
    expect(kittenStyleRow('x'.repeat(1000))).toBe(399);
  });

  test('Piper ids: start, a pad after every phoneme, end; accents decomposed', () => {
    const idMap = { '^': [1], _: [0], $: [2], a: [14], ɐ: [50], '̃': [141] };
    expect(piperPhonemeIds('ɐ̃a', idMap)).toEqual([1, 0, 50, 0, 141, 0, 14, 0, 2]);
    // Precomposed ã becomes a + combining tilde.
    expect(piperPhonemeIds('ã', idMap)).toEqual([1, 0, 14, 0, 141, 0, 2]);
  });

  test('splits sentences, but not after Mr. or initials', () => {
    expect(
      splitSentences('It was late. My dear Mr. Bennet, said J. R. Smith! Was it? Yes…'),
    ).toEqual(['It was late.', 'My dear Mr. Bennet, said J. R. Smith!', 'Was it?', 'Yes…']);
  });

  test('reads each sentence on its own and splits long ones at clauses', () => {
    expect(splitForSynthesis('One.  Two!')).toEqual(['One.', 'Two!']);
    const clause = 'word '.repeat(30).trim();
    const long = `${clause}, ${clause}, ${clause}.`;
    const parts = splitForSynthesis(long, 200);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 200)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });

  test('splits a clause longer than the limit at spaces', () => {
    const long = 'word '.repeat(100).trim();
    const parts = splitForSynthesis(long, 50);
    expect(parts.every((part) => part.length <= 50)).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });
});

describe('offline voice catalog', () => {
  test('voice ids name a model and one of its speakers', () => {
    const nano = LOCAL_VOICE_MODELS.find((model) => model.id === 'kitten-nano-en')!;
    expect(parseLocalVoiceId('kitten-nano-en:7')).toEqual({ model: nano, sid: 7 });
    expect(parseLocalVoiceId('kitten-nano-en:8')).toBeNull();
    expect(parseLocalVoiceId('en-US-AriaNeural')).toBeNull();
  });

  test('model ids are unique and Kitten speed priors cover every speaker', () => {
    const ids = LOCAL_VOICE_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of LOCAL_VOICE_MODELS) {
      if (model.speedPriors) expect(model.speedPriors).toHaveLength(model.speakers.length);
    }
  });
});
