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

/** Whether `a` is further into the book than `b`, however each counts its pages. */
export const isFurtherRead = (
  a: PagePair | null | undefined,
  b: PagePair | null | undefined,
): boolean => readFraction(a) > readFraction(b);

export const samePages = (
  a: PagePair | null | undefined,
  b: PagePair | null | undefined,
): boolean => a?.[0] === b?.[0] && a?.[1] === b?.[1];

/**
 * The date a library row takes when an import or a restore changes it. The
 * shelf is ordered by it ("Date Read"), so a book not read in KLib before takes
 * its order from where it comes from (`rank`, the last read first), and one
 * that was read here moves up only if it was read later there (`readAt`).
 *
 * It is always after the date the row had, or Google Drive sync takes the row
 * for an old one, and there is room between two ranks for a later change.
 */
export const changedRowDate = (
  row: { updatedAt: number; progress?: PagePair | null },
  { readAt, rank, now }: { readAt: number | undefined; rank: number; now: number },
): number => {
  const date = !readAt ? 0 : row.progress ? Math.min(readAt, now) : now - rank * 10;
  return Math.max(row.updatedAt + 1, date);
};
