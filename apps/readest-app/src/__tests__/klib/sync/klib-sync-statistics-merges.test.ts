import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrate } from '@/services/database/migrate';
import { getMigrations } from '@/services/database/migrations';
import { NodeDatabaseService } from '@/services/database/nodeDatabaseService';
import type { SyncPass } from '@/services/klib/sync/pass';
import { syncStatistics } from '@/services/klib/sync/statistics';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { StatBook, StatBookMark } from '@/types/statistics';
import { MemoryStorage } from './memoryStorage';

// Merging, deleting and restoring books' statistics on devices that don't know
// yet what was done on the others: no reading is lost, and none counts twice.

const START = Date.UTC(2026, 11, 24, 10);
const nameOf = (bookMd5: string): StatBook => ({
  bookMd5,
  title: `Title ${bookMd5}`,
  authors: 'Author',
});

const opened: Device[] = [];

/** A device with only its statistics. */
class Device {
  private stored: [string, string][] = [];
  private constructor(readonly stats: StatisticsDb) {}

  static async create() {
    const db = await NodeDatabaseService.open(':memory:');
    await migrate(db, getMigrations('statistics'));
    const device = new Device(StatisticsDb.from(db));
    opened.push(device);
    return device;
  }

  async sync(storage: MemoryStorage) {
    vi.spyOn(StatisticsDb, 'open').mockResolvedValue(this.stats);
    localStorage.clear();
    for (const [key, value] of this.stored) localStorage.setItem(key, value);
    const entries = await storage.list('/Readest').catch(() => []);
    await syncStatistics({
      provider: storage,
      kind: 'webdav',
      strategy: 'silent',
      fullSync: false,
      files: new Map(entries.map((entry) => [entry.name, entry])),
    } as unknown as SyncPass);
    this.stored = Object.entries({ ...localStorage });
  }

  /** Reads a page now for half a minute; each page is read once in a test. */
  read(book: string, page: number) {
    const startTime = Math.floor(Date.now() / 1000);
    return this.stats.recordEvents(nameOf(book), [
      { page, startTime, duration: 30, totalPages: 300 },
    ]);
  }

  merge(source: string, target: string) {
    return this.stats.mergeBook(source, nameOf(target));
  }

  /** The pages in each book. */
  async pages(): Promise<Record<string, number[]>> {
    const { events } = await this.stats.getEventsForPush(0);
    const pages: Record<string, number[]> = {};
    for (const { bookMd5, page } of events) (pages[bookMd5] ??= []).push(page);
    for (const list of Object.values(pages)) list.sort((a, b) => a - b);
    return pages;
  }
}

const settle = async (storage: MemoryStorage, devices: Device[]) => {
  for (let i = 0; i < 6; i++) {
    const before = storage.writes.length;
    for (const device of devices) await device.sync(storage);
    if (storage.writes.length === before) return;
  }
  throw new Error('The devices keep writing');
};

const later = (seconds = 60) => vi.setSystemTime(Date.now() + seconds * 1000);

let storage: MemoryStorage;
let phone: Device;
let pc: Device;
let tablet: Device;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  storage = new MemoryStorage();
  [phone, pc, tablet] = [await Device.create(), await Device.create(), await Device.create()];
});

afterEach(async () => {
  for (const { stats } of opened.splice(0)) await stats.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

const expectEverywhere = async (pages: Record<string, number[]>) => {
  const devices = [phone, pc, tablet];
  await settle(storage, devices);
  for (const device of devices) expect(await device.pages()).toEqual(pages);
};

/** One page of each book, on every device. */
const readEach = async (...books: string[]) => {
  for (const [i, book] of books.entries()) await phone.read(book, i + 1);
  later();
  await settle(storage, [phone, pc, tablet]);
};

describe('books’ statistics merged on several devices before a sync', () => {
  test('the other way round', async () => {
    await readEach('a', 'b');
    await phone.merge('b', 'a');
    later();
    await pc.merge('a', 'b');
    await expectEverywhere({ b: [1, 2] });
  });

  test('in a circle', async () => {
    await readEach('a', 'b', 'c');
    await phone.merge('a', 'b');
    later();
    await pc.merge('b', 'c');
    later();
    await tablet.merge('c', 'a');
    await expectEverywhere({ a: [1, 2, 3] });
  });

  test('one book into two others', async () => {
    await readEach('a', 'b', 'c');
    await phone.merge('b', 'a');
    later();
    await pc.merge('b', 'c');
    await expectEverywhere({ c: [1, 2, 3] });
  });

  test('into a book deleted on another device', async () => {
    await readEach('a', 'b');
    await pc.stats.deleteBook('a');
    later();
    await phone.merge('b', 'a');
    expect((await phone.pages())['a']).toEqual([1, 2]);
    await expectEverywhere({ a: [1, 2] });
  });

  test('into a book then deleted on a device that didn’t know', async () => {
    await readEach('a', 'b');
    await phone.merge('b', 'a');
    later();
    await pc.stats.deleteBook('a');
    await expectEverywhere({ a: [1, 2] });
    // Now it knows, so this deletes all of it.
    later();
    await pc.stats.deleteBook('a');
    await expectEverywhere({});
  });

  test('on a device whose clock is behind', async () => {
    await readEach('a', 'b');
    await phone.merge('b', 'a');
    await settle(storage, [phone, pc, tablet]);
    await phone.read('b', 3);
    await settle(storage, [phone, pc, tablet]);
    later(-600);
    await pc.merge('a', 'b');
    await expectEverywhere({ b: [1, 2, 3] });
  });
});

test('a page saved after its book was merged goes along', async () => {
  await readEach('a', 'b');
  const opened = Math.floor(Date.now() / 1000);
  later();
  await phone.merge('b', 'a');
  await phone.stats.recordEvents(nameOf('b'), [
    { page: 3, startTime: opened, duration: 70, totalPages: 300 },
  ]);
  await expectEverywhere({ a: [1, 2, 3] });
});

test('a backup restored after merging both ways ends, and brings its reading back', async () => {
  await readEach('a', 'b');
  const { books, events } = await phone.stats.getEventsForPush(0);
  await phone.merge('b', 'a');
  later();
  await pc.merge('a', 'b');
  await settle(storage, [phone, pc, tablet]);
  later();
  await pc.stats.deleteBook('b');
  await expectEverywhere({});
  later();
  await phone.stats.restoreEvents(books, events);
  await expectEverywhere({ b: [1, 2] });
  expect(await tablet.stats.getStatBooks()).toEqual([nameOf('b')]);
});

const RUNS = 40;
const STEPS = 24;
const BOOKS = ['a', 'b', 'c', 'd'];

/** Mulberry32: the same steps for the same seed. */
const randomOf = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The books that `marks` say are one with `book`. */
const sameAs = (book: string, marks: StatBookMark[]): Set<string> => {
  const same = new Set([book]);
  for (let size = 0; size !== same.size; ) {
    size = same.size;
    for (const mark of marks) {
      if (mark.kind !== 'merged') continue;
      const pair = [mark.bookMd5, mark.into.bookMd5];
      if (pair.some((md5) => same.has(md5))) for (const md5 of pair) same.add(md5);
    }
  }
  return same;
};

test.each(Array.from({ length: RUNS }, (_, i) => i + 1))('in random order %i', async (seed) => {
  const random = randomOf(seed);
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!;
  const devices = [phone, pc, tablet];
  const clocks = devices.map(() => Math.round((random() - 0.5) * 200));
  const readIn = new Map<number, string>();
  const readAt = new Map<number, number>();
  /** What was done on the other devices and hasn't reached `device`. */
  const unknownMarks = async (device: Device, kind: StatBookMark['kind']) => {
    const known = JSON.stringify(await device.stats.getMarks());
    const all = (await Promise.all(devices.map(({ stats }) => stats.getMarks()))).flat();
    return all.filter((mark) => mark.kind === kind && !known.includes(JSON.stringify(mark)));
  };
  /** Pages the reader deleted, or that were in the deleted book on another device. */
  const mayBeGone = new Set<number>();
  const mustBeGone = new Set<number>();
  let deletedAt = 0;
  let backup: Awaited<ReturnType<StatisticsDb['getEventsForPush']>> | null = null;
  const log: string[] = [];

  for (let step = 0; step < STEPS; step++) {
    const at = pick([0, 1, 2]);
    const device = devices[at]!;
    vi.setSystemTime(START + (step * 60 + clocks[at]!) * 1000);
    const shown = await device.pages();
    const roll = random();
    if (roll < 0.4) {
      const book = pick(BOOKS);
      await device.read(book, step + 1);
      readIn.set(step + 1, book);
      readAt.set(step + 1, Date.now());
      // Deleted at this time or later, by a clock that is ahead.
      if (Date.now() <= deletedAt) mayBeGone.add(step + 1);
      log.push(`${at} reads ${step + 1} in ${book}`);
    } else if (roll < 0.6 && Object.keys(shown).length > 1) {
      const source = pick(Object.keys(shown));
      const target = pick(Object.keys(shown).filter((book) => book !== source));
      await device.merge(source, target);
      mustBeGone.clear();
      log.push(`${at} merges ${source} into ${target}`);
      expect((await device.pages())[source] ?? [], log.join('\n')).toEqual([]);
      expect((await device.pages())[target], log.join('\n')).toEqual(
        expect.arrayContaining([...shown[source]!, ...shown[target]!]),
      );
    } else if (roll < 0.7 && Object.keys(shown).length) {
      const book = pick(Object.keys(shown));
      const same = sameAs(book, await device.stats.getMarks());
      const here = new Set(Object.values(shown).flat());
      for (const [page, native] of readIn) {
        if (!here.has(page) && same.has(native)) mayBeGone.add(page);
      }
      // After a merge it doesn't know of, the deleted reading is kept too.
      const knowsMerges = (await unknownMarks(device, 'merged')).length === 0;
      for (const page of shown[book]!) {
        mayBeGone.add(page);
        if (knowsMerges && readAt.get(page)! <= Date.now()) mustBeGone.add(page);
      }
      await device.stats.deleteBook(book);
      deletedAt = Math.max(deletedAt, Date.now());
      log.push(`${at} deletes ${book}`);
    } else if (roll < 0.75) {
      backup = await device.stats.getEventsForPush(0);
      log.push(`${at} backs up`);
    } else if (roll < 0.8 && backup) {
      await device.stats.restoreEvents(backup.books, backup.events);
      // A deletion this device hasn't heard of yet still counts.
      if (!(await unknownMarks(device, 'deleted')).length) {
        for (const { page } of backup.events) mayBeGone.delete(page);
      }
      mustBeGone.clear();
      log.push(`${at} restores ${backup.events.map((event) => event.page)}`);
    } else {
      await device.sync(storage);
      log.push(`${at} syncs`);
    }
  }

  vi.setSystemTime(START + STEPS * 60_000 + 3600_000);
  devices.push(await Device.create());
  await settle(storage, devices);
  const result = await phone.pages();
  const story = `${log.join('\n')}\n${JSON.stringify(result)}`;
  for (const device of devices) expect(await device.pages(), story).toEqual(result);
  const pages = Object.values(result).flat();
  expect(pages.length, story).toBe(new Set(pages).size);
  const lost = [...readIn.keys()].filter((page) => !pages.includes(page) && !mayBeGone.has(page));
  expect(lost, story).toEqual([]);
  expect(
    pages.filter((page) => mustBeGone.has(page)),
    story,
  ).toEqual([]);
});
