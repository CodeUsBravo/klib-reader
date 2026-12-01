/**
 * KLib Reader book reviews, following ReadEra: the reader gives a book 1 to 5
 * stars and writes what they thought of it, on the book's details page.
 *
 * The review is stored on the library row (`book.klibReview`), so it travels
 * with the library to Google Drive / WebDAV. It carries its own `updatedAt`:
 * a review is merged on that clock alone (services/sync/file/merge.ts), so a
 * device that only turned pages since can never overwrite a newer review, and
 * clearing a review is a stamped edit that reaches the other devices too.
 */
import type { Book, KLibBookReview } from '@/types/book';

export const KLIB_REVIEW_MAX_RATING = 5;

/** A whole number of stars from 1 to 5, or undefined for "not rated". */
export const clampReviewRating = (value: number | undefined): number | undefined => {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const stars = Math.round(value);
  return stars >= 1 ? Math.min(stars, KLIB_REVIEW_MAX_RATING) : undefined;
};

/** The book's review, or undefined when it has neither stars nor text. */
export const getKLibReview = (book: Book | undefined): KLibBookReview | undefined => {
  const review = book?.klibReview;
  if (!review) return undefined;
  const rating = clampReviewRating(review.rating);
  const text = review.text?.trim() || undefined;
  return rating || text ? { rating, text, updatedAt: review.updatedAt } : undefined;
};

/** The book with its review set to `review`, stamped `now`. */
export const withKLibReview = (
  book: Book,
  review: { rating?: number; text?: string },
  now = Date.now(),
): Book => {
  const next: KLibBookReview = { updatedAt: now };
  const rating = clampReviewRating(review.rating);
  const text = review.text?.trim();
  if (rating) next.rating = rating;
  if (text) next.text = text;
  return { ...book, klibReview: next };
};

/** True when `remote` holds a newer review (or a newer removal) than `local`. */
export const isRemoteReviewNewer = (local: Book, remote: Book): boolean =>
  (remote.klibReview?.updatedAt ?? 0) > (local.klibReview?.updatedAt ?? 0);
