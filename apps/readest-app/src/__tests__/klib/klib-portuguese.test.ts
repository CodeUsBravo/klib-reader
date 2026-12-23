import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const read = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(root, `public/locales/${lang}/translation.json`), 'utf8'));

const files = [
  ...globSync('src/components/klib/**/*.tsx', { cwd: root }),
  ...globSync('src/services/klib/**/*.ts', { cwd: root }),
  'src/app/library/components/KLibMainMenu.tsx',
  'src/components/settings/OfflineVoices.tsx',
];

const keys = [
  ...new Set(
    files.flatMap((file) =>
      [
        ...readFileSync(resolve(root, file), 'utf8').matchAll(
          /\b_\(\s*(['"`])((?:(?!\1)[^\\]|\\.)+)\1/g,
        ),
      ].map((match) => match[2]!.replace(/\\(['"\\])/g, '$1')),
    ),
  ),
];

const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

// A text without a translation shows in English in the middle of a Portuguese screen.
describe.each(['pt', 'pt-BR'])('KLib texts in %s', (lang) => {
  const texts = read(lang);

  it('finds the texts', () => expect(keys.length).toBeGreaterThan(100));

  it('has every one of them', () => {
    const missing = keys.filter((key) =>
      key.includes('{{count}}')
        ? ['_one', '_many', '_other'].some((form) => !texts[key + form])
        : !texts[key],
    );
    expect(missing).toEqual([]);
  });

  it('keeps the values that are filled in', () => {
    const wrong = Object.entries(texts).filter(
      ([key, text]) =>
        !/_(zero|one)$/.test(key) && placeholders(key).join() !== placeholders(text).join(),
    );
    expect(wrong).toEqual([]);
  });

  it('calls the word list the same everywhere', () => {
    expect(texts['Vocabulary']).toBe(texts['Dictionary']);
  });
});
