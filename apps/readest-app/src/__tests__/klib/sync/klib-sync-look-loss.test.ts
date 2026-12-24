import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BookConfig, PairedAudiobook } from '@/types/book';
import { MemoryStorage } from './memoryStorage';
import { makeBook, removeDevices, settleWith, TestDevice } from './testDevice';

const NOW = Date.UTC(2026, 11, 24, 10);
const novel = makeBook('novel');
const withFiles = { sendBookFiles: true };
const path = `novel/audiobook/${NOW}-f1-one.mp3`;
const audiobook: PairedAudiobook = {
  version: 1,
  title: 'one',
  chapters: [],
  mappings: [],
  createdAt: NOW,
  files: [{ id: 'f1', name: 'one.mp3', path, duration: 60 }],
};

/**
 * A look that is missing from a book's config was not always removed by the
 * reader. Taken for that, it goes everywhere, with the recording's files.
 */
describe('a look the reader never removed stays on every device', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
    await phone.addBooks(novel);
    await pc.addBooks(novel);
  });

  afterEach(async () => {
    vi.useRealTimers();
    localStorage.clear();
    await removeDevices();
  });

  const later = () => vi.setSystemTime(Date.now() + 60_000);
  const settle = () => settleWith(withFiles, storage, phone, pc);
  const setFontSize = (device: TestDevice, defaultFontSize: number) =>
    device.changeBook(novel, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize };
    });
  const fontSizeOn = async (device: TestDevice) =>
    (await device.config(novel)).viewSettings!.defaultFontSize;

  const pairOnPhone = async () => {
    await phone.use(async () => {
      await phone.appService.createDir('novel/audiobook', 'Books', true);
      await phone.appService.writeFile(path, 'Books', 'sound');
    });
    await phone.changeBook(novel, (config) => {
      config.audiobook = audiobook;
    });
    await setFontSize(phone, 27);
  };
  const turnPage = (device: TestDevice, open: BookConfig) =>
    device.appService.saveBookConfig(
      novel,
      { ...open, location: 'next', updatedAt: Date.now() },
      device.settings,
    );
  const expectAllOnPhone = async () => {
    expect(await phone.appService.exists(path, 'Books')).toBe(true);
    expect((await phone.config(novel)).audiobook).toEqual(audiobook);
    expect(await fontSizeOn(phone)).toBe(27);
    expect([...storage.files.keys()].some((name) => name.includes('one.mp3'))).toBe(true);
  };

  test('when a page is turned while the sync takes the look in', async () => {
    await settle();
    const open = await pc.config(novel);
    later();
    await pairOnPhone();
    await phone.sync(storage, withFiles);
    later();
    const write = pc.appService.writeFile.bind(pc.appService);
    const turns: Promise<unknown>[] = [];
    pc.appService.writeFile = async (...args: Parameters<typeof write>) => {
      await write(...args);
      if (!turns.length && args[0] === 'klib-book-looks.json') turns.push(turnPage(pc, open));
    };
    await pc.sync(storage, withFiles);
    await Promise.all(turns);
    expect(turns).toHaveLength(1);
    await settle();
    await expectAllOnPhone();
    expect(await fontSizeOn(pc)).toBe(27);
  });

  test('when a window has had the book open since before the look came', async () => {
    await settle();
    const open = await pc.config(novel);
    later();
    await pairOnPhone();
    await settle();
    for (let page = 0; page < 3; page++) {
      later();
      await pc.use(() => turnPage(pc, open));
    }
    await settle();
    await expectAllOnPhone();
  });

  test("when the book's config file is damaged", async () => {
    await pairOnPhone();
    await settle();
    later();
    await pc.appService.writeFile('novel/config.json', 'Books', '{"viewSettings":');
    await pc.start();
    expect(await fontSizeOn(pc)).toBe(27);
    await pc.changeBook(novel, (config) => {
      config.location = 'next';
    });
    await settle();
    await expectAllOnPhone();
  });

  test('when the config file cannot be read for a moment', async () => {
    await pairOnPhone();
    await settle();
    later();
    await pc.start();
    const { fs } = pc.appService as unknown as {
      fs: { readFile: (...args: unknown[]) => Promise<unknown> };
    };
    const read = fs.readFile.bind(fs);
    let failed = 0;
    fs.readFile = async (...args) => {
      if (!failed && args[0] === 'novel/config.json') {
        failed++;
        throw new Error('busy');
      }
      return read(...args);
    };
    await pc.changeBook(novel, (config) => {
      config.location = 'next';
    });
    expect(failed).toBe(1);
    await settle();
    await expectAllOnPhone();
  });

  test('when every other book gets the same font size for a while', async () => {
    await pairOnPhone();
    await settle();
    later();
    await pc.changeView({ defaultFontSize: 27 });
    await pc.changeBook(novel, (config) => {
      config.location = 'next';
    });
    await settle();
    later();
    await phone.changeView({ defaultFontSize: 18 });
    await settle();
    await expectAllOnPhone();
    expect(await fontSizeOn(pc)).toBe(27);
  });

  test('a damaged config file is not written over, and does not stop the sync', async () => {
    const other = makeBook('other');
    await phone.addBooks(other);
    await pc.addBooks(other);
    await pc.appService.writeFile('other/config.json', 'Books', '{"booknotes":[');
    await phone.changeBook(other, (config) => {
      config.viewSettings = { ...config.viewSettings, defaultFontSize: 30 };
    });
    await pairOnPhone();
    await settle();
    expect(await fontSizeOn(pc)).toBe(27);
    expect(await pc.appService.readFile('other/config.json', 'Books', 'text')).toBe(
      '{"booknotes":[',
    );
  });

  test('while what the reader does change or remove still goes everywhere', async () => {
    await pairOnPhone();
    await settle();
    const open = await pc.config(novel);
    later();
    const larger = { ...open, viewSettings: { ...open.viewSettings!, defaultFontSize: 31 } };
    await pc.use(() => turnPage(pc, larger));
    // Turning pages after that doesn't choose it again: the phone's later choice wins.
    later();
    await setFontSize(phone, 22);
    later();
    await pc.use(() => turnPage(pc, larger));
    await settle();
    expect(await fontSizeOn(phone)).toBe(22);
    expect(await fontSizeOn(pc)).toBe(22);

    later();
    await phone.changeBook(novel, (config) => {
      delete config.audiobook;
      config.viewSettings!.defaultFontSize = phone.settings.globalViewSettings.defaultFontSize;
    });
    await settle();
    expect((await pc.config(novel)).audiobook).toBeUndefined();
    expect([...storage.files.keys()].some((name) => name.includes('one.mp3'))).toBe(false);
    expect(await fontSizeOn(pc)).toBe(pc.settings.globalViewSettings.defaultFontSize);
  });
});
