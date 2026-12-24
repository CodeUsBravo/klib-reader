import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Book, BookNote, PairedAudiobook } from '@/types/book';
import type { RemoteLibraryIndex } from '@/services/sync/file/wire';
import { makeEpub } from './makeEpub';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, settleAll, TestDevice } from './testDevice';

const NOW = Date.UTC(2026, 11, 24, 10);

const note = (id: string, fields: Partial<BookNote> = {}): BookNote => ({
  id,
  type: 'annotation',
  cfi: 'epubcfi(/6/2!/4/2:1)',
  note: `note ${id}`,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...fields,
});

describe('one book on two devices', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;
  let first: Uint8Array;
  let second: Uint8Array;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
    first = await makeEpub('Novel', 'first printing');
    second = await makeEpub('Novel', 'second printing, with corrections');
  });

  afterEach(async () => {
    vi.useRealTimers();
    localStorage.clear();
    await removeDevices();
  });

  const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);

  const only = (device: TestDevice): Book => {
    expect(device.library).toHaveLength(1);
    return device.library[0]!;
  };

  /** Changes the row as the app does, on disk too. */
  const changeRow = (device: TestDevice, hash: string, change: Partial<Book>) =>
    device.use(async () => {
      const store = device.app.useLibraryStore;
      const { library, setLibrary } = store.getState();
      setLibrary(library.map((book) => (book.hash === hash ? { ...book, ...change } : book)));
      await device.appService.saveLibraryBooks(store.getState().library);
    });

  const readTo = async (device: TestDevice, page: number, ...notes: BookNote[]) => {
    const book = only(device);
    const progress: [number, number] = [page, 100];
    await device.changeBook(book, (config) => {
      config.progress = progress;
      config.location = `epubcfi(/6/2!/4/2:${page})`;
      config.booknotes = [...(config.booknotes ?? []), ...notes];
    });
    await changeRow(device, book.hash, { progress, updatedAt: Date.now() });
  };

  const place = async (device: TestDevice) => {
    const { progress, location } = await device.config(only(device));
    return { shelf: only(device).progress?.[0], page: progress?.[0], location };
  };

  const settleBoth = async (options = {}) => {
    later();
    await settleAll(storage, [phone, pc], options);
  };

  test('the same file in different folders stays one book, each where it is', async () => {
    const onPhone = await phone.importFile('novel.epub', first);
    later();
    const onPc = await pc.importFile('Author - Novel (1).epub', first);
    expect(onPc.hash).toBe(onPhone.hash);
    later();
    await readTo(phone, 40, note('a'));
    await settleBoth();

    expect(only(pc).filePath).toBe(onPc.filePath);
    expect(only(phone).filePath).toBe(onPhone.filePath);
    expect(await place(pc)).toEqual({
      shelf: 40,
      page: 40,
      location: 'epubcfi(/6/2!/4/2:40)',
    });
    expect((await pc.config(only(pc))).booknotes).toHaveLength(1);
    expect(storage.text()).not.toContain('sdcard');
    expect(storage.text()).not.toContain('My Books');
  });

  describe('with another file of it on each', () => {
    const importBoth = async () => {
      await phone.importFile('novel.epub', first);
      later();
      await pc.importFile('Novel (2).epub', second);
      expect(only(pc).hash).not.toBe(only(phone).hash);
      later();
    };

    test('the place goes both ways, and stays exact in the file it was read in', async () => {
      await importBoth();
      await readTo(phone, 40);
      await settleBoth();
      // Another file has other locations, so there it is only the page.
      expect(await place(pc)).toEqual({ shelf: 40, page: 40, location: undefined });
      expect((await place(phone)).location).toBe('epubcfi(/6/2!/4/2:40)');

      later();
      await readTo(pc, 70);
      await settleBoth();
      expect(await place(phone)).toEqual({ shelf: 70, page: 70, location: undefined });
      expect((await place(pc)).location).toBe('epubcfi(/6/2!/4/2:70)');

      // Read back to an earlier page on purpose: the latest place is the one.
      later();
      await readTo(phone, 10);
      await settleBoth();
      expect((await place(pc)).page).toBe(10);
    });

    test('a file imported after the reading takes the place too', async () => {
      await phone.importFile('novel.epub', first);
      later();
      await readTo(phone, 40, note('a'));
      await changeRow(phone, only(phone).hash, {
        readingStatus: 'reading',
        readingStatusUpdatedAt: Date.now(),
      });
      await settleBoth();
      expect(pc.library).toEqual([]);

      later(60);
      await pc.importFile('Novel (2).epub', second);
      await settleBoth();
      expect(await place(pc)).toEqual({ shelf: 40, page: 40, location: undefined });
      expect(only(pc).readingStatus).toBe('reading');
      expect((await pc.config(only(pc))).booknotes?.map(({ id }) => id)).toEqual(['a']);
      expect((await place(phone)).location).toBe('epubcfi(/6/2!/4/2:40)');
    });

    test('notes of both are kept, and a deleted one goes from both', async () => {
      await importBoth();
      await readTo(phone, 40, note('phone', { bookHash: only(phone).hash }));
      later();
      await readTo(pc, 42, note('pc'));
      await settleBoth();
      const notesOf = async (device: TestDevice) =>
        (await device.config(only(device)))
          .booknotes!.filter(({ deletedAt }) => !deletedAt)
          .map(({ id }) => id)
          .sort();
      expect(await notesOf(phone)).toEqual(['pc', 'phone']);
      expect(await notesOf(pc)).toEqual(['pc', 'phone']);
      const copied = (await pc.config(only(pc))).booknotes!.find(({ id }) => id === 'phone');
      expect(copied?.bookHash).toBe(only(pc).hash);

      later();
      const book = only(pc);
      await pc.changeBook(book, (config) => {
        const deletedAt = Date.now();
        config.booknotes = config.booknotes!.map((n) =>
          n.id === 'phone' ? { ...n, deletedAt, updatedAt: deletedAt } : n,
        );
      });
      await changeRow(pc, book.hash, { updatedAt: Date.now() });
      await settleBoth();
      expect(await notesOf(phone)).toEqual(['pc']);
    });

    test('status, tags, review and typed titles go across; folders and names in the file stay', async () => {
      await importBoth();
      await changeRow(phone, only(phone).hash, { groupId: 'g1', groupName: 'Phone folder' });
      await changeRow(pc, only(pc).hash, { groupId: 'g2', groupName: 'PC folder' });
      const now = Date.now();
      await changeRow(phone, only(phone).hash, {
        readingStatus: 'finished',
        readingStatusUpdatedAt: now,
        tags: ['Favorites'],
        klibReview: { rating: 5, text: 'Good', updatedAt: now },
        updatedAt: now,
      });
      await settleBoth();
      expect(only(pc)).toMatchObject({
        title: 'Novel',
        readingStatus: 'finished',
        tags: ['Favorites'],
        klibReview: { rating: 5 },
        groupName: 'PC folder',
      });
      expect(only(phone).groupName).toBe('Phone folder');

      later();
      await changeRow(pc, only(pc).hash, {
        title: 'The Novel',
        metadataUpdatedAt: Date.now(),
        groupId: 'g3',
        groupName: 'Best',
        groupUpdatedAt: Date.now(),
      });
      await settleBoth();
      expect(only(phone)).toMatchObject({
        title: 'The Novel',
        groupName: 'Best',
        tags: ['Favorites'],
      });
    });

    test('the look and the paired recording go across', async () => {
      await importBoth();
      const hash = only(phone).hash;
      const audiobook = {
        version: 1,
        title: 'Read by someone',
        files: [{ path: `${hash}/audiobook/one.mp3`, name: 'one.mp3', duration: 10 }],
        chapters: [],
        mappings: [],
        createdAt: NOW,
      } as unknown as PairedAudiobook;
      await phone.use(async () => {
        await phone.appService.createDir(`${hash}/audiobook`, 'Books', true);
        await phone.appService.writeFile(`${hash}/audiobook/one.mp3`, 'Books', 'sound');
      });
      await phone.changeBook(only(phone), (config) => {
        config.viewSettings = { ...config.viewSettings!, lineHeight: 2.5 };
        config.audiobook = audiobook;
      });
      const sendBookFiles = { sendBookFiles: true };
      await settleBoth(sendBookFiles);
      expect((await pc.config(only(pc))).viewSettings?.lineHeight).toBe(2.5);
      expect((await pc.config(only(pc))).audiobook).toBeUndefined();

      const pcHash = only(pc).hash;
      const fetched = await pc.use(() =>
        pc.app.fetchRecording(pc.pass(storage, sendBookFiles), pcHash),
      );
      expect(fetched).toBe(true);
      const recordingOn = async (device: TestDevice) =>
        (await device.config(only(device))).audiobook?.files.map(({ path }) => path);
      expect(await recordingOn(pc)).toEqual([`${pcHash}/audiobook/one.mp3`]);
      expect(await recordingOn(phone)).toEqual([`${hash}/audiobook/one.mp3`]);
      // The recording is in the storage once.
      await settleBoth(sendBookFiles);
      const stored = [...storage.files.keys()].filter((path) => path.endsWith('one.mp3'));
      expect(stored).toHaveLength(1);

      // Changed on the PC, for both.
      later();
      await pc.changeBook(only(pc), (config) => {
        config.viewSettings = { ...config.viewSettings!, lineHeight: 1.2 };
        config.audiobook = undefined;
      });
      await settleBoth(sendBookFiles);
      const config = await phone.config(only(phone));
      expect(config.viewSettings?.lineHeight).toBe(1.2);
      expect(config.audiobook).toBeUndefined();
      expect([...storage.files.keys()].some((path) => path.endsWith('one.mp3'))).toBe(false);
    });

    test('font size stays with each device when the reader wants it to', async () => {
      await importBoth();
      await phone.changeBook(only(phone), (config) => {
        config.viewSettings = { ...config.viewSettings!, defaultFontSize: 30, lineHeight: 2.5 };
      });
      await settleBoth({ sameTextSize: false });
      const { viewSettings } = await pc.config(only(pc));
      expect(viewSettings).toMatchObject({ defaultFontSize: 16 });
      expect(viewSettings?.defaultFontSize).not.toBe(30);
    });

    test('with the files uploaded, the book is still one entry everywhere', async () => {
      await importBoth();
      await readTo(phone, 40);
      const sendBookFiles = { sendBookFiles: true };
      await settleBoth(sendBookFiles);
      expect(only(phone).filePath).toContain('sdcard');
      expect(only(pc).filePath).toContain('My Books');

      const tablet = await TestDevice.create({ phone: true });
      later();
      await settleAll(storage, [phone, pc, tablet], sendBookFiles);
      expect((await place(tablet)).page).toBe(40);
      expect(only(tablet).downloadedAt).toBeNull();
      expect(only(phone).hash).not.toBe(only(pc).hash);
    });

    test('Full Sync brings it over too, and moves nothing back', async () => {
      await importBoth();
      await readTo(phone, 40, note('a'));
      for (let round = 0; round < 3; round++) {
        later();
        await phone.syncAll(storage, { fullSync: true });
        later();
        await pc.syncAll(storage, { fullSync: true });
      }
      expect((await place(pc)).page).toBe(40);
      expect(await place(phone)).toEqual({
        shelf: 40,
        page: 40,
        location: 'epubcfi(/6/2!/4/2:40)',
      });
    });
  });

  test('a new file of the book on one device leaves the book on the other', async () => {
    await phone.importFile('novel.epub', first);
    later();
    await pc.importFile('novel.epub', first);
    later();
    await readTo(phone, 40, note('a'));
    await settleBoth();
    const old = only(pc);

    // The phone's entry takes over the new file, and the old file's row is deleted.
    later();
    await phone.importFile('novel, new edition.epub', second);
    expect(only(phone).hash).not.toBe(old.hash);
    await settleBoth();
    expect(only(pc)).toMatchObject({ hash: old.hash, filePath: old.filePath });

    later();
    await readTo(phone, 60);
    await settleBoth();
    expect((await place(pc)).page).toBe(60);
    later();
    await readTo(pc, 65);
    await settleBoth();
    expect((await place(phone)).page).toBe(65);
    only(phone);
  });

  test('a book deleted on one device goes from the other, as before', async () => {
    await phone.importFile('novel.epub', first);
    later();
    await pc.importFile('novel.epub', first);
    await settleBoth();
    later();
    const { hash } = only(phone);
    await changeRow(phone, hash, { deletedAt: Date.now(), updatedAt: Date.now() });
    await settleBoth();
    expect(pc.library).toEqual([]);
  });

  test('other books are left alone', async () => {
    await phone.importFile('novel.epub', first);
    later();
    await pc.importFile('other.epub', await makeEpub('Another Novel', 'text'));
    later();
    await readTo(phone, 40);
    await settleBoth();
    expect(only(pc).progress).toBeUndefined();
    const index = storage.json<RemoteLibraryIndex>('library.json');
    expect(index.books).toHaveLength(2);
  });
});
