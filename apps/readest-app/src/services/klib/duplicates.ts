/**
 * KLib Reader: finds the books the library holds more than once, and removes
 * the copies the reader doesn't want (components/klib/DuplicatesDialog.tsx).
 *
 * Two kinds of duplicate:
 * - Extra files of one book. The library already folds a file it has seen into
 *   the book it belongs to and remembers its path (`book.altFilePaths`), so the
 *   extra files are known without searching the device. Each is compared with
 *   the file KLib reads: the same bytes, or another version of the book.
 * - Books with the same title and author: another format, or another edition.
 *
 * Books are grouped by a key in one pass, and only the files of books already
 * in a group are opened, so a library of thousands stays quick to check.
 */
import type { Book, BookNote } from '@/types/book';
import type { ClosableFile } from '@/utils/file';
import { formatTitle, getBookLangCode, getPrimaryLanguage } from '@/utils/book';
import { isValidLang } from '@/utils/lang';
import { isAudiobook } from '@/utils/audiobook';
import { fullMD5, partialMD5 } from '@/utils/md5';
import { foldText, isShownNote } from './allNotes';
import { isKLibArchiveName } from './archives';
import { klibBookLocalFile, klibBookPaths, klibParentPath, type KLibFsOps } from './fileManager';

/** One copy of a book: a library book, or an extra file of one. */
export interface KLibCopy {
  /** The book's hash, or `hash|path` for an extra file. */
  id: string;
  book: Book;
  /** The file on the device, when the book is read in place. */
  path: string | null;
  /** An extra file, not the one KLib reads. */
  extra: boolean;
  /** An extra file with the same bytes as the one KLib reads. */
  identical: boolean;
  /** Bytes; null when the book isn't on this device. */
  size: number | null;
  /** Quotes, notes and bookmarks in the book. */
  notes: number;
}

export interface KLibDuplicateGroup {
  id: string;
  copies: KLibCopy[];
  /** The copy KLib would keep. */
  bestId: string;
  /** False when a title or author isn't quite the same, or isn't known: worth a look. */
  sure: boolean;
}

/** How the finder reaches the device; the app's service in the window. */
export interface KLibDuplicatesReader {
  /** Opens a file on the device; rejects when it isn't there. */
  openFile(path: string): Promise<File>;
  getBookFileSize(book: Book): Promise<number | null>;
  loadNotes(book: Book): Promise<BookNote[] | undefined>;
}

// --- The same title and author ----------------------------------------------

const STREAMED = new Set<Book['format']>(['ABS', 'OPDSAUDIO', 'BOOKORBIT']);

const ARTICLES = 'the|a|an|o|os|as|el|la|los|las|le|les|der|die|das';
const VOLUME_WORDS =
  'vol|volume|volumen|no|num|number|numero|book|livro|libro|part|parte|tome|tomo|band|teil|chapter|issue|disc|season|act';
const STARTS_WITH_VOLUME = new RegExp(`^(?:(?:${VOLUME_WORDS})\\b|[#\\d]|[ivxlc]+$)`);
const UNKNOWN_AUTHORS = new Set([
  '',
  'unknown',
  'unknown author',
  'author unknown',
  'desconhecido',
  'autor desconhecido',
  'desconocido',
  'autor desconocido',
  'n a',
]);
const NO_TITLES = new Set(['', 'unknown', 'unknown title', 'untitled', 'sem titulo', 'document']);
const NAME_FILLERS = new Set(['and', 'et', 'und', 'by', 'jr', 'sr', 'dr', 'phd']);

/** Lower case words without accents or punctuation, one space apart. */
const toWords = (text: string): string =>
  foldText(text)
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();

/**
 * Drops what stores and tools add in brackets: "[Retail]", "(Portuguese
 * Edition)", "(Discworld #1)". A bracket that tells volumes apart stays:
 * "(Vol. 2)", "(Part One)", "(Naruto 3)" after the title "Naruto".
 */
const dropAddedBrackets = (title: string): string => {
  const outside = toWords(title.replace(/[([{][^()[\]{}]*[)\]}]/g, ' '));
  if (!outside) return title;
  return title.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (bracket, inside: string) => {
    const words = foldText(inside).trim();
    if (STARTS_WITH_VOLUME.test(words)) return bracket;
    if (!/\d/.test(words)) return ' ';
    const series = toWords(words.replace(/[\d.]+/g, ' '));
    return series.startsWith(outside) || outside.startsWith(series) ? bracket : ' ';
  });
};

const titleKey = (title: string): string =>
  toWords(title.replace(new RegExp(`^(.+),\\s*(${ARTICLES})$`, 'i'), '$2 $1'))
    // "Vol. 03", "Volume 3" and "3" are the same number.
    .replace(new RegExp(`\\b(?:${VOLUME_WORDS})\\s+(?=\\d)`, 'g'), '')
    .replace(/\b0+(?=\d)/g, '');

interface BookFacts {
  book: Book;
  /** What the title says, for comparing. */
  title: string;
  /** The title before its subtitle, or '' when it has none. */
  mainTitle: string;
  /** The author's names; empty when unknown. */
  names: Set<string>;
  languages: string[];
  audio: boolean;
}

const factsOf = (book: Book): BookFacts => {
  const raw = dropAddedBrackets(formatTitle(book.title) || '');
  const title = titleKey(raw);
  // "Sapiens: A Brief History", or "Sapiens_ A Brief History" as a file name.
  const subtitleAt = raw.search(/[:_]\s|\s[-–—]\s/);
  const mainTitle = subtitleAt > 0 ? titleKey(raw.slice(0, subtitleAt)) : '';
  const author = toWords(book.author || '');
  const names = author.split(' ').filter((name) => name && !NAME_FILLERS.has(name));
  // "J. R. R. Tolkien", "J.R.R. Tolkien" and "Tolkien": initials don't count.
  const longNames = names.filter((name) => name.length > 1);
  const declared = book.metadata?.language;
  return {
    book,
    title,
    mainTitle: mainTitle === title ? '' : mainTitle,
    names: new Set(UNKNOWN_AUTHORS.has(author) ? [] : longNames.length ? longNames : names),
    languages: (Array.isArray(declared) ? declared : [declared])
      .filter(isValidLang)
      .map((lang) => getBookLangCode(getPrimaryLanguage(lang))),
    audio: isAudiobook(book),
  };
};

const isSubset = (a: Set<string>, b: Set<string>): boolean => {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const name of small) if (!large.has(name)) return false;
  return true;
};

/** Whether two books with the same title are one book, as far as they tell. */
const isSameBook = (a: BookFacts, b: BookFacts): boolean => {
  if (a.audio !== b.audio) return false;
  // "Frank Herbert", "Herbert, Frank" and "Frank Herbert & Brian Herbert".
  if (!isSubset(a.names, b.names)) return false;
  // A translation isn't a duplicate.
  if (
    a.languages.length &&
    b.languages.length &&
    !a.languages.some((lang) => b.languages.includes(lang))
  ) {
    return false;
  }
  // Volumes that all carry the series' name.
  const [seriesA, seriesB] = [a.book.metadata, b.book.metadata];
  return !(
    seriesA?.series &&
    seriesB?.series &&
    toWords(seriesA.series) === toWords(seriesB.series) &&
    seriesA.seriesIndex !== undefined &&
    seriesB.seriesIndex !== undefined &&
    Number(seriesA.seriesIndex) !== Number(seriesB.seriesIndex)
  );
};

/** How much a book tells about itself, so the vaguest are placed last. */
const factCount = (facts: BookFacts) => facts.names.size * 2 + facts.languages.length;

export interface KLibSameBooks {
  books: Book[];
  /** Every title is the same and every author is known. */
  sure: boolean;
}

/** The library's books that share a title and author, two or more at a time. */
export const groupKLibSameBooks = (library: Book[]): KLibSameBooks[] => {
  const all = library
    .filter((book) => !book.deletedAt && !STREAMED.has(book.format))
    .map(factsOf)
    .filter((facts) => !NO_TITLES.has(facts.title) || facts.names.size > 0)
    .filter((facts) => facts.title);

  // "Sapiens" is "Sapiens: A Brief History…" when that is the only longer title
  // starting with it: "Star Wars" with ten subtitles is a series.
  const titles = new Set(all.map((facts) => facts.title));
  const longer = new Map<string, Set<string>>();
  for (const { title, mainTitle } of all) {
    if (!mainTitle || !titles.has(mainTitle)) continue;
    if (!longer.has(mainTitle)) longer.set(mainTitle, new Set());
    longer.get(mainTitle)!.add(title);
  }
  const keyOf = ({ title, mainTitle }: BookFacts) =>
    longer.get(mainTitle)?.size === 1 && !/\d/.test(title.slice(mainTitle.length))
      ? mainTitle
      : title;

  const byTitle = new Map<string, BookFacts[]>();
  for (const facts of all) {
    const key = keyOf(facts);
    const list = byTitle.get(key);
    if (list) list.push(facts);
    else byTitle.set(key, [facts]);
  }

  const groups: KLibSameBooks[] = [];
  for (const sameTitle of byTitle.values()) {
    if (sameTitle.length < 2) continue;
    const found: BookFacts[][] = [];
    for (const facts of sameTitle.sort((a, b) => factCount(b) - factCount(a))) {
      // A book that would fit two different books (no author) is left alone.
      const fits = found.filter((group) => group.every((other) => isSameBook(facts, other)));
      if (fits.length === 1) fits[0]!.push(facts);
      else found.push([facts]);
    }
    for (const group of found) {
      if (group.length < 2) continue;
      groups.push({
        books: group.map((facts) => facts.book),
        sure: group.every((facts) => facts.title === group[0]!.title && facts.names.size > 0),
      });
    }
  }
  return groups;
};

// --- The files --------------------------------------------------------------

/**
 * One spelling per file, so a path is never taken for a second copy: Android's
 * storage has several names, and Windows and macOS ignore case.
 */
export const klibPathKey = (path: string, ignoreCase: boolean): string => {
  const key = path
    .replace(/\\/g, '/')
    .replace(/^\/(?:sdcard|mnt\/sdcard|storage\/self\/primary)(?=\/)/, '/storage/emulated/0');
  return ignoreCase ? key.toLowerCase() : key;
};

const closeFile = (file: File) => (file as Partial<ClosableFile>).close?.().catch(() => {});

const withFile = async <T>(
  reader: Pick<KLibDuplicatesReader, 'openFile'>,
  path: string,
  use: (file: File) => Promise<T>,
): Promise<T> => {
  const file = await reader.openFile(path);
  try {
    return await use(file);
  } finally {
    await closeFile(file);
  }
};

/** A file's size and a sample of its bytes, or null when it isn't there. */
const sampleOf = (reader: KLibDuplicatesReader, path: string) =>
  withFile(reader, path, async (file) => ({
    size: file.size,
    sample: await partialMD5(file),
  })).catch(() => null);

/** The other files a book is known by; archives and an audiobook's tracks aren't copies of it. */
const extraPathsOf = (book: Book, ignoreCase: boolean): string[] => {
  const current = klibBookLocalFile(book);
  if (!current || book.format === 'AUDIO') return [];
  const seen = new Set([klibPathKey(current, ignoreCase)]);
  return (book.altFilePaths ?? []).filter((path) => {
    const key = klibPathKey(path, ignoreCase);
    if (path.includes('://') || isKLibArchiveName(path) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const progressOf = (book: Book): number => {
  if (book.readingStatus === 'finished') return 1;
  const [page, total] = book.progress ?? [0, 0];
  return total ? page / total : 0;
};

/**
 * The copy worth keeping: the one with the reader's notes, then the one read
 * furthest, with a review or tags (Favorites is one), on this device, the file
 * KLib reads before an extra one, the format that reads best, the largest file.
 */
const bestCopy = (copies: KLibCopy[]): KLibCopy => {
  const rank = (copy: KLibCopy) => [
    copy.notes,
    progressOf(copy.book),
    Number(!!copy.book.klibReview) + (copy.book.tags?.length ?? 0),
    Number(copy.size !== null),
    Number(!copy.extra),
    Number(copy.book.format === 'EPUB'),
    copy.size ?? 0,
  ];
  return copies.reduce((best, copy) => {
    const [a, b] = [rank(copy), rank(best)];
    const at = a.findIndex((value, i) => value !== b[i]);
    return at >= 0 && a[at]! > b[at]! ? copy : best;
  });
};

/** Everything the library holds more than once, by title. */
export const findKLibDuplicates = async (
  library: Book[],
  reader: KLibDuplicatesReader,
  {
    ignoreCase = false,
    onProgress,
    signal,
    concurrency = 8,
  }: {
    ignoreCase?: boolean;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    concurrency?: number;
  } = {},
): Promise<KLibDuplicateGroup[]> => {
  const live = library.filter((book) => !book.deletedAt);
  const groups = groupKLibSameBooks(live);
  const grouped = new Set(groups.flatMap((group) => group.books));
  // A file another book reads is that book's, whoever else remembers it.
  const inUse = new Set(
    live.map(klibBookLocalFile).flatMap((path) => (path ? [klibPathKey(path, ignoreCase)] : [])),
  );
  const extraPaths = new Map<Book, string[]>();
  for (const book of live) {
    const paths = extraPathsOf(book, ignoreCase).filter(
      (path) => !inUse.has(klibPathKey(path, ignoreCase)),
    );
    if (!paths.length) continue;
    extraPaths.set(book, paths);
    if (!grouped.has(book)) groups.push({ books: [book], sure: true });
  }

  const copiesOf = async (book: Book): Promise<KLibCopy[]> => {
    const path = klibBookLocalFile(book);
    const [size, notes] = await Promise.all([
      reader.getBookFileSize(book).catch(() => null),
      reader.loadNotes(book).catch(() => undefined),
    ]);
    const own: KLibCopy = {
      id: book.hash,
      book,
      path,
      extra: false,
      identical: false,
      size,
      notes: (notes ?? []).filter(isShownNote).length,
    };
    const extras = extraPaths.get(book);
    const current = extras && path ? await sampleOf(reader, path) : null;
    if (!extras || !current) return [own];
    const copies = [own];
    for (const extraPath of extras) {
      const file = await sampleOf(reader, extraPath);
      // Moved, renamed or deleted since: not a copy any more.
      if (!file) continue;
      copies.push({
        ...own,
        id: `${book.hash}|${extraPath}`,
        path: extraPath,
        extra: true,
        identical: file.size === current.size && file.sample === current.sample,
        size: file.size,
      });
    }
    return copies;
  };

  const total = groups.reduce((sum, group) => sum + group.books.length, 0);
  let done = 0;
  const results: KLibDuplicateGroup[] = [];
  const queue = [...groups];
  const work = async () => {
    for (let group = queue.shift(); group && !signal?.aborted; group = queue.shift()) {
      const copies: KLibCopy[] = [];
      for (const book of group.books) {
        if (signal?.aborted) return;
        copies.push(...(await copiesOf(book)));
        onProgress?.(++done, total);
      }
      if (copies.length < 2) continue;
      results.push({
        id: copies[0]!.book.hash,
        copies,
        bestId: bestCopy(copies).id,
        sure: group.sure,
      });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, work));
  return results.sort((a, b) =>
    a.copies[0]!.book.title.localeCompare(b.copies[0]!.book.title, undefined, { numeric: true }),
  );
};

// --- Choosing ---------------------------------------------------------------

export type KLibDuplicateFilter = 'all' | 'identical' | 'title';

/** Whether a group belongs under a filter; one can be under both. */
export const matchesKLibFilter = (
  group: KLibDuplicateGroup,
  filter: KLibDuplicateFilter,
): boolean =>
  filter === 'all' ||
  (filter === 'identical'
    ? group.copies.some((copy) => copy.identical)
    : new Set(group.copies.map((copy) => copy.book.hash)).size > 1);

/**
 * What "Tick Extra Copies" ticks: only the identical files under that filter,
 * else all but the best copy of the groups KLib is sure of.
 */
export const extraKLibCopies = (
  groups: KLibDuplicateGroup[],
  filter: KLibDuplicateFilter,
): string[] =>
  groups
    .filter((group) => matchesKLibFilter(group, filter))
    .flatMap((group) =>
      group.copies.filter((copy) =>
        filter === 'identical' ? copy.identical : group.sure && copy.id !== group.bestId,
      ),
    )
    .map((copy) => copy.id);

export interface KLibRemovalPlan {
  /** Books that leave the library: every copy of them is ticked. */
  leaving: { book: Book; copies: KLibCopy[]; kept: KLibCopy[] }[];
  /** Books that stay, with the files of theirs that go. */
  staying: { book: Book; copies: KLibCopy[]; keep: KLibCopy }[];
}

/** What removing the ticked copies means for each book. */
export const planKLibRemoval = (
  groups: KLibDuplicateGroup[],
  ticked: ReadonlySet<string>,
): KLibRemovalPlan => {
  const plan: KLibRemovalPlan = { leaving: [], staying: [] };
  for (const group of groups) {
    const kept = group.copies.filter((copy) => !ticked.has(copy.id));
    // The window never lets every copy be ticked; removing them all would lose the book.
    if (!kept.length || kept.length === group.copies.length) continue;
    for (const book of new Set(group.copies.map((copy) => copy.book))) {
      const own = group.copies.filter((copy) => copy.book === book);
      const copies = own.filter((copy) => ticked.has(copy.id));
      if (!copies.length) continue;
      const stay = own.filter((copy) => !ticked.has(copy.id));
      if (!stay.length) plan.leaving.push({ book, copies, kept });
      else {
        // The file KLib reads, or the one that takes its place.
        const keep = stay.find((copy) => !copy.extra) ?? stay.find((c) => c.identical) ?? stay[0]!;
        plan.staying.push({ book, copies, keep });
      }
    }
  }
  return plan;
};

// --- Removing ---------------------------------------------------------------

export interface KLibRemovalTools {
  ops: KLibFsOps;
  reader: Pick<KLibDuplicatesReader, 'openFile'>;
  ignoreCase?: boolean;
  /** Gets a folder ready to change (Android: All Files Access). */
  prepareFolder?: (path: string) => Promise<boolean>;
  getLibrary: () => Book[];
  updateBooks: (books: Book[]) => Promise<void>;
  /** Takes books out of the library (their notes are kept). */
  removeBooks: (books: Book[]) => Promise<void>;
  /** Makes the library read a book from this file, as importing it does. */
  readBookFrom: (path: string) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

/** How many copies are gone, and how many could not be removed. */
export interface KLibRemovalResult {
  removed: number;
  failed: number;
}

/**
 * Deletes one file, sure that the kept ones stay. The file is first set aside
 * under another name: if a kept file vanishes with it, the two were one file
 * under two names (a linked folder), and it is put back.
 */
const deleteFileKeeping = async (ops: KLibFsOps, path: string, keep: string[]) => {
  const checkKept = async () => {
    for (const kept of keep) {
      if (!(await ops.exists(kept))) throw new Error(`The kept file is gone: ${kept}`);
    }
  };
  await checkKept();
  const aside = `${path}.klib-${Date.now()}`;
  await ops.rename(path, aside);
  try {
    await checkKept();
    await ops.remove(aside, false);
  } catch (error) {
    await ops.rename(aside, path);
    throw error;
  }
};

/** Removes the planned copies. What fails is left as it was. */
export const removeKLibCopies = async (
  plan: KLibRemovalPlan,
  deleteBookFiles: boolean,
  tools: KLibRemovalTools,
): Promise<KLibRemovalResult> => {
  const { ops, reader, ignoreCase = false, getLibrary } = tools;
  const result: KLibRemovalResult = { removed: 0, failed: 0 };
  const keyOf = (path: string) => klibPathKey(path, ignoreCase);
  const total = plan.staying.length + plan.leaving.length;
  let done = 0;

  const checkIdentical = async (a: string, b: string) => {
    const first = await withFile(reader, a, fullMD5);
    if (first !== (await withFile(reader, b, fullMD5))) throw new Error(`Not identical: ${b}`);
  };
  const ready = new Set<string>();
  const prepare = async (path: string) => {
    const folder = klibParentPath(path);
    if (ready.has(folder) || !tools.prepareFolder) return;
    if (!(await tools.prepareFolder(folder))) throw new Error(`Not allowed: ${folder}`);
    ready.add(folder);
  };
  const liveBooks = () =>
    new Map(getLibrary().flatMap((book) => (book.deletedAt ? [] : [[book.hash, book]])));

  /**
   * Another version of the book has other bytes, so to the library it is
   * another book until it is imported: that moves the notes over to it.
   */
  const takeVersion = async (book: Book, path: string): Promise<string> => {
    const { hash, readingStatus } = book;
    await tools.readBookFrom(path);
    const live = liveBooks();
    const next = [...live.values()].find((b) => b.filePath && keyOf(b.filePath) === keyOf(path));
    if (!next || live.has(hash)) throw new Error('The other version was not taken over');
    if (readingStatus === 'finished' && next.readingStatus !== 'finished') {
      // The import marked it unread; a later stamp wins over that when syncing.
      const readingStatusUpdatedAt = Math.max(Date.now(), (next.readingStatusUpdatedAt ?? 0) + 1);
      await tools.updateBooks([{ ...next, readingStatus, readingStatusUpdatedAt }]);
    }
    return next.hash;
  };

  // First the books whose own file goes are pointed at the kept one, and saved,
  // so no book is ever left without its file.
  const hashes = new Map<KLibRemovalPlan['staying'][number], string>();
  const switched: Book[] = [];
  const before = liveBooks();
  for (const item of plan.staying) {
    const { hash } = item.book;
    const path = item.keep.path!;
    try {
      const book = before.get(hash);
      if (!book?.filePath) throw new Error('The book is gone');
      await prepare(path);
      if (item.keep.extra && item.keep.identical) {
        await checkIdentical(book.filePath, path);
        const others = (book.altFilePaths ?? []).filter((alt) => keyOf(alt) !== keyOf(path));
        switched.push({ ...book, filePath: path, altFilePaths: [book.filePath, ...others] });
      }
      hashes.set(
        item,
        item.keep.extra && !item.keep.identical ? await takeVersion(book, path) : hash,
      );
    } catch (error) {
      console.warn('KLib: could not switch to the kept file', path, error);
    }
  }
  if (switched.length) await tools.updateBooks(switched);

  const live = liveBooks();
  const readers = new Map<string, string>();
  for (const book of live.values()) {
    const path = klibBookLocalFile(book);
    if (path) readers.set(keyOf(path), book.hash);
  }

  const gone = new Set<string>();
  const changed: string[] = [];
  for (const item of plan.staying) {
    const { copies, keep } = item;
    const hash = hashes.get(item);
    for (const { path, identical } of copies) {
      try {
        if (!hash || !path) throw new Error('The book is gone');
        if (readers.has(keyOf(path))) throw new Error('A book reads this file');
        await prepare(path);
        // Called identical from a sample of its bytes: make sure of all of them.
        if (identical && (!keep.extra || keep.identical)) await checkIdentical(keep.path!, path);
        await deleteFileKeeping(ops, path, [keep.path!]);
        gone.add(keyOf(path));
        result.removed++;
      } catch (error) {
        console.warn('KLib: could not delete the extra file', path, error);
        result.failed++;
      }
    }
    if (hash) changed.push(hash);
    tools.onProgress?.(++done, total);
  }

  const leaving: { book: Book; copies: number }[] = [];
  for (const { book: planned, copies, kept } of plan.leaving) {
    try {
      const book = live.get(planned.hash);
      if (!book) throw new Error('The book is gone');
      const keep = kept.flatMap((copy) => (copy.path && copy.size !== null ? [copy.path] : []));
      for (const path of deleteBookFiles ? new Set(klibBookPaths(book)) : []) {
        const reader = readers.get(keyOf(path));
        if (isKLibArchiveName(path) || (reader && reader !== book.hash)) continue;
        await prepare(path);
        if (await ops.exists(path)) await deleteFileKeeping(ops, path, keep);
        // An old name of the file; but one that was there a moment ago is out of reach.
        else if (copies.some((copy) => copy.path === path && copy.size !== null)) {
          throw new Error(`Can't reach ${path}`);
        }
      }
      leaving.push({ book, copies: copies.length });
    } catch (error) {
      console.warn('KLib: could not remove the copy', planned.title, error);
      result.failed += copies.length;
    }
    tools.onProgress?.(++done, total);
  }

  if (gone.size) {
    const latest = liveBooks();
    await tools.updateBooks(
      changed.flatMap((hash) => {
        const book = latest.get(hash);
        const rest = book?.altFilePaths?.filter((path) => !gone.has(keyOf(path)));
        return book ? [{ ...book, altFilePaths: rest?.length ? rest : undefined }] : [];
      }),
    );
  }
  if (leaving.length) {
    await tools.removeBooks(leaving.map(({ book }) => book));
    // The library page reports a book it can't remove on its own, so look at what left.
    const left = liveBooks();
    for (const { book, copies } of leaving) {
      if (left.has(book.hash)) result.failed += copies;
      else result.removed += copies;
    }
  }
  return result;
};
