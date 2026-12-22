import { describe, expect, it } from 'vitest';
import { ankiLangOf, ankiTagUpdates } from '@/services/vocabulary/anki';
import type { VocabularyEntry } from '@/services/vocabulary/types';

// KLib Reader tags its Anki notes klib::…; notes Readest made carry readest::…
// tags and must still be read, and Sync swaps their mark tag for KLib's.
const entry = (key: string, patch: Partial<VocabularyEntry> = {}): VocabularyEntry => ({
  id: `en:${key}`,
  lang: 'en',
  key,
  word: key,
  state: 'none',
  occurrences: [],
  createdAt: 1,
  modifiedAt: 1,
  deletedAt: null,
  ...patch,
});

describe('Anki notes Readest made', () => {
  it('reads their language tag', () => {
    expect(ankiLangOf('readest Dune readest::lang::fr')).toBe('fr');
    expect(ankiLangOf('klib klib::lang::de')).toBe('de');
  });

  it("swaps their mark tag for KLib's, keeping the others", () => {
    const spice = entry('spice', { state: 'mastered' });
    expect(
      ankiTagUpdates(
        [{ id: 1, fields: ['spice'], tags: 'readest Dune readest::learning' }],
        { [spice.id]: spice },
        'en',
      ),
    ).toEqual([{ id: 1, tags: ['readest', 'Dune', 'klib::mastered'] }]);
  });
});
