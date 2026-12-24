import { getSharedViewSettings } from '@/utils/sharedViewSettings';
import { readUsableLook, withLook } from '@/services/klib/sync/bookLooks';
import { Book } from '@/types/book';
import { AppService, BaseDir } from '@/types/system';
import { SystemSettings } from '@/types/settings';
import { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { createCoalescedRunner } from '@/utils/concurrency';
import { getCoverFilename, getLocalBookFilename } from '@/utils/book';
import { LocalStore } from './localStore';
import { isRemoteCoverNewer, mergeBookMetadata } from './merge';

/**
 * Where this device's copy of the book actually is, or null when it holds none
 * (the engine's `no-source` verdict). In-place imports keep their bytes outside
 * `Books/<hash>/`, so `book.filePath` is a valid fallback — but only a fallback.
 * The managed copy wins, exactly as `resolveBookContentSource` puts it:
 * "book.filePath is device-local and can outlive a prior in-place/import mode".
 *
 * Preferring `filePath` blindly is what kept #5084 alive into #5265. A row
 * poisoned by a pre-#5087 client carries a PEER's absolute path; probing only
 * that path reports `no-source` for a book whose managed copy is sitting right
 * there, so the engine never confirms the file on the remote and never stamps
 * `uploadedAt` — leaving the row classified as a purely-local book, the state
 * that turns "Remove from Device Only" into a cloud-and-device delete.
 */
const resolveLocalSource = async (
  appService: AppService,
  book: Book,
): Promise<{ path: string; base: BaseDir } | null> => {
  const managed = getLocalBookFilename(book);
  if (await appService.exists(managed, 'Books')) return { path: managed, base: 'Books' };
  if (book.filePath && (await appService.exists(book.filePath, 'None'))) {
    return { path: book.filePath, base: 'None' };
  }
  return null;
};

/** The library with the discovered rows in it; the same array when none is new to it. */
const withDiscoveredRows = (library: Book[], rows: Book[]): Book[] => {
  const merged = new Map(library.map((book) => [book.hash, book]));
  let changed = false;
  for (const row of rows) {
    const existing = merged.get(row.hash);
    // A newer live remote row is a re-import/revival of this hash. Replace
    // the older tombstone with the metadata-only row; every other duplicate
    // remains an idempotent no-op.
    if (
      existing &&
      (!existing.deletedAt || row.deletedAt || (row.updatedAt ?? 0) <= (existing.deletedAt ?? 0))
    ) {
      continue;
    }
    merged.set(row.hash, row);
    changed = true;
  }
  return changed ? [...merged.values()] : library;
};

// Cloud-shelf discovery prepares covers/configs concurrently, but library
// persistence is a read-modify-write transaction. Serialize commits per app
// service so two providers or two remote books cannot save L+A / L+B over each
// other; rows that arrive during a commit share the next one. Weak keys avoid
// retaining an app instance after its environment dies.
const libraryAdders = new WeakMap<AppService, (book: Book) => Promise<void>>();
const createLibraryAdder = (appService: AppService) => {
  const incoming: Book[] = [];
  const commit = createCoalescedRunner<void>(async () => {
    const rows = incoming.splice(0);
    // Hydrate from disk if the store hasn't loaded yet. Merging against an
    // empty in-memory array would persist these books as the *entire* library
    // and clobber whatever is on disk. Mirrors useLibraryStore.updateBooks'
    // hardening; the Sync-now caller also hydrates up front, so this is
    // belt-and-suspenders for a data-loss path.
    if (!useLibraryStore.getState().libraryLoaded) {
      useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
    }
    const { library } = useLibraryStore.getState();
    const newLibrary = withDiscoveredRows(library, rows);
    if (newLibrary === library) return;
    await appService.saveLibraryBooks(newLibrary);
    // Update the store last so subscribers re-render against a library that's
    // already persisted on disk, keeping what changed in it during the write.
    const { library: current, setLibrary } = useLibraryStore.getState();
    setLibrary(withDiscoveredRows(current, rows));
  });
  return (book: Book) => {
    incoming.push(book);
    return commit();
  };
};

/**
 * The app-backed {@link LocalStore} used by every file-sync consumer (the
 * reader hook and the library "Sync now" form). Consolidating the buffered +
 * streaming book/cover loaders here is the whole reason the bridge exists:
 * the logic used to be copy-pasted across both consumers.
 */
export const createAppLocalStore = ({
  appService,
  settings,
  envConfig,
}: {
  appService: AppService;
  settings: SystemSettings;
  envConfig: EnvConfigType;
}): LocalStore => ({
  loadConfig: (book) => appService.loadBookConfig(book, settings),
  saveBookConfig: async (book, config) => {
    // KLib Reader: the config was read before the network was waited for. The
    // look the reader gave the book meanwhile stays.
    const look = await readUsableLook(appService, book.hash, config.audiobook).catch(() => ({}));
    const shared = getSharedViewSettings(book, settings);
    await appService.saveBookConfig(book, withLook(config, look, shared), settings);
  },

  loadBookFile: async (book) => {
    const source = await resolveLocalSource(appService, book);
    if (!source) return null;
    const file = await appService.openFile(source.path, source.base);
    try {
      const bytes = await file.arrayBuffer();
      return { bytes, size: bytes.byteLength };
    } finally {
      await (file as File & { close?: () => Promise<void> }).close?.();
    }
  },

  resolveLocalBookPath: async (book) => {
    const source = await resolveLocalSource(appService, book);
    if (!source) return null;
    const { path: fp, base } = source;
    const file = await appService.openFile(fp, base);
    const size = file.size;
    // Release the FD before streaming so the Tauri side can re-open the path
    // for the PUT without contending.
    const closable = file as { close?: () => Promise<void> };
    if (closable.close) await closable.close();
    const path = await appService.resolveFilePath(fp, base);
    return { path, size };
  },

  saveBookFile: async (book, bytes) => {
    await appService.writeFile(getLocalBookFilename(book), 'Books', bytes);
  },

  prepareLocalBookPath: async (book) => {
    // The Rust downloader writes the file verbatim and does NOT create parent
    // dirs — make sure the per-hash folder under Books exists first.
    try {
      if (!(await appService.exists(book.hash, 'Books'))) {
        await appService.createDir(book.hash, 'Books', true);
      }
    } catch (e) {
      console.warn('createAppLocalStore: mkdir failed', book.hash, e);
    }
    return appService.resolveFilePath(getLocalBookFilename(book), 'Books');
  },

  loadBookCover: async (book) => {
    const fp = getCoverFilename(book);
    if (!(await appService.exists(fp, 'Books'))) return null;
    const file = await appService.openFile(fp, 'Books');
    try {
      const bytes = await file.arrayBuffer();
      return { bytes, size: bytes.byteLength };
    } finally {
      await (file as File & { close?: () => Promise<void> }).close?.();
    }
  },

  saveBookCover: async (book, bytes) => {
    await appService.writeFile(getCoverFilename(book), 'Books', bytes);
  },

  addBookToLibrary: async (book) => {
    try {
      book.coverImageUrl = await appService.generateCoverImageUrl(book);
    } catch (e) {
      // Missing/broken cover shouldn't block adding the book — the bookshelf
      // renders a placeholder when coverImageUrl is empty.
      console.warn('createAppLocalStore: cover URL generation failed', book.hash, e);
      book.coverImageUrl = null;
    }
    book.syncedAt = Date.now();
    // The caller owns file availability. Library discovery deliberately adds
    // cloud-shelf rows with `downloadedAt: null`; stamping them here would turn
    // metadata-only sync back into a false claim that the EPUB/PDF is on disk.
    if (!book.metaHash) book.metaHash = book.hash;
    let addToLibrary = libraryAdders.get(appService);
    if (!addToLibrary) {
      addToLibrary = createLibraryAdder(appService);
      libraryAdders.set(appService, addToLibrary);
    }
    await addToLibrary(book);
  },

  updateBookMetadata: async (book) => {
    // The cover bytes were just refreshed via saveBookCover, so regenerate the
    // device-local blob URL the bookshelf renders.
    try {
      book.coverImageUrl = await appService.generateCoverImageUrl(book);
    } catch (e) {
      console.warn('createAppLocalStore: cover URL generation failed', book.hash, e);
    }
    book.syncedAt = Date.now();
    // Hydrate before updating: updateBook merges against the in-memory library,
    // so an unloaded store would persist an empty (or single-book) library and
    // clobber the disk. See the same guard in addBookToLibrary.
    if (!useLibraryStore.getState().libraryLoaded) {
      useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
    }
    // updateBook persists via saveLibraryBooks and refreshes the store, so the
    // new title / author / cover show up without a reload.
    await useLibraryStore.getState().updateBook(envConfig, book);
  },

  updateBookRows: async (books) => {
    if (!books.length) return;
    if (!useLibraryStore.getState().libraryLoaded) {
      useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
    }
    const getLiveRows = () =>
      new Map(useLibraryStore.getState().library.map((book) => [book.hash, book]));
    const before = getLiveRows();
    const covers = new Map<string, string | null>();
    for (const book of books) {
      const current = before.get(book.hash);
      if (!current || !isRemoteCoverNewer(current, book)) continue;
      try {
        covers.set(book.hash, await appService.generateCoverImageUrl(book));
      } catch (e) {
        console.warn('createAppLocalStore: cover URL generation failed', book.hash, e);
      }
    }
    // Read after the last wait, so that nothing saved meanwhile is undone.
    const live = getLiveRows();
    const rows = books.flatMap((book) => {
      const current = live.get(book.hash);
      if (!current || current.deletedAt) return [];
      const isCurrentNewer = (current.updatedAt ?? 0) > (book.updatedAt ?? 0);
      const row = isCurrentNewer ? mergeBookMetadata(current, book) : book;
      const coverImageUrl = covers.get(book.hash) ?? current.coverImageUrl;
      return [{ ...row, coverImageUrl, syncedAt: Date.now() }];
    });
    await useLibraryStore.getState().updateBooks(envConfig, rows);
  },

  markBooksUploaded: async (hashes, uploadedAt) => {
    if (!hashes.length) return;
    if (!useLibraryStore.getState().libraryLoaded) {
      useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
    }
    // Stamp the LIVE rows (see the LocalStore contract): a book the user read
    // while the sync was running must keep the progress it saved meanwhile.
    const wanted = new Set(hashes);
    const rows = useLibraryStore
      .getState()
      .library.filter((book) => wanted.has(book.hash) && !book.uploadedAt && !book.deletedAt)
      .map((book) => ({ ...book, uploadedAt }));
    if (!rows.length) return;
    await useLibraryStore.getState().updateBooks(envConfig, rows);
  },

  deleteBookLocally: async (book) => {
    // Remove this device's managed copy of the book file (cloudService.deleteBook
    // with 'local' only ever touches app-managed Books/<hash>/ sources; an
    // in-place / external original is left untouched). The tombstone itself is
    // set by the engine before this call — we just persist it.
    try {
      await appService.deleteBook(book, 'local');
    } catch (e) {
      console.warn('createAppLocalStore: local book delete failed', book.hash, e);
    }
    book.coverImageUrl = null;
    book.syncedAt = Date.now();
    if (!useLibraryStore.getState().libraryLoaded) {
      useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
    }
    await useLibraryStore.getState().updateBook(envConfig, book);
  },
});
