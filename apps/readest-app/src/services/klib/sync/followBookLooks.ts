import type { BookConfig } from '@/types/book';
import type { AppService } from '@/types/system';
import { getSharedViewSettings } from '@/utils/sharedViewSettings';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { runWithConcurrency } from '@/utils/concurrency';
import { applyTranslationStyle, getStyles } from '@/utils/style';
import { readUsableLook, withLook } from './bookLooks';

const WRITE_CONCURRENCY = 4;

/** An open book takes over the look it was given on another device. */
const followOpenBook = async (appService: AppService, hash: string): Promise<boolean> => {
  const { getConfig, setConfig, getBookData } = useBookDataStore.getState();
  const book = getBookData(hash)?.book;
  if (!book || !getConfig(hash)) return false;
  const look = await readUsableLook(appService, hash, getConfig(hash)?.audiobook);
  const shared = getSharedViewSettings(book, useSettingsStore.getState().settings);
  // Read after the wait, and nothing is waited for from here on.
  const config = getConfig(hash);
  if (!config) return false;
  const { viewSettings, ...next } = withLook(config, look, shared);
  const { bookKeys, getView, getViewSettings, setViewSettings } = useReaderStore.getState();
  for (const key of bookKeys.filter((bookKey) => bookKey.startsWith(`${hash}-`))) {
    const own = getViewSettings(key);
    if (!own) continue;
    const { viewSettings: followed = own } = withLook({ viewSettings: own }, look, shared);
    setViewSettings(key, { ...own, ...followed });
    getView(key)?.renderer?.setStyles?.(getStyles({ ...own, ...followed }));
    applyTranslationStyle({ ...own, ...followed });
  }
  // The time of the config is that of the reading place, which didn't move.
  setConfig(hash, { ...(next as Partial<BookConfig>), viewSettings });
  return true;
};

/** Books take over the looks they were given on another device. */
export const followLooks = async (appService: AppService, hashes: Set<string>): Promise<void> => {
  const { getBookByHash } = useLibraryStore.getState();
  await runWithConcurrency([...hashes], WRITE_CONCURRENCY, async (hash) => {
    if (await followOpenBook(appService, hash)) return;
    const book = getBookByHash(hash);
    // A book that comes later finds its look in the list.
    if (!book || book.deletedAt || !(await appService.exists(`${hash}/config.json`, 'Books'))) {
      return;
    }
    // Reading the config puts the look in; written, a backup has it too.
    const { settings } = useSettingsStore.getState();
    await appService.saveBookConfig(
      book,
      await appService.loadBookConfig(book, settings),
      settings,
    );
  });
};
