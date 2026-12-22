import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import {
  klibBookIsOneFile,
  klibBookLocalFile,
  type KLibFsEntry,
} from '@/services/klib/fileManager';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useKLibFolderManager } from '@/store/klibFolderManagerStore';
import { memoryFs } from './klibMemoryFs';

const saveLibraryBooks = vi.fn(async () => {});
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => ({ saveLibraryBooks }) },
    appService: null,
  }),
}));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn(async () => {}) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
// jsdom has no layout for a virtual list to measure; every row is drawn here.
// klib-folder-manager-large.browser.test.tsx covers the real one.
vi.mock('react-virtuoso', () => ({
  Virtuoso: ({
    data,
    itemContent,
  }: {
    data: KLibFsEntry[];
    itemContent: (index: number, entry: KLibFsEntry) => React.ReactNode;
  }) => (
    <ul>
      {data.map((item, index) => (
        <li key={item.path}>{itemContent(index, item)}</li>
      ))}
    </ul>
  ),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({
    isOpen,
    title,
    children,
  }: {
    isOpen: boolean;
    title: string;
    children: React.ReactNode;
  }) =>
    isOpen ? (
      <div role='dialog' aria-label={title}>
        {children}
      </div>
    ) : null,
}));

const { FolderManager } = await import('@/components/klib/FolderManager');
const { default: BookFileActions } = await import('@/components/klib/BookFileActions');

const book = (hash: string, filePath: string | undefined, extra: Partial<Book> = {}): Book =>
  ({
    hash,
    title: hash,
    author: '',
    format: 'EPUB',
    filePath,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...extra,
  }) as Book;

const audiobook = (files: string[]): Book =>
  book('a', files[0], {
    format: 'AUDIO',
    altFilePaths: files.slice(1),
    klibAudio: {
      inPlace: true,
      files: files.map((path) => ({ path, name: path, duration: 60 })),
      chapters: [],
    },
  } as unknown as Partial<Book>);

describe('KLib file actions: which books', () => {
  it('finds the file a book is read from in place', () => {
    expect(klibBookLocalFile(book('x', '/s/Books/x.epub'))).toBe('/s/Books/x.epub');
    expect(klibBookLocalFile(book('x', 'C:\\Livros\\x.epub'))).toBe('C:\\Livros\\x.epub');
    // A copy KLib keeps itself, a stream, an Android content file.
    expect(klibBookLocalFile(book('x', undefined))).toBeNull();
    expect(klibBookLocalFile(book('x', 'abs://server/item'))).toBeNull();
    expect(klibBookLocalFile(book('x', 'content://media/1'))).toBeNull();
  });

  it('changes one file only: not an audiobook of several tracks', () => {
    expect(klibBookIsOneFile(book('x', '/s/x.epub'))).toBe(true);
    expect(klibBookIsOneFile(audiobook(['/s/A/book.m4b']))).toBe(true);
    expect(klibBookIsOneFile(audiobook(['/s/A/01.mp3', '/s/A/02.mp3']))).toBe(false);
    expect(klibBookIsOneFile(book('x', undefined))).toBe(false);
  });
});

describe('KLib file actions: in the book details', () => {
  let fs: ReturnType<typeof memoryFs>;
  const onBookFileChange = vi.fn();
  const onOpenManager = vi.fn();

  const Details = ({ target }: { target: Book }) => {
    const [renaming, setRenaming] = useState(false);
    return (
      <BookFileActions
        book={target}
        renaming={renaming}
        onRenamingChange={setRenaming}
        onOpenManager={onOpenManager}
        onBookFileChange={onBookFileChange}
        ops={fs}
      />
    );
  };

  const renderAll = (target: Book, withManager = true) =>
    render(
      <>
        <Details target={target} />
        {withManager && (
          <FolderManager
            places={[{ path: '/storage/emulated/0', label: 'Phone Storage', kind: 'storage' }]}
            ops={fs}
            onOpenFile={vi.fn()}
            onPickFolder={vi.fn(async () => undefined)}
            onRemoveBooks={vi.fn()}
          />
        )}
      </>,
    );

  const novel = book('n', '/storage/emulated/0/Download/novel.epub');

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
    fs = memoryFs([
      '/storage/emulated/0/Download/novel.epub',
      '/storage/emulated/0/Download/taken.epub',
      '/storage/emulated/0/Books/',
    ]);
    useLibraryStore.setState({ library: [novel], libraryLoaded: true });
    useSettingsStore.setState({ settings: { klibFolderPlaces: [] } as unknown as SystemSettings });
  });

  afterEach(() => {
    cleanup();
    act(() => useKLibFolderManager.getState().close());
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('shows only the path where the Folder Manager is not (the reader, the web)', () => {
    renderAll(novel, false);
    expect(screen.getByText('/storage/emulated/0/Download/novel.epub')).toBeTruthy();
    expect(screen.queryByText('Rename File')).toBeNull();
    expect(screen.queryByText('Show Location')).toBeNull();
    cleanup();

    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'web');
    renderAll(novel);
    expect(screen.queryByText('Show Location')).toBeNull();
  });

  it('shows nothing for a book KLib keeps a copy of', () => {
    renderAll(book('c', undefined));
    expect(screen.queryByText('File Path')).toBeNull();
  });

  it('renames the file, keeping its extension, and the library follows', async () => {
    renderAll(novel);
    fireEvent.click(screen.getByText('Rename File'));
    const input = screen.getByRole('textbox', { name: 'New file name' }) as HTMLInputElement;
    expect(input.value).toBe('novel');
    expect(screen.getByText('.epub')).toBeTruthy();

    fireEvent.change(input, { target: { value: ' Dune ' } });
    fireEvent.click(screen.getByText('Rename'));
    await waitFor(() => expect(onBookFileChange).toHaveBeenCalled());
    expect(fs.files.has('/storage/emulated/0/Download/Dune.epub')).toBe(true);
    expect(fs.files.has('/storage/emulated/0/Download/novel.epub')).toBe(false);
    expect(useLibraryStore.getState().library[0]!.filePath).toBe(
      '/storage/emulated/0/Download/Dune.epub',
    );
    expect(onBookFileChange.mock.calls[0]![0].filePath).toBe(
      '/storage/emulated/0/Download/Dune.epub',
    );
    expect(saveLibraryBooks).toHaveBeenCalled();
    // The box closes.
    expect(screen.queryByRole('textbox', { name: 'New file name' })).toBeNull();
  });

  it('refuses a taken or bad name with a reason', async () => {
    renderAll(novel);
    fireEvent.click(screen.getByText('Rename File'));
    const input = screen.getByRole('textbox', { name: 'New file name' });
    fireEvent.change(input, { target: { value: 'taken' } });
    fireEvent.click(screen.getByText('Rename'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something with that name is already there',
    );
    fireEvent.change(input, { target: { value: 'what?' } });
    fireEvent.click(screen.getByText('Rename'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'A name cannot hold / \\ : * ? " < > |',
    );
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.click(screen.getByText('Rename'));
    expect((await screen.findByRole('alert')).textContent).toBe('Type a name');
    expect(fs.files.has('/storage/emulated/0/Download/novel.epub')).toBe(true);
    // Cancel leaves the file as it was.
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Rename File')).toBeTruthy();
    expect(onBookFileChange).not.toHaveBeenCalled();
  });

  it('moves the file with the Folder Manager, and the library follows', async () => {
    renderAll(novel);
    fireEvent.click(screen.getByText('Move File'));
    expect(onOpenManager).toHaveBeenCalled();
    expect(useKLibFolderManager.getState().folder).toBe('/storage/emulated/0/Download');
    // It opens at the book's folder, ready to paste somewhere else.
    expect(await screen.findByText('Move “novel.epub”')).toBeTruthy();
    expect(await screen.findByText('taken.epub')).toBeTruthy();

    fireEvent.click(screen.getByText('Phone Storage'));
    fireEvent.click(await screen.findByText('Books'));
    await screen.findByText('No books or folders here');
    fireEvent.click(screen.getByText('Paste Here'));
    await waitFor(() =>
      expect(useLibraryStore.getState().library[0]!.filePath).toBe(
        '/storage/emulated/0/Books/novel.epub',
      ),
    );
    expect(fs.files.has('/storage/emulated/0/Books/novel.epub')).toBe(true);
    expect(fs.files.has('/storage/emulated/0/Download/novel.epub')).toBe(false);
  });

  it('copies the file, and Show Location only opens its folder', async () => {
    renderAll(novel);
    fireEvent.click(screen.getByText('Copy File'));
    expect(await screen.findByText('Copy “novel.epub”')).toBeTruthy();
    act(() => useKLibFolderManager.getState().close());

    fireEvent.click(screen.getByText('Show Location'));
    expect(await screen.findByText('taken.epub')).toBeTruthy();
    expect(useKLibFolderManager.getState().clipboard).toBeNull();
    expect(screen.queryByText('Paste Here')).toBeNull();
  });

  it('offers only Show Location for an audiobook of several tracks', () => {
    const tracks = audiobook([
      '/storage/emulated/0/Audiobooks/Dune/01.mp3',
      '/storage/emulated/0/Audiobooks/Dune/02.mp3',
    ]);
    renderAll(tracks);
    expect(screen.getByText('Show Location')).toBeTruthy();
    expect(screen.queryByText('Rename File')).toBeNull();
    expect(screen.queryByText('Move File')).toBeNull();
  });
});
