/**
 * KLib Reader: every quote, note and bookmark from every book, grouped by book.
 *
 * Readest keeps a book's notes in that book's own config file, so this module
 * reads them book by book (a few at a time, reporting progress) and keeps the
 * last result in memory, so reopening the Quotes page shows it at once while it
 * refreshes. Searching ignores case and accents ("acao" finds "ação").
 */
import * as CFI from 'foliate-js/epubcfi.js';
import type { Book, BookConfig, BookNote } from '@/types/book';

export type NotesKind = 'all' | 'quotes' | 'notes' | 'bookmarks';

export interface BookNotesGroup {
  book: Book;
  /** The book's notes in reading order. */
  notes: BookNote[];
  /** When the book's newest note was made or changed. */
  lastUpdated: number;
}

/** What the page shows for one book after the search and the kind filter. */
export interface FilteredGroup extends BookNotesGroup {
  /** True when the search matched the book's title or author. */
  bookMatched: boolean;
}

/** Highlights and quotes, bookmarks, and notebook entries; not handwriting. */
const SHOWN_TYPES = new Set(['annotation', 'excerpt', 'bookmark', 'notebook']);

export const isShownNote = (note: BookNote): boolean =>
  !note.deletedAt &&
  SHOWN_TYPES.has(note.type) &&
  !!(note.text?.trim() || note.note?.trim() || note.type === 'bookmark');

export const isQuote = (note: BookNote) => note.type === 'annotation' || note.type === 'excerpt';
export const hasNoteText = (note: BookNote) => !!note.note?.trim();
export const isBookmark = (note: BookNote) => note.type === 'bookmark';

export const matchesKind = (note: BookNote, kind: NotesKind): boolean => {
  switch (kind) {
    case 'quotes':
      return isQuote(note);
    case 'notes':
      return hasNoteText(note);
    case 'bookmarks':
      return isBookmark(note);
    default:
      return true;
  }
};

const compareInBook = (a: BookNote, b: BookNote): number => {
  if (a.page !== undefined && b.page !== undefined && a.page !== b.page) return a.page - b.page;
  try {
    const order = CFI.compare(a.cfi, b.cfi);
    if (order) return order;
  } catch {
    // Not a CFI (some PDF notes): fall back to when they were made.
  }
  return a.createdAt - b.createdAt;
};

/** One book's group, or null when it has nothing to show. */
export const groupForBook = (
  book: Book,
  booknotes: BookNote[] | undefined,
): BookNotesGroup | null => {
  const notes = (booknotes ?? []).filter(isShownNote);
  if (!notes.length) return null;
  notes.sort(compareInBook);
  const lastUpdated = Math.max(...notes.map((n) => n.updatedAt || n.createdAt || 0));
  return { book, notes, lastUpdated };
};

export const sortGroups = (groups: BookNotesGroup[]): BookNotesGroup[] =>
  [...groups].sort(
    (a, b) => b.lastUpdated - a.lastUpdated || a.book.title.localeCompare(b.book.title),
  );

/** Lower case, no accents: "Ação" and "acao" compare equal. */
export const foldText = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const queryWords = (query: string): string[] => foldText(query).split(/\s+/).filter(Boolean);

/**
 * Where the search words appear in `text`, as [start, end) ranges of the
 * original string (for marking them), ignoring case and accents.
 */
export const findMatches = (text: string, query: string): Array<[number, number]> => {
  const words = queryWords(query);
  if (!words.length || !text) return [];
  // Fold character by character, remembering where each folded character came from.
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of text) {
    const part = foldText(char);
    folded += part;
    for (let i = 0; i < part.length; i++) {
      starts.push(index);
      ends.push(index + char.length);
    }
    index += char.length;
  }
  const ranges: Array<[number, number]> = [];
  for (const word of words) {
    let at = folded.indexOf(word);
    while (at !== -1) {
      ranges.push([starts[at]!, ends[at + word.length - 1]!]);
      at = folded.indexOf(word, at + word.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
};

const containsAll = (haystack: string, words: string[]) => {
  const folded = foldText(haystack);
  return words.every((word) => folded.includes(word));
};

/**
 * The groups to show: notes of the chosen kind that match every search word
 * (in the quote or the note). A book whose title or author matches the search
 * keeps all its notes of that kind.
 */
export const filterGroups = (
  groups: BookNotesGroup[],
  query: string,
  kind: NotesKind,
): FilteredGroup[] => {
  const words = queryWords(query);
  const result: FilteredGroup[] = [];
  for (const group of groups) {
    const ofKind = group.notes.filter((note) => matchesKind(note, kind));
    if (!ofKind.length) continue;
    if (!words.length) {
      result.push({ ...group, notes: ofKind, bookMatched: false });
      continue;
    }
    const bookMatched = containsAll(`${group.book.title} ${group.book.author}`, words);
    const notes = bookMatched
      ? ofKind
      : ofKind.filter((note) => containsAll(`${note.text ?? ''} ${note.note ?? ''}`, words));
    if (notes.length) result.push({ ...group, notes, bookMatched });
  }
  return result;
};

export interface NotesCounts {
  quotes: number;
  notes: number;
  bookmarks: number;
}

export const countNotes = (notes: BookNote[]): NotesCounts => ({
  quotes: notes.filter(isQuote).length,
  notes: notes.filter(hasNoteText).length,
  bookmarks: notes.filter(isBookmark).length,
});

let lastResult: BookNotesGroup[] | null = null;

/** The groups from the last load, shown while a new load runs. */
export const getCachedGroups = (): BookNotesGroup[] | null => lastResult;

/**
 * Reads every book's notes, `concurrency` books at a time. `onProgress`
 * reports how many books are done, with the groups found so far (not sorted);
 * `signal` stops the load early.
 */
export const loadAllNotes = async (
  books: Book[],
  loadConfig: (book: Book) => Promise<Pick<BookConfig, 'booknotes'>>,
  {
    onProgress,
    signal,
    concurrency = 8,
  }: {
    onProgress?: (done: number, total: number, found: BookNotesGroup[]) => void;
    signal?: AbortSignal;
    concurrency?: number;
  } = {},
): Promise<BookNotesGroup[]> => {
  const queue = books.filter((book) => !book.deletedAt);
  const total = queue.length;
  const groups: BookNotesGroup[] = [];
  let done = 0;
  const work = async () => {
    for (let book = queue.shift(); book && !signal?.aborted; book = queue.shift()) {
      try {
        const group = groupForBook(book, (await loadConfig(book)).booknotes);
        if (group) groups.push(group);
      } catch {
        // A book whose config can't be read has no notes to show.
      }
      done++;
      onProgress?.(done, total, groups);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, work));
  const sorted = sortGroups(groups);
  if (!signal?.aborted) lastResult = sorted;
  return sorted;
};
