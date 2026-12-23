/**
 * KLib Reader on iPhone: keeps books in the KLib Reader folder findable.
 *
 * That folder (the app's Documents, shown in Files and in Apple Devices on a
 * PC) has an address like
 *   /var/mobile/Containers/Data/Application/<id>/Documents
 * and iOS gives the app a new <id> each time it is installed over itself. With
 * a free Apple ID that happens every week, and a phone restored from a backup
 * gets one too. The files stay, but every address KLib saved would be wrong.
 *
 * KLib remembers each <id> it has had (settings.klibContainers) and rewrites
 * saved addresses to the current one when it loads. Other apps' folders have
 * addresses of the same shape, so only KLib's own ids are ever replaced.
 */
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const CONTAINER_RE = /(\/Containers\/Data\/Application\/)([^/]+)(?=\/|$)/;

/** The <id> in an address, or null when it is not in an app's own storage. */
export const klibContainerId = (path: string): string | null =>
  CONTAINER_RE.exec(path)?.[2] ?? null;

/**
 * A folder picked in Files comes back as /private/var/mobile/…, while the app
 * knows its own folder as /var/mobile/…: one place, two addresses. Inside
 * `ownFolder`, use the app's form, so the same file is never taken for two.
 */
export const asKLibOwnPath = (path: string, ownFolder: string): string => {
  const short = path.replace(/^\/private(?=\/var\/)/, '');
  return short === ownFolder || short.startsWith(`${ownFolder}/`) ? short : path;
};

type MovePath = (path: string) => string;

const movePathTo =
  (known: ReadonlySet<string>, current: string): MovePath =>
  (path) => {
    const id = klibContainerId(path);
    return id && id !== current && known.has(id)
      ? path.replace(CONTAINER_RE, (_match, root: string) => root + current)
      : path;
  };

/**
 * Rewrites the folders saved in `settings` to the current address, and adds
 * the current <id> to the known ones. Returns whether anything changed.
 */
export const moveKLibSettings = (settings: SystemSettings, current: string): boolean => {
  const known = settings.klibContainers ?? [];
  if (known.at(-1) === current) return false;
  const move = movePathTo(new Set(known), current);
  settings.klibContainers = [...known.filter((id) => id !== current), current];
  settings.externalLibraryFolders = settings.externalLibraryFolders?.map(move);
  settings.autoImportFolders = settings.autoImportFolders?.map(move);
  settings.autoImportFlattenFolders = settings.autoImportFlattenFolders?.map(move);
  settings.klibFolderPlaces = settings.klibFolderPlaces?.map(move);
  if (settings.klibCopyFolder) settings.klibCopyFolder = move(settings.klibCopyFolder);
  if (settings.autoImportFolderFormats) {
    settings.autoImportFolderFormats = Object.fromEntries(
      Object.entries(settings.autoImportFolderFormats).map(([path, formats]) => [
        move(path),
        formats,
      ]),
    );
  }
  return true;
};

/** One saved address, rewritten to the current <id>, the last of `known`. */
export const moveKLibPath = (path: string, known: readonly string[] = []): string => {
  const current = known.at(-1);
  return current ? movePathTo(new Set(known), current)(path) : path;
};

/** Rewrites the addresses of the books' files to the current one. */
export const moveKLibBooks = (books: Book[], known: readonly string[]): void => {
  const current = known.at(-1);
  if (!current || known.length < 2) return;
  const move = movePathTo(new Set(known), current);
  for (const book of books) {
    if (book.filePath) book.filePath = move(book.filePath);
    if (book.altFilePaths) book.altFilePaths = book.altFilePaths.map(move);
  }
};
