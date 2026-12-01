import { describe, expect, it } from 'vitest';
import type { Book } from '@/types/book';
import {
  clampReviewRating,
  getKLibReview,
  isRemoteReviewNewer,
  withKLibReview,
} from '@/services/klib/bookReview';
import { isRemoteBookRowNewer, mergeBookMetadata } from '@/services/sync/file/merge';
import { parseReadEraBackup } from '@/utils/readera';

const book = (over: Partial<Book> = {}): Book =>
  ({
    hash: 'h',
    title: 'Duna',
    author: 'Frank Herbert',
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }) as Book;

describe('KLib book reviews', () => {
  it('keeps stars between 1 and 5', () => {
    expect(clampReviewRating(undefined)).toBeUndefined();
    expect(clampReviewRating(0)).toBeUndefined();
    expect(clampReviewRating(3.4)).toBe(3);
    expect(clampReviewRating(9)).toBe(5);
    expect(clampReviewRating(Number.NaN)).toBeUndefined();
  });

  it('stores a review stamped with its own clock, leaving updatedAt alone', () => {
    const reviewed = withKLibReview(book(), { rating: 4, text: '  Muito bom  ' }, 50);
    expect(reviewed.klibReview).toEqual({ rating: 4, text: 'Muito bom', updatedAt: 50 });
    expect(reviewed.updatedAt).toBe(1);
    expect(getKLibReview(reviewed)).toEqual({ rating: 4, text: 'Muito bom', updatedAt: 50 });
  });

  it('treats a cleared review as no review, but keeps the stamp so the removal syncs', () => {
    const cleared = withKLibReview(book(), { rating: undefined, text: '   ' }, 60);
    expect(cleared.klibReview).toEqual({ updatedAt: 60 });
    expect(getKLibReview(cleared)).toBeUndefined();
    expect(isRemoteReviewNewer(withKLibReview(book(), { rating: 5 }, 40), cleared)).toBe(true);
  });
});

describe('KLib book reviews in file sync (Google Drive, WebDAV…)', () => {
  it('a newer review wins even when the other device read the book later', () => {
    const local = book({ updatedAt: 900, progress: [50, 100] });
    const remote = withKLibReview(book({ updatedAt: 100 }), { rating: 5, text: 'Obra-prima' }, 500);
    expect(isRemoteBookRowNewer(local, remote)).toBe(true);
    const merged = mergeBookMetadata(local, remote);
    expect(merged.klibReview).toEqual({ rating: 5, text: 'Obra-prima', updatedAt: 500 });
    expect(merged.progress).toEqual([50, 100]);
    expect(merged.updatedAt).toBe(900);
  });

  it('an older review never replaces a newer one', () => {
    const local = withKLibReview(book(), { rating: 2 }, 700);
    const remote = withKLibReview(book({ updatedAt: 999 }), { rating: 5 }, 300);
    expect(mergeBookMetadata(local, remote).klibReview?.rating).toBe(2);
  });

  it('a cleared review on the newer side clears the other device too', () => {
    const local = withKLibReview(book(), { rating: 4, text: 'Bom' }, 100);
    const remote = withKLibReview(book(), {}, 200);
    expect(getKLibReview(mergeBookMetadata(local, remote))).toBeUndefined();
  });

  it('a book without reviews on either side merges as before', () => {
    expect('klibReview' in mergeBookMetadata(book(), book({ updatedAt: 5 }))).toBe(false);
    expect(isRemoteBookRowNewer(book(), book())).toBe(false);
  });
});

describe('ReadEra backup reviews', () => {
  const doc = (data: Record<string, unknown>, reviews: unknown[] = []) => ({
    data: { doc_title: 'Lord of the Mysteries', doc_authors: 'Cuttlefish', ...data },
    citations: [],
    bookmarks: [],
    reviews,
  });
  const parse = (...docs: unknown[]) => parseReadEraBackup(JSON.stringify({ docs }))!;

  it('reads the stars and the review text', () => {
    const [entry] = parse(
      doc({ doc_rating: 5, doc_review_time: 1747773588117 }, [
        {
          note_type: 1,
          note_uri: '9f8409a4',
          note_body: 'This is one magnificent book and series.',
          note_mark: 5,
          note_insert_time: 1747773545814,
          note_modified_time: 1747773588117,
        },
      ]),
    );
    expect(entry!.review).toEqual({
      rating: 5,
      text: 'This is one magnificent book and series.',
      updatedAt: 1747773588117,
    });
  });

  it('reads stars given without a text', () => {
    expect(parse(doc({ doc_rating: 3, doc_review_time: 10 }))[0]!.review).toEqual({
      rating: 3,
      text: undefined,
      updatedAt: 10,
    });
  });

  it('ignores the leftover review time of a deleted review', () => {
    expect(
      parse(doc({ doc_rating: 0, doc_review_time: 1621977031603 }))[0]!.review,
    ).toBeUndefined();
  });
});
