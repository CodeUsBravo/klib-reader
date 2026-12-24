import type { PageSpeed, PageStatEvent, StatBook, StatBookMark } from '@/types/statistics';
import { bookOfEvent, readPageSpeed, StatisticsDb } from '@/services/statistics/statisticsDb';
import { eventDispatcher } from '@/utils/event';
import {
  canReceive,
  canSend,
  documentPath,
  isInStep,
  listFolder,
  markInStep,
  readDocument,
  writeDocument,
  type SyncPass,
} from './pass';
import { canonicalJson, fingerprint } from './stampedValues';

/**
 * KLib Reader: the reading statistics in the sync folder. Each page reading is
 * an event with its start, so one that comes from several sides counts once.
 * The events are in one file per month, so a day's reading doesn't send years
 * of it again. Deleted and merged books leave a mark, in a file of their own.
 */
export const STATISTICS_FOLDER = 'statistics';
const MARKS_FILE = 'deleted.json';

type Marks = Record<string, StatBookMark>;
interface MarksFile {
  schemaVersion: number;
  books: Marks;
}

/** One event: page, start, seconds, pages in the book, and the speed read at. */
type EventRow = [number, number, number, number, SpeedRow[]?];
type SpeedRow = [string, PageSpeed['unit'], number, number, number];
interface MonthFile {
  schemaVersion: number;
  books: Record<string, { title: string; authors: string; events: EventRow[] }>;
}

interface Month {
  names: Map<string, StatBook>;
  events: Map<string, PageStatEvent>;
}

const pathOf = (name: string) => `${STATISTICS_FOLDER}/${name}`;
const monthOf = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 7);
const monthStart = (month: string, offset = 0) => {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return Date.UTC(year, number - 1 + offset) / 1000;
};

const isMark = (mark: unknown): mark is StatBookMark => {
  const { changedAt, deletedAt, mergedInto } = (mark ?? {}) as Partial<StatBookMark>;
  return (
    Number.isFinite(changedAt) &&
    Number.isFinite(deletedAt) &&
    (!mergedInto || typeof mergedInto.bookMd5 === 'string')
  );
};

/** The marks of `theirs` that were made later than this side's. */
const laterMarks = (theirs: Marks, mine: Marks): Marks =>
  Object.fromEntries(
    Object.entries(theirs).filter(([md5, mark]) => {
      const own = mine[md5];
      if (!own || mark.changedAt !== own.changedAt) return !own || mark.changedAt > own.changedAt;
      return canonicalJson(mark) > canonicalJson(own);
    }),
  );

/** Brings the marks in step, and returns those that hold for the files. */
const syncMarks = async (
  pass: SyncPass,
  stats: StatisticsDb,
  files: SyncPass['files'],
): Promise<{ marks: Marks; applied: boolean }> => {
  const mine = await stats.getMarks();
  const name = pathOf(MARKS_FILE);
  const file = files.get(MARKS_FILE);
  if (isInStep(pass, name, fingerprint(mine), file)) return { marks: mine, applied: false };

  const document = await readDocument<MarksFile>(pass, name, file);
  const theirs = Object.fromEntries(
    Object.entries(document?.books ?? {}).filter(([, mark]) => isMark(mark)),
  );
  const incoming = laterMarks(theirs, mine);
  const outgoing = laterMarks(mine, theirs);
  const marks = { ...mine, ...incoming };
  const applied = canReceive(pass) && Object.keys(incoming).length > 0;
  if (applied) await stats.applyMarks(incoming);
  if (Object.keys(outgoing).length) {
    if (canSend(pass)) await writeDocument(pass, name, { books: { ...theirs, ...outgoing } });
  } else if (canReceive(pass)) {
    markInStep(pass, name, fingerprint(marks), file);
  }
  return { marks, applied };
};

const eventKey = (e: PageStatEvent) => `${e.bookMd5}|${e.page}|${e.startTime}`;

/** Both sides' copy of one event: the longer one, with the speed either has. */
const mergeEvent = (a: PageStatEvent, b: PageStatEvent): PageStatEvent => {
  const rank = (e: PageStatEvent) => [e.duration, e.totalPages] as const;
  const [[aTime, aPages], [bTime, bPages]] = [rank(a), rank(b)];
  const longer = aTime > bTime || (aTime === bTime && aPages >= bPages) ? a : b;
  const speeds = [a.speed, b.speed].filter((speed) => speed?.length);
  const speed = speeds.sort((x, y) => (canonicalJson(x) < canonicalJson(y) ? 1 : -1))[0];
  return { ...longer, speed };
};

const toMonth = (books: StatBook[], events: PageStatEvent[], marks: Marks): Month => {
  const month: Month = { names: new Map(books.map((b) => [b.bookMd5, b])), events: new Map() };
  // A book others were merged into, before its own reading is in this month.
  for (const { mergedInto } of Object.values(marks)) {
    if (mergedInto && !month.names.has(mergedInto.bookMd5)) {
      month.names.set(mergedInto.bookMd5, mergedInto);
    }
  }
  for (const event of events) {
    const bookMd5 = bookOfEvent(event, marks);
    if (!bookMd5) continue;
    const placed = { ...event, bookMd5 };
    const known = month.events.get(eventKey(placed));
    month.events.set(eventKey(placed), known ? mergeEvent(known, placed) : placed);
  }
  return month;
};

const isCount = (value: unknown): value is number => Number.isSafeInteger(value);

const readMonthFile = (file: MonthFile | null): [StatBook[], PageStatEvent[]] => {
  const books: StatBook[] = [];
  const events: PageStatEvent[] = [];
  for (const [bookMd5, book] of Object.entries(file?.books ?? {})) {
    books.push({ bookMd5, title: String(book.title ?? bookMd5), authors: `${book.authors ?? ''}` });
    for (const [page, startTime, duration, totalPages, speeds] of book.events ?? []) {
      if (![page, startTime, duration, totalPages].every(isCount)) continue;
      const speed = readPageSpeed({
        speed: speeds?.map(([lang, unit, count, durationMs, startTimeMs]) => ({
          lang,
          unit,
          count,
          durationMs,
          startTimeMs,
        })),
      });
      events.push({ bookMd5, page, startTime, duration, totalPages, speed });
    }
  }
  return [books, events];
};

const toRow = ({ page, startTime, duration, totalPages, speed }: PageStatEvent): EventRow => {
  const row: EventRow = [page, startTime, duration, totalPages];
  if (speed?.length) {
    row.push(speed.map((s) => [s.lang, s.unit, s.count, s.durationMs, s.startTimeMs]));
  }
  return row;
};

const toMonthFile = (events: PageStatEvent[], names: Month['names'][]): MonthFile['books'] => {
  const books: MonthFile['books'] = {};
  const inOrder = [...events].sort((a, b) => a.startTime - b.startTime || a.page - b.page);
  for (const event of inOrder) {
    const { bookMd5 } = event;
    if (!books[bookMd5]) {
      const known = names.map((list) => list.get(bookMd5)).filter((name) => !!name);
      // A book known only by its events goes by its id until its name arrives.
      const name = known.find(({ title }) => title !== bookMd5) ?? known[0];
      books[bookMd5] = { title: name?.title ?? bookMd5, authors: name?.authors ?? '', events: [] };
    }
    books[bookMd5].events.push(toRow(event));
  }
  return books;
};

/** What `merged` holds that `from` lacks, or has shorter. */
const missingEvents = (merged: Month['events'], from: Month['events']): PageStatEvent[] =>
  [...merged].flatMap(([key, event]) => {
    const own = from.get(key);
    const isSame =
      own &&
      own.duration === event.duration &&
      own.totalPages === event.totalPages &&
      (!event.speed || !!own.speed);
    return isSame ? [] : [event];
  });

const syncMonth = async (
  pass: SyncPass,
  stats: StatisticsDb,
  month: string,
  files: SyncPass['files'],
  marks: Marks,
): Promise<{ received: boolean; written: boolean }> => {
  const local = await stats.getEventsForPush(monthStart(month) - 1, monthStart(month, 1));
  const document = await readDocument<MonthFile>(
    pass,
    pathOf(`${month}.json`),
    files.get(`${month}.json`),
  );
  const mine = toMonth(local.books, local.events, marks);
  const [theirBooks, theirEvents] = readMonthFile(document);
  const theirs = toMonth(theirBooks, theirEvents, marks);
  const merged = new Map(theirs.events);
  for (const [key, event] of mine.events) {
    const other = merged.get(key);
    merged.set(key, other ? mergeEvent(event, other) : event);
  }

  const incoming = missingEvents(merged, mine.events);
  if (incoming.length && canReceive(pass)) {
    const known = new Map((await stats.getStatBooks()).map((book) => [book.bookMd5, book.title]));
    const used = new Set(incoming.map((event) => event.bookMd5));
    // The names here stay; only a book without one takes it from the file.
    const unnamed = [...theirs.names.values()].filter(
      ({ bookMd5 }) => used.has(bookMd5) && (known.get(bookMd5) ?? bookMd5) === bookMd5,
    );
    await stats.applyRemoteEvents(unnamed, incoming);
  }

  const books = toMonthFile([...merged.values()], [theirs.names, mine.names]);
  const written = canonicalJson(books) !== canonicalJson(document?.books ?? {});
  if (written && canSend(pass)) await writeDocument(pass, pathOf(`${month}.json`), { books });
  return { received: incoming.length > 0, written };
};

export const syncStatistics = async (pass: SyncPass): Promise<void> => {
  const stats = await StatisticsDb.open(pass.appService);
  const files = pass.files.has(STATISTICS_FOLDER)
    ? await listFolder(pass.provider, documentPath(pass, STATISTICS_FOLDER))
    : new Map();
  const { marks, applied } = await syncMarks(pass, stats, files);

  /** What each month holds here, to tell which ones changed since the last pass. */
  const sumMonths = async () => {
    const sums = new Map<string, string>();
    for (const { day, sum } of await stats.getDaySums()) {
      const month = monthOf(day * 86400);
      sums.set(month, `${sums.get(month) ?? ''} ${day}:${sum}`);
    }
    return sums;
  };
  // A month is looked at again when a book's statistics were deleted or merged.
  const stateOf = (sum = '') => fingerprint([sum, marks]);

  let sums = await sumMonths();
  const months = new Set(sums.keys());
  for (const name of files.keys()) {
    const month = /^(\d{4}-\d{2})\.json$/.exec(name)?.[1];
    if (month) months.add(month);
  }
  let received = applied;
  for (const month of [...months].sort()) {
    const [name, file] = [pathOf(`${month}.json`), files.get(`${month}.json`)];
    if (isInStep(pass, name, stateOf(sums.get(month)), file)) continue;
    const result = await syncMonth(pass, stats, month, files, marks);
    if (result.received && canReceive(pass)) {
      received = true;
      sums = await sumMonths();
    }
    const isSettled = !result.written && (canReceive(pass) || !result.received);
    if (isSettled) markInStep(pass, name, stateOf(sums.get(month)), file);
  }
  if (received) void eventDispatcher.dispatch('book-stats-changed');
};
