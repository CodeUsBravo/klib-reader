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
 *    library row: Favorites, To read, Have read, the review, the title, author
 *    and series the reader typed there, the collections, and how far a book not
 *    read in KLib yet was read. This needs no book opened, so the whole library
 *    gets it at once;
 * 3. then opens the paired books one by one to place their quotes, notes,
 *    bookmarks and reading position (`importReadEraNotesIntoBook`). Notes
 *    already imported are left alone, so a stopped import resumes where it
 *    stopped when it is run again. The same pass places the sentences of the
 *    ReadEra dictionary words (readEraWords.ts) in their books.
 *
 * A book read in both apps keeps the place furthest into it. Its percentage and
 * the place it opens at are one thing, so they always change together.
 */
import * as CFI from 'foliate-js/epubcfi.js';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import type { ClosableFile } from '@/utils/file';
import { DocumentLoader } from '@/libs/document';
import { isAudiobook } from '@/utils/audiobook';
import { getFilename } from '@/utils/path';
import {
  type ReadEraCollection,
  type ReadEraDetails,
  type ReadEraDoc,
  type ReadEraPosition,
  containsTitle,
  matchesFormat,
  normalizeText,
} from '@/utils/readera';
import { groupFingerprint } from '@/utils/groupId';
import { convertReadEraDocToBookNotes } from '@/services/annotation/providers/readera';
import { mergeImportedBookNotes } from '@/services/annotation/providers/mrexpt';
import { KLIB_LIST_TAGS, isInKLibList } from '@/app/library/utils/klibLists';
import { applyBookTagEdits } from '@/app/library/utils/libraryUtils';
import { latestChangeAt } from '@/utils/booknoteStamp';
import { type PagePair, isFurtherRead } from './readingPlace';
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
  /** Titles, authors and descriptions the reader typed in ReadEra. */
  details: number;
  series: number;
  collections: number;
  progress: number;
}

export const emptyLibraryChanges = (): ReadEraLibraryChanges => ({
  favorites: 0,
  toRead: 0,
  haveRead: 0,
  reviews: 0,
  details: 0,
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

/** The collections each document is in, in the backup's order. */
export const collectionsByDoc = (collections: ReadEraCollection[]): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  for (const collection of collections) {
    for (const uri of new Set(collection.docs)) push(map, uri, collection.title);
  }
  return map;
};

/** Library address of a collection: a group, named as ReadEra named it. */
export const readEraGroupId = (name: string): string => groupFingerprint(name);

/** How far ReadEra had the book read, on the pages KLib counts for it. */
const readEraProgress = (
  doc: ReadEraDoc,
  book: Pick<Book, 'pageCount'>,
  own: PagePair | null | undefined,
): PagePair | undefined => {
  const ratio = Math.min(1, doc.position?.ratio ?? 0);
  if (!(ratio > 0)) return undefined;
  const total = own?.[1] || book.pageCount || 100;
  return [Math.min(total, Math.max(1, Math.round(ratio * total))), total];
};

const asHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>');

/**
 * The title, author, description and series the reader typed over the file's
 * own in ReadEra. Only what KLib still has as the file gave it is replaced: a
 * detail edited in KLib stays.
 */
const applyReadEraDetails = (
  book: Book,
  doc: ReadEraDoc,
  now: number,
): { book: Book; details: boolean; series: boolean } => {
  const { edited, own } = doc;
  const isFilesOwn = (value: string | undefined, ...names: (string | undefined)[]) =>
    names.some((name) => name && fileKey(name) === fileKey(value ?? ''));
  const next: ReadEraDetails = {};
  const title = edited?.title;
  if (title && title !== book.title && isFilesOwn(book.title, own?.title, doc.fileName)) {
    next.title = title;
  }
  const author = edited?.author;
  if (
    author &&
    author !== book.author &&
    (!normalizeText(book.author) || isFilesOwn(book.author, own?.author))
  ) {
    next.author = author;
  }
  if (edited?.description && !book.metadata?.description) {
    next.description = asHtml(edited.description);
  }
  const series = parseReadEraSeries(doc.series);
  const current = book.metadata?.series;
  const takesSeries =
    !!series &&
    (!current ||
      (current !== series.name && isFilesOwn(current, parseReadEraSeries(own?.series)?.name)));

  const details = !!(next.title || next.author || next.description);
  if (!details && !takesSeries) return { book, details: false, series: false };
  return {
    book: {
      ...book,
      // The file on disk is named after the title it was imported with.
      sourceTitle: book.sourceTitle ?? book.title,
      title: next.title ?? book.title,
      author: next.author ?? book.author,
      metadata: {
        ...(book.metadata ?? { title: book.title, author: book.author, language: '' }),
        ...next,
        ...(takesSeries
          ? {
              series: series.name,
              seriesIndex: series.index ?? (current ? undefined : book.metadata?.seriesIndex),
            }
          : {}),
      } as Book['metadata'],
      metadataUpdatedAt: now,
    },
    details,
    series: takesSeries,
  };
};

/**
 * The book with what ReadEra knew about it that lives on the library row.
 * What the reader set in KLib stays: a detail, a group, and a status or review
 * newer than ReadEra's.
 */
export const applyReadEraToBook = (
  book: Book,
  doc: ReadEraDoc,
  {
    collections = [],
    getGroupId = readEraGroupId,
    now = Date.now(),
  }: {
    collections?: string[];
    getGroupId?: (name: string) => string | undefined;
    now?: number;
  } = {},
): { book: Book; changes: Partial<ReadEraLibraryChanges> } => {
  let next = book;
  const changes: Partial<ReadEraLibraryChanges> = {};
  const tags = { add: [] as string[], remove: [] as string[] };
  if (doc.favorite && !isInKLibList(next, 'favorites')) {
    tags.add.push(KLIB_LIST_TAGS.favorites);
    changes.favorites = 1;
  }
  if (doc.toRead && !isInKLibList(next, 'toRead')) {
    tags.add.push(KLIB_LIST_TAGS.toRead);
    changes.toRead = 1;
  }
  const statusAt = next.readingStatusUpdatedAt ?? 0;
  if (
    doc.haveRead &&
    next.readingStatus !== 'finished' &&
    (!next.readingStatus || next.readingStatus === 'unread' || (doc.haveReadAt ?? 0) > statusAt)
  ) {
    next = {
      ...next,
      readingStatus: 'finished',
      readingStatusUpdatedAt: Math.max(now, statusAt + 1),
    };
    changes.haveRead = 1;
    // Read since it was put on the list, and ReadEra took it off.
    if (!doc.toRead && isInKLibList(next, 'toRead')) tags.remove.push(KLIB_LIST_TAGS.toRead);
  }
  const review = getKLibReview(next);
  if (
    doc.review &&
    (!next.klibReview || doc.review.updatedAt > next.klibReview.updatedAt) &&
    (doc.review.rating !== review?.rating || doc.review.text !== review?.text)
  ) {
    next = withKLibReview(next, doc.review, now);
    changes.reviews = 1;
  }
  const details = applyReadEraDetails(next, doc, now);
  next = details.book;
  if (details.details) changes.details = 1;
  if (details.series) changes.series = 1;
  // A book is in one group. Its other collections, and one ReadEra had it in
  // when KLib has it elsewhere, become tags.
  const [collection] = collections;
  if (collection && !next.groupId) {
    next = {
      ...next,
      groupId: getGroupId(collection) || readEraGroupId(collection),
      groupName: collection,
      groupUpdatedAt: now,
    };
    changes.collections = 1;
  }
  const own = new Set([next.groupName, ...(next.tags ?? []).map((tag) => tag.trim())]);
  const others = collections.filter((name) => !own.has(name));
  if (others.length) {
    tags.add.push(...others);
    changes.collections = 1;
  }
  if (tags.add.length || tags.remove.length) {
    next = applyBookTagEdits([next], [next.hash], tags, now)[0]!;
  }
  // Where the book opens is placed with the book open, and the percentage of a
  // book already read in KLib changes with it (importReadEraNotesIntoBook).
  const progress = readEraProgress(doc, next, next.progress);
  if (
    progress &&
    (!next.progress || (!hasLocator(doc.position) && isFurtherRead(progress, next.progress)))
  ) {
    next = { ...next, progress };
    changes.progress = 1;
  }
  if (next !== book) next = { ...next, updatedAt: Math.max(now, book.updatedAt + 1) };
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
  /** How far the book is read, when its library row should say so too. */
  progress?: PagePair;
  /** Dictionary sentences given their place in the book. */
  wordsPlaced?: number;
  /** Why the book was left as it was. */
  skipped?: 'done' | 'nothing';
}

/** Whether `next` is further into the book than `current`. */
const isFurtherCfi = (next: string, current: string): boolean => {
  try {
    return CFI.compare(next, current) > 0;
  } catch {
    // A place KLib can't read is no place to keep.
    return true;
  }
};

/**
 * Where ReadEra had the book, when that is further than KLib has it. A place
 * taken in an earlier import is not taken again: the reader has been in the
 * book since, and may have gone back in it.
 */
const furtherReadEraProgress = (
  doc: ReadEraDoc,
  book: Book,
  config: BookConfig,
): PagePair | undefined => {
  if (!hasLocator(doc.position)) return undefined;
  const taken = config.klibReadEraReadAt;
  if (taken !== undefined && (doc.lastReadAt ?? 0) <= taken) return undefined;
  const own = config.progress ?? book.progress;
  const progress = readEraProgress(doc, book, own);
  if (!progress) return undefined;
  return !config.location || isFurtherRead(progress, own) ? progress : undefined;
};

/**
 * Open one book and place the quotes, notes, bookmarks and reading position
 * ReadEra kept for it. Notes the book already has are not placed again unless
 * they changed in ReadEra since, and a book read further in KLib keeps its
 * place. `words` are the dictionary sentences in this book still without a
 * place.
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
  const known = new Map((config.booknotes ?? []).map((note) => [note.id, latestChangeAt(note)]));
  const fresh = (notes: ReadEraDoc['citations']) =>
    notes.filter((note) => note.updatedAt > (known.get(`readera-${note.uri}`) ?? -1));
  const pending: ReadEraDoc = {
    ...doc,
    citations: fresh(doc.citations),
    bookmarks: fresh(doc.bookmarks),
  };
  const wantsLocation = !!furtherReadEraProgress(doc, book, config);
  if (!noteCount(pending) && !wantsLocation && !words.length) {
    return {
      added: 0,
      unmatched: 0,
      located: false,
      ...(config.progress ? { progress: config.progress } : {}),
      skipped: 'done',
    };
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
    const place = withReadEraPlace(doc, book, latest, conversion.location);
    if (added + updated === 0 && !place) {
      return { added: 0, unmatched: conversion.unmatched, located: false, wordsPlaced };
    }
    const next: BookConfig = {
      ...(place ?? latest),
      booknotes: merged,
      updatedAt: Math.max(Date.now(), (latest.updatedAt ?? 0) + 1),
    };
    await appService.saveBookConfig(book, next, settings);
    return {
      added: added + updated,
      unmatched: conversion.unmatched,
      located: !!place,
      ...(next.progress ? { progress: next.progress } : {}),
      wordsPlaced,
    };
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
 * The book's config moved to where ReadEra had the book (`location`, worked out
 * with the book open), or undefined when KLib's own place is kept.
 */
export const withReadEraPlace = <T extends BookConfig>(
  doc: ReadEraDoc,
  book: Book,
  config: T,
  location: string | undefined,
): T | undefined => {
  const progress = location ? furtherReadEraProgress(doc, book, config) : undefined;
  if (!location || !progress) return undefined;
  if (config.location && !isFurtherCfi(location, config.location)) return undefined;
  // The KOReader pointer names the old place. It is made again from the CFI.
  const { xpointer: _xpointer, ...rest } = config;
  return {
    ...(rest as T),
    location,
    progress,
    klibReadEraReadAt: doc.lastReadAt ?? 0,
  };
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
