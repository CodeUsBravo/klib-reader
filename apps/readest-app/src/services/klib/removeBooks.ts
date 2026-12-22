/**
 * KLib Reader: takes many books out of the library at once, as the Folder
 * Manager and the duplicate check do. Each book goes as with the library's own
 * Delete (its tombstone syncs, its notes stay in config.json), but the library,
 * which every save writes whole, is saved once for all of them.
 */
import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import { isReadestCloudStorageActive } from '@/services/sync/cloudSyncProvider';
import { transferManager } from '@/services/transferManager';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { markBookDeleted } from '@/utils/book';
import { runWithConcurrency } from '@/utils/concurrency';

/** Resolves once the library is saved without the books; returns the ones that failed. */
export const removeKLibBooks = async (envConfig: EnvConfigType, books: Book[]): Promise<Book[]> => {
  const appService = await envConfig.getAppService();
  const inCloud = isReadestCloudStorageActive(useSettingsStore.getState().settings);
  const removed: Book[] = [];
  const failed: Book[] = [];
  await runWithConcurrency(books, 8, async (book) => {
    try {
      const row = { ...book };
      await appService.deleteBook(row, 'local');
      markBookDeleted(row, Date.now(), false);
      if (!inCloud) row.uploadedAt = null;
      removed.push(row);
      if (inCloud && !transferManager.queueDelete(row, 1, true)) {
        throw new Error('Failed to queue cloud deletion');
      }
    } catch (error) {
      console.error('KLib: could not remove', book.title, error);
      failed.push(book);
    }
  });
  await useLibraryStore.getState().updateBooks(envConfig, removed);
  for (const { hash } of removed) useBookDataStore.getState().clearBookData(hash);
  return failed;
};
