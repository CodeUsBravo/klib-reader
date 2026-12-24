import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PageStatEvent } from '@/types/statistics';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, settle, TestDevice } from './testDevice';

const NOW = Date.UTC(2026, 11, 24, 10) / 1000;
const DAY = 86_400;

describe('reading statistics between two devices', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW * 1000 });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const device of [phone, pc]) await (await stats(device)).close();
    localStorage.clear();
    await removeDevices();
  });

  const stats = (device: TestDevice) => device.app.StatisticsDb.open(device.appService);
  const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);
  const event = (page: number, startTime: number, duration = 30): PageStatEvent => ({
    bookMd5: '',
    page,
    startTime,
    duration,
    totalPages: 300,
  });
  const read = async (device: TestDevice, book: string, ...events: PageStatEvent[]) =>
    (await stats(device)).recordEvents(
      { bookMd5: book, title: `Title ${book}`, authors: 'Author' },
      events,
    );
  const totals = async (device: TestDevice) => {
    const books = await (await stats(device)).getBookStats();
    return Object.fromEntries(
      books.map(({ md5, title, seconds, pages }) => [md5, { title, seconds, pages }]),
    );
  };

  test('reading on both devices adds up, once, over months and years', async () => {
    await read(phone, 'a', event(1, NOW - 400 * DAY), event(2, NOW - 40 * DAY), event(3, NOW));
    await read(pc, 'a', event(3, NOW - 100), event(4, NOW - 50));
    await read(pc, 'b', event(1, NOW - 20));
    await settle(storage, phone, pc);
    const expected = {
      a: { title: 'Title a', seconds: 150, pages: 4 },
      b: { title: 'Title b', seconds: 30, pages: 1 },
    };
    expect(await totals(phone)).toEqual(expected);
    expect(await totals(pc)).toEqual(expected);
    // Syncing again, or reading everything again, changes nothing.
    for (const device of [phone, pc]) await device.sync(storage, { fullSync: true });
    expect(await totals(phone)).toEqual(expected);
    expect(await totals(pc)).toEqual(expected);
  });

  test('only the month that changed is sent again', async () => {
    await read(phone, 'a', event(1, NOW - 400 * DAY), event(2, NOW - 40 * DAY));
    await settle(storage, phone, pc);
    storage.writes = [];
    storage.reads = [];
    await read(phone, 'a', event(9, NOW));
    await phone.sync(storage);
    expect(storage.writes).toEqual(['/Readest/statistics/2026-12.json']);
    expect(storage.reads).toEqual([]);
  });

  test('a page still open that was synced early keeps its full time', async () => {
    await read(phone, 'a', event(1, NOW, 10));
    await settle(storage, phone, pc);
    await read(phone, 'a', event(1, NOW, 95));
    await settle(storage, phone, pc);
    expect((await totals(pc))['a']!.seconds).toBe(95);
  });

  test('reading speed goes along', async () => {
    const speed = {
      lang: 'en',
      unit: 'words' as const,
      count: 250,
      durationMs: 60_000,
      startTimeMs: NOW * 1000,
    };
    await read(phone, 'a', { ...event(1, NOW), speed: [speed] });
    await settle(storage, phone, pc);
    expect((await (await stats(pc)).getBookEvents('a'))[0]!.speed).toEqual([speed]);
    expect(await (await stats(pc)).getReadingSpeedTotals()).toEqual(
      await (await stats(phone)).getReadingSpeedTotals(),
    );
  });

  test('a book’s deleted statistics go everywhere, and new reading counts', async () => {
    await read(phone, 'a', event(1, NOW - 40 * DAY), event(2, NOW - DAY));
    await read(phone, 'b', event(1, NOW - DAY));
    await settle(storage, phone, pc);
    later();
    await (await stats(pc)).deleteBook('a');
    // Read on the phone before it hears of it: earlier reading goes, later stays.
    await read(phone, 'a', event(3, NOW - 600));
    later();
    await read(phone, 'a', event(4, NOW + 110, 20));
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      const all = await totals(device);
      expect(all['a']).toMatchObject({ seconds: 20, pages: 1 });
      expect(all['b']).toMatchObject({ seconds: 30 });
    }
    expect(storage.text()).not.toContain(`[1,${NOW - 40 * DAY},`);
  });

  test('merged books are merged everywhere, late reading of the old one too', async () => {
    await read(phone, 'old', event(1, NOW - 2 * DAY), event(2, NOW - DAY));
    await read(phone, 'new', event(5, NOW - 100));
    await settle(storage, phone, pc);
    later();
    await (await stats(phone)).mergeBook('old', {
      bookMd5: 'new',
      title: 'Title new',
      authors: 'Author',
    });
    await read(pc, 'old', event(3, NOW - 500));
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(await totals(device)).toEqual({ new: { title: 'Title new', seconds: 120, pages: 4 } });
    }
    // And back the other way.
    later();
    await (await stats(pc)).mergeBook('new', {
      bookMd5: 'old',
      title: 'Title old',
      authors: 'Author',
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(await totals(device)).toEqual({ old: { title: 'Title old', seconds: 120, pages: 4 } });
    }
  });

  test('statistics restored from a backup after a deletion come back everywhere', async () => {
    await read(phone, 'a', event(1, NOW - DAY));
    await read(phone, 'b', event(1, NOW - DAY));
    await settle(storage, phone, pc);
    const backup = await (await stats(phone)).getEventsForPush(0);
    later();
    await (await stats(phone)).deleteBook('a');
    await (await stats(phone)).mergeBook('b', { bookMd5: 'c', title: 'C', authors: '' });
    await settle(storage, phone, pc);
    expect(Object.keys(await totals(pc))).toEqual(['c']);
    later();
    await (await stats(phone)).restoreEvents(backup.books, backup.events);
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      const all = await totals(device);
      expect(Object.keys(all).sort()).toEqual(['a', 'c']);
      expect(all['c']!.seconds).toBe(30);
    }
  });
});
