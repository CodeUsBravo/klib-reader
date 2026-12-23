'use client';

/**
 * KLib Reader: bookmarks in an audiobook on the device, like the text
 * library's bookmarks. Marks the place being played, lists the marks in
 * order with their chapter, plays from one when tapped, and deletes them.
 * They are kept on the book (book.klibAudio.bookmarks), so they stay when
 * the audiobook is imported again.
 */
import { MdBookmarkAdd, MdDeleteOutline } from 'react-icons/md';
import type { AudiobookController } from '@/services/audiobook/AudiobookController';
import type { Book, KLibAudioBookmark } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { formatPlaybackTime } from '@/utils/time';
import { uniqueId } from '@/utils/misc';
import { liveAudioBookmarks } from '@/services/klib/audioBookmarks';

interface AudioBookmarksProps {
  bookHash: string;
  controller: AudiobookController;
  /** After a bookmark is played from. */
  onPlay?: () => void;
}

/** A new list of the book's bookmarks, saved on the book and to disk. */
const useSaveBookmarks = (bookHash: string) => {
  const { envConfig } = useEnv();
  return async (update: (bookmarks: KLibAudioBookmark[]) => KLibAudioBookmark[]) => {
    const { library, setLibrary } = useLibraryStore.getState();
    const index = library.findIndex((book) => book.hash === bookHash);
    const book = library[index];
    if (!book?.klibAudio) return;
    const bookmarks = update(book.klibAudio.bookmarks ?? []).sort(
      (a, b) => a.position - b.position,
    );
    // The later date is what sends the row to the other devices.
    const updated: Book = {
      ...book,
      klibAudio: { ...book.klibAudio, bookmarks },
      updatedAt: Math.max(Date.now(), book.updatedAt + 1),
    };
    const next = library.slice();
    next[index] = updated;
    setLibrary(next);
    const appService = await envConfig.getAppService();
    await appService.saveLibraryBooks(next);
  };
};

const markDeleted = (
  bookmarks: KLibAudioBookmark[],
  isDeleted: (bookmark: KLibAudioBookmark) => boolean,
) =>
  bookmarks.map((bookmark) =>
    !bookmark.deletedAt && isDeleted(bookmark) ? { ...bookmark, deletedAt: Date.now() } : bookmark,
  );

const AudioBookmarks = ({ bookHash, controller, onPlay }: AudioBookmarksProps) => {
  const _ = useTranslation();
  const allBookmarks = useLibraryStore(
    (state) => state.library.find((book) => book.hash === bookHash)?.klibAudio?.bookmarks,
  );
  const bookmarks = liveAudioBookmarks(allBookmarks);
  const saveBookmarks = useSaveBookmarks(bookHash);

  const handleAdd = () => {
    const position = Math.round(controller.getPlaybackInfo()?.position ?? 0);
    const chapter = controller.getCurrentChapter()?.title;
    void saveBookmarks((current) => [
      ...markDeleted(current, (bookmark) => bookmark.position === position),
      { id: uniqueId(), position, ...(chapter ? { chapter } : {}), createdAt: Date.now() },
    ]);
  };

  const handlePlay = (bookmark: KLibAudioBookmark) => {
    void controller.seekToTime(bookmark.position);
    onPlay?.();
  };

  const handleDelete = (bookmark: KLibAudioBookmark) => {
    void saveBookmarks((current) => markDeleted(current, (item) => item.id === bookmark.id));
  };

  return (
    <div className='flex w-full max-w-md flex-col'>
      <button
        type='button'
        onClick={handleAdd}
        className='not-eink:bg-base-200 eink-bordered mb-2 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold'
      >
        <MdBookmarkAdd aria-hidden='true' className='h-5 w-5' />
        {_('Bookmark this place')}
      </button>
      {!bookmarks.length ? (
        <p className='text-base-content/60 px-2 py-4 text-center text-sm'>
          {_('No bookmarks yet')}
        </p>
      ) : (
        <ul className='flex flex-col'>
          {bookmarks.map((bookmark) => (
            <li key={bookmark.id} className='flex items-center gap-1'>
              <button
                type='button'
                onClick={() => handlePlay(bookmark)}
                className='flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2.5 text-start'
              >
                <span className='shrink-0 text-sm font-semibold tabular-nums'>
                  {formatPlaybackTime(bookmark.position)}
                </span>
                <span className='text-base-content/70 line-clamp-1 min-w-0 flex-1 text-sm'>
                  {bookmark.chapter ?? ''}
                </span>
              </button>
              <button
                type='button'
                aria-label={_('Delete bookmark')}
                title={_('Delete bookmark')}
                onClick={() => handleDelete(bookmark)}
                className='text-base-content/60 flex h-10 w-10 shrink-0 items-center justify-center rounded-full'
              >
                <MdDeleteOutline aria-hidden='true' className='h-5 w-5' />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default AudioBookmarks;
