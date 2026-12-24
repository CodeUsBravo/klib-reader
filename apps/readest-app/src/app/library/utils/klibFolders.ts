/**
 * KLib Reader: the library's Folders and Downloads views, following ReadEra.
 *
 * Books read in place (from a folder KLib watches, such as Downloads) are
 * grouped by the folder their file is in, as the "folder" group-by mode. A
 * watched folder's group also holds the books in its subfolders, so
 * Downloads shows a book saved to Download/Telegram too. Books copied into
 * KLib's own library have no folder and are left out of this view.
 */
import type { Book, BooksGroup } from '@/types/book';
import { groupFingerprint } from '@/utils/groupId';

/** Same separators and no trailing slash, so paths compare as text. */
export const normalizeFolder = (path: string): string =>
  path.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');

let watchedRoots: string[] = [];

/**
 * The folders KLib watches (settings.autoImportFolders). The library page
 * sets them as it renders, before the shelf groups its books.
 */
export const setKLibWatchedRoots = (roots: readonly string[] | undefined): void => {
  watchedRoots = (roots ?? []).map(normalizeFolder).filter(Boolean);
};

/** The folders a book belongs to: the one its file is in, and any watched folder above it. */
export const getBookFolders = (book: Book, roots: readonly string[] = watchedRoots): string[] => {
  const path = book.filePath;
  // Remote and streamed books (http, content, abs:// …) have no folder.
  if (!path || path.includes('://')) return [];
  const file = normalizeFolder(path);
  const slash = file.lastIndexOf('/');
  if (slash <= 0) return [];
  const parent = file.slice(0, slash);
  const folders = [parent];
  for (const root of roots) {
    if (root !== parent && parent.startsWith(root.endsWith('/') ? root : `${root}/`)) {
      folders.push(root);
    }
  }
  return folders;
};

let ownFolder = '';

/**
 * KLib's own folder on iPhone. Its address ends in "Documents", but Files and
 * Apple Devices show it under the app's name, so KLib does too.
 */
export const setKLibOwnFolder = (folder: string | null): void => {
  ownFolder = folder ? normalizeFolder(folder) : '';
};

/** A folder's name as shown: its last part ("Download"). */
export const folderDisplayName = (folder: string): string => {
  const normalized = normalizeFolder(folder);
  if (normalized && normalized === ownFolder) return 'KLib Reader';
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized;
};

/** A folder's or file's address as shown. Inside KLib's own folder it starts at that folder. */
export const folderPathLabel = (path: string): string => {
  const normalized = normalizeFolder(path);
  return ownFolder && (normalized === ownFolder || normalized.startsWith(`${ownFolder}/`))
    ? `KLib Reader${normalized.slice(ownFolder.length)}`
    : path;
};

export const klibFolderGroupId = (folder: string): string =>
  groupFingerprint(`folder:${normalizeFolder(folder)}`);

/** Library address of one folder's books. */
export const klibFolderParams = (folder: string): string =>
  `groupBy=folder&group=${klibFolderGroupId(folder)}&shelf=default`;

/** Two folders with the same name show their parent folder too. */
export const nameFolderGroups = (groups: BooksGroup[]): BooksGroup[] => {
  const counts = new Map<string, number>();
  for (const group of groups) {
    const name = folderDisplayName(group.name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return groups.map((group) => {
    const name = folderDisplayName(group.name);
    if ((counts.get(name) ?? 0) < 2) return { ...group, displayName: name };
    const parts = normalizeFolder(group.name).split('/');
    return { ...group, displayName: parts.slice(-2).join('/') };
  });
};

/** Android's shared Downloads folder. */
export const ANDROID_DOWNLOADS_FOLDER = '/storage/emulated/0/Download';

/** Android's shared storage: the phone's own files. */
export const ANDROID_STORAGE_FOLDER = '/storage/emulated/0';
