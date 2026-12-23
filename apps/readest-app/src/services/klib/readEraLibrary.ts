/**
 * KLib Reader: import a whole ReadEra backup into the library at once.
 *
 * The per-book import (Annotator "Import from ReadEra") brings one book's
 * notes over. Moving a library of thousands of books needs all of them in one
 * go, so this:
 *
 * 1. pairs each ReadEra document with a book in the library: by the file name
 *    ReadEra knew it by (with the size to tell two same-named files apart),
 *    then by title and author, then, for a book whose file has the size of an
 *    unpaired document, by the md5 of the whole file;
 * 2. gives each paired book what ReadEra knew about it that lives on the
 *    library row: Favorites, To read, Have read, the review, the series, the
 *    collection and how far it was read. This needs no book opened, so the
 *    whole library gets it at once;
 * 3. then opens the paired books one by one to place their quotes, notes,
 *    bookmarks and reading position (`importReadEraNotesIntoBook`). Notes
 *    already imported are left alone, so a stopped import resumes where it
 *    stopped when it is run again. The same pass places the sentences of the
 *    ReadEra dictionary words (readEraWords.ts) in their books.
 */
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import type { ClosableFile } from '@/utils/file';
import { DocumentLoader } from '@/libs/document';
import { isAudiobook } from '@/utils/audiobook';
import { getFilename } from '@/utils/path';
import {
  type ReadEraCollection,
  type ReadEraDoc,
  type ReadEraPosition,
  containsTitle,
  matchesFormat,
  normalizeText,
} from '@/utils/readera';
import { groupFingerprint } from '@/utils/groupId';
import { convertReadEraDocToBookNotes } from '@/services/annotation/providers/readera';
import { mergeImportedBookNotes } from '@/services/annotation/providers/mrexpt';
import { withKLibList } from '@/app/library/utils/klibLists';
import { getKLibReview, withKLibReview } from './bookReview';
import { type ReadEraWordPlace, placeReadEraWords } from './readEraWords';

export type ReadEraMatchKind = 'file' | 'title' | 'md5';

export interface ReadEraLibraryMatch {
  book: Book;
  doc: ReadEraDoc;
  by: ReadEraMatchKind;
}

export interface ReadEraMatchOptions {
  /** The size of the book's file, or null when it can't be read. */
  getFileSize?: (book: Book) => Promise<number | null>;
  /** The md5 of the book's whole file, or null when it can't be read. */
  getFileMd5?: (book: Book) => Promise<string | null>;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** The file name a book was imported from, with its extension. */
export const bookFileName = (book: Book): string | undefined =>
  book.originalFilename || (book.filePath ? getFilename(book.filePath) : undefined) || undefined;

const fileKey = (name: string): string => name.normalize('NFC').trim().toLowerCase();

const noteCount = (doc: ReadEraDoc): number => doc.citations.length + doc.bookmarks.length;

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

const yieldToUi = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Books a ReadEra document can belong to: not deleted, not an audiobook. */
export const isReadEraCandidate = (book: Book): boolean => !book.deletedAt && !isAudiobook(book);

/**
 * Pair the backup's documents with the library's books. A document goes to
 * one book at most; a book gets one document at most.
 */
export const matchReadEraLibrary = async (
  docs: ReadEraDoc[],
  books: Book[],
  { getFileSize, getFileMd5, onProgress, signal }: ReadEraMatchOptions = {},
): Promise<{ matches: ReadEraLibraryMatch[]; unmatchedDocs: ReadEraDoc[] }> => {
  const candidates = books.filter(isReadEraCandidate);
  const claimed = new Set<ReadEraDoc>();
  const matched = new Map<Book, ReadEraLibraryMatch>();
  const sizes = new Map<Book, Promise<number | null>>();
  const sizeOf = (book: Book) => {
    let size = sizes.get(book);
    if (!size) {
      size = getFileSize ? getFileSize(book).catch(() => null) : Promise.resolve(null);
      sizes.set(book, size);
    }
    return size;
  };
  const total = candidates.length;
  const claim = (book: Book, doc: ReadEraDoc, by: ReadEraMatchKind) => {
    claimed.add(doc);
    matched.set(book, { book, doc, by });
  };

  // 1. By file name. Two documents of the same name are told apart by size.
  const byFile = new Map<string, ReadEraDoc[]>();
  for (const doc of docs) {
    for (const file of doc.files ?? []) push(byFile, fileKey(file.name), doc);
  }
  let done = 0;
  for (const book of candidates) {
    if (signal?.aborted) break;
    if (++done % 200 === 0) {
      onProgress?.(done, total * 2);
      await yieldToUi();
    }
    const name = bookFileName(book);
    const named = name ? byFile.get(fileKey(name))?.filter((doc) => !claimed.has(doc)) : undefined;
    if (!named?.length) continue;
    let doc: ReadEraDoc | undefined = named.length === 1 ? named[0] : undefined;
    if (!doc) {
      const size = await sizeOf(book);
      const sameSize = named.filter((item) =>
        (item.files ?? []).some(
          (file) => file.size === size && fileKey(file.name) === fileKey(name!),
        ),
      );
      doc = sameSize.length === 1 ? sameSize[0] : undefined;
    }
    if (doc) claim(book, doc, 'file');
  }

  // 2. By title (or ReadEra's file name without extension) and author, the
  //    same rules as the per-book import (utils/readera.ts findReadEraDocForBook),
  //    on titles normalized once.
  const entries = docs.map((doc) => ({
    doc,
    titles: [...new Set([doc.title, doc.fileName].map(normalizeText).filter(Boolean))],
    author: normalizeText(doc.author),
  }));
  const byTitle = new Map<string, (typeof entries)[number][]>();
  for (const entry of entries) for (const title of entry.titles) push(byTitle, title, entry);

  done = 0;
  for (const book of candidates) {
    if (signal?.aborted) break;
    if (++done % 100 === 0) {
      onProgress?.(total + done, total * 2);
      await yieldToUi();
    }
    if (matched.has(book)) continue;
    const titles = [book.title, book.sourceTitle].map(normalizeText).filter(Boolean);
    if (!titles.length) continue;
    const author = normalizeText(book.author);
    let best: { doc: ReadEraDoc; score: number; notes: number } | null = null;
    const consider = (entry: (typeof entries)[number], score: number) => {
      if (author && author === entry.author) score += 1;
      if (score < 2) return;
      const notes = noteCount(entry.doc);
      if (!best || score > best.score || (score === best.score && notes > best.notes)) {
        best = { doc: entry.doc, score, notes };
      }
    };
    const usable = (entry: (typeof entries)[number]) =>
      !claimed.has(entry.doc) && matchesFormat(entry.doc.format, book.format);
    for (const title of titles) {
      for (const entry of byTitle.get(title) ?? []) if (usable(entry)) consider(entry, 2);
    }
    // A contained title counts only with the author to back it up.
    if (!best && author) {
      for (const entry of entries) {
        if (entry.author !== author || !usable(entry)) continue;
        if (entry.titles.some((candidate) => titles.some((t) => containsTitle(candidate, t)))) {
          consider(entry, 1);
        }
      }
    }
    if (best) claim(book, (best as { doc: ReadEraDoc }).doc, 'title');
  }

  // 3. By the md5 of the whole file, only for books whose file has the size
  //    of a document still unpaired: reading a whole book is expensive.
  if (getFileMd5 && getFileSize && !signal?.aborted) {
    const bySize = new Map<number, ReadEraDoc[]>();
    for (const doc of docs) {
      if (claimed.has(doc) || !doc.md5) continue;
      const docSizes = new Set([doc.fileSize, ...(doc.files ?? []).map((file) => file.size)]);
      for (const size of docSizes) if (size) push(bySize, size, doc);
    }
    if (bySize.size) {
      for (const book of candidates) {
        if (signal?.aborted) break;
        if (matched.has(book)) continue;
        const size = await sizeOf(book);
        const sameSize = size ? bySize.get(size)?.filter((doc) => !claimed.has(doc)) : undefined;
        if (!sameSize?.length) continue;
        const md5 = (await getFileMd5(book).catch(() => null))?.toLowerCase();
        const doc = md5 ? sameSize.find((item) => item.md5?.toLowerCase() === md5) : undefined;
        if (doc) claim(book, doc, 'md5');
      }
    }
  }
  onProgress?.(total * 2, total * 2);

  return {
    matches: [...matched.values()],
    unmatchedDocs: docs.filter((doc) => !claimed.has(doc)),
  };
};

/** What the library rows got from the backup, by kind. */
export interface ReadEraLibraryChanges {
  favorites: number;
  toRead: number;
  haveRead: number;
  reviews: number;
  series: number;
  collections: number;
  progress: number;
}

export const emptyLibraryChanges = (): ReadEraLibraryChanges => ({
  favorites: 0,
  toRead: 0,
  haveRead: 0,
  reviews: 0,
  series: 0,
  collections: 0,
  progress: 0,
});

/** "Mother of Learning #3" as a series name and number. */
export const parseReadEraSeries = (
  value: string | undefined,
): { name: string; index?: number } | null => {
  const text = value?.trim();
  if (!text) return null;
  const numbered = /^(.*?)\s*#\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  if (numbered && numbered[1]!.trim()) {
    return { name: numbered[1]!.trim(), index: Number(numbered[2]) };
  }
  return { name: text };
};

/** The collection each document is in (the first, for one in several). */
export const collectionByDoc = (collections: ReadEraCollection[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const collection of collections) {
    for (const uri of collection.docs) if (!map.has(uri)) map.set(uri, collection.title);
  }
  return map;
};

/** Library address of a collection: a group, named as ReadEra named it. */
export const readEraGroupId = (name: string): string => groupFingerprint(name);

/**
 * The book with what ReadEra knew about it that lives on the library row.
 * Nothing the reader already set in KLib is overwritten: a review, a series,
 * a collection, a reading status other than "unread", or progress of its own.
 */
export const applyReadEraToBook = (
  book: Book,
  doc: ReadEraDoc,
  {
    collection,
    getGroupId = readEraGroupId,
    now = Date.now(),
  }: { collection?: string; getGroupId?: (name: string) => string | undefined; now?: number } = {},
): { book: Book; changes: Partial<ReadEraLibraryChanges> } => {
  let next = book;
  const changes: Partial<ReadEraLibraryChanges> = {};
  if (doc.favorite && !next.tags?.some((tag) => tag.trim() === 'Favorites')) {
    next = withKLibList(next, 'favorites', true);
    changes.favorites = 1;
  }
  if (doc.toRead && !next.tags?.some((tag) => tag.trim() === 'To read')) {
    next = withKLibList(next, 'toRead', true);
    changes.toRead = 1;
  }
  if (doc.haveRead && (!next.readingStatus || next.readingStatus === 'unread')) {
    next = { ...next, readingStatus: 'finished', readingStatusUpdatedAt: now };
    changes.haveRead = 1;
  }
  if (doc.review && !getKLibReview(next)) {
    next = withKLibReview(next, doc.review, now);
    changes.reviews = 1;
  }
  const series = parseReadEraSeries(doc.series);
  if (series && !next.metadata?.series) {
    next = {
      ...next,
      metadata: {
        ...(next.metadata ?? { title: next.title, author: next.author, language: '' }),
        series: series.name,
        ...(series.index !== undefined ? { seriesIndex: series.index } : {}),
      } as Book['metadata'],
      metadataUpdatedAt: now,
    };
    changes.series = 1;
  }
  if (collection && !next.groupId) {
    next = {
      ...next,
      groupId: getGroupId(collection) || readEraGroupId(collection),
      groupName: collection,
      groupUpdatedAt: now,
    };
    changes.collections = 1;
  }
  const ratio = doc.position?.ratio ?? 0;
  if (!next.progress && !doc.haveRead && ratio > 0 && ratio < 1) {
    const total = next.pageCount && next.pageCount > 0 ? next.pageCount : 100;
    next = { ...next, progress: [Math.min(total, Math.max(1, Math.round(ratio * total))), total] };
    changes.progress = 1;
  }
  if (next !== book) next = { ...next, updatedAt: now };
  return { book: next, changes };
};

/** Whether a ReadEra position can be placed in the book. */
const hasLocator = (position: ReadEraPosition | undefined): boolean =>
  !!position?.xPath || position?.page !== undefined;

/** Whether opening the book could add anything: notes, or where reading stopped. */
export const hasReadEraNotes = (doc: ReadEraDoc): boolean =>
  noteCount(doc) > 0 || ((doc.position?.ratio ?? 0) > 0 && hasLocator(doc.position));

export interface ReadEraBookResult {
  /** Notes new to the book (or newer than its copy). */
  added: number;
  /** Notes placed no better than the start of their chapter. */
  unmatched: number;
  /** True when the book got ReadEra's reading position. */
  located: boolean;
  /** Dictionary sentences given their place in the book. */
  wordsPlaced?: number;
  /** Why the book was left as it was. */
  skipped?: 'done' | 'nothing';
}

/**
 * Open one book and place the quotes, notes, bookmarks and reading position
 * ReadEra kept for it. Notes the book already has from an earlier import are
 * not placed again, and a book with a reading position of its own keeps it.
 * `words` are the dictionary sentences in this book still without a place.
 */
export const importReadEraNotesIntoBook = async (
  appService: Pick<
    AppService,
    'loadBookConfig' | 'saveBookConfig' | 'loadBookContent' | 'resolveNativeBookFilePath'
  >,
  settings: SystemSettings,
  book: Book,
  doc: ReadEraDoc,
  words: ReadEraWordPlace[] = [],
): Promise<ReadEraBookResult> => {
  if (!hasReadEraNotes(doc) && !words.length) {
    return { added: 0, unmatched: 0, located: false, skipped: 'nothing' };
  }
  const config = await appService.loadBookConfig(book, settings);
  const known = new Set((config.booknotes ?? []).map((note) => note.id));
  const fresh = (notes: ReadEraDoc['citations']) =>
    notes.filter((note) => !known.has(`readera-${note.uri}`));
  const pending: ReadEraDoc = {
    ...doc,
    citations: fresh(doc.citations),
    bookmarks: fresh(doc.bookmarks),
  };
  const wantsLocation =
    !config.location && (doc.position?.ratio ?? 0) > 0 && hasLocator(doc.position);
  if (!noteCount(pending) && !wantsLocation && !words.length) {
    return { added: 0, unmatched: 0, located: false, skipped: 'done' };
  }

  const [content, nativeFilePath] = await Promise.all([
    appService.loadBookContent(book),
    appService.resolveNativeBookFilePath(book).catch(() => null),
  ]);
  let bookDoc: Awaited<ReturnType<DocumentLoader['open']>>['book'] | null = null;
  try {
    bookDoc = (
      await new DocumentLoader(content.file, { nativeFilePath: nativeFilePath ?? undefined }).open()
    ).book;
    let wordsPlaced = 0;
    try {
      wordsPlaced = await placeReadEraWords(bookDoc, book.hash, words);
    } catch (error) {
      console.warn('ReadEra import: could not place dictionary sentences in', book.title, error);
    }
    if (!noteCount(pending) && !wantsLocation) {
      return { added: 0, unmatched: 0, located: false, wordsPlaced };
    }
    const conversion = await convertReadEraDocToBookNotes(pending, bookDoc);
    // Read the config again right before writing, in case the book was saved
    // while its pages were searched.
    const latest = await appService.loadBookConfig(book, settings);
    const { merged, added, updated } = mergeImportedBookNotes(
      latest.booknotes ?? [],
      conversion.notes,
    );
    const located = !!conversion.location && !latest.location && wantsLocation;
    if (added + updated === 0 && !located) {
      return { added: 0, unmatched: conversion.unmatched, located: false, wordsPlaced };
    }
    const next: BookConfig = {
      ...latest,
      booknotes: merged,
      ...(located ? { location: conversion.location } : {}),
      updatedAt: Date.now(),
    };
    await appService.saveBookConfig(book, next, settings);
    return { added: added + updated, unmatched: conversion.unmatched, located, wordsPlaced };
  } finally {
    try {
      await (bookDoc as { destroy?: () => unknown } | null)?.destroy?.();
    } catch {
      // Nothing to release.
    }
    const closable = content.file as ClosableFile;
    if (typeof closable.close === 'function') await closable.close().catch(() => {});
  }
};

/**
 * The order the books are opened in: the ones with notes first (so the Quotes
 * page fills up soonest), most recently read first. `hasWords` adds the books
 * with dictionary sentences to place and nothing else.
 */
export const readEraImportOrder = (
  matches: ReadEraLibraryMatch[],
  hasWords?: (match: ReadEraLibraryMatch) => boolean,
): ReadEraLibraryMatch[] =>
  matches
    .filter((match) => hasReadEraNotes(match.doc) || !!hasWords?.(match))
    .sort(
      (a, b) =>
        Number(noteCount(b.doc) > 0) - Number(noteCount(a.doc) > 0) ||
        (b.doc.lastReadAt ?? 0) - (a.doc.lastReadAt ?? 0),
    );
