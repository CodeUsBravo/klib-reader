import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';
import { settingsKeyForBackend } from '@/services/sync/cloudSyncProvider';
import { useSettingsStore } from '@/store/settingsStore';

/**
 * KLib Reader: a library sync stops when its provider is turned off.
 *
 * Before, clearing Google Drive's checkbox (or pressing Disconnect) left a
 * running sync going, and it kept the library-sync lock until it ended, so
 * turning Drive back on seemed to do nothing. Now every request the sync makes
 * first checks the provider is still on; once it is off, the request fails
 * with {@link SyncTurnedOffError}, an AUTH_FAILED error, which makes the
 * engine stop the whole pass (no new books start, nothing more is written).
 * Requests already under way finish or fail on their own.
 */

const LABELS: Record<FileSyncBackendKind, string> = {
  webdav: 'WebDAV',
  gdrive: 'Google Drive',
  s3: 'S3',
  onedrive: 'OneDrive',
  icloud: 'iCloud',
  dropbox: 'Dropbox',
};

/** The provider was turned off while its sync ran: a stop, not a failure. */
export class SyncTurnedOffError extends FileSyncError {
  constructor(kind: FileSyncBackendKind) {
    super(`Sync stopped: ${LABELS[kind] ?? kind} was turned off`, 'AUTH_FAILED');
    this.name = 'SyncTurnedOffError';
  }
}

/** Whether this provider is turned on in the live settings. */
export const isSyncTurnedOn = (kind: FileSyncBackendKind): boolean =>
  !!useSettingsStore.getState().settings?.[settingsKeyForBackend(kind)]?.enabled;

/** Throws {@link SyncTurnedOffError} when `kind` is turned off. */
export const assertSyncTurnedOn = (kind: FileSyncBackendKind): void => {
  if (!isSyncTurnedOn(kind)) throw new SyncTurnedOffError(kind);
};

/**
 * Whether an error ended a sync only because its provider was turned off,
 * which is not reported as a failure. Whatever error the stop surfaced as,
 * a provider that is off now was stopped on purpose.
 */
export const stoppedByTurningOff = (kind: FileSyncBackendKind, error: unknown): boolean =>
  error instanceof SyncTurnedOffError || !isSyncTurnedOn(kind);

/** `provider`, with every request refused once `kind` is turned off. */
export const stopWhenTurnedOff = (
  provider: FileSyncProvider,
  kind: FileSyncBackendKind,
): FileSyncProvider => {
  const guard =
    <A extends unknown[], R>(request: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      assertSyncTurnedOn(kind);
      return request(...args);
    };
  const wrapped: FileSyncProvider = {
    rootPath: provider.rootPath,
    readText: guard((path) => provider.readText(path)),
    readBinary: guard((path) => provider.readBinary(path)),
    head: guard((path) => provider.head(path)),
    list: guard((path) => provider.list(path)),
    writeText: guard((path, body, type) => provider.writeText(path, body, type)),
    writeBinary: guard((path, body, type) => provider.writeBinary(path, body, type)),
    ensureDir: guard((paths) => provider.ensureDir(paths)),
    deleteDir: guard((path) => provider.deleteDir(path)),
  };
  // Optional abilities stay optional: the engine checks whether they exist.
  if (provider.renameDir) wrapped.renameDir = guard((from, to) => provider.renameDir!(from, to));
  if (provider.trashDir) wrapped.trashDir = guard((path) => provider.trashDir!(path));
  if (provider.uploadStream) {
    wrapped.uploadStream = guard((remote, local) => provider.uploadStream!(remote, local));
  }
  if (provider.downloadStream) {
    wrapped.downloadStream = guard((remote, local, onProgress) =>
      provider.downloadStream!(remote, local, onProgress),
    );
  }
  return wrapped;
};
