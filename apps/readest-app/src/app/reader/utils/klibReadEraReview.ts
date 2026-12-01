/**
 * KLib Reader: the ReadEra import (Annotator's "Import from ReadEra") also
 * brings over the book's ReadEra star rating and review, unless the book
 * already has a review of its own.
 */
import type { EnvConfigType } from '@/services/environment';
import type { ReadEraReview } from '@/utils/readera';
import { useLibraryStore } from '@/store/libraryStore';
import { getKLibReview, withKLibReview } from '@/services/klib/bookReview';

/** True when the review was given to the book. */
export const importReadEraReview = async (
  envConfig: EnvConfigType,
  bookHash: string,
  review: ReadEraReview | undefined,
): Promise<boolean> => {
  if (!review) return false;
  const { library, hashIndex, updateBook } = useLibraryStore.getState();
  const index = hashIndex.get(bookHash);
  const book = index !== undefined ? library[index] : undefined;
  if (!book || getKLibReview(book)) return false;
  await updateBook(envConfig, withKLibReview(book, review));
  return true;
};
