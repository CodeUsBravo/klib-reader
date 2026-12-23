/**
 * KLib Reader reading lists, following ReadEra: "To read" and "Favorites" hold
 * only the books the reader adds to them. Membership is stored as a book tag,
 * so the lists are saved and synced (Google Drive, WebDAV…) like any other tag.
 */
import type { Book } from '@/types/book';
import { groupFingerprint } from '@/utils/groupId';
import { applyBookTagEdits } from './libraryUtils';

export const KLIB_LIST_TAGS = {
  toRead: 'To read',
  favorites: 'Favorites',
} as const;

export type KLibList = keyof typeof KLIB_LIST_TAGS;

export const isInKLibList = (book: Book, list: KLibList): boolean =>
  (book.tags ?? []).some((tag) => tag.trim() === KLIB_LIST_TAGS[list]);

/** The book with the list's tag added or removed. */
export const withKLibList = (book: Book, list: KLibList, add: boolean): Book => {
  const tag = KLIB_LIST_TAGS[list];
  return applyBookTagEdits(
    [book],
    [book.hash],
    add ? { add: [tag], remove: [] } : { add: [], remove: [tag] },
  )[0]!;
};

/** Library address of a list (the library's tag group for its tag). */
export const klibListParams = (list: KLibList): string =>
  `groupBy=tag&group=${groupFingerprint(`tag:${KLIB_LIST_TAGS[list]}`)}&shelf=default`;

export const klibListGroupId = (list: KLibList): string =>
  groupFingerprint(`tag:${KLIB_LIST_TAGS[list]}`);
