import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import {
  copyKLibEntry,
  isKLibPathInside,
  joinKLibPath,
  klibBooksAt,
  klibNameProblem,
  klibParentPath,
  makeKLibFolder,
  moveKLibEntry,
  remapKLibBookPaths,
  renameKLibEntry,
  uniqueKLibName,
  visibleKLibEntries,
  type KLibFsEntry,
} from '@/services/klib/fileManager';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useKLibFolderManager } from '@/store/klibFolderManagerStore';
import { memoryFs } from './klibMemoryFs';

const saveLibraryBooks = vi.fn(async () => {});
const saveSysSettings = vi.fn(async () => {});
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: async () => ({ saveLibraryBooks }) } }),
}));
vi.mock('@/helpers/settings', () => ({
  saveSysSettings: (...args: unknown[]) => saveSysSettings(...(args as [])),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({
    isOpen,
    title,
    children,
    onClose,
    onBack,
  }: {
    isOpen: boolean;
    title: string;
    children: React.ReactNode;
    onClose: () => void;
    onBack?: () => void;
  }) =>
    isOpen ? (
      <div role='dialog' aria-label={title}>
        <button type='button' onClick={onBack}>
          Back
        </button>
        <button type='button' onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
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

const { FolderManager } = await import('@/components/klib/FolderManager');

const book = (hash: string, filePath: string, extra: Partial<Book> = {}): Book =>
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

const entry = (path: string, isDir = false): KLibFsEntry => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  isDir,
});

describe('KLib Folder Manager: paths and names', () => {
  it('joins and splits paths in their own style', () => {
    expect(joinKLibPath('/storage/emulated/0', 'Books')).toBe('/storage/emulated/0/Books');
    expect(joinKLibPath('C:\\Users\\Ana', 'Livros')).toBe('C:\\Users\\Ana\\Livros');
    expect(klibParentPath('/storage/emulated/0/Books')).toBe('/storage/emulated/0');
    expect(klibParentPath('/Books')).toBe('/');
    expect(klibParentPath('C:\\Livros')).toBe('C:\\');
    expect(isKLibPathInside('/a/b/c.epub', '/a/b')).toBe(true);
    expect(isKLibPathInside('/a/bc/c.epub', '/a/b')).toBe(false);
    expect(isKLibPathInside('C:\\a\\b', 'C:/a')).toBe(true);
  });

  it('checks new names and finds a free one', () => {
    expect(klibNameProblem('  ')).toBe('empty');
    expect(klibNameProblem('a/b')).toBe('invalid');
    expect(klibNameProblem('what?')).toBe('invalid');
    expect(klibNameProblem('..')).toBe('invalid');
    expect(klibNameProblem('x'.repeat(256))).toBe('tooLong');
    expect(klibNameProblem('Livros de 2026')).toBeNull();
    expect(uniqueKLibName('book.epub', ['Book.epub', 'book (2).epub'])).toBe('book (3).epub');
    expect(uniqueKLibName('v1.2', ['v1.2'], true)).toBe('v1.2 (2)');
    expect(uniqueKLibName('new.epub', ['old.epub'])).toBe('new.epub');
  });

  it('shows folders first, then the files KLib can open, in natural order', () => {
    const shown = visibleKLibEntries([
      entry('/d/b10.epub'),
      entry('/d/b2.epub'),
      entry('/d/notes.txt'),
      entry('/d/photo.jpg'),
      entry('/d/.hidden', true),
      entry('/d/Zed', true),
      entry('/d/talk.mp3'),
      entry('/d/alpha', true),
    ]);
    expect(shown.map((e) => e.name)).toEqual([
      'alpha',
      'Zed',
      'b2.epub',
      'b10.epub',
      'notes.txt',
      'talk.mp3',
    ]);
  });
});

describe('KLib Folder Manager: file work', () => {
  it('makes and renames folders and files', async () => {
    const fs = memoryFs(['/s/Books/a.epub']);
    expect(await makeKLibFolder(fs, '/s/Books', ' Novels ')).toBe('/s/Books/Novels');
    expect(fs.dirs.has('/s/Books/Novels')).toBe(true);
    await expect(makeKLibFolder(fs, '/s/Books', 'Novels')).rejects.toMatchObject({
      kind: 'exists',
    });
    expect(await renameKLibEntry(fs, '/s/Books/a.epub', 'A.epub')).toBe('/s/Books/A.epub');
    await expect(renameKLibEntry(fs, '/s/Books/A.epub', 'Novels')).rejects.toMatchObject({
      kind: 'exists',
    });
    await expect(renameKLibEntry(fs, '/s/Books/A.epub', 'a:b')).rejects.toMatchObject({
      kind: 'name',
    });
  });

  it('copies a file, a whole folder, and a copy beside the original', async () => {
    const fs = memoryFs(['/s/A/x.epub', '/s/A/Sub/y.pdf', '/s/B/']);
    expect(await copyKLibEntry(fs, entry('/s/A', true), '/s/B')).toBe('/s/B/A');
    expect(fs.files.get('/s/B/A/Sub/y.pdf')).toBe('content of /s/A/Sub/y.pdf');
    expect(fs.files.has('/s/A/x.epub')).toBe(true);
    expect(await copyKLibEntry(fs, entry('/s/A/x.epub'), '/s/A')).toBe('/s/A/x (2).epub');
    await expect(copyKLibEntry(fs, entry('/s/A', true), '/s/A/Sub')).rejects.toMatchObject({
      kind: 'intoItself',
    });
  });

  it('moves, also between drives, and refuses odd moves', async () => {
    const fs = memoryFs(['/s/A/x.epub', '/s/A/Sub/y.pdf', '/s/B/', '/sd/C/']);
    expect(await moveKLibEntry(fs, entry('/s/A/x.epub'), '/s/B')).toBe('/s/B/x.epub');
    expect(fs.files.has('/s/A/x.epub')).toBe(false);
    // An SD card: rename fails, so the folder is copied and then deleted.
    fs.crossDevice.add('/s/A');
    expect(await moveKLibEntry(fs, entry('/s/A', true), '/sd/C')).toBe('/sd/C/A');
    expect(fs.files.has('/sd/C/A/Sub/y.pdf')).toBe(true);
    expect(fs.dirs.has('/s/A')).toBe(false);
    await expect(moveKLibEntry(fs, entry('/s/B/x.epub'), '/s/B')).rejects.toMatchObject({
      kind: 'sameFolder',
    });
    await expect(moveKLibEntry(fs, entry('/sd/C', true), '/sd/C/A')).rejects.toMatchObject({
      kind: 'intoItself',
    });
  });

  it('keeps library books pointing at moved files and folders', () => {
    const epub = book('e', '/s/A/x.epub', { altFilePaths: ['/s/A/x copy.epub'] });
    const audio = book('m', '/s/A/Talk/01.mp3', {
      format: 'AUDIO',
      altFilePaths: ['/s/A/Talk/02.mp3'],
      klibAudio: {
        inPlace: true,
        chapters: [],
        files: [
          {
            name: '01.mp3',
            path: '/s/A/Talk/01.mp3',
            duration: 1,
            mimeType: 'audio/mpeg',
            size: 1,
          },
          {
            name: '02.mp3',
            path: '/s/A/Talk/02.mp3',
            duration: 1,
            mimeType: 'audio/mpeg',
            size: 1,
          },
        ],
      },
    });
    const elsewhere = book('o', '/s/B/z.epub');

    expect(remapKLibBookPaths(epub, '/s/A/x.epub', '/s/A/y.epub')?.filePath).toBe('/s/A/y.epub');
    const moved = remapKLibBookPaths(audio, '/s/A', '/sd/Books/A')!;
    expect(moved.filePath).toBe('/sd/Books/A/Talk/01.mp3');
    expect(moved.altFilePaths).toEqual(['/sd/Books/A/Talk/02.mp3']);
    expect(moved.klibAudio!.files.map((f) => f.path)).toEqual([
      '/sd/Books/A/Talk/01.mp3',
      '/sd/Books/A/Talk/02.mp3',
    ]);
    expect(remapKLibBookPaths(elsewhere, '/s/A', '/x')).toBeNull();
    expect(
      remapKLibBookPaths(book('w', 'C:\\Livros\\a.epub'), 'C:\\Livros', 'D:\\Livros')?.filePath,
    ).toBe('D:\\Livros\\a.epub');

    const removed = { ...elsewhere, hash: 'gone', deletedAt: 5 } as Book;
    expect(klibBooksAt([epub, audio, elsewhere, removed], '/s/A').map((b) => b.hash)).toEqual([
      'e',
      'm',
    ]);
  });
});

// The library page holds the manager all the time, open or not.
describe('KLib Folder Manager: closed', () => {
  afterEach(cleanup);

  it('does not redraw while the library changes', () => {
    useLibraryStore.getState().setLibrary([book('n', '/s/n.epub')]);
    useSettingsStore.setState({ settings: {} as SystemSettings });
    const onRender = vi.fn();
    render(
      <Profiler id='manager' onRender={onRender}>
        <FolderManager
          places={[]}
          ops={memoryFs([])}
          onOpenFile={vi.fn()}
          onPickFolder={vi.fn()}
          onRemoveBooks={vi.fn()}
        />
      </Profiler>,
    );
    onRender.mockClear();
    act(() => useLibraryStore.getState().setBookCoverThumbnail('n', null, 'thumb://n'));
    act(() =>
      useLibraryStore.getState().setLibrary([book('n', '/s/n.epub'), book('o', '/s/o.epub')]),
    );
    expect(onRender).not.toHaveBeenCalled();
  });
});

describe('KLib Folder Manager: the window', () => {
  const places = [
    { path: '/storage/emulated/0', label: 'Phone Storage', kind: 'storage' as const },
    { path: '/storage/emulated/0/Download', label: 'Downloads', kind: 'downloads' as const },
  ];
  let fs: ReturnType<typeof memoryFs>;
  const onOpenFile = vi.fn();
  const onRemoveBooks = vi.fn();
  const onPickFolder = vi.fn(async () => undefined as string | undefined);

  beforeEach(() => {
    fs = memoryFs([
      '/storage/emulated/0/Download/novel.epub',
      '/storage/emulated/0/Download/Telegram/manual.pdf',
      '/storage/emulated/0/Download/photo.jpg',
      '/storage/emulated/0/Books/',
    ]);
    useLibraryStore.setState({
      library: [
        book('n', '/storage/emulated/0/Download/novel.epub'),
        book('m', '/storage/emulated/0/Download/Telegram/manual.pdf'),
      ],
      libraryLoaded: true,
    });
    useSettingsStore.setState({ settings: { klibFolderPlaces: [] } as unknown as SystemSettings });
    render(
      <FolderManager
        places={places}
        ops={fs}
        onOpenFile={onOpenFile}
        onPickFolder={onPickFolder}
        onRemoveBooks={onRemoveBooks}
      />,
    );
    act(() => useKLibFolderManager.getState().open());
  });

  afterEach(() => {
    cleanup();
    act(() => useKLibFolderManager.getState().close());
    vi.clearAllMocks();
  });

  const row = async (name: string) => (await screen.findByText(name)).closest('li')!;
  const actions = async (name: string) =>
    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));

  it('starts at the places and browses folders and books', async () => {
    expect(screen.getByText('Phone Storage')).toBeTruthy();
    fireEvent.click(screen.getByText('Downloads'));
    expect(await screen.findByText('Telegram')).toBeTruthy();
    expect(screen.getByText('novel.epub')).toBeTruthy();
    // Only what KLib can open.
    expect(screen.queryByText('photo.jpg')).toBeNull();
    expect(within(await row('novel.epub')).getByText(/In library/)).toBeTruthy();

    fireEvent.click(screen.getByText('Telegram'));
    expect(await screen.findByText('manual.pdf')).toBeTruthy();
    // Back goes up a folder, then to the places.
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('novel.epub')).toBeTruthy();
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Phone Storage')).toBeTruthy();
  });

  it('opens a book and closes', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    fireEvent.click(await screen.findByText('novel.epub'));
    await waitFor(() =>
      expect(onOpenFile).toHaveBeenCalledWith('/storage/emulated/0/Download/novel.epub'),
    );
    expect(useKLibFolderManager.getState().isOpen).toBe(false);
  });

  it('makes a folder and renames a book, and the library follows', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    await screen.findByText('novel.epub');
    fireEvent.click(screen.getByText('New Folder'));
    fireEvent.change(screen.getByLabelText('New folder name'), { target: { value: 'Novels' } });
    fireEvent.click(screen.getByText('Create'));
    expect(await screen.findByText('Novels')).toBeTruthy();
    expect(fs.dirs.has('/storage/emulated/0/Download/Novels')).toBe(true);

    await actions('novel.epub');
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'Dune.epub' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Dune.epub')).toBeTruthy();
    await waitFor(() =>
      expect(useLibraryStore.getState().library.find((b) => b.hash === 'n')?.filePath).toBe(
        '/storage/emulated/0/Download/Dune.epub',
      ),
    );
    expect(saveLibraryBooks).toHaveBeenCalled();
  });

  it('refuses a bad name with a reason', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    await screen.findByText('novel.epub');
    fireEvent.click(screen.getByText('New Folder'));
    fireEvent.change(screen.getByLabelText('New folder name'), { target: { value: 'Telegram' } });
    fireEvent.click(screen.getByText('Create'));
    expect((await screen.findByRole('alert')).textContent).toContain('already there');
  });

  it('moves a folder to another place, books and all', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    await actions('Telegram');
    fireEvent.click(screen.getByText('Move'));
    expect(screen.getByText('Move “Telegram”')).toBeTruthy();
    // Not into the folder it is already in.
    expect((screen.getByText('Paste Here') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByText('Places'));
    fireEvent.click(screen.getByText('Phone Storage'));
    fireEvent.click(await screen.findByText('Books'));
    await screen.findByText('No books or folders here');
    fireEvent.click(screen.getByText('Paste Here'));
    expect(await screen.findByText('Telegram')).toBeTruthy();
    expect(fs.files.has('/storage/emulated/0/Books/Telegram/manual.pdf')).toBe(true);
    await waitFor(() =>
      expect(useLibraryStore.getState().library.find((b) => b.hash === 'm')?.filePath).toBe(
        '/storage/emulated/0/Books/Telegram/manual.pdf',
      ),
    );
  });

  it('copies a book into a folder', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    await actions('novel.epub');
    fireEvent.click(screen.getByText('Copy'));
    fireEvent.click(screen.getByText('Telegram'));
    await screen.findByText('manual.pdf');
    fireEvent.click(screen.getByText('Paste Here'));
    expect(await screen.findByText('novel.epub')).toBeTruthy();
    expect(fs.files.has('/storage/emulated/0/Download/Telegram/novel.epub')).toBe(true);
    expect(fs.files.has('/storage/emulated/0/Download/novel.epub')).toBe(true);
  });

  it('asks before deleting, then takes the books out of the library', async () => {
    fireEvent.click(screen.getByText('Downloads'));
    await actions('Telegram');
    fireEvent.click(screen.getByText('Delete'));
    const confirm = screen.getByRole('alertdialog');
    expect(confirm.textContent).toContain('Delete “Telegram”?');
    expect(confirm.textContent).toContain("can't be undone");
    expect(confirm.textContent).toContain('1 book(s) leave your library');
    expect(fs.dirs.has('/storage/emulated/0/Download/Telegram')).toBe(true);

    fireEvent.click(within(confirm).getByText('Delete'));
    await waitFor(() => expect(screen.queryByText('Telegram')).toBeNull());
    expect(fs.files.has('/storage/emulated/0/Download/Telegram/manual.pdf')).toBe(false);
    expect(onRemoveBooks).toHaveBeenCalledWith([
      expect.objectContaining({
        hash: 'm',
        filePath: '/storage/emulated/0/Download/Telegram/manual.pdf',
      }),
    ]);
  });

  it('offers to choose a folder it cannot open', async () => {
    fs.list = async () => {
      throw new Error('forbidden');
    };
    fireEvent.click(screen.getByText('Phone Storage'));
    expect(await screen.findByText("KLib can't open this folder yet.")).toBeTruthy();
    onPickFolder.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByText('Choose Folder'));
    await waitFor(() => expect(onPickFolder).toHaveBeenCalled());
  });
});
