import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, settle, TestDevice } from './testDevice';

let storage: MemoryStorage;
let phone: TestDevice;
let pc: TestDevice;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:00:00Z') });
  storage = new MemoryStorage();
  phone = await TestDevice.create({ phone: true });
  pc = await TestDevice.create();
});

afterEach(async () => {
  vi.useRealTimers();
  localStorage.clear();
  await removeDevices();
});

const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);

describe('dictionary words between two devices', () => {
  const words = (device: TestDevice) => device.app.useVocabularyStore.getState();
  const lookUp = (device: TestDevice, word: string, sentence: string) =>
    words(device).recordLookup({
      word,
      lang: 'en',
      occurrence: { sentence, bookHash: 'book', at: Date.now() },
    });

  test('words, sentences, marks and notes from both devices are joined', async () => {
    lookUp(phone, 'ember', 'An ember glowed.');
    await settle(storage, phone, pc);
    later();
    words(phone).setNote('en:ember', 'brasa');
    lookUp(phone, 'ember', 'The last ember died.');
    later();
    words(pc).setState('en:ember', 'learning');
    lookUp(pc, 'gale', 'A gale rose.');
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      const { entries } = words(device);
      expect(entries['en:ember']).toMatchObject({ note: 'brasa', state: 'learning' });
      expect(entries['en:ember']!.occurrences.map((o) => o.sentence)).toEqual([
        'The last ember died.',
        'An ember glowed.',
      ]);
      expect(entries['en:gale']).toBeDefined();
    }
  });

  test('a note taken off, and a deleted word, stay gone', async () => {
    lookUp(phone, 'ember', 'An ember glowed.');
    words(phone).setNote('en:ember', 'brasa');
    lookUp(phone, 'gale', 'A gale rose.');
    await settle(storage, phone, pc);
    later();
    words(pc).setNote('en:ember', '');
    words(pc).remove('en:gale');
    await settle(storage, phone, pc);
    expect(words(phone).entries['en:ember']!.note).toBeUndefined();
    expect(words(phone).entries['en:gale']!.deletedAt).toBeTruthy();
    // Looked up again on the phone, it is back on both, with the new sentence only.
    later();
    lookUp(phone, 'gale', 'Another gale.');
    await settle(storage, phone, pc);
    expect(words(pc).entries['en:gale']).toMatchObject({ deletedAt: null });
    expect(words(pc).entries['en:gale']!.occurrences).toHaveLength(1);
  });

  test('synced words are still there after a restart', async () => {
    lookUp(phone, 'ember', 'An ember glowed.');
    await settle(storage, phone, pc);
    await pc.start();
    expect(words(pc).entries['en:ember']!.word).toBe('ember');
  });
});

describe('shelves between two devices', () => {
  const shelves = (device: TestDevice) =>
    device.use(() =>
      device.app.readBookshelves(device.settings).map((shelf) => shelf.name || shelf.id),
    );
  const add = (device: TestDevice, name: string, id: string) =>
    device.use(async () => {
      const { createBookshelf } = await import('@/services/bookshelves/definitions');
      const base = device.app.readBookshelves(device.settings);
      await device.app.saveBookshelfDraft(device.env, base, [...base, createBookshelf(name, id)]);
    });
  const FIRST = '11111111-1111-4111-8111-111111111111';
  const SECOND = '22222222-2222-4222-8222-222222222222';

  test('new shelves and their order arrive, and a deleted one goes', async () => {
    await settle(storage, phone, pc);
    later();
    await add(phone, 'Science fiction', FIRST);
    await add(pc, 'To lend', SECOND);
    await settle(storage, phone, pc);
    expect(await shelves(phone)).toEqual(await shelves(pc));
    expect(await shelves(pc)).toEqual(expect.arrayContaining(['Science fiction', 'To lend']));

    later();
    await phone.use(async () => {
      const base = phone.app.readBookshelves(phone.settings);
      const moved = base.filter((s) => s.id !== SECOND);
      moved.unshift(...moved.splice(-1));
      await phone.app.saveBookshelfDraft(phone.env, base, moved);
    });
    await settle(storage, phone, pc);
    expect(await shelves(pc)).toEqual(await shelves(phone));
    expect(await shelves(pc)).not.toContain('To lend');
  });

  test('a built-in shelf changed before the update wins over an untouched one', async () => {
    // Older settings: the Recent shelf turned on, before shelves kept times.
    const older = await TestDevice.create();
    await older.use(async () => {
      const { bookshelves: _bookshelves, ...rest } = older.settings;
      const { rm, writeFile } = await import('node:fs/promises');
      await rm(`${older.root}/settings.json.bak`, { force: true });
      await writeFile(
        `${older.root}/settings.json`,
        JSON.stringify({ ...rest, libraryRecentShelfEnabled: true }),
      );
    });
    await older.start();
    await settle(storage, pc, older);
    const recent = pc.app
      .readBookshelves(pc.settings)
      .find((shelf) => shelf.sort.by === 'updated' && !shelf.exclusive);
    expect(recent?.enabled).toBe(true);
  });
});
