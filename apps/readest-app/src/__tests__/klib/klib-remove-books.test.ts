import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import type { SystemSettings } from '@/types/settings';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { removeKLibBooks } from '@/services/klib/removeBooks';

const book = (hash: string): Book => ({
  hash,
  format: 'EPUB',
  title: `Title ${hash}`,
  author: '',
  filePath: `/s/${hash}.epub`,
  progress: [3, 10],
  uploadedAt: 5,
  downloadedAt: 5,
  createdAt: 1,
  updatedAt: 1,
});

describe('KLib: taking many books out of the library', () => {
  const saveLibraryBooks = vi.fn(async (_books: Book[]) => {});
  const deleteBook = vi.fn(async (_book: Book, _action: string) => {});
  const envConfig = {
    getAppService: async () => ({ saveLibraryBooks, deleteBook }),
  } as unknown as EnvConfigType;
  const live = () =>
    useLibraryStore
      .getState()
      .getVisibleLibrary()
      .map((b) => b.hash);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useSettingsStore.setState({ settings: {} as SystemSettings });
    useLibraryStore
      .getState()
      .setLibrary(Array.from({ length: 300 }, (_, index) => book(`h${index}`)));
  });

  it('saves the library once, with every book gone from it', async () => {
    const books = useLibraryStore.getState().library.slice(0, 250);
    expect(await removeKLibBooks(envConfig, books)).toEqual([]);

    expect(saveLibraryBooks).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(50);
    // Only the copy on this device goes: the notes stay for a book that comes back.
    expect(deleteBook).toHaveBeenCalledTimes(250);
    expect(new Set(deleteBook.mock.calls.map(([, action]) => action))).toEqual(new Set(['local']));

    const row = saveLibraryBooks.mock.calls[0]![0].find((b) => b.hash === 'h7')!;
    expect(row).toMatchObject({ uploadedAt: null, downloadedAt: null, progress: [3, 10] });
    expect(row.deletedAt).toBeGreaterThan(1);
    expect(row.updatedAt).toBeGreaterThanOrEqual(row.deletedAt!);
    expect(row.fileSyncDeletionRequestedAt).toBe(row.deletedAt);
  });

  it('keeps a book it could not delete, and says which', async () => {
    deleteBook.mockImplementation(async ({ hash }) => {
      if (hash === 'h1') throw new Error('in use');
    });
    const books = useLibraryStore.getState().library.slice(0, 3);
    expect((await removeKLibBooks(envConfig, books)).map((b) => b.hash)).toEqual(['h1']);
    expect(live()).toHaveLength(298);
    expect(live()).toContain('h1');
  });
});
