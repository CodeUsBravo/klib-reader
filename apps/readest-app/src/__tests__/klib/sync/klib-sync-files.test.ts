import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PairedAudiobook } from '@/types/book';
import type { ImportedDictionary } from '@/services/dictionaries/types';
import { MemoryStorage } from './memoryStorage';
import { makeBook, removeDevices, settle, settleWith, TestDevice } from './testDevice';

const NOW = Date.UTC(2026, 11, 24, 10);
const connection = { type: 'wifi' };

describe('imported files between two devices', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    connection.type = 'wifi';
    Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
  });

  afterEach(async () => {
    vi.useRealTimers();
    delete (navigator as { connection?: unknown }).connection;
    localStorage.clear();
    await removeDevices();
  });

  const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);

  const importDictionary = async (device: TestDevice, name = 'Oxford', size = 10) => {
    const dictionary: ImportedDictionary = {
      id: `content-${name}`,
      contentId: `content-${name}`,
      kind: 'stardict',
      name,
      bundleDir: `local-${name}`,
      files: {
        ifo: `${name}.ifo`,
        idx: `${name}.idx`,
        dict: `${name}.dict`,
        idxOffsets: `${name}.idx.offsets`,
      },
      addedAt: Date.now(),
    };
    await device.use(async () => {
      await device.appService.createDir(dictionary.bundleDir, 'Dictionaries', true);
      for (const file of Object.values(dictionary.files)) {
        await device.appService.writeFile(
          `${dictionary.bundleDir}/${file}`,
          'Dictionaries',
          `${file}${'x'.repeat(size)}`,
        );
      }
      const store = device.app.useCustomDictionaryStore.getState();
      store.addDictionary(dictionary);
      await store.saveCustomDictionaries(device.env);
    });
    return dictionary;
  };

  const importTexture = async (device: TestDevice) => {
    await device.use(async () => {
      await device.appService.createDir('pic', 'Images', true);
      await device.appService.writeFile('pic/Paper.png', 'Images', 'a picture');
      const store = device.app.useCustomTextureStore.getState();
      const texture = store.addTexture('pic/Paper.png', {
        name: 'Paper',
        contentId: 'content-paper',
        bundleDir: 'pic',
      });
      await store.saveCustomTextures(device.env);
      await device.changeView({ backgroundTextureId: texture.id });
    });
  };

  const dictionariesOf = (device: TestDevice) =>
    device.use(async () => {
      await device.app.useCustomDictionaryStore.getState().loadCustomDictionaries(device.env);
      return device.app.useCustomDictionaryStore
        .getState()
        .dictionaries.filter((dictionary) => !dictionary.deletedAt);
    });

  test('a dictionary imported on the phone works on the PC', async () => {
    await importDictionary(phone);
    await settle(storage, phone, pc);
    const [dictionary] = await dictionariesOf(pc);
    expect(dictionary).toMatchObject({ name: 'Oxford', contentId: 'content-Oxford' });
    expect(dictionary!.unavailable).toBeFalsy();
    for (const file of ['Oxford.ifo', 'Oxford.idx', 'Oxford.dict', 'Oxford.idx.offsets']) {
      expect(
        await pc.appService.readFile(`${dictionary!.bundleDir}/${file}`, 'Dictionaries', 'text'),
      ).toBe(`${file}${'x'.repeat(10)}`);
    }
    expect(await pc.appService.exists(`${dictionary!.bundleDir}.part`, 'Dictionaries')).toBe(false);
    // After a restart too.
    await pc.start();
    expect((await dictionariesOf(pc))[0]!.unavailable).toBeFalsy();
    storage.writes = [];
    storage.reads = [];
    for (const device of [phone, pc]) await device.sync(storage);
    expect(storage.writes).toEqual([]);
    expect(storage.reads).toEqual([]);
  });

  test('a dictionary deleted on one device is gone from both, and from the storage', async () => {
    await importDictionary(phone);
    await settle(storage, phone, pc);
    const [dictionary] = await dictionariesOf(pc);
    later();
    await phone.use(async () => {
      const store = phone.app.useCustomDictionaryStore.getState();
      store.removeDictionary('content-Oxford');
      await store.saveCustomDictionaries(phone.env);
    });
    await settle(storage, phone, pc);
    expect(await dictionariesOf(pc)).toEqual([]);
    expect(await pc.appService.exists(dictionary!.bundleDir, 'Dictionaries')).toBe(false);
    expect([...storage.files.keys()].filter((path) => path.includes('/dictionaries/'))).toEqual([]);
    // Imported again, it comes back.
    later();
    await importDictionary(pc);
    await settle(storage, phone, pc);
    expect((await dictionariesOf(phone)).map((d) => [d.name, !!d.unavailable])).toEqual([
      ['Oxford', false],
    ]);
  });

  test('imports that only left the list a window holds come back', async () => {
    await importDictionary(phone);
    await importTexture(phone);
    await settle(storage, phone, pc);
    const [dictionary] = await dictionariesOf(phone);
    later();
    // A window that loaded its lists before these came saves one of them.
    await pc.change({ customDictionaries: [], customTextures: [] });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect((await dictionariesOf(device)).map((d) => [d.name, !!d.unavailable])).toEqual([
        ['Oxford', false],
      ]);
      const [texture] = device.settings.customTextures!;
      expect(await device.appService.readFile(texture!.path, 'Images', 'text')).toBe('a picture');
    }
    expect((await dictionariesOf(phone))[0]!.bundleDir).toBe(dictionary!.bundleDir);
  });

  test('a newer import takes the place of the older one everywhere', async () => {
    const older = await importDictionary(phone);
    await importTexture(phone);
    await settle(storage, phone, pc);
    later();
    await phone.use(async () => {
      const newer = { ...older, id: 'content-2', contentId: 'content-2', bundleDir: 'local-2' };
      await phone.appService.createDir('local-2', 'Dictionaries', true);
      for (const file of Object.values(newer.files)) {
        await phone.appService.writeFile(`local-2/${file}`, 'Dictionaries', 'second edition');
      }
      const dictionaries = phone.app.useCustomDictionaryStore.getState();
      dictionaries.replaceDictionaries([older.id], newer);
      await dictionaries.saveCustomDictionaries(phone.env);
      await phone.appService.createDir('pic2', 'Images', true);
      await phone.appService.writeFile('pic2/Paper.png', 'Images', 'another picture');
      const textures = phone.app.useCustomTextureStore.getState();
      const fields = { name: 'Paper', contentId: 'content-paper-2', bundleDir: 'pic2' };
      textures.addTexture('pic2/Paper.png', fields);
      await textures.saveCustomTextures(phone.env);
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect((await dictionariesOf(device)).map((d) => d.contentId)).toEqual(['content-2']);
      const textures = device.settings.customTextures!.filter((texture) => !texture.deletedAt);
      expect(textures.map((texture) => texture.contentId)).toEqual(['content-paper-2']);
    }
    const [texture] = pc.settings.customTextures!;
    expect(await pc.appService.readFile(texture!.path, 'Images', 'text')).toBe('another picture');
    const kept = [...storage.files.keys()].filter((name) => /content-(Oxford|paper)\//.test(name));
    expect(kept).toEqual([]);
  });

  test('a background picture arrives with the choice of it', async () => {
    await importTexture(phone);
    await settle(storage, phone, pc);
    const texture = pc.settings.customTextures!.find((t) => t.name === 'Paper')!;
    expect(texture.unavailable).toBeFalsy();
    expect(pc.settings.globalViewSettings.backgroundTextureId).toBe(texture.id);
    expect(await pc.appService.readFile(texture.path, 'Images', 'text')).toBe('a picture');
  });

  test('a download cut short is tried again, and never used half', async () => {
    await importDictionary(phone);
    await phone.sync(storage);
    const read = storage.readBinary.bind(storage);
    storage.readBinary = async (path) => {
      if (path.endsWith('.dict')) throw new Error('cut off');
      return read(path);
    };
    await expect(pc.sync(storage)).rejects.toThrow('cut off');
    expect((await dictionariesOf(pc))[0]!.unavailable).toBe(true);
    await pc.start();
    expect((await dictionariesOf(pc))[0]!.unavailable).toBe(true);
    storage.readBinary = read;
    storage.reads = [];
    await pc.sync(storage);
    expect((await dictionariesOf(pc))[0]!.unavailable).toBeFalsy();
    // What had arrived isn't fetched twice.
    expect(storage.reads.filter((path) => path.endsWith('.ifo'))).toEqual([]);
  });

  test('large files wait for Wi-Fi', async () => {
    connection.type = 'cellular';
    await importDictionary(phone, 'Big', 2_000_000);
    await importTexture(phone);
    await phone.sync(storage);
    const stored = () => [...storage.files.keys()].map((path) => path.split('/')[2]);
    expect(stored()).toContain('backgrounds');
    expect(stored()).not.toContain('dictionaries');
    connection.type = 'wifi';
    await settle(storage, phone, pc);
    expect((await dictionariesOf(pc))[0]!.unavailable).toBeFalsy();
  });

  describe('recordings paired with ebooks', () => {
    const novel = makeBook('novel');
    const recording = (createdAt: number, name = 'one.mp3'): PairedAudiobook => ({
      version: 1,
      title: name,
      files: [{ id: 'f1', name, path: `novel/audiobook/${createdAt}-f1-${name}`, duration: 60 }],
      chapters: [],
      mappings: [],
      createdAt,
    });
    const withFiles = { sendBookFiles: true };

    const pair = async (device: TestDevice, audiobook: PairedAudiobook) => {
      await device.use(async () => {
        await device.appService.createDir('novel/audiobook', 'Books', true);
        for (const { path } of audiobook.files) {
          await device.appService.writeFile(path, 'Books', `sound of ${path}`);
        }
      });
      await device.changeBook(novel, (config) => {
        config.audiobook = audiobook;
      });
    };
    const fetch = (device: TestDevice) =>
      device.use(() => device.app.fetchRecording(device.pass(storage), 'novel'));

    beforeEach(async () => {
      await phone.addBooks(novel);
      await pc.addBooks(novel);
    });

    test('is sent with the books and fetched when asked for', async () => {
      const audiobook = recording(NOW);
      await pair(phone, audiobook);
      await settle(storage, phone, pc);
      expect(storage.writes.some((path) => path.includes('/recordings/'))).toBe(false);
      expect(await fetch(pc)).toBe(false);

      await settleWith(withFiles, storage, phone, pc);
      // Not here yet: the book opens without it, and reading it changes nothing.
      expect((await pc.config(novel)).audiobook).toBeUndefined();
      await pc.changeBook(novel, (config) => {
        config.viewSettings = { ...config.viewSettings, lineHeight: 2 };
      });
      await settleWith(withFiles, storage, phone, pc);
      expect((await phone.config(novel)).audiobook).toEqual(audiobook);

      expect(await fetch(pc)).toBe(true);
      expect((await pc.config(novel)).audiobook).toEqual(audiobook);
      expect(await pc.appService.readFile(audiobook.files[0]!.path, 'Books', 'text')).toContain(
        'sound of',
      );
    });

    test('another recording, or none, frees the old one everywhere', async () => {
      const first = recording(NOW);
      await pair(phone, first);
      await settleWith(withFiles, storage, phone, pc);
      await fetch(pc);
      later();
      const second = recording(NOW + 60_000, 'two.mp3');
      await pair(phone, second);
      await settleWith(withFiles, storage, phone, pc);
      // The PC plays the first until it has the second.
      expect((await pc.config(novel)).audiobook).toEqual(first);
      await fetch(pc);
      expect((await pc.config(novel)).audiobook).toEqual(second);
      expect(await pc.appService.exists(first.files[0]!.path, 'Books')).toBe(false);
      expect([...storage.files.keys()].filter((path) => path.includes('one.mp3'))).toEqual([]);

      later();
      await pc.changeBook(novel, (config) => {
        delete config.audiobook;
      });
      await settleWith(withFiles, storage, phone, pc);
      expect((await phone.config(novel)).audiobook).toBeUndefined();
      expect(await phone.appService.exists('novel/audiobook', 'Books')).toBe(false);
      expect([...storage.files.keys()].filter((path) => path.includes('recordings'))).toEqual([]);
    });

    test('a streamed one needs no files', async () => {
      const streamed: PairedAudiobook = {
        ...recording(NOW),
        source: { kind: 'audiobookshelf', serverId: 's', itemId: 'i', tracks: [] },
      };
      await phone.changeBook(novel, (config) => {
        config.audiobook = streamed;
      });
      await settle(storage, phone, pc);
      expect((await pc.config(novel)).audiobook).toEqual(streamed);
    });
  });
});
