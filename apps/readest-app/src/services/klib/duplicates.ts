/**
 * KLib Reader: finds the books the library holds more than once, and removes
 * the copies the reader doesn't want (components/klib/DuplicatesDialog.tsx).
 *
 * Two kinds of duplicate:
 * - Extra files of one book. The library already folds a file it has seen into
 *   the book it belongs to and remembers its path (`book.altFilePaths`), or
 *   keeps its own copy of it (`book.klibKeptCopies`), so the extra files are
 *   known without searching the device. Only a copy KLib made of a book before
 *   it was read from a folder has to be looked for, in KLib's own folder. Each
 *   is compared with the book's file: the same bytes, or another version.
 * - Books with the same title and author: another format, or another edition.
 *
 * Books are grouped by a key in one pass, and only the files of books already
 * in a group are opened, so a library of thousands stays quick to check.
 */
import type { Book, BookNote } from '@/types/book';
import type { ClosableFile } from '@/utils/file';
import {
  formatTitle,
  getBookLangCode,
  getLocalBookFilename,
  getPrimaryLanguage,
} from '@/utils/book';
import { isValidLang } from '@/utils/lang';
import { isAudiobook } from '@/utils/audiobook';
import { fullMD5, partialMD5 } from '@/utils/md5';
import { foldText, isShownNote } from './allNotes';
import { klibBookLocalFile, klibBookPaths, klibParentPath, type KLibFsOps } from './fileManager';
import { isKLibCopySource } from './importCopies';

/** One copy of a book: a library book, or an extra file of one. */
export interface KLibCopy {
  /** The book's hash, or `hash|path` for an extra file. */
  id: string;
  book: Book;
  /**
   * The file on the device, when it is read in place, or the path inside KLib's
   * own Books folder of an extra file KLib keeps itself.
   */
  path: string | null;
  /** In KLib's own Books folder, not in one of the reader's. */
  own: boolean;
  /** An extra file, not the one the library names. */
  extra: boolean;
  /** An extra file with the same bytes as the one the library names. */
  identical: boolean;
  /** The file KLib opens: its own copy of the book comes before one in a folder. */
  opened: boolean;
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
  /** Opens a file on the device, or with `own` in KLib's Books folder; rejects when it isn't there. */
  openFile(path: string, own?: boolean): Promise<File>;
  /** Opens the file KLib reads a book from. */
  openBook(book: Book): Promise<File>;
  getBookFileSize(book: Book): Promise<number | null>;
  /**
   * The copies KLib has in its own Books folder of books it knows in one of the
   * reader's folders: made before, and left there. By the book's hash.
   */
  findOwnCopies(books: Book[]): Promise<Map<string, string>>;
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

type OpenCopyReader = Pick<KLibDuplicatesReader, 'openFile' | 'openBook'>;

/** Opens a copy: a file of the reader's, one KLib keeps, or KLib's own of the book. */
const withCopy = async <T>(
  reader: OpenCopyReader,
  { book, path, own }: Pick<KLibCopy, 'book' | 'path' | 'own'>,
  use: (file: File) => Promise<T>,
): Promise<T> => {
  const file = await (path ? reader.openFile(path, own) : reader.openBook(book));
  try {
    return await use(file);
  } finally {
    await closeFile(file);
  }
};

/** A copy's size and a sample of its bytes, or null when it isn't there. */
const sampleOf = (reader: OpenCopyReader, copy: Pick<KLibCopy, 'book' | 'path' | 'own'>) =>
  withCopy(reader, copy, async (file) => ({
    size: file.size,
    sample: await partialMD5(file),
  })).catch(() => null);

/** KLib keeps its own files in a folder per file, named after the file's hash. */
const ownKey = (hash: string) => `books:${hash}`;
const hashOfOwnPath = (path: string) => path.split('/')[0]!;

/** The folder of KLib's own copy, inside its Books folder. */
export const klibOwnFolderOf = ({ book, path }: Pick<KLibCopy, 'book' | 'path'>): string =>
  path ? hashOfOwnPath(path) : book.hash;

/** One name per file, for telling later which ones are new. */
export const klibCopyKey = (
  copy: Pick<KLibCopy, 'book' | 'path' | 'own'>,
  ignoreCase: boolean,
): string => (copy.own ? ownKey(klibOwnFolderOf(copy)) : klibPathKey(copy.path ?? '', ignoreCase));

type KLibExtraFile = { path: string; own: boolean };

/** The other files a book is known by; what it was made from and an audiobook's tracks aren't copies of it. */
const extraFilesOf = (book: Book, ignoreCase: boolean): KLibExtraFile[] => {
  if (book.format === 'AUDIO') return [];
  const seen = new Set([klibPathKey(klibBookLocalFile(book) ?? '', ignoreCase)]);
  const files: KLibExtraFile[] = [];
  for (const path of book.altFilePaths ?? []) {
    const key = klibPathKey(path, ignoreCase);
    if (path.includes('://') || isKLibCopySource(path) || seen.has(key)) continue;
    seen.add(key);
    files.push({ path, own: false });
  }
  for (const path of new Set(book.klibKeptCopies)) files.push({ path, own: true });
  return files;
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
    only,
  }: {
    ignoreCase?: boolean;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    concurrency?: number;
    /** Looks only at the books that hold one of these files (by `klibPathKey`). */
    only?: (key: string) => boolean;
  } = {},
): Promise<KLibDuplicateGroup[]> => {
  const live = library.filter((book) => !book.deletedAt);
  let groups = groupKLibSameBooks(live);
  const grouped = new Set(groups.flatMap((group) => group.books));
  const mainFileOf = (book: Book) => {
    const path = klibBookLocalFile(book);
    return { book, path, own: !path };
  };
  // A file another book reads is that book's, whoever else remembers it.
  const inUse = new Set(
    live.flatMap((book) => [klibCopyKey(mainFileOf(book), ignoreCase), ownKey(book.hash)]),
  );
  const extraFiles = new Map<Book, KLibExtraFile[]>();
  for (const book of live) {
    const files = extraFilesOf(book, ignoreCase).filter(
      (file) => !inUse.has(klibCopyKey({ book, ...file }, ignoreCase)),
    );
    if (!files.length) continue;
    extraFiles.set(book, files);
    if (!grouped.has(book)) groups.push({ books: [book], sure: true });
  }
  if (only) {
    groups = groups.filter(({ books }) =>
      books.some((book) =>
        [mainFileOf(book), ...(extraFiles.get(book) ?? [])].some((file) =>
          only(klibCopyKey({ book, ...file }, ignoreCase)),
        ),
      ),
    );
  }
  const listed = new Set(groups.flatMap((group) => group.books));
  const inFolder = live.filter(
    (book) =>
      klibBookLocalFile(book) &&
      book.format !== 'AUDIO' &&
      (!only || listed.has(book) || only(klibCopyKey(mainFileOf(book), ignoreCase))),
  );
  const ownCopies = inFolder.length
    ? await reader.findOwnCopies(inFolder)
    : new Map<string, string>();
  for (const book of inFolder) {
    const path = ownCopies.get(book.hash);
    if (!path) continue;
    extraFiles.set(book, [...(extraFiles.get(book) ?? []), { path, own: true }]);
    if (!listed.has(book)) groups.push({ books: [book], sure: true });
  }

  const copiesOf = async (book: Book): Promise<KLibCopy[]> => {
    const main = mainFileOf(book);
    const extras = extraFiles.get(book);
    const [read, notes] = await Promise.all([
      extras ? sampleOf(reader, main) : null,
      reader.loadNotes(book).catch(() => undefined),
    ]);
    const current: KLibCopy = {
      id: book.hash,
      ...main,
      extra: false,
      identical: false,
      opened: ownCopies.get(book.hash) !== getLocalBookFilename(book),
      size: read ? read.size : await reader.getBookFileSize(book).catch(() => null),
      notes: (notes ?? []).filter(isShownNote).length,
    };
    // A book that isn't on this device has no file to compare with.
    if (!extras || !read) {
      // The file in the folder is gone, and KLib opens its own copy instead.
      return [ownCopies.has(book.hash) ? { ...current, path: null, own: true } : current];
    }
    const copies = [current];
    for (const extra of extras) {
      const file = await sampleOf(reader, { book, ...extra });
      // Moved, renamed or deleted since: not a copy any more.
      if (!file) continue;
      copies.push({
        ...current,
        ...extra,
        id: `${book.hash}|${extra.path}`,
        extra: true,
        identical: file.size === read.size && file.sample === read.sample,
        opened: !current.opened && extra.path === ownCopies.get(book.hash),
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

// --- After an import --------------------------------------------------------

/** The files the library's books are known by, to tell later which ones an import added. */
export const knownKLibFiles = (library: Book[], ignoreCase: boolean): Set<string> =>
  new Set(
    library
      .filter((book) => !book.deletedAt)
      .flatMap((book) => [
        // KLib's own file of the book, when it has one.
        ownKey(book.hash),
        ...(book.klibKeptCopies ?? []).map((path) => ownKey(hashOfOwnPath(path))),
        ...[book.filePath, ...(book.altFilePaths ?? [])].flatMap((path) =>
          path ? [klibPathKey(path, ignoreCase)] : [],
        ),
      ]),
  );

/**
 * The books an import brought a second file of: the same bytes, or the same
 * title, author and format, with both files on this device. A PDF beside an EPUB
 * is often meant to be there, so those wait for the reader to look for them.
 */
export const findNewKLibCopies = async (
  library: Book[],
  before: ReadonlySet<string>,
  reader: Omit<KLibDuplicatesReader, 'loadNotes'>,
  { ignoreCase = false }: { ignoreCase?: boolean } = {},
): Promise<KLibDuplicateGroup[]> => {
  const isNew = (key: string) => !before.has(key);
  const groups = await findKLibDuplicates(
    library,
    { ...reader, loadNotes: async () => undefined },
    { ignoreCase, only: isNew },
  );
  return groups.filter(({ sure, copies }) => {
    const here = copies.filter((copy) => copy.size !== null);
    return (
      sure &&
      here.some(
        (copy) =>
          isNew(klibCopyKey(copy, ignoreCase)) &&
          here.some((other) => other !== copy && other.book.format === copy.book.format),
      )
    );
  });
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
    : group.copies.filter((copy) => !copy.identical).length > 1);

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
  reader: OpenCopyReader;
  ignoreCase?: boolean;
  /** Gets a folder ready to change (Android: All Files Access). */
  prepareFolder?: (path: string) => Promise<boolean>;
  getLibrary: () => Book[];
  updateBooks: (books: Book[]) => Promise<void>;
  /** Takes books out of the library (their notes are kept). */
  removeBooks: (books: Book[]) => Promise<void>;
  /** Makes the library read a book from this file, as importing it does (`own`: see KLibCopy). */
  readBookFrom: (path: string, own: boolean) => Promise<void>;
  /** Deletes a file from KLib's own Books folder. */
  deleteOwnFile: (path: string) => Promise<void>;
  /** Where KLib's own Books folder is on the device. */
  ownFolder?: string;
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
const deleteFileKeeping = async (ops: KLibFsOps, path: string, checkKept: () => Promise<void>) => {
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

  type CopyFile = Pick<KLibCopy, 'book' | 'path' | 'own'>;
  const checkIdentical = async (a: CopyFile, b: CopyFile) => {
    const first = await withCopy(reader, a, fullMD5);
    if (first !== (await withCopy(reader, b, fullMD5))) throw new Error(`Not identical: ${b.path}`);
  };
  const checkThere = async (files: CopyFile[]) => {
    for (const file of files) {
      const there =
        file.path && !file.own
          ? await ops.exists(file.path)
          : await withCopy(reader, file, async () => true).catch(() => false);
      if (!there) throw new Error(`The kept file is gone: ${file.path ?? file.book.title}`);
    }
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
  const takeVersion = async (book: Book, keep: KLibCopy): Promise<string> => {
    const { hash, readingStatus } = book;
    const path = keep.path!;
    // The library names a book after its file, wherever that is.
    const keptHash = keep.own ? await withCopy(reader, keep, partialMD5) : null;
    await tools.readBookFrom(path, keep.own);
    const live = liveBooks();
    const next = keptHash
      ? live.get(keptHash)
      : [...live.values()].find((b) => b.filePath && keyOf(b.filePath) === keyOf(path));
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
    const { path, own, extra, identical } = item.keep;
    // KLib's own copy of this very file: it needs no import, only that the
    // library no longer names the one in the folder.
    const isSameBook = own && !!path && hashOfOwnPath(path) === hash;
    try {
      const book = before.get(hash);
      if (!book) throw new Error('The book is gone');
      if (path && !own) await prepare(path);
      const takes = extra && !isSameBook && (own || !identical);
      if (extra && path && !takes) {
        const main = item.copies.find((copy) => !copy.extra)!;
        if (identical) await checkIdentical({ ...main, book }, item.keep);
        const others = (book.altFilePaths ?? []).filter((alt) => keyOf(alt) !== keyOf(path));
        const altFilePaths = [...(main.path ? [main.path] : []), ...others];
        switched.push({ ...book, filePath: own ? undefined : path, altFilePaths });
      }
      hashes.set(item, takes ? await takeVersion(book, item.keep) : hash);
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

  /** Where a copy in KLib's own folder is, now that the kept one is the book's file. */
  const ownPathOf = (copy: KLibCopy, keep: KLibCopy, hash: string): string => {
    const own = live.get(hash)!;
    if (!copy.extra && hash === copy.book.hash) return getLocalBookFilename(own);
    const path = copy.extra
      ? copy.path
      : own.klibKeptCopies?.find((kept) => hashOfOwnPath(kept) === copy.book.hash);
    if (!path) throw new Error("KLib's own copy is gone");
    // KLib opens its own copy first, so it goes only once the book has the kept
    // file. Another book's: a sync can have brought that one back.
    const isRead =
      hashOfOwnPath(path) === hash
        ? !keep.path || keyOf(klibBookLocalFile(own) ?? '') !== keyOf(keep.path)
        : live.has(hashOfOwnPath(path));
    if (isRead) throw new Error('A book reads this file');
    return path;
  };
  const deleteOwnCopy = async (copy: KLibCopy, keep: KLibCopy, hash: string) => {
    const path = ownPathOf(copy, keep, hash);
    // One file under two names, when the reader's folder is KLib's own.
    if (keep.path && !keep.own && keyOf(`${tools.ownFolder}/${path}`) === keyOf(keep.path)) {
      throw new Error('This is the kept file');
    }
    const file = { ...copy, path };
    await checkThere([file, keep]);
    if (copy.identical && (!keep.extra || keep.identical)) await checkIdentical(keep, file);
    await tools.deleteOwnFile(path);
    goneOwn.add(path);
  };

  const gone = new Set<string>();
  const goneOwn = new Set<string>();
  const changed: string[] = [];
  for (const item of plan.staying) {
    const { copies, keep } = item;
    const hash = hashes.get(item);
    for (const copy of copies) {
      const { path } = copy;
      try {
        if (!hash || !live.has(hash)) throw new Error('The book is gone');
        if (copy.own) await deleteOwnCopy(copy, keep, hash);
        else {
          if (!path || readers.has(keyOf(path))) throw new Error('A book reads this file');
          await prepare(path);
          // Called identical from a sample of its bytes: make sure of all of them.
          if (copy.identical && (!keep.extra || keep.identical)) await checkIdentical(keep, copy);
          await deleteFileKeeping(ops, path, () => checkThere([keep]));
          gone.add(keyOf(path));
        }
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
      const checkKept = () => checkThere(kept.filter((copy) => copy.size !== null));
      // KLib's own files of a book always leave with it.
      if (copies.some((copy) => copy.own)) await checkKept();
      for (const path of deleteBookFiles ? new Set(klibBookPaths(book)) : []) {
        const reader = readers.get(keyOf(path));
        if (isKLibCopySource(path) || (reader && reader !== book.hash)) continue;
        await prepare(path);
        if (await ops.exists(path)) await deleteFileKeeping(ops, path, checkKept);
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

  if (gone.size || goneOwn.size) {
    const latest = liveBooks();
    await tools.updateBooks(
      changed.flatMap((hash) => {
        const book = latest.get(hash);
        const rest = book?.altFilePaths?.filter((path) => !gone.has(keyOf(path)));
        const kept = book?.klibKeptCopies?.filter((path) => !goneOwn.has(path));
        return book
          ? [
              {
                ...book,
                altFilePaths: rest?.length ? rest : undefined,
                klibKeptCopies: kept?.length ? kept : undefined,
              },
            ]
          : [];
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
