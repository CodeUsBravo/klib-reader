/**
 * KLib Reader: the Folder Manager's file work, following ReadEra's folders.
 * Browse the device's folders and the books in them; make, rename, copy,
 * move and delete folders and files. Books KLib reads in place keep working
 * after their file is moved or renamed: the library follows the file
 * (`remapKLibBookPaths`).
 *
 * The file system is reached through `KLibFsOps`, so the logic here can be
 * tested without the app; `tauriFsOps` is the app's (Tauri's fs plugin).
 */
import type { Book } from '@/types/book';
import { KLIB_AUDIO_EXTS, SUPPORTED_BOOK_EXTS } from '@/services/constants';

export interface KLibFsEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** Bytes, for files when known. */
  size?: number;
}

export interface KLibFsOps {
  /** The folder's own entries (not its subfolders'). */
  list(dir: string): Promise<KLibFsEntry[]>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  remove(path: string, recursive: boolean): Promise<void>;
  exists(path: string): Promise<boolean>;
}

/** The files the manager shows: what KLib can open, books and audiobooks. */
const SHOWN_EXTS = new Set([...SUPPORTED_BOOK_EXTS, ...KLIB_AUDIO_EXTS]);

const extOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

export const isKLibReadableName = (name: string): boolean => SHOWN_EXTS.has(extOf(name));
export const isKLibAudioFileName = (name: string): boolean => KLIB_AUDIO_EXTS.includes(extOf(name));

/** Same separators and no trailing slash, so paths compare as text. */
const normalize = (path: string): string => path.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');

/** The separator a path uses: Windows paths keep their backslashes. */
const separatorOf = (path: string): string =>
  path.includes('\\') && !path.includes('/') ? '\\' : '/';

export const joinKLibPath = (dir: string, name: string): string => {
  const sep = separatorOf(dir);
  return dir.endsWith('/') || dir.endsWith('\\') ? `${dir}${name}` : `${dir}${sep}${name}`;
};

export const klibBaseName = (path: string): string => {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
};

export const klibParentPath = (path: string): string => {
  const trimmed = path.replace(/[\\/]+$/, '');
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (slash < 0) return '';
  // The root keeps its slash ("/", "C:\").
  if (slash === 0) return trimmed[0]!;
  if (/^[A-Za-z]:$/.test(trimmed.slice(0, slash))) return trimmed.slice(0, slash + 1);
  return trimmed.slice(0, slash);
};

/** Is `path` the folder `folder` or inside it? */
export const isKLibPathInside = (path: string, folder: string): boolean => {
  const p = normalize(path);
  const f = normalize(folder);
  return p === f || p.startsWith(f.endsWith('/') ? f : `${f}/`);
};

/** Folders first, then files, each in natural order ("2" before "10"). */
export const sortKLibEntries = (entries: KLibFsEntry[]): KLibFsEntry[] => {
  // One collator for the sort: localeCompare with options makes one per comparison.
  const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return [...entries].sort((a, b) => Number(b.isDir) - Number(a.isDir) || compare(a.name, b.name));
};

/** What the manager shows of a folder: its folders and readable files, no hidden ones. */
export const visibleKLibEntries = (entries: KLibFsEntry[]): KLibFsEntry[] =>
  sortKLibEntries(
    entries.filter(
      (entry) => !entry.name.startsWith('.') && (entry.isDir || isKLibReadableName(entry.name)),
    ),
  );

export type KLibNameProblem = 'empty' | 'invalid' | 'tooLong';

/** Why a new file or folder name can't be used, or null when it can. */
export const klibNameProblem = (name: string): KLibNameProblem | null => {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  // Characters Windows and Android's shared storage refuse, and the folder names "." and "..".
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    return 'invalid';
  }
  if (new TextEncoder().encode(trimmed).length > 255) return 'tooLong';
  return null;
};

/** `name`, or "name (2).ext" and so on when `taken` already has it (any case). */
export const uniqueKLibName = (name: string, taken: Iterable<string>, isDir = false): string => {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const dot = isDir ? -1 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
};

export class KLibFileError extends Error {
  constructor(
    public readonly kind: 'exists' | 'intoItself' | 'sameFolder' | 'name',
    message: string,
  ) {
    super(message);
  }
}

const checkName = (name: string) => {
  if (klibNameProblem(name)) throw new KLibFileError('name', `Bad name: ${name}`);
};

export const makeKLibFolder = async (
  ops: KLibFsOps,
  parent: string,
  name: string,
): Promise<string> => {
  checkName(name);
  const path = joinKLibPath(parent, name.trim());
  if (await ops.exists(path)) throw new KLibFileError('exists', `Already there: ${path}`);
  await ops.mkdir(path);
  return path;
};

export const renameKLibEntry = async (
  ops: KLibFsOps,
  path: string,
  name: string,
): Promise<string> => {
  checkName(name);
  const target = joinKLibPath(klibParentPath(path), name.trim());
  if (target === path) return path;
  // A change of case only ("book.epub" to "Book.epub") is the same file on
  // Windows and Android: not "already there".
  const caseOnly = target.toLowerCase() === path.toLowerCase();
  if (!caseOnly && (await ops.exists(target))) {
    throw new KLibFileError('exists', `Already there: ${target}`);
  }
  await ops.rename(path, target);
  return target;
};

const copyTree = async (ops: KLibFsOps, entry: KLibFsEntry, to: string): Promise<void> => {
  if (!entry.isDir) return ops.copyFile(entry.path, to);
  await ops.mkdir(to);
  for (const child of await ops.list(entry.path)) {
    await copyTree(ops, child, joinKLibPath(to, child.name));
  }
};

/**
 * Copy a file or folder (with everything in it) into `toDir`. A copy into the
 * folder it is in gets a new name ("book (2).epub").
 */
export const copyKLibEntry = async (
  ops: KLibFsOps,
  entry: KLibFsEntry,
  toDir: string,
): Promise<string> => {
  if (entry.isDir && isKLibPathInside(toDir, entry.path)) {
    throw new KLibFileError('intoItself', `Cannot copy a folder into itself: ${entry.path}`);
  }
  const taken = (await ops.list(toDir)).map((e) => e.name);
  const name = uniqueKLibName(entry.name, taken, entry.isDir);
  const target = joinKLibPath(toDir, name);
  await copyTree(ops, entry, target);
  return target;
};

/**
 * Move a file or folder into `toDir`. Between drives (an SD card and the
 * phone, two disks) a move is a copy, then the original is deleted.
 */
export const moveKLibEntry = async (
  ops: KLibFsOps,
  entry: KLibFsEntry,
  toDir: string,
): Promise<string> => {
  if (normalize(klibParentPath(entry.path)) === normalize(toDir)) {
    throw new KLibFileError('sameFolder', `Already in ${toDir}`);
  }
  if (entry.isDir && isKLibPathInside(toDir, entry.path)) {
    throw new KLibFileError('intoItself', `Cannot move a folder into itself: ${entry.path}`);
  }
  const target = joinKLibPath(toDir, entry.name);
  if (await ops.exists(target)) throw new KLibFileError('exists', `Already there: ${target}`);
  try {
    await ops.rename(entry.path, target);
  } catch (error) {
    // Rename works only within one drive; anything else is a copy and delete.
    if (await ops.exists(target)) throw error;
    try {
      await copyTree(ops, entry, target);
    } catch (copyError) {
      // Leave no half copy behind; the original is untouched.
      await ops.remove(target, entry.isDir).catch(() => {});
      throw copyError;
    }
    await ops.remove(entry.path, entry.isDir);
  }
  return target;
};

export const deleteKLibEntry = (ops: KLibFsOps, entry: KLibFsEntry): Promise<void> =>
  ops.remove(entry.path, entry.isDir);

/** Every file path a library book reads from (one for a book, each track of an audiobook). */
export const klibBookPaths = (book: Book): string[] => {
  const paths = [book.filePath, ...(book.altFilePaths ?? [])];
  if (book.klibAudio?.inPlace) paths.push(...book.klibAudio.files.map((file) => file.path));
  return paths.filter((path): path is string => !!path && !path.includes('://'));
};

/**
 * The file on this device a library book is read from in place (the first
 * track of an audiobook), or null for a copy KLib keeps itself or a stream.
 */
export const klibBookLocalFile = (book: Book): string | null => {
  const path = book.filePath;
  return path && !path.includes('://') ? path : null;
};

/** Whether the book is one file that can be renamed, moved or copied (not an audiobook of several tracks). */
export const klibBookIsOneFile = (book: Book): boolean =>
  !!klibBookLocalFile(book) &&
  (book.format !== 'AUDIO' || (book.klibAudio?.files.length ?? 1) <= 1);

/** The library's books read from `path` or from inside it. */
export const klibBooksAt = (library: Book[], path: string): Book[] =>
  library.filter(
    (book) =>
      !book.deletedAt &&
      // An audiobook with some tracks elsewhere still loses this part.
      klibBookPaths(book).some((p) => isKLibPathInside(p, path)),
  );

/** The library book read from exactly this file, if any. */
export const klibBookForFile = (library: Book[], file: string): Book | undefined => {
  const target = normalize(file);
  return library.find(
    (book) => !book.deletedAt && klibBookPaths(book).some((p) => normalize(p) === target),
  );
};

/** Every file the library reads, to look up a whole folder's files with `isKLibFileIn`. */
export const klibLibraryFiles = (library: Book[]): Set<string> =>
  new Set(library.flatMap((book) => (book.deletedAt ? [] : klibBookPaths(book).map(normalize))));

export const isKLibFileIn = (files: Set<string>, file: string): boolean =>
  files.has(normalize(file));

const remap = (path: string, from: string, to: string): string => {
  if (!isKLibPathInside(path, from)) return path;
  const rest = normalize(path).slice(normalize(from).length);
  if (!rest) return to;
  const sep = separatorOf(to);
  return `${to}${sep === '\\' ? rest.replace(/\//g, '\\') : rest}`;
};

/**
 * The book with its file paths following a move or rename of `from` to `to`
 * (a file, or a folder holding its files); null when it has none there.
 */
export const remapKLibBookPaths = (book: Book, from: string, to: string): Book | null => {
  if (!klibBookPaths(book).some((p) => isKLibPathInside(p, from))) return null;
  const next: Book = { ...book };
  if (book.filePath) next.filePath = remap(book.filePath, from, to);
  if (book.altFilePaths) next.altFilePaths = book.altFilePaths.map((p) => remap(p, from, to));
  if (book.klibAudio) {
    next.klibAudio = {
      ...book.klibAudio,
      files: book.klibAudio.files.map((file) => ({ ...file, path: remap(file.path, from, to) })),
    };
  }
  next.updatedAt = Date.now();
  return next;
};

/** The app's file system: Tauri's fs plugin, loaded when first used. */
export const tauriFsOps = (): KLibFsOps => {
  const fs = () => import('@tauri-apps/plugin-fs');
  return {
    async list(dir) {
      const { readDir, stat } = await fs();
      const entries = await readDir(dir);
      // File sizes in one call (Rust's folder scan, this folder only), rather
      // than asking for each file: a folder can hold thousands of books.
      const sizes = new Map<string, number>();
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const files = await invoke<{ path: string; size: number }[]>('read_dir', {
          path: dir,
          recursive: false,
          extensions: ['*'],
        });
        for (const file of files) sizes.set(klibBaseName(file.path), file.size);
      } catch {
        // Sizes are a nicety; the names are enough.
      }
      return Promise.all(
        entries.map(async (entry) => {
          const path = joinKLibPath(dir, entry.name);
          let isDir = entry.isDirectory;
          // A link is shown as what it points to.
          if (entry.isSymlink) {
            const info = await stat(path).catch(() => null);
            if (info) isDir = info.isDirectory;
          }
          return { name: entry.name, path, isDir, size: isDir ? undefined : sizes.get(entry.name) };
        }),
      );
    },
    mkdir: async (path) => (await fs()).mkdir(path, { recursive: false }),
    rename: async (from, to) => (await fs()).rename(from, to),
    copyFile: async (from, to) => (await fs()).copyFile(from, to),
    remove: async (path, recursive) => (await fs()).remove(path, { recursive }),
    exists: async (path) => (await fs()).exists(path).catch(() => false),
  };
};
