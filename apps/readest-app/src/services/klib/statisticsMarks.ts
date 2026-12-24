import type { PageStatEvent, StatBook, StatBookMark } from '@/types/statistics';

/**
 * KLib Reader: the book an event counts for, after books' statistics were
 * merged, deleted or restored on several devices that didn't know of each
 * other yet.
 *
 * An event only says which book it is in now, not which book it was read in, so
 * the answer must be the same wherever the event has been moved to so far.
 * Books that were ever merged are therefore one group, whatever way and order
 * they were merged in, and the latest merge says which of them is kept.
 */
interface BookGroup {
  books: Set<string>;
  merges: number;
  latest?: MergeMark;
  /** Unix seconds: only events that started before this are merged. */
  before: number;
}

type MergeMark = StatBookMark & { kind: 'merged' };

export interface StatPlaces {
  groups: Map<string, BookGroup>;
  /** By book, the start (Unix seconds) before which its events are deleted. */
  deletedBefore: Map<string, number>;
}

/** Two made at the same moment also have one order, the same on every device. */
const isLater = (a: MergeMark, b?: MergeMark) => {
  if (!b || a.changedAt !== b.changedAt) return !b || a.changedAt > b.changedAt;
  return `${a.bookMd5} ${a.into.bookMd5}` > `${b.bookMd5} ${b.into.bookMd5}`;
};

const groupBooks = (marks: StatBookMark[]): Map<string, BookGroup> => {
  const groups = new Map<string, BookGroup>();
  const groupOf = (md5: string): BookGroup => {
    const group = groups.get(md5) ?? { books: new Set([md5]), merges: 0, before: 0 };
    groups.set(md5, group);
    return group;
  };
  for (const mark of marks) {
    const group = groupOf(mark.bookMd5);
    if (mark.kind !== 'merged') continue;
    const other = groupOf(mark.into.bookMd5);
    if (other !== group) {
      for (const md5 of other.books) {
        group.books.add(md5);
        groups.set(md5, group);
      }
      group.merges += other.merges;
      group.before = Math.max(group.before, other.before);
      if (other.latest && isLater(other.latest, group.latest)) group.latest = other.latest;
    }
    group.merges += 1;
    group.before = Math.max(group.before, mark.before);
    if (isLater(mark, group.latest)) group.latest = mark;
  }
  return groups;
};

export const placeBooks = (marks: StatBookMark[]): StatPlaces => {
  const groups = groupBooks(marks);
  const restoredAt = new Map<string, number>();
  for (const { kind, bookMd5, changedAt } of marks) {
    if (kind !== 'restored') continue;
    restoredAt.set(bookMd5, Math.max(restoredAt.get(bookMd5) ?? 0, changedAt));
  }
  const deletedBefore = new Map<string, number>();
  for (const mark of marks) {
    if (mark.kind !== 'deleted' || mark.changedAt < (restoredAt.get(mark.bookMd5) ?? 0)) continue;
    // A merge the deletion didn't know of put reading there that wasn't meant
    // to be deleted. It can't be told apart, so all of it is kept.
    if (mark.merges !== countMerges(groups, mark.bookMd5)) continue;
    const before = Math.max(deletedBefore.get(mark.bookMd5) ?? 0, mark.before);
    deletedBefore.set(mark.bookMd5, before);
  }
  return { groups, deletedBefore };
};

export const countMerges = (groups: StatPlaces['groups'], md5: string): number =>
  groups.get(md5)?.merges ?? 0;

/** The book that `md5` was merged into, unless it is the one kept. */
export const mergedInto = ({ groups }: StatPlaces, md5: string): StatBook | undefined => {
  const kept = groups.get(md5)?.latest?.into;
  return kept?.bookMd5 === md5 ? undefined : kept;
};

type EventStart = Pick<PageStatEvent, 'bookMd5' | 'startTime'>;

/** The book an event is merged into, or its own, even if it was deleted there. */
export const mergedBookOf = ({ bookMd5, startTime }: EventStart, places: StatPlaces): string => {
  const isMerged = startTime < (places.groups.get(bookMd5)?.before ?? 0);
  return (isMerged && mergedInto(places, bookMd5)?.bookMd5) || bookMd5;
};

/** The book an event counts for; null when it was deleted. */
export const bookOfEvent = (event: EventStart, places: StatPlaces): string | null => {
  const md5 = mergedBookOf(event, places);
  return event.startTime < (places.deletedBefore.get(md5) ?? 0) ? null : md5;
};

/** The start before which no event stays in `md5`: they were merged or deleted. */
export const leftBefore = (places: StatPlaces, md5: string): number =>
  Math.max(
    places.deletedBefore.get(md5) ?? 0,
    mergedInto(places, md5) ? places.groups.get(md5)!.before : 0,
  );

export const isStatBookMark = (value: unknown): value is StatBookMark => {
  const mark = (value ?? {}) as Partial<Record<string, unknown>>;
  if (typeof mark['bookMd5'] !== 'string' || !Number.isFinite(mark['changedAt'])) return false;
  if (mark['kind'] === 'restored') return true;
  if (!Number.isFinite(mark['before'])) return false;
  if (mark['kind'] === 'deleted') return Number.isFinite(mark['merges']);
  const { bookMd5, title, authors } = (mark['into'] ?? {}) as Partial<StatBook>;
  return (
    mark['kind'] === 'merged' &&
    [bookMd5, title, authors].every((field) => typeof field === 'string')
  );
};
