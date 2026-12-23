import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';

const navigateToLibrary = vi.fn();
let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => searchParams,
}));
vi.mock('@/utils/nav', () => ({
  navigateToLibrary: (...args: unknown[]) => navigateToLibrary(...args),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));

const { KLibSidebar } = await import('@/app/library/components/KLibMainMenu');

let isWide = true;
const matchMedia = window.matchMedia;
window.matchMedia = (query) => ({ ...matchMedia(query), matches: isWide });

const book = (hash: string, format: Book['format'], deletedAt?: number): Book =>
  ({ hash, title: hash, author: '', format, createdAt: 1, updatedAt: 1, deletedAt }) as Book;

const folderActions = { downloadsFolder: null, findBooksInFolder: vi.fn() };
const entry = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('KLib menu: Audiobooks', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams();
    useSettingsStore.setState({ settings: { autoImportFolders: [] } as unknown as SystemSettings });
    useLibraryStore.setState({
      library: [
        book('novel', 'EPUB'),
        book('paper', 'PDF'),
        book('listen', 'AUDIO'),
        book('gone', 'AUDIO', 5),
      ],
    });
  });

  afterEach(() => {
    cleanup();
    navigateToLibrary.mockClear();
  });

  it('counts audiobooks apart from books and documents', () => {
    render(<KLibSidebar folderActions={folderActions} />);
    expect(entry('Books & Documents').textContent).toContain('2');
    expect(entry('Audiobooks').textContent).toContain('1');
  });

  it('opens the audiobook library', () => {
    render(<KLibSidebar folderActions={folderActions} />);
    fireEvent.click(entry('Audiobooks'));
    expect(navigateToLibrary).toHaveBeenCalledWith(expect.anything(), 'shelf=audiobooks');
  });

  it('marks Audiobooks as the open view', () => {
    searchParams = new URLSearchParams('shelf=audiobooks');
    render(<KLibSidebar folderActions={folderActions} />);
    expect(entry('Audiobooks').getAttribute('aria-current')).toBe('page');
    expect(entry('Books & Documents').getAttribute('aria-current')).toBeNull();
  });

  it('leaves the sidebar out on a phone', () => {
    isWide = false;
    render(<KLibSidebar folderActions={folderActions} />);
    isWide = true;
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  // The sidebar stays open beside the library on a wide screen, so what it
  // redraws on, it redraws on all the time.
  it('does not redraw for cover thumbnails and sync steps', () => {
    useLibraryStore.getState().setLibrary([book('novel', 'EPUB'), book('listen', 'AUDIO')]);
    const onRender = vi.fn();
    render(
      <Profiler id='menu' onRender={onRender}>
        <KLibSidebar folderActions={folderActions} />
      </Profiler>,
    );
    onRender.mockClear();
    act(() => useLibraryStore.getState().setBookCoverThumbnail('novel', null, 'thumb://novel'));
    act(() => useLibraryStore.getState().setSyncProgress(0.5));
    expect(onRender).not.toHaveBeenCalled();
  });
});
