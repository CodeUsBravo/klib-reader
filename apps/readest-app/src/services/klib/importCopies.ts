/**
 * KLib Reader: books are read where they are, and a copy is made only when it
 * has to be, after asking (user, 2026-12-02). This module decides which files
 * need a copy and why, turns Android picker links into real paths where it
 * can, and names copies saved in the folder the reader chose for them.
 */
import { getFilename } from '@/utils/path';
import { isContentURI, isValidURL } from '@/utils/misc';
import { isKLibArchiveName } from './archives';

/**
 * Why a file the reader imports gets a copy instead of being read in place:
 * - web: the browser version cannot read a file again later, it keeps its own copy
 * - picker: Android's picker only lent the file (a link with no path)
 * - converted: Word and RTF documents become an EPUB
 * - archive: books inside ZIP, RAR and 7z archives, and CBR/CB7 comics, are unpacked
 */
export type KLibCopyReason = 'web' | 'picker' | 'converted' | 'archive';

export type KLibCopyCounts = Partial<Record<KLibCopyReason, number>>;

/** What the reader answered when asked about copies. */
export type KLibCopyAnswer = 'copy' | 'skip' | 'cancel';

const CONVERTED_RE = /\.(docx?|rtf)$/i;

/**
 * Whether a book is made from this file rather than read from it: an archive, or
 * a Word or RTF document. The book remembers it (`altFilePaths`), but it is the
 * reader's original, not a copy of the book.
 */
export const isKLibCopySource = (name: string): boolean =>
  isKLibArchiveName(name) || CONVERTED_RE.test(name);

export interface KLibImportSource {
  file?: File;
  path?: string;
  name?: string;
}

const sourceName = (source: KLibImportSource): string =>
  source.name ||
  source.file?.name ||
  (source.path && !isContentURI(source.path) ? getFilename(source.path) : '');

/**
 * The reason `source` would be copied, or null when it is read in place.
 * Links to the web (catalog downloads) are downloads, not the reader's files.
 */
export const klibCopyReason = (source: KLibImportSource, isWeb: boolean): KLibCopyReason | null => {
  if (!source.path) return isWeb && source.file ? 'web' : null;
  if (isValidURL(source.path)) return null;
  const name = sourceName(source);
  if (name && isKLibArchiveName(name)) return 'archive';
  if (name && CONVERTED_RE.test(name)) return 'converted';
  if (isContentURI(source.path)) return 'picker';
  return null;
};

export const countKLibCopyReasons = (
  sources: KLibImportSource[],
  isWeb: boolean,
): KLibCopyCounts => {
  const counts: KLibCopyCounts = {};
  for (const source of sources) {
    const reason = klibCopyReason(source, isWeb);
    if (reason) counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
};

export const totalKLibCopies = (counts: KLibCopyCounts): number =>
  Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0);

/**
 * A file picked from the phone's own storage, an SD card or the Documents
 * folder (and a Downloads link that carries its path) is a real file: with
 * All Files Access KLib reads it in place. Other links (Drive, MediaStore
 * numbers) return null and stay links.
 */
export const klibContentUriToPath = (uri: string): string | null => {
  if (!uri.startsWith('content://')) return null;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const documentAt = segments.lastIndexOf('document');
  const raw = documentAt >= 0 ? segments[documentAt + 1] : undefined;
  if (!raw) return null;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (url.host === 'com.android.externalstorage.documents') {
    const colon = id.indexOf(':');
    if (colon <= 0) return null;
    const volume = id.slice(0, colon);
    const relative = id.slice(colon + 1).replace(/^\/+/, '');
    // The volume itself is a folder, not a book.
    if (!relative) return null;
    const root =
      volume === 'primary'
        ? '/storage/emulated/0'
        : volume === 'home'
          ? '/storage/emulated/0/Documents'
          : /^[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}$/.test(volume)
            ? `/storage/${volume}`
            : null;
    return root ? `${root}/${relative}` : null;
  }
  if (url.host === 'com.android.providers.downloads.documents' && id.startsWith('raw:')) {
    const path = id.slice('raw:'.length);
    return path.startsWith('/') ? path : null;
  }
  return null;
};

const splitName = (name: string): [string, string] => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};

/** A file name safe on Android, Windows and Linux, keeping the extension. */
export const klibSafeCopyName = (name: string): string => {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .trim();
  return cleaned || 'book';
};

/**
 * Where a copy named `name` goes in the copies folder: its own name, or
 * "name (2).epub" and so on when that is taken.
 */
export const klibUniqueCopyPath = async (
  folder: string,
  name: string,
  exists: (path: string) => Promise<boolean>,
): Promise<string> => {
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  const root = folder.replace(/[\\/]+$/, '');
  const [base, ext] = splitName(klibSafeCopyName(name));
  for (let n = 1; n < 1000; n++) {
    const candidate = `${root}${sep}${n === 1 ? base : `${base} (${n})`}${ext}`;
    if (!(await exists(candidate))) return candidate;
  }
  return `${root}${sep}${base} (${Date.now()})${ext}`;
};

/** The EPUB name a converted Word or RTF document is saved under. */
export const klibConvertedCopyName = (name: string): string =>
  `${splitName(klibSafeCopyName(name))[0]}.epub`;
