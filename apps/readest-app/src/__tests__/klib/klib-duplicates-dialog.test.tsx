import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useKLibDuplicates } from '@/store/klibDuplicatesStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { memoryFs, type MemoryFs } from './klibMemoryFs';

const OWN_FOLDER = '/data/klib/Books';
let fs: MemoryFs;
const appService = {
  osPlatform: 'windows',
  saveLibraryBooks: vi.fn(async () => {}),
  isDesktopApp: true,
  openFile: async (path: string, base: string) => {
    const content = fs.files.get(base === 'Books' ? `${OWN_FOLDER}/${path}` : path);
    if (content === undefined) throw new Error(`No ${path}`);
    return new File([content], path);
  },
  loadBookContent: async (book: Book) => ({
    book,
    file: await appService.openFile(`${book.hash}/book.epub`, 'Books'),
  }),
  getBookFileSize: async (book: Book) =>
    fs.files.get(book.filePath ?? `${OWN_FOLDER}/${book.hash}/book.epub`)?.length ?? null,
  resolveFilePath: async () => OWN_FOLDER,
  readDirectory: async (folder: string) =>
    [...fs.files.keys()]
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path) => ({ path: path.slice(folder.length + 1), size: 1 })),
  deleteFile: vi.fn(async (path: string) => fs.remove(`${OWN_FOLDER}/${path}`, false)),
  loadBookConfig: async () => ({ booknotes: [] }),
};
const envConfig = { getAppService: async () => appService };
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig, appService }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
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
vi.mock('react-virtuoso', () => ({
  Virtuoso: ({
    data,
    itemContent,
  }: {
    data: unknown[];
    itemContent: (index: number, item: unknown) => React.ReactNode;
  }) => (
    <div>
      {data.map((item, i) => (
        <div key={i}>{itemContent(i, item)}</div>
      ))}
    </div>
  ),
}));

const { DuplicatesDialog } = await import('@/components/klib/DuplicatesDialog');

const book = (hash: string, title: string, filePath: string, extra: Partial<Book> = {}): Book =>
  ({
    hash,
    title,
    author: 'Frank Herbert',
    format: 'EPUB',
    filePath,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...extra,
  }) as Book;

const removeBooks = vi.fn(async (books: Book[]) => {
  const { library, setLibrary } = useLibraryStore.getState();
  const hashes = new Set(books.map((b) => b.hash));
  setLibrary(library.map((b) => (hashes.has(b.hash) ? { ...b, deletedAt: 9 } : b)));
});

const open = async () => {
  render(<DuplicatesDialog onRemoveBooks={removeBooks} onUseFile={async () => {}} ops={fs} />);
  await act(async () => useKLibDuplicates.getState().open());
  await waitFor(() => expect(screen.queryByText('Looking for duplicates…')).toBeNull());
};
const box = (name: string) =>
  screen.getByRole('checkbox', { name: `Remove ${name}` }) as HTMLInputElement;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  fs = memoryFs(['/b/dune.epub', '/b/dune copy.epub', '/b/messiah.epub', '/b/messiah.pdf']);
  fs.files.set('/b/dune copy.epub', fs.files.get('/b/dune.epub')!);
  useSettingsStore.setState({ settings: {} as SystemSettings });
  useLibraryStore
    .getState()
    .setLibrary([
      book('dune', 'Dune', '/b/dune.epub', { altFilePaths: ['/b/dune copy.epub'] }),
      book('messiah', 'Dune Messiah', '/b/messiah.epub'),
      book('messiah-pdf', 'Dune Messiah', '/b/messiah.pdf', { format: 'PDF' }),
      book('other', 'Hellstrom', '/b/other.epub'),
    ]);
});

afterEach(() => {
  cleanup();
  useKLibDuplicates.getState().close();
  vi.clearAllMocks();
});

describe('KLib Find Duplicates window', () => {
  it('lists each kind under its filter, with nothing ticked', async () => {
    await open();
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'Dune',
      'Dune Messiah',
    ]);
    expect(screen.getAllByRole('checkbox').some((c) => (c as HTMLInputElement).checked)).toBe(
      false,
    );
    expect(screen.queryByRole('button', { name: 'Remove…' })).toBeNull();
    press(/^Identical Files/);
    expect(screen.getAllByRole('region')).toHaveLength(1);
    press(/^Same Title and Author/);
    expect(screen.getByRole('region').getAttribute('aria-label')).toBe('Dune Messiah');
  });

  it('shows the whole name and folder of each copy, however long', async () => {
    const folder = '/storage/emulated/0/Books/Science Fiction and Fantasy/Herbert, Frank/Dune Saga';
    const paths = [`${folder}/Dune - Frank Herbert.epub`, `/b/Dune - Frank Herbert.epub`];
    fs = memoryFs(paths);
    useLibraryStore
      .getState()
      .setLibrary([book('dune', 'Dune', paths[0]!, { altFilePaths: [paths[1]!] })]);
    await open();
    const boxes = screen.getAllByRole('checkbox', { name: 'Remove Dune - Frank Herbert.epub' });
    const places = boxes.map((b) => document.getElementById(b.getAttribute('aria-describedby')!)!);
    expect(places.map((place) => place.textContent)).toEqual([folder, '/b']);
    for (const place of places) expect(place.className).not.toMatch(/truncate|line-clamp/);
    expect(screen.getAllByText('Dune - Frank Herbert.epub')[0]!.className).not.toContain(
      'truncate',
    );
  });

  it("says which copies are KLib's own and where, and deletes the older one when ticked", async () => {
    fs = memoryFs([`${OWN_FOLDER}/new/book.epub`, `${OWN_FOLDER}/old/Dune.epub`]);
    const kept = { filePath: undefined, klibKeptCopies: ['old/Dune.epub'] };
    useLibraryStore.getState().setLibrary([book('new', 'Dune', '', kept)]);
    await open();
    const placeOf = (name: string) =>
      document.getElementById(box(name).getAttribute('aria-describedby')!)!.textContent;
    expect(placeOf('Dune')).toBe(`KLib's own copy${OWN_FOLDER}/new`);
    expect(placeOf('Dune.epub')).toBe(`KLib's own copy${OWN_FOLDER}/old`);
    fireEvent.click(box('Dune.epub'));
    press('Remove…');
    // It leaves no file in the reader's folders to ask about.
    expect(screen.queryByRole('checkbox', { name: /^Also delete the files/ })).toBeNull();
    press('Remove');
    await waitFor(() => expect(screen.queryByText(/^No duplicates/)).not.toBeNull());
    expect([...fs.files.keys()]).toEqual([`${OWN_FOLDER}/new/book.epub`]);
    expect(useLibraryStore.getState().library[0]!.klibKeptCopies).toBeUndefined();
  });

  it('lists the copy KLib made of a book it also reads from a folder', async () => {
    fs = memoryFs(['/b/dune.epub', `${OWN_FOLDER}/dune/Dune.epub`]);
    fs.files.set(`${OWN_FOLDER}/dune/Dune.epub`, fs.files.get('/b/dune.epub')!);
    useLibraryStore.getState().setLibrary([book('dune', 'Dune', '/b/dune.epub')]);
    await open();
    const copy = box('Dune.epub').closest('li')!;
    expect(copy.textContent).toContain(`KLib's own copy${OWN_FOLDER}/dune`);
    expect(copy.textContent).toContain('Identical file');
    // KLib opens its own copy first, so that is the one said to be open.
    expect(copy.textContent).toContain('The file KLib opens');
    expect(box('dune.epub').closest('li')!.textContent).not.toContain('The file KLib opens');
    press('Tick Extra Copies');
    expect(box('Dune.epub').checked).toBe(true);
    press('Remove…');
    await act(async () => press('Remove'));
    await waitFor(() => expect(screen.queryByText(/^No duplicates/)).not.toBeNull());
    expect([...fs.files.keys()]).toEqual(['/b/dune.epub']);
  });

  it('opens on the books an import just brought a second file of', async () => {
    useKLibDuplicates.getState().addNew(['/b/messiah.pdf']);
    await open();
    const chip = screen.getByRole('button', { name: /^Just Added/ });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region').getAttribute('aria-label')).toBe('Dune Messiah');
    press('Tick Extra Copies');
    expect(box('messiah.pdf').checked).toBe(true);
    press(/^All/);
    expect(screen.getAllByRole('region')).toHaveLength(2);
    act(() => useKLibDuplicates.getState().close());
    await act(async () => useKLibDuplicates.getState().open());
    expect(screen.queryByRole('button', { name: /^Just Added/ })).toBeNull();
  });

  it('never lets the last copy of a book be ticked', async () => {
    await open();
    fireEvent.click(box('dune.epub'));
    expect(box('dune copy.epub').disabled).toBe(true);
    fireEvent.click(box('dune.epub'));
    expect(box('dune copy.epub').disabled).toBe(false);
  });

  it('ticks the extra copies, asks, removes them and looks again', async () => {
    await open();
    press('Tick Extra Copies');
    expect(box('dune copy.epub').checked).toBe(true);
    expect(box('messiah.pdf').checked).toBe(true);
    expect(box('dune.epub').checked).toBe(false);
    press('Remove…');
    const question = screen.getByRole('alertdialog');
    expect(question.textContent).toContain('Remove 2 copies?');
    expect(question.textContent).toContain('1 extra files are deleted from this device.');
    expect(question.textContent).toContain('1 books leave your library');
    expect(fs.files.size).toBe(4);
    await act(async () =>
      fireEvent.click(within(question).getByRole('button', { name: 'Remove' })),
    );
    await waitFor(() => expect(screen.getByText(/^No duplicates/)).toBeTruthy());
    // The book's file stays unless its box is ticked; the extra file is gone.
    expect([...fs.files.keys()].sort()).toEqual([
      '/b/dune.epub',
      '/b/messiah.epub',
      '/b/messiah.pdf',
    ]);
    expect(removeBooks.mock.calls[0]![0].map((b) => b.hash)).toEqual(['messiah-pdf']);
  });

  it('deletes the files of the books that leave when asked to', async () => {
    await open();
    fireEvent.click(box('messiah.pdf'));
    press('Remove…');
    const question = screen.getByRole('alertdialog');
    fireEvent.click(within(question).getByRole('checkbox'));
    await act(async () =>
      fireEvent.click(within(question).getByRole('button', { name: 'Remove' })),
    );
    await waitFor(() => expect(fs.files.has('/b/messiah.pdf')).toBe(false));
    expect(fs.files.has('/b/messiah.epub')).toBe(true);
  });

  it('shows each title and author where they may differ, and leaves those to the reader', async () => {
    useLibraryStore
      .getState()
      .setLibrary([
        book('short', 'Sapiens', '/b/dune.epub', { author: '' }),
        book('long', 'Sapiens: A Brief History', '/b/messiah.epub', { author: 'Harari' }),
      ]);
    await open();
    expect(screen.getByText('Sapiens · Unknown author')).toBeTruthy();
    expect(screen.getByText('Sapiens: A Brief History · Harari')).toBeTruthy();
    press('Tick Extra Copies');
    expect(screen.queryByRole('button', { name: 'Remove…' })).toBeNull();
  });

  it('removes only what the chosen filter shows', async () => {
    await open();
    press('Tick Extra Copies');
    press(/^Identical Files/);
    expect(screen.getByText(/^1 copies ticked/)).toBeTruthy();
    press('Remove…');
    await act(async () => press('Remove'));
    await waitFor(() => expect(fs.files.has('/b/dune copy.epub')).toBe(false));
    expect(removeBooks).not.toHaveBeenCalled();
  });
});
