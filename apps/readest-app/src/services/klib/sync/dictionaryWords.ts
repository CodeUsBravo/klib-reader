import type { AppService } from '@/types/system';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { mergeEntries } from '@/services/vocabulary/entry';
import { readVocabularyFile } from '@/services/vocabulary/persistence';
import { useVocabularyStore } from '@/store/vocabularyStore';
import {
  canReceive,
  canSend,
  isInStep,
  markInStep,
  readDocument,
  writeDocument,
  type SyncPass,
} from './pass';
import { canonicalJson, fingerprint } from './stampedValues';

/**
 * KLib Reader: the Dictionary (the reader's words, with their marks, notes and
 * sentences) in one document of the sync folder. Deleted words stay in it as
 * marks, so a delete reaches the other devices.
 */
export const DICTIONARY_WORDS_DOCUMENT = 'dictionary-words.json';

interface DictionaryWordsFile {
  schemaVersion: number;
  words: VocabularyEntry[];
}

type Words = Record<string, VocabularyEntry>;

const withoutLocalMark = ({ dirty: _dirty, ...word }: VocabularyEntry): VocabularyEntry => word;

const isSameWord = (a: VocabularyEntry | undefined, b: VocabularyEntry): boolean =>
  !!a && canonicalJson(withoutLocalMark(a)) === canonicalJson(b);

const isWord = (word: unknown): word is VocabularyEntry => {
  const entry = word as VocabularyEntry | null;
  return (
    typeof entry?.id === 'string' &&
    typeof entry.word === 'string' &&
    Number.isFinite(entry.modifiedAt) &&
    Array.isArray(entry.occurrences)
  );
};

const byId = (words: VocabularyEntry[]): Words =>
  Object.fromEntries(words.map((word) => [word.id, withoutLocalMark(word)]));

const mergeWords = (mine: Words, theirs: Words): Words => {
  const merged = { ...mine };
  for (const [id, word] of Object.entries(theirs)) {
    merged[id] = mine[id] ? mergeEntries(mine[id], word) : word;
  }
  return merged;
};

/** The words that differ from (or are missing in) `from`. */
const changedWords = (merged: Words, from: Words): VocabularyEntry[] =>
  Object.values(merged).filter((word) => !isSameWord(from[word.id], word));

/** The list in memory changes only by being replaced, so each needs one look. */
const fingerprints = new WeakMap<Words, string>();
const fingerprintOf = (words: Words): string => {
  let print = fingerprints.get(words);
  if (!print) {
    print = fingerprint(byId(Object.values(words)));
    fingerprints.set(words, print);
  }
  return print;
};

/** Takes in words another window saved: each window holds the whole list. */
const takeSavedWords = async (appService: AppService): Promise<void> => {
  const saved = byId((await readVocabularyFile(appService)).filter(isWord));
  const { entries, applyRemote } = useVocabularyStore.getState();
  const newer = changedWords(mergeWords(byId(Object.values(entries)), saved), entries);
  if (newer.length) applyRemote(newer);
};

export const syncDictionaryWords = async (pass: SyncPass): Promise<void> => {
  const store = useVocabularyStore.getState;
  await store().load(pass.appService);
  await takeSavedWords(pass.appService).catch((error) =>
    console.warn('[klib sync] the saved words could not be read', error),
  );
  if (isInStep(pass, DICTIONARY_WORDS_DOCUMENT, fingerprintOf(store().entries))) return;

  const file = await readDocument<DictionaryWordsFile>(pass, DICTIONARY_WORDS_DOCUMENT);
  const theirs = byId((file?.words ?? []).filter(isWord));
  if (canReceive(pass)) {
    const mine = store().entries;
    const incoming = changedWords(mergeWords(byId(Object.values(mine)), theirs), mine);
    if (incoming.length) {
      store().applyRemote(incoming);
      await store().flush();
    }
  }

  const merged = mergeWords(byId(Object.values(store().entries)), theirs);
  if (changedWords(merged, theirs).length) {
    if (canSend(pass)) {
      await writeDocument(pass, DICTIONARY_WORDS_DOCUMENT, { words: Object.values(merged) });
    }
    return;
  }
  if (canReceive(pass)) markInStep(pass, DICTIONARY_WORDS_DOCUMENT, fingerprintOf(store().entries));
};
