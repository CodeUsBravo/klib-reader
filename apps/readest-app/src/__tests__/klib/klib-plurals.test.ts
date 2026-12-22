import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { globSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const en = JSON.parse(readFileSync(resolve(root, 'public/locales/en/translation.json'), 'utf8'));
const files = [
  ...globSync('src/components/klib/**/*.tsx', { cwd: root }),
  'src/app/library/components/KLibMainMenu.tsx',
  'src/components/localsend/LocalSendManager.tsx',
];

/** Strings that read the same for one and many. */
const SAME = ['Show all {{count}}'];

// English shows the key itself where it has no entry, so "1 books" or "5 file(s)"
// reaches the screen unless the key has both forms.
describe('English counts', () => {
  const keys = files.flatMap((file) => {
    const source = readFileSync(resolve(root, file), 'utf8');
    return [
      ...source.matchAll(/_\(\s*(['"`])((?:(?!\1)[^\\]|\\.)*\{\{count\}\}(?:(?!\1)[^\\]|\\.)*)\1/g),
    ]
      .map((match) => match[2]!.replace(/\\'/g, "'"))
      .filter((key) => !SAME.includes(key));
  });

  it('finds the strings', () => expect(keys.length).toBeGreaterThan(15));

  it.each([...new Set(keys)])('has a singular and a plural for "%s"', (key) => {
    expect(en[`${key}_one`]).toBeTruthy();
    expect(en[`${key}_other`]).toBeTruthy();
    expect(en[`${key}_one`]).not.toBe(en[`${key}_other`]);
    expect(en[`${key}_one`] + en[`${key}_other`]).not.toContain('(s)');
  });
});
