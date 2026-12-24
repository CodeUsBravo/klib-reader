import { useLibraryStore } from '@/store/libraryStore';
import {
  adoptBookLooks,
  isTextSizeLook,
  readBookLooks,
  scanBookLooks,
  shareBookLooks,
} from './bookLooks';
import { followLooks } from './followBookLooks';
import { deleteOldRecording } from './importedFiles';
import type { SyncPass } from './pass';
import { syncStampedDocument } from './stampedDocument';
import type { StampedValues } from './stampedValues';

/** KLib Reader: how each book looks, in one document of the sync folder (bookLooks.ts). */
export const BOOK_LOOKS_DOCUMENT = 'book-looks.json';

const only = (values: StampedValues, keep: (key: string) => boolean): StampedValues =>
  Object.fromEntries(Object.entries(values).filter(([key]) => keep(key)));

export const syncBookLooks = async (pass: SyncPass): Promise<void> => {
  const { appService, sameTextSize } = pass;
  const { library, libraryLoaded } = useLibraryStore.getState();
  const books = libraryLoaded ? library : await appService.loadLibraryBooks();
  await scanBookLooks(
    appService,
    books.filter((book) => !book.deletedAt).map((book) => book.hash),
  );
  const isIncluded = (key: string) => sameTextSize || !isTextSizeLook(key);
  const apply = async (newer: StampedValues) => {
    await followLooks(appService, await adoptBookLooks(appService, newer));
    for (const key of Object.keys(newer)) {
      if (key.endsWith('/audiobook')) await deleteOldRecording(appService, key.split('/')[0]!);
    }
  };
  await syncStampedDocument(pass, BOOK_LOOKS_DOCUMENT, {
    read: async () => only(await readBookLooks(appService), isIncluded),
    takes: isIncluded,
    apply,
    setTimes: async (sent) => {
      // Only values that had no time are given one, which the list doesn't have yet.
      await adoptBookLooks(appService, sent);
    },
  });
  if (!pass.sameBooks?.size) return;
  const others = [...pass.sameBooks].map(([hash, files]): [string, string[]] => [
    hash,
    files.map((file) => file.hash),
  ]);
  const shared = await shareBookLooks(appService, new Map(others), isIncluded);
  if (Object.keys(shared).length) await apply(shared);
};
