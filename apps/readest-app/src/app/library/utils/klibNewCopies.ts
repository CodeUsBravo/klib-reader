/**
 * KLib Reader: after an import that brought a second file of a book, shows both
 * files and where they are, so the reader chooses which one to delete
 * (components/klib/DuplicatesDialog.tsx). Neither is dropped quietly.
 */
import { findNewKLibCopies, klibCopyKey, knownKLibFiles } from '@/services/klib/duplicates';
import type { TranslationFunc } from '@/hooks/useTranslation';
import { useKLibDuplicates } from '@/store/klibDuplicatesStore';
import { useLibraryStore } from '@/store/libraryStore';
import type { AppService } from '@/types/system';
import { eventDispatcher } from '@/utils/event';

/**
 * Notes the files the library knows; call the result once the import is saved.
 * With `open`, the Find Duplicates window opens on what came in. Without it, as
 * after a scan of the watched folders, a message says so and the window opens on
 * them the next time.
 */
export const watchForKLibCopies = (appService: AppService) => {
  const ignoreCase = appService.osPlatform !== 'linux';
  const before = knownKLibFiles(useLibraryStore.getState().library, ignoreCase);
  return async (_: TranslationFunc, open: boolean): Promise<void> => {
    const groups = await findNewKLibCopies(
      useLibraryStore.getState().library,
      before,
      {
        openFile: (path, own) => appService.openFile(path, own ? 'Books' : 'None'),
        openBook: async (book) => (await appService.loadBookContent(book)).file,
        getBookFileSize: (book) => appService.getBookFileSize(book),
      },
      { ignoreCase },
    );
    if (!groups.length) return;
    const { addNew, open: openWindow } = useKLibDuplicates.getState();
    addNew(groups.flatMap(({ copies }) => copies.map((copy) => klibCopyKey(copy, ignoreCase))));
    if (open) {
      openWindow();
      return;
    }
    eventDispatcher.dispatch('toast', {
      type: 'warning',
      timeout: 8000,
      message: _(
        '{{count}} books now have more than one file. Open Find Duplicates to choose which one to delete.',
        { count: groups.length },
      ),
    });
  };
};
