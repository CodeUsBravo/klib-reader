/**
 * KLib Reader: "My Review" on the book's details page, following ReadEra. The
 * reader gives the book 1 to 5 stars and writes what they thought of it. Tap
 * the chosen star again to clear the stars. The text saves as you type.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MdStar, MdStarBorder } from 'react-icons/md';

import type { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { KLIB_REVIEW_MAX_RATING, getKLibReview, withKLibReview } from '@/services/klib/bookReview';

const SAVE_DELAY_MS = 600;
const STARS = Array.from({ length: KLIB_REVIEW_MAX_RATING }, (_unused, index) => index + 1);

const libraryRow = (hash: string): Book | undefined => {
  const { library, hashIndex } = useLibraryStore.getState();
  const index = hashIndex.get(hash);
  return index !== undefined ? library[index] : undefined;
};

const BookReview: React.FC<{ book: Book }> = ({ book }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  // The details modal keeps the book it was opened with, so follow the live
  // library row: a review saved here, or synced in, shows at once.
  const liveBook = useLibraryStore((state) => {
    const index = state.hashIndex.get(book.hash);
    return index !== undefined ? state.library[index] : undefined;
  });
  const review = getKLibReview(liveBook);
  const rating = review?.rating ?? 0;
  const storedText = review?.text ?? '';

  const [text, setText] = useState(storedText);
  const [hovered, setHovered] = useState(0);
  const pendingText = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editing = useRef(false);

  const save = useCallback(
    (change: { rating?: number; text?: string }) => {
      const current = libraryRow(book.hash);
      if (!current) return;
      const before = getKLibReview(current);
      const next = { rating: before?.rating, text: before?.text, ...change };
      const sameRating = (next.rating ?? 0) === (before?.rating ?? 0);
      const sameText = (next.text?.trim() ?? '') === (before?.text ?? '');
      if (sameRating && sameText) return;
      void useLibraryStore.getState().updateBook(envConfig, withKLibReview(current, next));
    },
    [book.hash, envConfig],
  );

  const flushText = useCallback(() => {
    clearTimeout(timer.current);
    if (pendingText.current === null) return;
    const value = pendingText.current;
    pendingText.current = null;
    save({ text: value });
  }, [save]);

  // Closing the details page saves what was typed last.
  useEffect(() => flushText, [flushText]);

  // A review that changes elsewhere (a sync, a ReadEra import) replaces the
  // text, unless the reader is typing.
  useEffect(() => {
    if (!editing.current && pendingText.current === null) setText(storedText);
  }, [storedText]);

  if (!liveBook) return null;

  const shown = hovered || rating;
  return (
    <div className='klib-review mb-2 px-4'>
      <div className='flex items-center justify-between gap-2 py-1'>
        <span className='text-neutral-content/85 text-base font-semibold'>{_('My Review')}</span>
        <div
          role='radiogroup'
          aria-label={_('Rating')}
          className='flex items-center'
          onPointerLeave={() => setHovered(0)}
        >
          {STARS.map((stars) => (
            <button
              key={stars}
              type='button'
              role='radio'
              aria-checked={stars === rating}
              aria-label={stars === 1 ? _('1 star') : _('{{count}} stars', { count: stars })}
              className='btn btn-ghost h-9 min-h-9 w-9 p-0'
              onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(stars)}
              onClick={() => save({ rating: stars === rating ? undefined : stars })}
            >
              {stars <= shown ? (
                <MdStar className='h-6 w-6 text-amber-500' />
              ) : (
                <MdStarBorder className='text-base-content/35 h-6 w-6' />
              )}
            </button>
          ))}
        </div>
      </div>
      <textarea
        aria-label={_('Your review')}
        placeholder={_('What did you think of this book?')}
        className='textarea eink-bordered bg-base-100 placeholder:text-base-content/45 min-h-[4.5rem] w-full resize-none text-sm leading-relaxed [field-sizing:content]'
        value={text}
        onFocus={() => {
          editing.current = true;
        }}
        onBlur={() => {
          editing.current = false;
          flushText();
        }}
        onChange={(e) => {
          setText(e.target.value);
          pendingText.current = e.target.value;
          clearTimeout(timer.current);
          timer.current = setTimeout(flushText, SAVE_DELAY_MS);
        }}
      />
    </div>
  );
};

export default BookReview;
