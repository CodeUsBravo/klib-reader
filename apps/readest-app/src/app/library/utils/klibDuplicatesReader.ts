/** KLib Reader: how Find Duplicates reaches the books' files (services/klib/duplicates.ts). */
import { EXTS } from '@/libs/document';
import { klibPathKey, type KLibDuplicatesReader } from '@/services/klib/duplicates';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { getLocalBookFilename } from '@/utils/book';

/** From this many books on, one walk of the whole folder beats one per book. */
const WHOLE_FOLDER_FROM = 20;

export const klibDuplicatesReader = (
  appService: AppService,
): Omit<KLibDuplicatesReader, 'loadNotes'> => ({
  openFile: (path, own) => appService.openFile(path, own ? 'Books' : 'None'),
  openBook: async (book) => (await appService.loadBookContent(book)).file,
  getBookFileSize: (book) => appService.getBookFileSize(book),
  findOwnCopies: async (books) => {
    // By absolute path, for the native walk (see getOrphanedBookEntries).
    const ownFolder = await appService.resolveFilePath('', 'Books');
    const extensions = [...new Set(books.map((book) => EXTS[book.format]))];
    const list = async (folder: string) =>
      (
        await appService
          .readDirectory(folder ? `${ownFolder}/${folder}` : ownFolder, 'None', extensions)
          .catch(() => [])
      ).map(({ path }) => (folder ? `${folder}/${path}` : path).replace(/\\/g, '/'));
    const paths =
      books.length < WHOLE_FOLDER_FROM
        ? (await Promise.all(books.map((book) => list(book.hash)))).flat()
        : await list('');

    const byHash = new Map(books.map((book) => [book.hash, book]));
    const ignoreCase = appService.osPlatform !== 'linux';
    const isBookFile = (book: Book, path: string) =>
      path.toLowerCase().endsWith(`.${EXTS[book.format]}`) &&
      // The reader's folder is KLib's own: one file under two names.
      klibPathKey(`${ownFolder}/${path}`, ignoreCase) !==
        klibPathKey(book.filePath ?? '', ignoreCase);
    const found = new Map<string, string>();
    for (const path of paths) {
      const [hash, name, deeper] = path.split('/');
      const book = byHash.get(hash!);
      if (!book || !name || deeper !== undefined || !isBookFile(book, path)) continue;
      // The one KLib opens, before one from an older version under another name.
      if (!found.has(hash!) || path === getLocalBookFilename(book)) found.set(hash!, path);
    }
    return found;
  },
});
