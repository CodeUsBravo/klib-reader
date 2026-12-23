import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watchForKLibCopies } from '@/app/library/utils/klibNewCopies';
import { useKLibDuplicates } from '@/store/klibDuplicatesStore';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { eventDispatcher } from '@/utils/event';

const makeBook = (hash: string, filePath: string, extra: Partial<Book> = {}): Book =>
  ({
    hash,
    title: 'Dune',
    author: 'Frank Herbert',
    format: 'EPUB',
    filePath,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...extra,
  }) as Book;

const appService = {
  osPlatform: 'windows',
  openFile: async (path: string) => new File([path], 'book.epub'),
  loadBookContent: async (book: Book) => ({ book, file: new File([book.hash], 'book.epub') }),
  getBookFileSize: async () => 10,
  resolveFilePath: async () => 'C:\\KLib\\Books',
  readDirectory: vi.fn(async () => [] as { path: string; size: number }[]),
} as unknown as AppService;
const translate = (key: string, options?: Record<string, number | string>) =>
  key.replace('{{count}}', String(options?.['count']));
const setLibrary = (books: Book[]) => useLibraryStore.getState().setLibrary(books);

describe('KLib: a second file of a book after an import', () => {
  const toast = vi.spyOn(eventDispatcher, 'dispatch');
  const first = makeBook('a', 'C:\\Books\\Dune.epub');
  const second = makeBook('b', 'D:\\Downloads\\Dune.epub');

  beforeEach(() => setLibrary([first]));
  afterEach(() => {
    useKLibDuplicates.setState({ isOpen: false, justAdded: [], waiting: [] });
    toast.mockClear();
  });

  it('opens the window on both files', async () => {
    const showNewCopies = watchForKLibCopies(appService);
    setLibrary([first, second]);
    await showNewCopies(translate, true);
    expect(useKLibDuplicates.getState()).toMatchObject({
      isOpen: true,
      justAdded: ['c:/books/dune.epub', 'd:/downloads/dune.epub'],
    });
    expect(toast).not.toHaveBeenCalled();
  });

  it('says so after a watched-folder scan, and opens on them the next time', async () => {
    const showNewCopies = watchForKLibCopies(appService);
    setLibrary([first, second]);
    await showNewCopies(translate, false);
    expect(useKLibDuplicates.getState().isOpen).toBe(false);
    expect(toast).toHaveBeenCalledWith('toast', expect.objectContaining({ type: 'warning' }));
    useKLibDuplicates.getState().open();
    expect(useKLibDuplicates.getState().justAdded).toHaveLength(2);
    expect(useKLibDuplicates.getState().waiting).toEqual([]);
  });

  it('opens on a book KLib had copied, now also read from its folder', async () => {
    const copied = makeBook('a', '', { filePath: undefined });
    setLibrary([copied]);
    vi.mocked(appService.readDirectory).mockResolvedValueOnce([{ path: 'Dune.epub', size: 10 }]);
    const showNewCopies = watchForKLibCopies(appService);
    setLibrary([first]);
    await showNewCopies(translate, true);
    expect(useKLibDuplicates.getState()).toMatchObject({
      isOpen: true,
      justAdded: ['c:/books/dune.epub', 'books:a'],
    });
  });

  it('stays out of the way when nothing came in twice', async () => {
    const showNewCopies = watchForKLibCopies(appService);
    setLibrary([first, makeBook('c', 'D:\\Downloads\\Emma.epub', { title: 'Emma' })]);
    await showNewCopies(translate, true);
    expect(useKLibDuplicates.getState().isOpen).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });
});
