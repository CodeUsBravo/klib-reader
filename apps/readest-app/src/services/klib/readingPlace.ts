/**
 * KLib Reader: which of two reading places is kept when they meet, in a ReadEra
 * import or a restored backup: the one furthest into the book.
 *
 * A place is kept twice: on the library row (`book.progress`, what the shelf
 * shows) and in the book's config (`progress` with `location`, where the book
 * opens). Whatever takes a place takes all of it, or the shelf says one thing
 * and the book opens at another.
 */

/** Page read to and pages in all, the first page being 1 (seconds in an audiobook). */
export type PagePair = [number, number];

/** How much of the book is read, from 0 to 1. */
export const readFraction = (progress: PagePair | null | undefined): number => {
  const [current, total] = progress ?? [];
  if (!current || !total || total <= 0) return 0;
  return Math.min(1, Math.max(0, current / total));
};

/** Where to open a book of which only the page is known: within that page. */
export const pageFraction = (progress: PagePair | null | undefined): number => {
  const [current, total] = progress ?? [];
  if (!current || !total || total <= 0) return 0;
  return Math.min(1, Math.max(0, (current - 0.5) / total));
};

/** Whether `a` is further into the book than `b`, however each counts its pages. */
export const isFurtherRead = (
  a: PagePair | null | undefined,
  b: PagePair | null | undefined,
): boolean => readFraction(a) > readFraction(b);

export const samePages = (
  a: PagePair | null | undefined,
  b: PagePair | null | undefined,
): boolean => a?.[0] === b?.[0] && a?.[1] === b?.[1];

/** Room between two rows for a later change to either. */
const ROW_STEP_MS = 5;

/**
 * The dates library rows take when an import or a restore changes them. The
 * shelf is ordered by them ("Date Read"), and Google Drive sync takes a row for
 * an old one unless its date is later than it was.
 *
 * `readAt` is when the book was last read where the change comes from. A book
 * read here moves up only if it was read later there. The ones not read here
 * yet go in the order they were read in there, together, and stay below what
 * was read here since they were added.
 */
export const changedRowDates = (
  changed: { before: { updatedAt: number; progress?: PagePair | null }; readAt?: number }[],
  now: number,
): number[] => {
  const added = changed
    .filter(({ before, readAt }) => !!readAt && !before.progress)
    .sort((a, b) => b.readAt! - a.readAt!);
  const latest = added.reduce((max, { before }) => Math.max(max, before.updatedAt), 0);
  const start = Math.min(latest, now - added.length * ROW_STEP_MS);
  const order = new Map(
    added.map((row, rank) => [row, start + (added.length - rank) * ROW_STEP_MS]),
  );
  return changed.map((row) =>
    Math.max(row.before.updatedAt + 1, order.get(row) ?? Math.min(row.readAt ?? 0, now)),
  );
};
