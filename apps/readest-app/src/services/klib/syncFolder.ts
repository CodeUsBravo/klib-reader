/**
 * KLib Reader: the folder in the reader's cloud storage that holds the synced
 * library is called "KLib Reader". Builds up to Android 7 and Desktop 3 (and
 * Readest, whose sync code this is) call it "Readest".
 *
 * The sync code keeps its own path names, so Readest's updates merge cleanly;
 * the provider it is given translates them here. On first use Google Drive
 * renames the old folder, with everything in it. A device on an older build
 * then doesn't find "Readest" and starts a new one: until every device is
 * updated, a library sync also syncs with that folder, in both directions, and
 * once no older build has written to it for two weeks it goes to the trash.
 */
import { normalizeRoot, buildLibraryPath, SYNC_BASE_DIR } from '@/services/sync/file/layout';
import { FileSyncEngine, type SyncLibraryOptions } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import { parseRemoteLibraryIndex, type RemoteLibraryIndex } from '@/services/sync/file/wire';
import { useLibraryStore } from '@/store/libraryStore';

export const KLIB_SYNC_DIR = 'KLib Reader';

const QUIET_MS = 14 * 24 * 60 * 60 * 1000;

const folderIn = (rootPath: string, name: string): string =>
  `${normalizeRoot(rootPath).replace(/\/$/, '')}/${name}`;

const swapFolder = (path: string, from: string, to: string): string =>
  path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;

/** A sync path as it is in the reader's storage. */
export const klibSyncPath = (rootPath: string, path: string): string =>
  swapFolder(path, folderIn(rootPath, SYNC_BASE_DIR), folderIn(rootPath, KLIB_SYNC_DIR));

// One rename per backend, shared by every wrapper of its provider.
const renames = new WeakMap<object, Promise<unknown>>();
const oldFolders = new WeakMap<FileSyncProvider, FileSyncProvider>();

/**
 * `provider` with the sync folder under KLib's name. `backend` is the provider
 * the wrappers of one backend share.
 */
export const withKLibSyncFolder = (
  provider: FileSyncProvider,
  backend: FileSyncProvider = provider,
): FileSyncProvider => {
  const { rootPath } = provider;
  const oldDir = folderIn(rootPath, SYNC_BASE_DIR);
  const newDir = folderIn(rootPath, KLIB_SYNC_DIR);
  const at = (path: string) => swapFolder(path, oldDir, newDir);

  /** Runs `request` once the folder has its new name, where the backend can rename. */
  const run = <T>(request: () => Promise<T>): Promise<T> => {
    if (!backend.renameDir) return request();
    let rename = renames.get(backend);
    if (!rename) {
      rename = backend.renameDir(oldDir, newDir);
      renames.set(backend, rename);
      // Offline or signed out: the next request tries again.
      rename.catch(() => renames.delete(backend));
    }
    return rename.then(request);
  };

  const wrapped: FileSyncProvider = {
    rootPath,
    readText: (path) => run(() => provider.readText(at(path))),
    readBinary: (path) => run(() => provider.readBinary(at(path))),
    head: (path) => run(() => provider.head(at(path))),
    list: async (path) => {
      const entries = await run(() => provider.list(at(path)));
      return entries.map((entry) => ({ ...entry, path: swapFolder(entry.path, newDir, oldDir) }));
    },
    writeText: (path, body, type) => run(() => provider.writeText(at(path), body, type)),
    writeBinary: (path, body, type) => run(() => provider.writeBinary(at(path), body, type)),
    ensureDir: (paths) => run(() => provider.ensureDir(paths.map(at))),
    deleteDir: (path) => run(() => provider.deleteDir(at(path))),
  };
  const { uploadStream, downloadStream } = provider;
  if (uploadStream) {
    wrapped.uploadStream = (path, local) =>
      run(() => uploadStream(at(path), local)).catch(() => false);
  }
  if (downloadStream) {
    wrapped.downloadStream = (path, local, onProgress) =>
      run(() => downloadStream(at(path), local, onProgress)).catch(() => false);
  }
  oldFolders.set(wrapped, provider);
  return wrapped;
};

/** The same backend with the "Readest" folder older builds use. */
export const oldSyncFolder = (provider: FileSyncProvider): FileSyncProvider | undefined =>
  oldFolders.get(provider);

const lastRead = new WeakMap<FileSyncProvider, { etag: string; index: RemoteLibraryIndex }>();

const readIndex = async (provider: FileSyncProvider): Promise<RemoteLibraryIndex | null> => {
  const path = buildLibraryPath(provider.rootPath);
  const head = await provider.head(path);
  if (!head) return null;
  const last = lastRead.get(provider);
  if (last && head.etag && last.etag === head.etag) return last.index;
  const index = parseRemoteLibraryIndex(await provider.readText(path));
  if (index && head.etag) lastRead.set(provider, { etag: head.etag, index });
  return index;
};

/** When an older build last wrote to the old folder, as far as this device has seen. */
interface OldFolderSeen {
  writtenAt: number;
  since: number;
}

/**
 * Syncs with the "Readest" folder a device on an older build still uses, if
 * there is one. Run before the library's own sync, which then carries on what
 * came in. Only books that folder knows are sent to it: the rest would upload
 * the whole library a second time.
 */
export const syncOldFolder = async (
  provider: FileSyncProvider,
  kind: string,
  store: ConstructorParameters<typeof FileSyncEngine>[1],
  options: SyncLibraryOptions,
  now = Date.now(),
): Promise<void> => {
  const old = oldSyncFolder(provider);
  if (!old) return;
  // Renames it first, where that is all there is to do.
  await provider.head(buildLibraryPath(provider.rootPath));
  const index = await readIndex(old);
  if (!index) return;

  const key = `klib:oldSyncFolder:${kind}`;
  let seen: OldFolderSeen | null = JSON.parse(localStorage.getItem(key) ?? 'null');
  if (!seen || (!index.klib && index.updatedAt !== seen.writtenAt)) {
    seen = { writtenAt: index.klib ? 0 : index.updatedAt, since: now };
    localStorage.setItem(key, JSON.stringify(seen));
  }
  if (now - seen.since > QUIET_MS) {
    const own = await readIndex(provider);
    const books = new Set(own?.books.map((book) => book.hash));
    const uploads = new Set(own?.uploadedHashes);
    const isCarriedOver =
      index.books.every((book) => books.has(book.hash)) &&
      (index.uploadedHashes ?? []).every((hash) => uploads.has(hash));
    if (isCarriedOver && old.trashDir) {
      await old.trashDir(folderIn(old.rootPath, SYNC_BASE_DIR));
      localStorage.removeItem(key);
    }
    return;
  }

  const known = new Set(index.books.map((book) => book.hash));
  const books = useLibraryStore.getState().library.filter((book) => known.has(book.hash));
  await new FileSyncEngine(old, store).syncLibrary(books, {
    ...options,
    syncBooks: false,
    fullSync: false,
  });
};
