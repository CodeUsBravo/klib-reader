import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book, BooksGroup } from '@/types/book';
import { LibraryGroupByType, type SystemSettings } from '@/types/settings';
import { createBookGroups, resolveCurrentShelfBooks } from '@/app/library/utils/libraryUtils';
import {
  getBookFolders,
  klibFolderGroupId,
  klibFolderParams,
  setKLibWatchedRoots,
} from '@/app/library/utils/klibFolders';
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

// The sidebar is for wide screens.
const matchMedia = window.matchMedia;
window.matchMedia = (query) => ({ ...matchMedia(query), matches: true });

const DOWNLOADS = '/storage/emulated/0/Download';

const book = (hash: string, filePath?: string): Book =>
  ({
    hash,
    title: hash,
    author: '',
    format: 'EPUB',
    filePath,
    createdAt: 1,
    updatedAt: 1,
  }) as Book;

const library = [
  book('duna', `${DOWNLOADS}/Duna.epub`),
  book('telegram', `${DOWNLOADS}/Telegram/Conto.epub`),
  book('livros', '/storage/emulated/0/Livros/Saga.epub'),
  book('windows', 'C:\\Users\\Ana\\Livros\\Poemas.pdf'),
  book('copied'),
  book('abs', 'abs://server/item'),
];

describe('KLib folders', () => {
  it('puts a book in its folder, and in any watched folder above it', () => {
    expect(getBookFolders(library[0]!, [DOWNLOADS])).toEqual([DOWNLOADS]);
    expect(getBookFolders(library[1]!, [DOWNLOADS])).toEqual([`${DOWNLOADS}/Telegram`, DOWNLOADS]);
    expect(getBookFolders(library[3]!, [])).toEqual(['C:/Users/Ana/Livros']);
    expect(getBookFolders(library[4]!, [DOWNLOADS])).toEqual([]);
    expect(getBookFolders(library[5]!, [DOWNLOADS])).toEqual([]);
  });

  it('groups the library by folder, leaving out books copied into KLib', () => {
    setKLibWatchedRoots([`${DOWNLOADS}/`]);
    const groups = createBookGroups(library, LibraryGroupByType.Folder) as BooksGroup[];
    const byName = Object.fromEntries(
      groups.map((group) => [group.displayName, group.books.map((b) => b.hash).sort()]),
    );
    expect(byName).toEqual({
      Download: ['duna', 'telegram'],
      Telegram: ['telegram'],
      // Two folders called "Livros" show their parent folder too.
      '0/Livros': ['livros'],
      'Ana/Livros': ['windows'],
    });
    expect(groups.every((group) => !group.localized)).toBe(true);
  });

  it("opens one folder's books from its address", () => {
    setKLibWatchedRoots([DOWNLOADS]);
    expect(klibFolderParams(DOWNLOADS)).toBe(
      `groupBy=folder&group=${klibFolderGroupId(DOWNLOADS)}&shelf=default`,
    );
    const shelf = resolveCurrentShelfBooks(
      library,
      LibraryGroupByType.Folder,
      klibFolderGroupId(`${DOWNLOADS}/`),
    );
    expect(shelf.map((b) => b.hash).sort()).toEqual(['duna', 'telegram']);
  });
});

describe('KLib menu: Downloads and Folders', () => {
  const findBooksInFolder = vi.fn();

  beforeEach(() => {
    searchParams = new URLSearchParams();
    useLibraryStore.setState({ library });
  });

  afterEach(() => {
    cleanup();
    navigateToLibrary.mockClear();
    findBooksInFolder.mockClear();
  });

  const watch = (folders: string[]) =>
    useSettingsStore.setState({
      settings: { autoImportFolders: folders } as unknown as SystemSettings,
    });

  const entry = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

  it('offers to find books in Downloads the first time', () => {
    watch([]);
    render(<KLibSidebar folderActions={{ downloadsFolder: DOWNLOADS, findBooksInFolder }} />);
    fireEvent.click(entry('Downloads'));
    expect(findBooksInFolder).toHaveBeenCalledWith(DOWNLOADS);
    expect(navigateToLibrary).not.toHaveBeenCalled();
  });

  it('shows the books in Downloads once it is watched, with their count', () => {
    watch([DOWNLOADS]);
    render(<KLibSidebar folderActions={{ downloadsFolder: DOWNLOADS, findBooksInFolder }} />);
    expect(entry('Downloads').textContent).toContain('2');
    fireEvent.click(entry('Downloads'));
    expect(navigateToLibrary).toHaveBeenCalledWith(expect.anything(), klibFolderParams(DOWNLOADS));
  });

  it('lists the folders, or asks for one when there are none', () => {
    watch([DOWNLOADS]);
    render(<KLibSidebar folderActions={{ downloadsFolder: DOWNLOADS, findBooksInFolder }} />);
    expect(entry('Folders').textContent).toContain('4');
    fireEvent.click(entry('Folders'));
    expect(navigateToLibrary).toHaveBeenCalledWith(expect.anything(), 'groupBy=folder');
    cleanup();

    useLibraryStore.setState({ library: [book('copied')] });
    render(<KLibSidebar folderActions={{ downloadsFolder: DOWNLOADS, findBooksInFolder }} />);
    fireEvent.click(entry('Folders'));
    expect(findBooksInFolder).toHaveBeenCalledWith();
  });

  it('marks Downloads as the open view', () => {
    watch([DOWNLOADS]);
    searchParams = new URLSearchParams(klibFolderParams(DOWNLOADS));
    render(<KLibSidebar folderActions={{ downloadsFolder: DOWNLOADS, findBooksInFolder }} />);
    expect(entry('Downloads').getAttribute('aria-current')).toBe('page');
  });

  it('greys both out in the web version, which cannot read folders', () => {
    watch([]);
    render(<KLibSidebar folderActions={{ downloadsFolder: null, findBooksInFolder }} />);
    expect((entry('Downloads') as HTMLButtonElement).disabled).toBe(true);
    expect((entry('Folders') as HTMLButtonElement).disabled).toBe(true);
    expect(entry('Folders').textContent).toContain('App only');
  });
});
