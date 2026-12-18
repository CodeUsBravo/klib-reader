/**
 * KLib Reader: ReadEra's dictionary in KLib's Dictionary (the vocabulary
 * list, services/vocabulary). Each ReadEra word comes over with the reader's
 * own note on it, the sentences it was saved from and the book each sentence
 * is in. A sentence gets its place in the book (so "Open in book" works) once
 * that book is opened: by the whole-library import (readEraImportJob.ts) or
 * by the per-book import in the reader.
 *
 * Words already in KLib keep their note, state and hint; a second import of
 * the same backup adds nothing new.
 */
import type { BookDoc } from '@/libs/document';
import type { AppService } from '@/types/system';
import type { VocabularyImport } from '@/services/vocabulary/types';
import {
  MAX_SENTENCE_LEN,
  entryId,
  extractSentence,
  normalizeWordKey,
  vocabularyLang,
} from '@/services/vocabulary/entry';
import { convertReadEraDocToBookNotes } from '@/services/annotation/providers/readera';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { code6392to6391 } from '@/utils/lang';
import type { ReadEraDoc, ReadEraNote, ReadEraWord, ReadEraWordContext } from '@/utils/readera';

/** The book a ReadEra document is: in the library (with its hash) or only named. */
export interface ReadEraWordBook {
  hash?: string;
  title?: string;
  author?: string;
}

/** The language a ReadEra word is filed under: `en-US`, `EN` and `eng` all go to `en`. */
export const readEraWordLang = (tag?: string): string => {
  const base = vocabularyLang(tag);
  return base.length === 3 ? code6392to6391(base) || base : base;
};

/**
 * The sentence as KLib keeps it: ReadEra's own, with its spacing tidied, and
 * cut around the word when it is longer than a Dictionary sentence may be.
 */
export const readEraSentence = (text: string, word: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= MAX_SENTENCE_LEN) return flat;
  const at = flat.toLowerCase().indexOf(word.toLowerCase());
  if (at < 0) return `${flat.slice(0, MAX_SENTENCE_LEN).trimEnd()}…`;
  return extractSentence(
    flat.slice(0, at),
    flat.slice(at, at + word.length),
    flat.slice(at + word.length),
  );
};

const docOf = (word: ReadEraWord, ctx: ReadEraWordContext) => ctx.docUri ?? word.docUri;

const idOf = (word: ReadEraWord) =>
  entryId(readEraWordLang(word.lang), normalizeWordKey(word.word));

/** What the Dictionary gets for each ReadEra word. */
export const readEraWordImports = (
  words: ReadEraWord[],
  bookOf: (docUri: string | undefined) => ReadEraWordBook | undefined,
): VocabularyImport[] =>
  words
    .filter((word) => normalizeWordKey(word.word))
    .map((word) => ({
      word: word.word,
      lang: readEraWordLang(word.lang),
      ...(word.note ? { note: word.note } : {}),
      createdAt: word.createdAt,
      occurrences: word.contexts.map((ctx) => {
        const book = bookOf(docOf(word, ctx));
        return {
          sentence: readEraSentence(ctx.text, word.word),
          ...(book?.hash ? { bookHash: book.hash } : {}),
          ...(book?.title ? { bookTitle: book.title } : {}),
          ...(book?.author ? { bookAuthor: book.author } : {}),
          // ReadEra keeps no time for a sentence, only for the word.
          at: word.createdAt,
        };
      }),
    }));

export interface ReadEraWordsResult {
  /** Words in the backup that came over. */
  words: number;
  /** Of those, the ones with the reader's note. */
  withNotes: number;
  /** Of those, the ones new to the Dictionary. */
  added: number;
}

/** Bring ReadEra's dictionary words into KLib's Dictionary and save it. */
export const importReadEraWords = async (
  appService: AppService,
  words: ReadEraWord[],
  bookOf: (docUri: string | undefined) => ReadEraWordBook | undefined,
): Promise<ReadEraWordsResult> => {
  const imports = readEraWordImports(words, bookOf);
  if (!imports.length) return { words: 0, withNotes: 0, added: 0 };
  await useVocabularyStore.getState().load(appService);
  const { entries } = useVocabularyStore.getState();
  const added = new Set(
    imports
      .map((item) => entryId(item.lang, normalizeWordKey(item.word)))
      .filter((id) => !entries[id] || !!entries[id]!.deletedAt),
  ).size;
  useVocabularyStore.getState().importWords(imports);
  await useVocabularyStore.getState().flush();
  return { words: imports.length, withNotes: imports.filter((item) => item.note).length, added };
};

/** A word's sentence that can be found in its book once the book is open. */
export interface ReadEraWordPlace {
  /** The Dictionary entry. */
  id: string;
  /** The sentence as the Dictionary keeps it. */
  sentence: string;
  /** The sentence as a ReadEra note, for the converter that places notes. */
  note: ReadEraNote;
}

/** Every word sentence that says where it is, by ReadEra document. */
export const readEraWordPlacesByDoc = (words: ReadEraWord[]): Map<string, ReadEraWordPlace[]> => {
  const byDoc = new Map<string, ReadEraWordPlace[]>();
  for (const word of words) {
    if (!normalizeWordKey(word.word)) continue;
    const id = idOf(word);
    for (const ctx of word.contexts) {
      const doc = docOf(word, ctx);
      const position = ctx.position;
      if (!doc || !position || (!position.xPath && position.page === undefined)) continue;
      const place: ReadEraWordPlace = {
        id,
        sentence: readEraSentence(ctx.text, word.word),
        note: {
          uri: ctx.uri,
          body: ctx.text,
          note: '',
          position,
          createdAt: word.createdAt,
          updatedAt: word.updatedAt,
        },
      };
      const list = byDoc.get(doc);
      if (list) list.push(place);
      else byDoc.set(doc, [place]);
    }
  }
  return byDoc;
};

/** The sentences the Dictionary holds for the book `bookHash` and has no place for yet. */
export const unplacedReadEraWords = (
  places: ReadEraWordPlace[],
  bookHash: string,
): ReadEraWordPlace[] => {
  const { entries } = useVocabularyStore.getState();
  return places.filter((place) => {
    const entry = entries[place.id];
    if (!entry || entry.deletedAt) return false;
    const held = entry.occurrences.find(
      (o) => o.bookHash === bookHash && o.sentence === place.sentence,
    );
    return !!held && !held.cfi;
  });
};

/**
 * Find each sentence in the open book. The ones found get their place, so
 * "Open in book" goes there; one found no closer than its chapter gets none.
 * Returns how many were placed.
 */
export const placeReadEraWords = async (
  bookDoc: BookDoc,
  bookHash: string,
  places: ReadEraWordPlace[],
): Promise<number> => {
  if (!places.length) return 0;
  const { notes, unplaced } = await convertReadEraDocToBookNotes(
    { citations: places.map((place) => place.note), bookmarks: [] },
    bookDoc,
  );
  const cfiOf = new Map(
    notes.filter((note) => !unplaced?.has(note.id)).map((note) => [note.id, note.cfi]),
  );
  const found = places.flatMap((place) => {
    const cfi = cfiOf.get(`readera-${place.note.uri}`);
    return cfi ? [{ id: place.id, bookHash, sentence: place.sentence, cfi }] : [];
  });
  useVocabularyStore.getState().placeOccurrences(found);
  return found.length;
};

/**
 * The per-book import in the reader: the dictionary words saved in this one
 * book come over, and their sentences get their place in it (the book is
 * open). Returns how many words came over.
 */
export const importReadEraWordsForBook = async (
  appService: AppService,
  bookDoc: BookDoc,
  book: { hash: string; title?: string; author?: string },
  doc: ReadEraDoc,
  docs: ReadEraDoc[],
  words: ReadEraWord[],
): Promise<number> => {
  const uri = doc.uri;
  if (!uri) return 0;
  const mine = words.filter(
    (word) => word.docUri === uri || word.contexts.some((ctx) => ctx.docUri === uri),
  );
  if (!mine.length) return 0;
  const named = new Map(docs.map((item) => [item.uri, item]));
  const { words: count } = await importReadEraWords(appService, mine, (docUri) => {
    if (docUri === uri) return { hash: book.hash, title: book.title, author: book.author };
    const other = docUri ? named.get(docUri) : undefined;
    return other ? { title: other.title || other.fileName, author: other.author } : undefined;
  });
  const places = unplacedReadEraWords(readEraWordPlacesByDoc(mine).get(uri) ?? [], book.hash);
  if (places.length) {
    await placeReadEraWords(bookDoc, book.hash, places);
    await useVocabularyStore.getState().flush();
  }
  return count;
};
