/**
 * KLib Reader: a whole folder, its subfolders and their files, imported at
 * once in the web version, where the browser hands over files rather than
 * paths: picked with the folder picker or dropped on the library.
 *
 * A file keeps the path it had under the folder ("Books/Author/book.epub"):
 * the picker sets `webkitRelativePath`; a dropped folder's files are
 * registered here, since that property cannot be set.
 */

const relativePaths = new WeakMap<File, string>();

/** The path of `file` under the folder it came in ("" for a loose file). */
export const klibRelativePath = (file?: File | null): string => {
  if (!file) return '';
  return relativePaths.get(file) || file.webkitRelativePath || '';
};

export const setKLibRelativePath = (file: File, path: string): void => {
  relativePaths.set(file, path.replace(/^\/+/, ''));
};

const parentOf = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : '';
};

/**
 * The library group a file goes in when subfolders become groups: the folder
 * it is in, from the chosen folder down ("Books/Author"), as the apps do it.
 */
export const klibFolderGroupName = (file?: File | null): string => parentOf(klibRelativePath(file));

/**
 * The group of an audiobook made of `file`: an M4B is a book of its own, so
 * its folder; a folder of tracks is the book, so the folder above it.
 */
export const klibAudiobookFolderGroupName = (file?: File | null): string => {
  const folder = klibFolderGroupName(file);
  if (!file || /\.m4b$/i.test(file.name)) return folder;
  return parentOf(folder);
};

/** Cover pictures of an audiobook's folder, in the order KLib prefers them. */
export const KLIB_FOLDER_COVER_NAMES = [
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'folder.jpg',
  'folder.png',
  'front.jpg',
];

const coverRank = (file: File) => KLIB_FOLDER_COVER_NAMES.indexOf(file.name.toLowerCase());

// The cover picture of each folder picked or dropped, by its path.
const folderCovers = new Map<string, File>();

/** Remember the cover pictures among the files of a picked or dropped folder. */
export const rememberKLibFolderCovers = (files: File[]): void => {
  for (const file of files) {
    const rank = coverRank(file);
    const folder = klibFolderGroupName(file);
    if (rank < 0 || !folder) continue;
    const current = folderCovers.get(folder);
    if (!current || rank < coverRank(current)) folderCovers.set(folder, file);
  }
};

/** The cover picture of the folder `file` came in, when one came with it. */
export const klibFolderCoverFile = (file?: File | null): File | null => {
  const folder = klibFolderGroupName(file);
  return (folder && folderCovers.get(folder)) || null;
};

/** The chosen folder's own name, from any file in it. */
export const klibPickedFolderName = (files: File[]): string => {
  for (const file of files) {
    const path = klibRelativePath(file);
    const slash = path.indexOf('/');
    if (slash > 0) return path.slice(0, slash);
  }
  return '';
};

const isHiddenPath = (path: string): boolean =>
  path
    .split('/')
    .some((part) => part.startsWith('.') || part === '__MACOSX' || part === 'Thumbs.db');

export interface KLibFolderFilter {
  /** Lower-case extensions without the dot. */
  extensions: string[];
  /** Files smaller than this are left out. */
  minSizeBytes?: number;
}

/** The files of a folder to import: the chosen formats, no hidden files. */
export const filterKLibFolderFiles = (files: File[], filter: KLibFolderFilter): File[] => {
  const exts = filter.extensions.map((ext) => ext.toLowerCase());
  const minSize = Math.max(0, filter.minSizeBytes ?? 0);
  return files.filter((file) => {
    const path = klibRelativePath(file) || file.name;
    if (isHiddenPath(path)) return false;
    const dot = file.name.lastIndexOf('.');
    const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
    if (!exts.includes(ext)) return false;
    return !(minSize > 0 && file.size < minSize);
  });
};

/** The browser can open a folder picker (not iPhone and iPad Safari). */
export const canPickWebFolder = (): boolean => {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return false;
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return false;
  return 'webkitdirectory' in document.createElement('input');
};

/**
 * Open the browser's folder picker. Resolves with every file in the folder
 * and its subfolders, or null when the reader cancels.
 */
export const pickWebFolder = (): Promise<File[] | null> =>
  new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => {
      const files = input.files ? Array.from(input.files) : [];
      finish(files.length ? files : null);
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });

// The File and Directory Entries API, as dropped folders come in.
interface DroppedEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (resolve: (file: File) => void, reject: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      resolve: (entries: DroppedEntry[]) => void,
      reject: (error: unknown) => void,
    ) => void;
  };
}

const readFolder = async (entry: DroppedEntry, files: File[]): Promise<void> => {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    setKLibRelativePath(file, entry.fullPath);
    files.push(file);
    return;
  }
  if (!entry.isDirectory || !entry.createReader) return;
  const reader = entry.createReader();
  // readEntries hands the folder over in batches until it returns none.
  for (;;) {
    const batch = await new Promise<DroppedEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!batch.length) break;
    for (const child of batch) await readFolder(child, files);
  }
};

/**
 * What was dropped on the library: loose files, and the files of every
 * dropped folder with their paths under it. Null when the browser gives no
 * folder access (then `dataTransfer.files` is all there is).
 */
export const readDroppedItems = async (
  items: DataTransferItemList | undefined,
): Promise<{ files: File[]; folderFiles: File[] } | null> => {
  if (!items?.length) return null;
  const entries: DroppedEntry[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') continue;
    const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => unknown })
      .webkitGetAsEntry;
    const entry = getEntry ? (getEntry.call(item) as DroppedEntry | null) : null;
    if (!entry) return null;
    entries.push(entry);
  }
  if (!entries.some((entry) => entry.isDirectory)) return null;
  const files: File[] = [];
  const folderFiles: File[] = [];
  for (const entry of entries) {
    if (entry.isDirectory) await readFolder(entry, folderFiles);
    else await readFolder(entry, files);
  }
  // A loose file needs no path under a folder.
  for (const file of files) relativePaths.delete(file);
  return { files, folderFiles };
};
