import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { page } from 'vitest/browser';
import BookDetailView from '@/components/metadata/BookDetailView';
import { DropdownProvider } from '@/context/DropdownContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';
import type { Book } from '@/types/book';

const updateBook = vi.fn(async (_env: unknown, book: Book) => {
  const library = useLibraryStore.getState().library.map((b) => (b.hash === book.hash ? book : b));
  useLibraryStore.setState({ library });
});

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isMobile: true } }),
}));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));
await import('@/styles/globals.css');

const dune = {
  hash: 'dune',
  title: 'Duna',
  author: 'Frank Herbert',
  format: 'EPUB',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
} as Book;

const stored = () => useLibraryStore.getState().library[0]!.klibReview;

beforeEach(() => {
  useSettingsStore.setState({
    settings: {
      globalReadSettings: {},
      metadataOthersCollapsed: true,
      metadataSeriesCollapsed: true,
      metadataDescriptionCollapsed: false,
    } as unknown as SystemSettings,
  });
  useLibraryStore.setState({ library: [dune], hashIndex: new Map([['dune', 0]]), updateBook });
});

afterEach(() => {
  cleanup();
  updateBook.mockClear();
});

const show = async () => {
  await page.viewport(390, 760);
  render(
    <DropdownProvider>
      <div className='bg-base-100 p-4'>
        <BookDetailView book={dune} metadata={null} fileSize={null} />
      </div>
    </DropdownProvider>,
  );
  await screen.findByText('My Review');
};

describe('KLib book review', () => {
  it('gives stars, and clears them with a second tap on the same star', async () => {
    await show();
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    await waitFor(() => expect(stored()?.rating).toBe(4));
    expect(screen.getByRole('radio', { name: '4 stars' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    await waitFor(() => expect(stored()?.rating).toBeUndefined());
  });

  it('saves the text while typing and keeps the stars', async () => {
    await show();
    fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
    const box = screen.getByRole('textbox', { name: 'Your review' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'O medo é o assassino da mente.' } });
    await waitFor(() =>
      expect(stored()).toMatchObject({ rating: 5, text: 'O medo é o assassino da mente.' }),
    );
  });

  it('shows a review that arrives from a sync', async () => {
    await show();
    useLibraryStore.setState({
      library: [{ ...dune, klibReview: { rating: 2, text: 'Longo demais', updatedAt: 9 } }],
    });
    await screen.findByDisplayValue('Longo demais');
    expect(screen.getByRole('radio', { name: '2 stars' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });
});
