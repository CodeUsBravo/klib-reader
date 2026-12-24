import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BookConfig, ProofreadRule } from '@/types/book';
import { MemoryStorage } from './memoryStorage';
import { makeBook, removeDevices, settle, TestDevice } from './testDevice';

const NOW = Date.UTC(2026, 11, 24, 10);

describe("books' looks between two devices", () => {
  const novel = makeBook('novel');
  const comic = makeBook('comic', { format: 'CBZ' });
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
    await phone.addBooks(novel, comic);
    await pc.addBooks(novel, comic);
  });

  afterEach(async () => {
    vi.useRealTimers();
    localStorage.clear();
    await removeDevices();
  });

  const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);
  const view = async (device: TestDevice, book = novel) =>
    (await device.config(book)).viewSettings!;
  const rule = (id: string, replacement: string): ProofreadRule => ({
    id,
    scope: 'book',
    pattern: 'teh',
    replacement,
    enabled: true,
    isRegex: false,
    order: 1,
  });
  const fileOf = async (device: TestDevice, book = novel) =>
    JSON.parse(
      (await device.appService.readFile(`${book.hash}/config.json`, 'Books', 'text')) as string,
    ) as BookConfig;

  test('a look chosen on one device reaches the other, in its files too', async () => {
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27, lineHeight: 2 };
      config.searchConfig = { ...config.searchConfig, mode: 'whole-words' };
      config.hardcover = { bookId: 7, title: 'Novel' };
      config.location = 'phone place';
    });
    await phone.changeBook(comic, (config) => {
      config.viewSettings = { ...config.viewSettings, zoomMode: 'fit-width' };
    });
    await settle(storage, phone, pc);
    expect(await view(pc)).toMatchObject({ defaultFontSize: 27, lineHeight: 2 });
    expect(await view(pc, comic)).toMatchObject({ zoomMode: 'fit-width' });
    const config = await pc.config(novel);
    expect(config.searchConfig?.mode).toBe('whole-words');
    expect(config.searchConfig?.matchWholeWords).toBe(true);
    expect(config.hardcover?.bookId).toBe(7);
    // The reading place is the library sync's.
    expect(config.location).toBeUndefined();
    expect((await fileOf(pc)).viewSettings).toEqual({ defaultFontSize: 27, lineHeight: 2 });
  });

  test('each setting is its own: both devices keep what they changed', async () => {
    await settle(storage, phone, pc);
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27, overrideFont: true };
    });
    later();
    await pc.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, lineHeight: 2.2, defaultFontSize: 30 };
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(await view(device)).toMatchObject({
        overrideFont: true,
        lineHeight: 2.2,
        defaultFontSize: 30,
      });
    }
    // Back to what all books have: that is a change too.
    later();
    await phone.changeBook(novel, (config) => {
      const { defaultFontSize } = phone.settings.globalViewSettings;
      config.viewSettings = { ...config.viewSettings, defaultFontSize };
    });
    await settle(storage, phone, pc);
    expect((await fileOf(pc)).viewSettings).toEqual({ overrideFont: true, lineHeight: 2.2 });
  });

  test('font size and margins can stay separate', async () => {
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27, lineHeight: 2 };
    });
    for (const device of [phone, pc]) await device.sync(storage, { sameTextSize: false });
    const { defaultFontSize } = pc.settings.globalViewSettings;
    expect(await view(pc)).toMatchObject({ defaultFontSize, lineHeight: 2 });
    expect(storage.text()).not.toContain('defaultFontSize');
  });

  test('looks from before the update are taken in; the book read last wins', async () => {
    // As an older version left the files.
    const write = (device: TestDevice, config: Partial<BookConfig>) =>
      device.appService.writeFile('novel/config.json', 'Books', JSON.stringify(config));
    await write(phone, { updatedAt: NOW - 5000, viewSettings: { defaultFontSize: 22 } });
    await write(pc, {
      updatedAt: NOW - 1000,
      viewSettings: { defaultFontSize: 25, lineHeight: 1.9 },
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(await view(device)).toMatchObject({ defaultFontSize: 25, lineHeight: 1.9 });
    }
  });

  test('a book that comes to a device later brings its look', async () => {
    const other = makeBook('other');
    await phone.addBooks(other);
    await phone.changeBook(other, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 31 };
    });
    await settle(storage, phone, pc);
    await pc.start();
    await pc.addBooks(other);
    expect(await view(pc, other)).toMatchObject({ defaultFontSize: 31 });
  });

  test("a book's own text replacements merge one by one, deletions too", async () => {
    await phone.changeBook(novel, (config) => {
      config.viewSettings = {
        ...config.viewSettings,
        proofreadRules: [rule('a', 'the'), rule('b', 'thee')],
      };
    });
    await settle(storage, phone, pc);
    later();
    await pc.changeBook(novel, (config) => {
      config.viewSettings!.proofreadRules = [
        ...config.viewSettings!.proofreadRules!,
        rule('c', 'ten'),
      ];
    });
    await phone.changeBook(novel, (config) => {
      config.viewSettings!.proofreadRules = config.viewSettings!.proofreadRules!.map((r) =>
        r.id === 'a' ? { ...r, deletedAt: Date.now() } : r,
      );
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      const rules = (await view(device)).proofreadRules!.filter((r) => !r.deletedAt);
      expect(rules.map((r) => r.id).sort()).toEqual(['b', 'c']);
    }
  });

  test('an open book takes over the new look, and keeps its place and its time', async () => {
    await settle(storage, phone, pc);
    const config = await pc.config(novel);
    const key = 'novel-1';
    pc.app.useBookDataStore.setState({
      booksData: {
        novel: {
          id: 'novel',
          book: novel,
          file: null,
          bookDoc: null,
          isFixedLayout: false,
          config: { ...config, location: 'here', updatedAt: 77 },
        },
      },
    });
    pc.app.useReaderStore.setState({
      bookKeys: [key],
      viewStates: { [key]: { isPrimary: true, viewSettings: config.viewSettings } } as never,
    });
    await phone.changeBook(novel, (c) => {
      c.viewSettings = { ...c.viewSettings, defaultFontSize: 27 };
    });
    await settle(storage, phone, pc);
    expect(pc.app.useReaderStore.getState().getViewSettings(key)?.defaultFontSize).toBe(27);
    const open = pc.app.useBookDataStore.getState().getConfig(key)!;
    expect(open).toMatchObject({ location: 'here', updatedAt: 77 });
    expect(open.viewSettings?.defaultFontSize).toBe(27);
    // Its next page turn doesn't send the old look back.
    later();
    await pc.use(() => pc.appService.saveBookConfig(novel, open, pc.settings));
    await settle(storage, phone, pc);
    expect(await view(phone)).toMatchObject({ defaultFontSize: 27 });
  });

  test('a look changed while the library syncs is kept', async () => {
    const store = pc.app.createAppLocalStore({
      appService: pc.appService,
      settings: pc.settings,
      envConfig: pc.env,
    });
    const before = await pc.use(() => store.loadConfig(novel));
    await pc.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27 };
    });
    later();
    await pc.use(() => store.saveBookConfig(novel, { ...before!, location: 'from the cloud' }));
    expect(await view(pc)).toMatchObject({ defaultFontSize: 27 });
    expect((await fileOf(pc)).location).toBe('from the cloud');
  });

  test('erasing a book erases its look everywhere', async () => {
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27 };
    });
    await settle(storage, phone, pc);
    later();
    await phone.use(() => phone.appService.deleteBook(novel, 'purge'));
    await settle(storage, phone, pc);
    const { defaultFontSize } = pc.settings.globalViewSettings;
    expect(await view(pc)).toMatchObject({ defaultFontSize });
  });

  test('a look a backup brings back stays, and reaches the other device', async () => {
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 27 };
      config.progress = [9, 10];
      config.location = 'far';
    });
    const { createBackupZip, restoreFromBackupZip } = phone.app;
    const zip = await phone.use(() =>
      createBackupZip(phone.appService, { includeSettings: false }),
    );
    later();
    await phone.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 20 };
      config.progress = [1, 10];
      config.location = 'near';
    });
    await settle(storage, phone, pc);
    later();
    await phone.use(() => restoreFromBackupZip(phone.appService, new Blob([zip])));
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(await view(device)).toMatchObject({ defaultFontSize: 27 });
    }
  });
});
