import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { createImportCommits } from '@/app/library/utils/importCommits';

const book = (hash: string): Book => ({
  hash,
  format: 'EPUB',
  title: hash,
  author: '',
  createdAt: 1,
  updatedAt: 1,
});

// Showing a book rebuilds the library's lists, groups and sorting, and saving
// one writes the whole library, so a folder of thousands can't do either per book.
describe('createImportCommits', () => {
  const saved: string[][] = [];
  const saveLibraryBooks = vi.fn(async (books: Book[]) => {
    saved.push(books.map((b) => b.hash));
  });
  const envConfig = {
    getAppService: async () => ({ saveLibraryBooks }),
  } as unknown as EnvConfigType;
  let commits = 0;
  let unsubscribe: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    saved.length = 0;
    saveLibraryBooks.mockClear();
    useLibraryStore.getState().setLibrary([book('old')]);
    commits = 0;
    unsubscribe = useLibraryStore.subscribe((state, previous) => {
      if (state.library !== previous.library) commits += 1;
    });
  });
  afterEach(() => {
    unsubscribe();
    vi.useRealTimers();
  });
  const shown = () => useLibraryStore.getState().library.map((b) => b.hash);

  it('shows the first book at once and the rest in groups, not one by one', async () => {
    const run = createImportCommits(envConfig);
    run.add(book('b0'));
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual(['old', 'b0']);

    // Ten books a second for ten seconds.
    for (let i = 1; i <= 100; i += 1) {
      await vi.advanceTimersByTimeAsync(100);
      run.add(book(`b${i}`));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(shown().length).toBeGreaterThan(80);
    expect(commits).toBeLessThan(10);
  });

  it('has every book in the library and on disk once flushed', async () => {
    const run = createImportCommits(envConfig);
    for (let i = 0; i < 30; i += 1) run.add(book(`b${i}`));
    await run.flush();
    const all = ['old', ...Array.from({ length: 30 }, (_, i) => `b${i}`)];
    expect(shown()).toEqual(all);
    expect(saved.at(-1)).toEqual(all);
    expect(saveLibraryBooks.mock.calls.length).toBeLessThan(4);
  });

  it('never saves a library without the books that came in before the save', async () => {
    const run = createImportCommits(envConfig);
    for (let i = 0; i < 40; i += 1) {
      await vi.advanceTimersByTimeAsync(1000);
      run.add(book(`b${i}`));
      const before = saveLibraryBooks.mock.calls.length;
      await vi.advanceTimersByTimeAsync(0);
      // A save that started with this book holds it.
      if (saveLibraryBooks.mock.calls.length > before) expect(saved.at(-1)).toContain(`b${i}`);
    }
    // 15 seconds apart: the first book, then at 15 and 30 seconds.
    expect(saveLibraryBooks).toHaveBeenCalledTimes(3);
  });
});
