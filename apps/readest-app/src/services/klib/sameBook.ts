import type { Book, BookConfig, BookNote } from '@/types/book';
import { getStableBookHash } from '@/services/bookService';
import type { FileSyncEngine } from '@/services/sync/file/engine';
import type { LocalStore } from '@/services/sync/file/localStore';
import {
  configChanged,
  isRemoteBookRowNewer,
  isRemoteCoverNewer,
  mergeBookConfig,
  mergeBookMetadata,
} from '@/services/sync/file/merge';
import type { RemoteBookConfig } from '@/services/sync/file/wire';
import { isFurtherRead, readFraction } from '@/services/klib/readingPlace';

/**
 * KLib Reader: one book, whichever file of it a device has.
 *
 * Readest's sync knows a book by its file: the same file is one book wherever
 * it lies on each device, but another file of the book (saved again by calibre,
 * another download) shared nothing. Here two files are the same book when an
 * import on one device would take them for that: title, author and identifiers,
 * in the same format. Each device keeps its own file, and the reading place,
 * notes, status, tags and review go from one to the other.
 */

/** Other files of a book that other devices have, by the hash of the one here. */
export type SameBooks = Map<string, Book[]>;

/** Two files count their pages apart by a little: closer than this is one place. */
const SAME_PLACE = 0.002;

/** Whether there is enough to know the book by; a file without an author can be anything. */
const isNamed = ({ metaHash, hash, title, author, metadata }: Book): boolean =>
  !!metaHash &&
  metaHash !== hash &&
  !!title &&
  !!((author && author !== 'Unknown') || metadata?.identifier || metadata?.altIdentifier);

const stableKey = (book: Book): string | undefined => {
  const hash = getStableBookHash(book);
  return hash && `${hash}:${book.format}`;
};

/** Groups books by what they are, as an import tells them (bookService.ts). */
const createBookFinder = (books: Iterable<Book>) => {
  const byMetaHash = new Map<string, Book[]>();
  const byStableHash = new Map<string, Book[]>();
  const add = (map: Map<string, Book[]>, key: string | undefined, book: Book) => {
    if (key) map.set(key, [...(map.get(key) ?? []), book]);
  };
  const metaKey = (book: Book) => `${book.metaHash}:${book.format}`;
  const insert = (book: Book) => {
    if (!isNamed(book)) return;
    add(byMetaHash, metaKey(book), book);
    add(byStableHash, stableKey(book), book);
  };
  const find = (book: Book): Book[] => {
    if (!isNamed(book)) return [];
    const found = byMetaHash.get(metaKey(book));
    if (found || !byStableHash.size) return found ?? [];
    return byStableHash.get(stableKey(book) ?? '') ?? [];
  };
  for (const book of books) insert(book);
  return { find, insert };
};

/** Which books here another device has another file of. */
export const findSameBooks = (local: Iterable<Book>, remote: Book[]): SameBooks => {
  const here = new Map<string, Book>();
  for (const book of local) if (!book.deletedAt) here.set(book.hash, book);
  const others = remote.filter((book) => !book.deletedAt && !here.has(book.hash));
  const sameBooks: SameBooks = new Map();
  if (!others.length) return sameBooks;
  const { find } = createBookFinder(here.values());
  for (const other of others) {
    for (const { hash } of find(other)) {
      sameBooks.set(hash, [...(sameBooks.get(hash) ?? []), other]);
    }
  }
  return sameBooks;
};

/** Of several files of one book in the storage, the one a device without the book gets. */
export const oneFilePerBook = (books: Book[]): Book[] => {
  const { find, insert } = createBookFinder([]);
  return [...books]
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .filter((book) => {
      if (find(book).length) return false;
      insert(book);
      return true;
    });
};

/** `other` as a row of this device's file: without what belongs to the other file. */
const asRowOf = (local: Book, other: Book): Book => {
  const edited = (other.metadataUpdatedAt ?? 0) - (local.metadataUpdatedAt ?? 0);
  const keepsGroup =
    (other.groupUpdatedAt ?? 0) === (local.groupUpdatedAt ?? 0) && !!local.groupName;
  return {
    ...other,
    // The names in the file, unless the reader changed them there later.
    ...(edited <= 0 && {
      title: local.title,
      author: local.author,
      metadata: local.metadata,
      primaryLanguage: local.primaryLanguage,
      tags: edited === 0 && other.tags?.length ? other.tags : local.tags,
      metadataUpdatedAt: local.metadataUpdatedAt,
    }),
    // The folder it was imported from there, unless the reader put it in one.
    ...(keepsGroup && { groupId: local.groupId, groupName: local.groupName }),
  };
};

const isElsewhere = (a: BookConfig['progress'], b: BookConfig['progress']): boolean =>
  Math.abs(readFraction(a) - readFraction(b)) > SAME_PLACE;

/** A place in this file's own terms can't be had from another file: it opens at the page. */
const placeIn = ({ progress, location, xpointer }: BookConfig, isOwn: boolean) => ({
  progress,
  location: isOwn ? location : undefined,
  xpointer: isOwn ? xpointer : undefined,
});

const notesOf = ({ booknotes }: BookConfig): BookConfig => ({ booknotes, updatedAt: 0 });

/**
 * Joins what was read in another file of the book into this one's config: the
 * later reading place, and every note. `ahead` says this device has something
 * that the other file's devices don't.
 */
export const mergeSameBookConfig = (
  hash: string,
  local: BookConfig,
  remote: RemoteBookConfig,
): { config: BookConfig; ahead: boolean } => {
  const booknotes = (remote.booknotes ?? []).map(
    (note): BookNote => (note.bookHash ? { ...note, bookHash: hash } : note),
  );
  const theirs = { ...remote.config, booknotes } as BookConfig;
  const theirTime = theirs.updatedAt ?? remote.updatedAt ?? 0;
  // A book that wasn't opened here yet has no place to lose.
  const ownTime = local.progress ? (local.updatedAt ?? 0) : 0;
  // The other file's downloaded read-aloud audio is in that file's folder.
  const { config } = mergeBookConfig(
    { ...local, updatedAt: ownTime },
    { ...remote, booknotes, ttsPacks: undefined },
  );
  const moved = isElsewhere(local.progress, theirs.progress);
  // Read at the same moment: the place further in, so both devices choose alike.
  const isLater =
    theirTime > ownTime ||
    (theirTime === ownTime && isFurtherRead(theirs.progress, local.progress));
  const takesPlace = moved && !!theirs.progress && isLater;
  return {
    config: {
      ...config,
      ...placeIn(takesPlace ? theirs : local, !takesPlace),
      updatedAt: Math.max(theirTime, local.updatedAt ?? 0),
    },
    ahead: (moved && !takesPlace) || configChanged({ booknotes, updatedAt: 0 }, notesOf(config)),
  };
};

const hasNews = (local: Book, other: Book): boolean =>
  isRemoteBookRowNewer(local, asRowOf(local, other)) || (!local.progress && !!other.progress);

interface Exchange {
  engine: Pick<
    FileSyncEngine,
    'readBookConfig' | 'pushBookConfig' | 'pullBookCover' | 'pushBookCover'
  >;
  store: LocalStore;
  canPush: boolean;
  deviceId: string;
}

/**
 * Brings the book up to date with its other files. Returns the row to keep, or
 * null when there is nothing new. The row is as late as the latest of them, so
 * the devices with those files see it is theirs too and send nothing back.
 */
export const takeFromSameBook = async (
  { engine, store, canPush, deviceId }: Exchange,
  local: Book,
  others: Book[],
): Promise<Book | null> => {
  const newer = others
    .filter((other) => hasNews(local, other))
    .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
  if (!newer.length) return null;

  let row = local;
  let config = (await store.loadConfig(local)) ?? ({ updatedAt: 0, booknotes: [] } as BookConfig);
  let ahead = false;
  let hasNewCover = false;
  for (const other of newer) {
    const remote = await engine.readBookConfig(other);
    if (isRemoteCoverNewer(row, other)) {
      const cover = await engine.pullBookCover(other.hash);
      if (cover) await store.saveBookCover(local, cover);
      hasNewCover ||= !!cover;
    }
    // A book that wasn't opened here has only been imported since.
    const base = row.progress ? row : { ...row, updatedAt: 0 };
    const merged = mergeBookMetadata(base, asRowOf(row, other));
    const updatedAt = Math.max(row.updatedAt ?? 0, other.updatedAt ?? 0);
    row = { ...merged, updatedAt };
    if (!remote) continue;
    const joined = mergeSameBookConfig(local.hash, config, remote);
    config = joined.config;
    ahead ||= joined.ahead;
    if (config.progress) row.progress = config.progress;
  }
  const latest = Math.max(...others.map((other) => other.updatedAt ?? 0));
  // A date of its own, for the devices that have the other files to take it.
  if (ahead && (row.updatedAt ?? 0) <= latest) row.updatedAt = latest + 1;
  await store.saveBookConfig(row, config);
  if (canPush) {
    await engine.pushBookConfig(row, config, deviceId);
    if (hasNewCover) await engine.pushBookCover(row);
  }
  return row;
};
