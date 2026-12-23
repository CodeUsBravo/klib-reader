import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Book, BookConfig } from '@/types/book';
import { useLibraryStore } from '@/store/libraryStore';

const loadBookConfig = vi.fn<(book: Book) => Promise<Pick<BookConfig, 'booknotes'>>>();
const appService = { loadBookConfig };
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
vi.mock('react-virtuoso', () => ({
  Virtuoso: <T,>({
    data,
    itemContent,
  }: {
    data: T[];
    itemContent: (index: number, item: T) => React.ReactNode;
  }) => data.map((item, index) => <div key={index}>{itemContent(index, item)}</div>),
}));

const { default: QuotesView } = await import('@/components/klib/QuotesView');

const book = (hash: string): Book =>
  ({
    hash,
    title: `Title ${hash}`,
    author: '',
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
  }) as Book;
const booknotes = [
  { id: 'n', type: 'annotation', cfi: 'epubcfi(/6/2!/4)', text: 'A quote', createdAt: 1 },
] as BookConfig['booknotes'];

describe('KLib Quotes page', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useLibraryStore.setState({ library: [book('one'), book('two')] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // With thousands of books, reading them all can take a minute or more.
  it('shows the books read so far while the others are being read', async () => {
    let finish = () => {};
    loadBookConfig.mockImplementation(async ({ hash }) => {
      if (hash === 'two') await new Promise<void>((resolve) => (finish = resolve));
      return { booknotes };
    });
    render(<QuotesView />);
    await act(async () => {});

    expect(screen.getByText('Reading notes from your books… 1 of 2')).toBeTruthy();
    expect(screen.getByText('Title one')).toBeTruthy();

    await act(async () => finish());
    expect(screen.getByText('From 2 books')).toBeTruthy();
    expect(screen.getByText('Title two')).toBeTruthy();
    cleanup();

    // Opened again, it keeps showing them all while it checks for new notes.
    render(<QuotesView />);
    await act(async () => {});
    expect(screen.getByText('Reading notes from your books… 1 of 2')).toBeTruthy();
    expect(screen.getByText('Title two')).toBeTruthy();
  });
});
