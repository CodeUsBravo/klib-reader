/**
 * KLib Reader: books packed in archives, following ReadEra.
 *
 * - A ZIP, RAR or 7z archive holding books (EPUB, PDF, FB2, MOBI, TXT, DOCX…)
 *   imports the books inside it, each as a book of its own.
 * - A CBR or CB7 comic (a RAR or 7z archive of page images) imports as a CBZ,
 *   the comic format the reader opens.
 * - A ZIP that is itself a book (an EPUB, a ZIP of page images, an .fb2.zip)
 *   is left alone: the reader already opens those.
 *
 * ZIP archives are read with zip.js, which the app already uses. RAR and 7z
 * are read with libarchive.js (public/klib/libarchive), loaded only when one
 * is imported. Hooked into AppService.importBook, so every way of adding a
 * book (file picker, folder import, drag and drop, "Open with") handles them.
 */
import type { Book } from '@/types/book';
import type { BaseDir } from '@/types/system';
import { getFilename } from '@/utils/path';
import { isContentURI, isValidURL } from '@/utils/misc';
import { configureZip } from '@/utils/zip';

/** Archive types KLib adds to the formats Readest opens (zip and cbz). */
export const KLIB_ARCHIVE_EXTS = ['cbr', 'rar', 'cb7', '7z'];

/** Book formats looked for inside an archive. */
const BOOK_EXTS = [
  'epub',
  'pdf',
  'mobi',
  'azw',
  'azw3',
  'fb2',
  'fbz',
  'txt',
  'md',
  'docx',
  'doc',
  'rtf',
  'cbz',
  'cbr',
  'cb7',
  'zip',
  'rar',
  '7z',
];

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'jxl', 'avif'];

const extOf = (path: string): string => {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

const baseName = (path: string): string => path.split('/').pop() ?? path;

/** True for a file name KLib unpacks on import (an .fb2.zip is a book). */
export const isKLibArchiveName = (name: string): boolean => {
  const lower = name.toLowerCase();
  if (lower.endsWith('.fb2.zip') || lower.endsWith('.fb.zip')) return false;
  return KLIB_ARCHIVE_EXTS.includes(extOf(lower)) || lower.endsWith('.zip');
};

export interface ArchiveEntry {
  path: string;
  read: () => Promise<Blob>;
}

/** Folders, macOS resource forks and hidden files are not content. */
const isContent = (path: string): boolean => {
  const name = baseName(path);
  return (
    !!name &&
    !path.endsWith('/') &&
    !path.startsWith('__MACOSX/') &&
    !name.startsWith('.') &&
    name.toLowerCase() !== 'thumbs.db'
  );
};

const listZip = async (file: File): Promise<ArchiveEntry[]> => {
  await configureZip();
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  const entries = await reader.getEntries();
  return entries.flatMap((entry) =>
    entry.directory ? [] : [{ path: entry.filename, read: () => entry.getData(new BlobWriter()) }],
  );
};

interface LibarchiveReader {
  hasEncryptedData(): Promise<boolean | null>;
  extractFiles(): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}
interface LibarchiveModule {
  Archive: {
    init(options: { workerUrl: string }): void;
    open(file: File): Promise<LibarchiveReader>;
  };
}

let libarchive: Promise<LibarchiveModule['Archive']> | null = null;

/** libarchive.js, from the app's own files (public/klib/libarchive). */
const loadLibarchive = (): Promise<LibarchiveModule['Archive']> => {
  libarchive ??= (async () => {
    const base = `${window.location.origin}/klib/libarchive`;
    const url = `${base}/libarchive.js`;
    const mod = (await import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ url
    )) as LibarchiveModule;
    mod.Archive.init({ workerUrl: `${base}/worker-bundle.js` });
    return mod.Archive;
  })().catch((error) => {
    libarchive = null;
    throw error;
  });
  return libarchive;
};

/** The extracted files of libarchive's folder tree, with their paths. */
const flattenTree = (tree: Record<string, unknown>, prefix = ''): ArchiveEntry[] =>
  Object.entries(tree).flatMap(([name, value]) => {
    if (value instanceof Blob) return [{ path: `${prefix}${name}`, read: async () => value }];
    if (value && typeof value === 'object') {
      return flattenTree(value as Record<string, unknown>, `${prefix}${name}/`);
    }
    return [];
  });

const listWithLibarchive = async (file: File): Promise<ArchiveEntry[]> => {
  const Archive = await loadLibarchive();
  // The worker gets a copy: a file read straight from disk on Android or
  // desktop is a lazy wrapper that cannot cross into a worker.
  const copy = new File([await file.arrayBuffer()], file.name);
  const archive = await Archive.open(copy);
  try {
    if (await archive.hasEncryptedData()) {
      throw new Error('The archive is password-protected');
    }
    // One pass over the archive: a solid RAR would be decompressed again from
    // the start for every file taken out one by one.
    return flattenTree(await archive.extractFiles());
  } finally {
    await archive.close();
  }
};

/** A CBZ of the page images, stored without compression like most CBZs. */
const makeCbz = async (pages: ArchiveEntry[], name: string): Promise<File> => {
  await configureZip();
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/vnd.comicbook+zip'));
  for (const page of pages) {
    await writer.add(page.path, new BlobReader(await page.read()), { level: 0 });
  }
  const blob = await writer.close();
  return new File([blob], name, { type: 'application/vnd.comicbook+zip' });
};

const withoutExt = (name: string): string => name.replace(/\.[^.]+$/, '');

/** Every file in an archive, read with zip.js (ZIP) or libarchive (RAR, 7z). */
export const listArchive = async (file: File, name = file.name): Promise<ArchiveEntry[]> =>
  (extOf(name) === 'zip' ? listZip(file) : listWithLibarchive(file)).then((entries) =>
    entries.filter((entry) => isContent(entry.path)),
  );

/**
 * The files to import in place of an archive: its books, or a CBZ for a comic.
 * Null when the archive should be imported as it is (it is itself a book).
 */
export const unpackArchive = async (file: File, name = file.name): Promise<File[] | null> => {
  const isZip = extOf(name) === 'zip';
  const entries = await listArchive(file, name);
  const paths = entries.map((entry) => entry.path);
  // An EPUB saved as .zip.
  if (isZip && (paths.includes('META-INF/container.xml') || paths.includes('mimetype'))) {
    return null;
  }
  const pages = entries
    .filter((entry) => IMAGE_EXTS.includes(extOf(entry.path)))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  const others = entries.filter(
    (entry) =>
      !IMAGE_EXTS.includes(extOf(entry.path)) &&
      baseName(entry.path).toLowerCase() !== 'comicinfo.xml',
  );
  if (pages.length > 0 && others.length === 0) {
    // A ZIP of page images already opens as a comic.
    return isZip ? null : [await makeCbz(pages, `${withoutExt(baseName(name))}.cbz`)];
  }
  const books = entries.filter((entry) => BOOK_EXTS.includes(extOf(entry.path)));
  if (books.length === 0) {
    if (isZip) return null;
    throw new Error('No books found in the archive');
  }
  const files: File[] = [];
  for (const book of books) {
    files.push(new File([await book.read()], baseName(book.path)));
  }
  return files;
};

/** {@link unpackArchive} for whatever importBook was given: a path or a File. */
export const unpackArchiveForImport = async (
  fs: { openFile(path: string, base: BaseDir): Promise<File> },
  file: string | File,
): Promise<File[] | null> => {
  // A link is downloaded as it is (and its name may not even decode).
  if (typeof file === 'string' && isValidURL(file)) return null;
  // An Android content:// link ("Open with") often has no file name in it:
  // the name comes from the opened file.
  const isContentLink = typeof file === 'string' && isContentURI(file);
  let name = typeof file === 'string' ? (isContentLink ? '' : getFilename(file)) : file.name;
  if (!isContentLink && !isKLibArchiveName(name)) return null;
  const source = typeof file === 'string' ? await fs.openFile(file, 'None') : file;
  try {
    name ||= source.name;
    if (!isKLibArchiveName(name)) return null;
    return await unpackArchive(source, name);
  } finally {
    const closable = source as File & { close?: () => Promise<void> };
    if (typeof file === 'string' && typeof closable.close === 'function') {
      await closable.close().catch(() => undefined);
    }
  }
};

/**
 * Remember on a book taken out of an archive where the archive is, so a
 * watched folder's scan knows the archive and does not unpack it again on
 * every visit, nor bring back a book the reader deleted. `altFilePaths` is
 * never opened and never synced (see types/book.ts).
 */
export const rememberArchivePath = (book: Book, archivePath: string | undefined): void => {
  if (!archivePath || isValidURL(archivePath) || isContentURI(archivePath)) return;
  if (book.filePath === archivePath || book.altFilePaths?.includes(archivePath)) return;
  book.altFilePaths = [...(book.altFilePaths ?? []), archivePath];
};

/**
 * Import each book taken out of an archive. Returns the first one imported
 * (importBook returns one book; the others join the library the same way).
 * Throws the first failure when none could be imported.
 */
export const importArchiveBooks = async (
  files: File[],
  importOne: (file: File) => Promise<Book | null>,
): Promise<Book | null> => {
  let first: Book | null = null;
  let firstError: unknown;
  for (const file of files) {
    try {
      const book = await importOne(file);
      first ??= book;
    } catch (error) {
      console.warn('KLib: could not import a book from the archive', file.name, error);
      firstError ??= error;
    }
  }
  if (!first && firstError) throw firstError;
  return first;
};
