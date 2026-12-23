/**
 * KLib Reader: the bookmarks of an audiobook on the device
 * (`book.klibAudio.bookmarks`) as they meet in a sync or a restored backup.
 *
 * Each one is kept by its id, from whichever side has it. A deleted one stays
 * in the list, marked, or the next device to sync would bring it back.
 */
import type { Book, KLibAudioBookmark } from '@/types/book';

/** The bookmarks to show. */
export const liveAudioBookmarks = (bookmarks: KLibAudioBookmark[] | undefined) =>
  (bookmarks ?? []).filter((bookmark) => !bookmark.deletedAt);

/** Whether `remote` has a bookmark, or a deletion, that `local` doesn't. */
export const lacksAudioBookmarks = (local: Book, remote: Book): boolean => {
  const theirs = remote.klibAudio?.bookmarks;
  if (!local.klibAudio || !theirs?.length) return false;
  const own = new Map(local.klibAudio.bookmarks?.map((bookmark) => [bookmark.id, bookmark]));
  return theirs.some(({ id, deletedAt }) => {
    const bookmark = own.get(id);
    return !bookmark || (!!deletedAt && !bookmark.deletedAt);
  });
};

/** The audiobook of `local` with the bookmarks of `remote` too. Its files stay its own. */
export const withAudioBookmarksOf = (local: Book, remote: Book): Book['klibAudio'] => {
  if (!local.klibAudio || !lacksAudioBookmarks(local, remote)) return local.klibAudio;
  const byId = new Map(local.klibAudio.bookmarks?.map((bookmark) => [bookmark.id, bookmark]));
  for (const bookmark of remote.klibAudio!.bookmarks!) {
    if (!byId.has(bookmark.id) || bookmark.deletedAt) byId.set(bookmark.id, bookmark);
  }
  const bookmarks = [...byId.values()].sort((a, b) => a.position - b.position);
  return { ...local.klibAudio, bookmarks };
};
