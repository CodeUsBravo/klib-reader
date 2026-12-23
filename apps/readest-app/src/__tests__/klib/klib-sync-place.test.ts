// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Book, BookConfig, BookNote } from '@/types/book';
import { type SyncLibraryOptions, FileSyncEngine } from '@/services/sync/file/engine';
import { type FileSyncProvider, FileSyncError } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import type { RemoteLibraryIndex } from '@/services/sync/file/wire';

/** The folder two devices share, in memory. `offline` paths can't be read. */
const makeFolder = () => {
  const files = new Map<string, string>();
  const writes: string[] = [];
  const offline = new Set<string>();
  const provider = (): FileSyncProvider => ({
    rootPath: '/',
    readText: async (path) => {
      if ([...offline].some((part) => path.includes(part))) {
        throw new FileSyncError('offline', 'NETWORK', 503);
      }
      return files.get(path) ?? null;
    },
    readBinary: async () => null,
    head: async () => null,
    list: async () => [],
    writeText: async (path, body) => {
      writes.push(path);
      files.set(path, body);
    },
    writeBinary: async () => {},
    ensureDir: async () => {},
    deleteDir: async () => {},
  });
  const find = (end: string) => [...files].find(([path]) => path.endsWith(end))?.[1];
  return {
    provider,
    writes,
    offline,
    index: () => JSON.parse(find('library.json')!) as RemoteLibraryIndex,
    config: (hash: string) => JSON.parse(find(`${hash}/config.json`)!).config as BookConfig,
  };
};

/** A device with its own library and configs, syncing with the folder. */
const makeDevice = (
  id: string,
  folder: ReturnType<typeof makeFolder>,
  books: Book[],
  configs: Record<string, BookConfig>,
) => {
  const rows = new Map(books.map((book) => [book.hash, book]));
  const own = new Map(Object.entries(configs));
  const store = {
    loadConfig: async ({ hash }: Book) => own.get(hash) ?? null,
    saveBookConfig: async ({ hash }: Book, config: BookConfig) => {
      own.set(hash, config);
    },
    loadBookCover: async () => null,
    saveBookCover: async () => {},
    addBookToLibrary: async (book: Book) => {
      rows.set(book.hash, { ...book });
    },
    updateBookMetadata: async (book: Book) => {
      rows.set(book.hash, { ...book });
    },
    markBooksUploaded: async () => {},
    deleteBookLocally: async () => {},
  } as unknown as LocalStore;
  const engine = new FileSyncEngine(folder.provider(), store);
  return {
    sync: (options: Partial<SyncLibraryOptions> = {}) =>
      engine.syncLibrary([...rows.values()], {
        strategy: 'silent',
        syncBooks: false,
        deviceId: id,
        ...options,
      }),
    row: (hash = 'a') => rows.get(hash)!,
    config: (hash = 'a') => own.get(hash)!,
    edit: (change: Partial<Book>, hash = 'a') => rows.set(hash, { ...rows.get(hash)!, ...change }),
    read: (page: number, at: number, notes: BookNote[] = [], hash = 'a') => {
      own.set(hash, {
        updatedAt: at,
        progress: [page, 100],
        location: `cfi-${page}`,
        booknotes: [...(own.get(hash)?.booknotes ?? []), ...notes],
      });
      rows.set(hash, { ...rows.get(hash)!, progress: [page, 100], updatedAt: at });
    },
  };
};

const book = (extra: Partial<Book> = {}): Book => ({
  hash: 'a',
  format: 'EPUB',
  title: 'A',
  author: '',
  createdAt: 1,
  updatedAt: 100,
  progress: [10, 100],
  ...extra,
});
const start = (): BookConfig => ({
  updatedAt: 100,
  progress: [10, 100],
  location: 'cfi-10',
  booknotes: [],
});
const note = (id: string, at: number): BookNote => ({
  id,
  type: 'annotation',
  cfi: `cfi-${id}`,
  note: id,
  createdAt: at,
  updatedAt: at,
});

const twoDevices = async () => {
  const folder = makeFolder();
  const phone = makeDevice('phone', folder, [book()], { a: start() });
  const pc = makeDevice('pc', folder, [book()], { a: start() });
  await phone.sync();
  await pc.sync();
  return { folder, phone, pc };
};

/** Two more rounds of both must leave the folder and the devices as they are. */
const expectSettled = async (
  folder: ReturnType<typeof makeFolder>,
  ...devices: ReturnType<typeof makeDevice>[]
) => {
  for (const device of devices) await device.sync();
  const before = folder.writes.length;
  const rows = devices.map((device) => device.row());
  for (const device of [...devices, ...devices]) await device.sync();
  expect(folder.writes.length).toBe(before);
  expect(devices.map((device) => device.row())).toEqual(rows);
};

describe('a reading place on two devices', () => {
  it('shows on the shelf where the book opens, when the other device edited it since', async () => {
    const { folder, phone, pc } = await twoDevices();
    phone.read(90, 200);
    // Added to Favorites on the PC, which had not seen the reading.
    pc.edit({ tags: ['Favorites'], metadataUpdatedAt: 300, updatedAt: 300 });

    await phone.sync();
    await pc.sync();
    expect(pc.config().location).toBe('cfi-90');
    expect(pc.row()).toMatchObject({ progress: [90, 100], tags: ['Favorites'] });
    expect(folder.index().books[0]!.progress).toEqual([90, 100]);

    await phone.sync();
    expect(phone.row()).toMatchObject({ progress: [90, 100], tags: ['Favorites'] });
    expect(phone.config().location).toBe('cfi-90');
    await expectSettled(folder, phone, pc);
  });

  it('sends the place and the notes of a book the other device edited later', async () => {
    const { folder, phone, pc } = await twoDevices();
    phone.read(90, 200, [note('n', 200)]);
    pc.edit({ tags: ['Favorites'], metadataUpdatedAt: 300, updatedAt: 300 });

    // The PC first: the phone then finds a newer row and an older config.
    await pc.sync();
    await phone.sync();
    expect(folder.config('a').location).toBe('cfi-90');
    expect(phone.row()).toMatchObject({ progress: [90, 100], tags: ['Favorites'] });

    await pc.sync();
    expect(pc.config()).toMatchObject({ location: 'cfi-90', booknotes: [{ id: 'n' }] });
    expect(pc.row()).toMatchObject({ progress: [90, 100], tags: ['Favorites'] });
    await expectSettled(folder, phone, pc);
  });

  it('keeps the notes of both when both read it', async () => {
    const { folder, phone, pc } = await twoDevices();
    phone.read(40, 200, [note('phone', 200)]);
    pc.read(60, 300, [note('pc', 300)]);
    await pc.sync();
    await phone.sync();
    await pc.sync();
    for (const device of [phone, pc]) {
      expect(device.config().location).toBe('cfi-60');
      expect(device.row().progress).toEqual([60, 100]);
      expect(
        device
          .config()
          .booknotes!.map(({ id }) => id)
          .sort(),
      ).toEqual(['pc', 'phone']);
    }
    await expectSettled(folder, phone, pc);
  });

  it('comes over on the next run when its file could not be read', async () => {
    const { folder, phone, pc } = await twoDevices();
    phone.read(90, 200);
    await phone.sync();
    folder.offline.add('a/config.json');
    await pc.sync();
    expect(pc.row().progress).toEqual([10, 100]);
    expect(folder.index().books[0]!.updatedAt).toBe(200);

    folder.offline.clear();
    await pc.sync();
    expect(pc.row().progress).toEqual([90, 100]);
    expect(pc.config().location).toBe('cfi-90');
  });

  it('is set right by a Full Sync, and sent on', async () => {
    const { folder, phone, pc } = await twoDevices();
    phone.read(90, 200, [note('n', 200)]);
    // A row left behind by an earlier version, no newer than the shared one.
    phone.edit({ progress: [10, 100], updatedAt: 100 });
    await phone.sync({ fullSync: true });
    expect(phone.row().progress).toEqual([90, 100]);
    await pc.sync();
    expect(pc.row().progress).toEqual([90, 100]);
    expect(pc.config().booknotes).toHaveLength(1);
    await expectSettled(folder, phone, pc);
  });
});

describe('audiobook bookmarks on two devices', () => {
  const audio = (bookmarks: [string, number, number?][] = [], path = 'here'): Partial<Book> => ({
    format: 'AUDIO',
    klibAudio: {
      files: [{ name: 'a.mp3', path, duration: 9, mimeType: 'audio/mpeg', size: 1 }],
      chapters: [],
      bookmarks: bookmarks.map(([id, position, deletedAt]) => ({
        id,
        position,
        createdAt: 1,
        ...(deletedAt ? { deletedAt } : {}),
      })),
    },
  });
  const ids = (device: ReturnType<typeof makeDevice>) =>
    device.row().klibAudio!.bookmarks!.map(({ id, deletedAt }) => (deletedAt ? `-${id}` : id));

  it('come together, and deleted ones stay deleted', async () => {
    const folder = makeFolder();
    const phone = makeDevice('phone', folder, [book(audio([['x', 5]]))], {});
    const pc = makeDevice('pc', folder, [book(audio([['x', 5]], 'C:/audio'))], {});
    await phone.sync();
    await pc.sync();
    phone.edit({
      ...audio([
        ['p', 1],
        ['x', 5],
      ]),
      updatedAt: 200,
    });
    pc.edit({
      ...audio(
        [
          ['x', 5, 300],
          ['w', 8],
        ],
        'C:/audio',
      ),
      updatedAt: 300,
    });

    await phone.sync();
    await pc.sync();
    await phone.sync();
    expect(ids(phone)).toEqual(['p', '-x', 'w']);
    await pc.sync();
    expect(ids(pc)).toEqual(['p', '-x', 'w']);
    expect(pc.row().klibAudio!.files[0]!.path).toBe('C:/audio');
    expect(phone.row().klibAudio!.files[0]!.path).toBe('here');
    await expectSettled(folder, phone, pc);
  });
});
