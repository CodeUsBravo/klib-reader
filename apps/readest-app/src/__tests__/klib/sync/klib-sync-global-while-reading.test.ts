import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Book, ViewSettings } from '@/types/book';
import { getSharedViewSettings } from '@/utils/sharedViewSettings';
import { makeEpub } from './makeEpub';
import { MemoryStorage } from './memoryStorage';
import { makeBook, removeDevices, settle, TestDevice } from './testDevice';

const novel = makeBook('novel');
const KEY = 'novel-1';

/**
 * An open book holds a full copy of the settings it shares with the others. It
 * has to follow them the moment they come in: what differs from them when the
 * book is saved becomes its own, and goes to every device.
 */
describe('settings for all books that come in while a book is open', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 10) });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
  });

  afterEach(async () => {
    vi.useRealTimers();
    localStorage.clear();
    await removeDevices();
  });

  const later = () => vi.setSystemTime(Date.now() + 60_000);

  const addBook = async (book: Book) => {
    await phone.addBooks(book);
    await pc.addBooks(book);
    await settle(storage, phone, pc);
  };

  const openOnPc = async (book: Book) => {
    const config = await pc.config(book);
    pc.app.useBookDataStore.setState({
      booksData: {
        novel: { id: 'novel', book, file: null, bookDoc: null, isFixedLayout: false, config },
      },
    });
    pc.app.useReaderStore.setState({
      bookKeys: [KEY],
      viewStates: { [KEY]: { isPrimary: true, viewSettings: config.viewSettings } } as never,
    });
  };

  const turnPageOnPc = async (book: Book) => {
    const open = pc.app.useBookDataStore.getState().getConfig(KEY)!;
    await pc.appService.saveBookConfig(book, { ...open, location: 'next' }, pc.settings);
  };

  const changeOnPhone = async (patch: Partial<ViewSettings>) => {
    later();
    await phone.changeView(patch);
    await phone.sync(storage);
    later();
  };

  const viewOn = async (device: TestDevice, book: Book) =>
    (await device.config(book)).viewSettings!;

  test('a page turned while they are being saved does not keep the old ones', async () => {
    await addBook(novel);
    await openOnPc(novel);
    await changeOnPhone({ defaultFontSize: 27 });
    const save = pc.appService.saveSettings.bind(pc.appService);
    let turned = false;
    pc.appService.saveSettings = async (settings) => {
      if (!turned) await turnPageOnPc(novel);
      turned = true;
      await save(settings);
    };
    await pc.sync(storage);
    expect(turned).toBe(true);
    await settle(storage, phone, pc);

    expect(pc.settings.globalViewSettings.defaultFontSize).toBe(27);
    expect((await viewOn(phone, novel)).defaultFontSize).toBe(27);
    expect((await viewOn(pc, novel)).defaultFontSize).toBe(27);
  });

  test('a book that was still opening has the new ones', async () => {
    const file = await makeEpub('Novel', 'text');
    await phone.importFile('novel.epub', file);
    const book = await pc.importFile('novel.epub', file);
    await settle(storage, phone, pc);
    await changeOnPhone({ defaultFontSize: 27 });

    const load = pc.appService.loadBookContent.bind(pc.appService);
    pc.appService.loadBookContent = async (opened) => {
      const content = await load(opened);
      await pc.app.syncEverything(pc.pass(storage));
      return content;
    };
    const key = `${book.hash}-1`;
    await pc.use(() =>
      pc.app.useReaderStore.getState().initViewState(pc.env, book.hash, key, true),
    );
    const view = pc.app.useReaderStore.getState().getViewState(key)!;
    expect(view.error).toBeNull();
    expect(view.viewSettings!.defaultFontSize).toBe(27);

    later();
    const open = pc.app.useBookDataStore.getState().getConfig(key)!;
    await pc.appService.saveBookConfig(book, { ...open, location: 'next' }, pc.settings);
    await settle(storage, phone, pc);
    await changeOnPhone({ defaultFontSize: 30 });
    expect((await viewOn(phone, book)).defaultFontSize).toBe(30);
  });

  test("a book's own size stays its own when the shared one becomes the same", async () => {
    await addBook(novel);
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings!, defaultFontSize: 20 };
    });
    await settle(storage, phone, pc);
    await openOnPc(novel);

    for (const defaultFontSize of [20, 24]) {
      await changeOnPhone({ defaultFontSize });
      await pc.sync(storage);
      expect(pc.settings.globalViewSettings.defaultFontSize).toBe(defaultFontSize);
      expect(pc.app.useReaderStore.getState().getViewSettings(KEY)!.defaultFontSize).toBe(20);
      await turnPageOnPc(novel);
      await settle(storage, phone, pc);
      expect((await viewOn(phone, novel)).defaultFontSize).toBe(20);
      expect((await viewOn(pc, novel)).defaultFontSize).toBe(20);
    }
  });

  test('a book gives up its own size when the reader changes it for all books', async () => {
    await addBook(novel);
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings!, defaultFontSize: 20 };
    });
    await changeOnPhone({ defaultFontSize: 20 });
    await settle(storage, phone, pc);
    await openOnPc(novel);

    // As the settings screen does it, with the book open.
    const { getViewSettings, setViewSettings } = pc.app.useReaderStore.getState();
    await pc.changeView({ defaultFontSize: 24 });
    setViewSettings(KEY, { ...getViewSettings(KEY)!, defaultFontSize: 24 });
    await turnPageOnPc(novel);
    await settle(storage, phone, pc);
    expect((await viewOn(pc, novel)).defaultFontSize).toBe(24);
    expect((await viewOn(phone, novel)).defaultFontSize).toBe(24);
  });

  test('a PDF keeps what PDFs have instead of the shared ones', async () => {
    const pdf = makeBook('novel', { format: 'PDF' });
    await addBook(pdf);
    await openOnPc(pdf);
    const { overrideColor } = getSharedViewSettings(pdf, pc.settings);
    // To the value PDFs have, and away from it again.
    for (const value of [overrideColor, !overrideColor]) {
      await changeOnPhone({ overrideColor: value });
      await pc.sync(storage);
      expect(pc.settings.globalViewSettings.overrideColor).toBe(value);
      expect(pc.app.useReaderStore.getState().getViewSettings(KEY)!.overrideColor).toBe(
        overrideColor,
      );
    }
  });
});
