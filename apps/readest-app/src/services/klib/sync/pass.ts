import type { AppService } from '@/types/system';
import type { EnvConfigType } from '@/services/environment';
import type { SyncStrategy } from '@/services/sync/file/engine';
import type {
  FileEntry,
  FileSyncError,
  FileSyncErrorCode,
  FileSyncProvider,
} from '@/services/sync/file/provider';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';
import type { SameBooks } from '@/services/klib/sameBook';
import { ancestorsOf, buildBasePath } from '@/services/sync/file/layout';

/** KLib Reader: one run of the sync of what isn't in Readest's library sync. */
export interface SyncPass {
  provider: FileSyncProvider;
  kind: FileSyncBackendKind;
  strategy: SyncStrategy;
  /** Read everything again instead of only what changed. */
  fullSync: boolean;
  /** Whether the reader has large files (books) uploaded. */
  sendBookFiles: boolean;
  /** Whether font size and margins sync too, or stay with each device. */
  sameTextSize: boolean;
  /** Other files of the books here that other devices have, from the library sync. */
  sameBooks?: SameBooks;
  appService: AppService;
  envConfig: EnvConfigType;
  /** What the sync folder holds, by name: one request for all the documents. */
  files: Map<string, FileEntry>;
}

export const canSend = (pass: Pick<SyncPass, 'strategy'>): boolean => pass.strategy !== 'receive';
export const canReceive = (pass: Pick<SyncPass, 'strategy'>): boolean => pass.strategy !== 'send';

/** What went wrong with a request, as every kind of storage reports it. */
export const errorCode = (error: unknown): FileSyncErrorCode | undefined => {
  const { code, status } = (error ?? {}) as Partial<FileSyncError>;
  return status === 404 ? 'NOT_FOUND' : code;
};

/** What a folder in the storage holds; nothing when it isn't there. */
export const listFolder = async (
  provider: FileSyncProvider,
  path: string,
): Promise<Map<string, FileEntry>> => {
  try {
    const entries = await provider.list(path);
    const files = new Map<string, FileEntry>();
    // The first of two entries with one name, which is the one a read finds.
    for (const entry of entries) if (!files.has(entry.name)) files.set(entry.name, entry);
    return files;
  } catch (error) {
    if (errorCode(error) === 'NOT_FOUND') return new Map();
    throw error;
  }
};

export const documentPath = (pass: SyncPass, name: string): string =>
  `${buildBasePath(pass.provider.rootPath)}/${name}`;

/** Which version of a file the storage holds, or null when it can't say. */
export const versionOf = (file: FileEntry | undefined): string | null => {
  if (!file) return 'none';
  return file.lastModified ? `${file.size ?? ''}|${file.lastModified}` : null;
};

const inStepKey = (pass: SyncPass, name: string) => `klib:inStep:${pass.kind}:${name}`;

/**
 * Whether a file and this device's side of it are both as the last pass left
 * them, so there is nothing to read or send.
 */
export const isInStep = (
  pass: SyncPass,
  name: string,
  local: string,
  file: FileEntry | undefined = pass.files.get(name),
): boolean => {
  if (pass.fullSync) return false;
  const version = versionOf(file);
  return version !== null && localStorage.getItem(inStepKey(pass, name)) === `${version}#${local}`;
};

/**
 * Remembers that both sides hold the same. Not to be called after a write: the
 * next pass reads the file back, so a device that wrote at the same moment and
 * lost this one's changes is put right.
 */
export const markInStep = (
  pass: SyncPass,
  name: string,
  local: string,
  file: FileEntry | undefined = pass.files.get(name),
): void => {
  const version = versionOf(file);
  if (version === null) return;
  try {
    localStorage.setItem(inStepKey(pass, name), `${version}#${local}`);
  } catch {
    // Storage full: the file is read again next time.
  }
};

/** Thrown for a file a newer version of KLib wrote, which this one leaves alone. */
export class NewerFormatError extends Error {
  constructor(name: string) {
    super(`${name} was written by a newer version of KLib Reader`);
    this.name = 'NewerFormatError';
  }
}

/** Reads a JSON document; null when it is missing or unreadable. */
export const readDocument = async <T extends { schemaVersion: number }>(
  pass: SyncPass,
  name: string,
  file: FileEntry | undefined = pass.files.get(name),
): Promise<T | null> => {
  if (!file) return null;
  const raw = await pass.provider.readText(documentPath(pass, name));
  if (!raw) return null;
  let parsed: T;
  try {
    parsed = JSON.parse(raw) as T;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (typeof parsed.schemaVersion === 'number' && parsed.schemaVersion > 1) {
    throw new NewerFormatError(name);
  }
  return parsed.schemaVersion === 1 ? parsed : null;
};

export const writeDocument = async (
  pass: SyncPass,
  name: string,
  body: Record<string, unknown>,
): Promise<void> => {
  const path = documentPath(pass, name);
  await pass.provider.ensureDir(ancestorsOf(path));
  await pass.provider.writeText(path, JSON.stringify({ schemaVersion: 1, ...body }));
};
