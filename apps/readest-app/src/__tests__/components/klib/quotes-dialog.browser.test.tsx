import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { page } from 'vitest/browser';
import QuotesDialog, { setQuotesDialogVisible } from '@/components/klib/QuotesDialog';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';
import type { Book, BookNote } from '@/types/book';

const push = vi.fn();
const notesOf: Record<string, BookNote[]> = {};
const appService = {
  isAndroidApp: false,
  isMobile: false,
  loadBookConfig: vi.fn(async (book: Book) => ({ booknotes: notesOf[book.hash] ?? [] })),
};

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
await import('@/styles/globals.css');

const book = (hash: string, title: string, author: string): Book =>
  ({ hash, title, author, format: 'EPUB', createdAt: 0, updatedAt: 0 }) as Book;

let id = 0;
const note = (over: Partial<BookNote>): BookNote => ({
  id: `n${id++}`,
  type: 'annotation',
  cfi: `epubcfi(/6/${4 + 2 * id}!/4/2/1:0)`,
  note: '',
  color: 'yellow',
  style: 'highlight',
  createdAt: 1_760_000_000_000 + id,
  updatedAt: 1_760_000_000_000 + id,
  ...over,
});

beforeEach(() => {
  Object.assign(notesOf, {
    dune: [
      note({ text: 'O medo é o assassino da mente.', note: 'Litania contra o medo' }),
      note({ text: 'A especiaria deve fluir.', color: 'green' }),
      note({ type: 'bookmark', text: 'Capítulo 2', page: 41 }),
    ],
    hobbit: [
      note({
        text: 'Num buraco no chão vivia um hobbit.',
        color: 'red',
        updatedAt: 1_770_000_000_000,
      }),
    ],
    empty: [],
    trilogy: [note({ text: 'Ação rápida salvou a especiaria.', color: 'blue' })],
  });
  useSettingsStore.setState({
    settings: { globalReadSettings: {} } as unknown as SystemSettings,
  });
  useLibraryStore.setState({
    library: [
      book('dune', 'Duna', 'Frank Herbert'),
      book('hobbit', 'O Hobbit', 'J. R. R. Tolkien'),
      book('empty', 'Sem notas', 'Ninguém'),
      book('trilogy', 'Fundação', 'Isaac Asimov'),
    ],
  });
});

afterEach(() => {
  cleanup();
  push.mockClear();
});

const openQuotes = async (width: number) => {
  await page.viewport(width, 800);
  render(<QuotesDialog />);
  act(() => setQuotesDialogVisible(true));
  await screen.findByText('From 3 books');
  // The list draws its rows once it has measured itself.
  await screen.findAllByRole('button', { expanded: false });
};

describe('KLib Quotes window', () => {
  it('lists books that have notes, newest first, folded, with counts', async () => {
    await openQuotes(1280);
    const books = within(screen.getByRole('list', { name: 'Books' }));
    const rows = books.getAllByRole('button', { expanded: false });
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('O Hobbit'),
      expect.stringContaining('Fundação'),
      expect.stringContaining('Duna'),
    ]);
    expect(rows[2]!.textContent).toContain('2 quotes · 1 note · 1 bookmark');
    expect(screen.queryByText('Sem notas')).toBeNull();
    expect(screen.getByRole('button', { name: /All\s*5/ })).toBeTruthy();
  });

  it('unfolds a book and opens a quote at its place in the book', async () => {
    await openQuotes(1280);
    fireEvent.click(screen.getByRole('button', { name: /Duna/ }));
    const quote = await screen.findByText(/O medo é o assassino da mente/);
    expect(screen.getByText('Litania contra o medo')).toBeTruthy();
    fireEvent.click(quote);
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(push.mock.calls[0]![0]).toContain('cfi=');
  });

  it('searches every book, ignoring accents, and marks what it found', async () => {
    await openQuotes(390);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'especiaria' } });
    await screen.findByText('From 2 books');
    const marks = Array.from(document.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['especiaria', 'especiaria']);
    // "acao" finds the title "Fundação" and the quote "Ação rápida…" in it.
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'acao' } });
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll('mark')).map((m) => m.textContent)).toEqual([
        'ação',
        'Ação',
      ]),
    );
  });

  it('filters to bookmarks only', async () => {
    await openQuotes(390);
    fireEvent.click(screen.getByRole('button', { name: /Bookmarks\s*1/ }));
    await screen.findByText('From 1 book');
  });

  // A long-time reader has notes in a thousand books, and a search unfolds
  // every book it finds.
  it('draws only the books near the view, folded or searched', async () => {
    const COUNT = 1500;
    const library = Array.from({ length: COUNT }, (_, i) => {
      const name = String(i).padStart(4, '0');
      notesOf[`many${i}`] = [
        note({ text: `Primeira citação do livro ${name}.`, updatedAt: 1_780_000_000_000 - i }),
        note({ text: 'Outra citação.', updatedAt: 1_760_000_000_000 }),
      ];
      return book(`many${i}`, `Livro ${name}`, 'Autora');
    });
    useLibraryStore.setState({ library });
    await page.viewport(412, 800);
    render(<QuotesDialog />);
    act(() => setQuotesDialogVisible(true));
    await screen.findByText(`From ${COUNT} books`);
    const list = await screen.findByRole('list', { name: 'Books' });
    expect((await within(list).findAllByText('Livro 0000')).length).toBeGreaterThan(0);
    expect(list.querySelectorAll('li').length).toBeLessThan(80);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'citacao' } });
    await within(list).findByText(
      (_, el) => el?.textContent === '“Primeira citação do livro 0000.”',
    );
    expect(list.querySelectorAll('li').length).toBeLessThan(120);

    const scroller = list.closest('.overflow-y-auto')!;
    await waitFor(() => {
      scroller.scrollTop = scroller.scrollHeight;
      expect(within(list).getAllByText('Livro 1499').length).toBeGreaterThan(0);
    });
    expect(list.querySelectorAll('li').length).toBeLessThan(120);
  });
});
