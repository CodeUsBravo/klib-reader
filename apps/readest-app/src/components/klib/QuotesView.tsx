/**
 * KLib Reader's Quotes page: every quote, note and bookmark from every book,
 * grouped by book so it stays tidy. Books start folded; a search unfolds the
 * books it finds and marks the matching words. See services/klib/allNotes.ts.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useRouter } from 'next/navigation';
import { MdSearch } from 'react-icons/md';
import { IoMdCloseCircle } from 'react-icons/io';
import { PiCaretDown, PiNotePencil } from 'react-icons/pi';
import { RiBookmark3Line } from 'react-icons/ri';
import { Virtuoso, type Components } from 'react-virtuoso';

import BookCover from '@/components/BookCover';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { getHighlightColorHex } from '@/app/reader/utils/annotatorUtil';
import {
  countNotes,
  filterGroups,
  findMatches,
  getCachedGroups,
  loadAllNotes,
  sortGroups,
  type BookNotesGroup,
  type FilteredGroup,
  type NotesKind,
} from '@/services/klib/allNotes';
import type { Book, BookNote } from '@/types/book';
import { eventDispatcher } from '@/utils/event';
import { getLocale } from '@/utils/misc';
import { navigateToReader } from '@/utils/nav';

/** Notes shown per book before a "Show all" button, to keep long books quick. */
const NOTES_PER_BOOK = 100;

/** How often the books found so far are shown while the others are being read. */
const SHOW_FOUND_EVERY_MS = 1000;

/** `text` with the search words marked. */
const Marked: React.FC<{ text: string; query: string }> = ({ text, query }) => {
  const ranges = query ? findMatches(text, query) : [];
  if (!ranges.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={i} className='bg-warning/40 text-base-content rounded-sm'>
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
};

interface NoteRowProps {
  note: BookNote;
  query: string;
  color?: string;
  onOpen: () => void;
}

const NoteRow: React.FC<NoteRowProps> = ({ note, query, color, onOpen }) => {
  const _ = useTranslation();
  const isBookmark = note.type === 'bookmark';
  const date = new Date(note.updatedAt || note.createdAt).toLocaleDateString(getLocale());
  return (
    <li>
      <button
        type='button'
        onClick={onOpen}
        title={_('Open in book')}
        className='not-eink:hover:bg-base-200/60 flex w-full gap-3 rounded-lg px-3 py-2.5 text-start'
      >
        {isBookmark ? (
          <RiBookmark3Line aria-hidden='true' className='mt-0.5 h-4 w-4 shrink-0 opacity-70' />
        ) : (
          // Centred in an icon-wide column so quotes and bookmarks line up.
          <span aria-hidden='true' className='flex w-4 shrink-0 justify-center self-stretch'>
            <span
              className='eink-bordered w-1 rounded-full'
              style={{ backgroundColor: color ?? 'var(--color-base-300)' }}
            />
          </span>
        )}
        <span className='flex min-w-0 flex-1 flex-col gap-1'>
          {note.text?.trim() && (
            <span dir='auto' className='line-clamp-6 text-sm whitespace-pre-line'>
              {isBookmark ? null : '“'}
              <Marked text={note.text.trim()} query={query} />
              {isBookmark ? null : '”'}
            </span>
          )}
          {note.note?.trim() && (
            <span dir='auto' className='flex gap-1.5 text-sm italic not-eink:opacity-80'>
              <PiNotePencil aria-hidden='true' className='mt-0.5 h-4 w-4 shrink-0' />
              <span className='min-w-0 whitespace-pre-line'>
                <Marked text={note.note.trim()} query={query} />
              </span>
            </span>
          )}
          <span className='text-xs not-eink:opacity-60'>
            {[
              isBookmark ? _('Bookmark') : null,
              note.page ? _('Page {{page}}', { page: note.page }) : null,
              date,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </button>
    </li>
  );
};

/** The books stay a named list for screen readers while only those near the view are drawn. */
const listComponents: Components<FilteredGroup, { label: string }> = {
  List: ({ context, ref, ...props }) => (
    <ul {...props} ref={ref as React.Ref<HTMLUListElement>} aria-label={context.label} />
  ),
  Item: ({ context: _context, item: _item, ...props }) => (
    <li {...props} className='border-base-content/5 border-b' />
  ),
};

interface QuotesViewProps {
  /** Called just before a note opens its book, so the window can close. */
  onOpenBook?: () => void;
}

const QuotesView: React.FC<QuotesViewProps> = ({ onOpenBook }) => {
  const _ = useTranslation();
  const router = useRouter();
  const { appService } = useEnv();
  const settings = useSettingsStore((s) => s.settings);
  const [groups, setGroups] = useState<BookNotesGroup[]>(() => getCachedGroups() ?? []);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<NotesKind>('all');
  // Books the reader folded or unfolded by hand. Without a search, books start
  // folded and these are unfolded; with a search it is the other way round.
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const lastProgressAt = useRef(0);
  const lastFoundAt = useRef(0);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!appService) return;
    const controller = new AbortController();
    const books = useLibraryStore.getState().library;
    const readSettings = useSettingsStore.getState().settings;
    const hasCached = !!getCachedGroups();
    setProgress({ done: 0, total: books.filter((b) => !b.deletedAt).length });
    loadAllNotes(books, (book) => appService.loadBookConfig(book, readSettings), {
      signal: controller.signal,
      onProgress: (done, total, found) => {
        const now = Date.now();
        if (done < total && now - lastProgressAt.current < 150) return;
        lastProgressAt.current = now;
        setProgress({ done, total });
        // Thousands of books take a while to read, and the last read come first.
        if (hasCached || now - lastFoundAt.current < SHOW_FOUND_EVERY_MS) return;
        lastFoundAt.current = now;
        setGroups(sortGroups(found));
      },
    })
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setGroups(loaded);
        setProgress(null);
      })
      .catch(() => setProgress(null));
    return () => controller.abort();
  }, [appService]);

  // A new search starts from its own default: every book it finds unfolded.
  useEffect(() => {
    setToggled(new Set());
  }, [query]);

  const searched = useMemo(() => filterGroups(groups, query, 'all'), [groups, query]);
  const counts = useMemo(() => countNotes(searched.flatMap((g) => g.notes)), [searched]);
  const shown = useMemo(() => filterGroups(groups, query, kind), [groups, query, kind]);
  const searching = !!query.trim();

  const kinds: Array<{ value: NotesKind; label: string; count: number }> = [
    { value: 'all', label: _('All'), count: searched.reduce((n, g) => n + g.notes.length, 0) },
    { value: 'quotes', label: _('Quotes'), count: counts.quotes },
    { value: 'notes', label: _('Notes'), count: counts.notes },
    { value: 'bookmarks', label: _('Bookmarks'), count: counts.bookmarks },
  ];

  const isOpen = (hash: string) => (searching ? !toggled.has(hash) : toggled.has(hash));
  const toggle = (hash: string) =>
    setToggled((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });

  const openNote = (book: Book, note: BookNote) => {
    onOpenBook?.();
    // A mounted reader doesn't re-init on router.push, so switch the book in place.
    if (window.location.pathname.startsWith('/reader')) {
      eventDispatcher.dispatch('open-book-in-reader', { bookHash: book.hash, cfi: note.cfi });
      return;
    }
    navigateToReader(router, [book.hash], `cfi=${encodeURIComponent(note.cfi)}`);
  };

  const loading = progress !== null;
  const nothingYet = !groups.length;

  const renderBook = ({ book, notes, bookMatched }: FilteredGroup) => {
    const open = isOpen(book.hash);
    const c = countNotes(notes);
    const visible = showAll.has(book.hash) ? notes : notes.slice(0, NOTES_PER_BOOK);
    return (
      <>
        <button
          type='button'
          aria-expanded={open}
          onClick={() => toggle(book.hash)}
          className='not-eink:hover:bg-base-200/60 flex w-full items-center gap-3 px-1 py-2 text-start'
        >
          <span className='h-14 w-10 shrink-0 overflow-hidden rounded'>
            <BookCover book={book} mode='list' />
          </span>
          <span className='flex min-w-0 flex-1 flex-col'>
            <span dir='auto' className='truncate font-semibold'>
              {bookMatched ? <Marked text={book.title} query={query} /> : book.title}
            </span>
            {book.author && (
              <span dir='auto' className='truncate text-sm not-eink:opacity-70'>
                {bookMatched ? <Marked text={book.author} query={query} /> : book.author}
              </span>
            )}
            <span className='text-xs not-eink:opacity-60'>
              {[
                c.quotes === 1
                  ? _('1 quote')
                  : c.quotes
                    ? _('{{count}} quotes', { count: c.quotes })
                    : null,
                c.notes === 1
                  ? _('1 note')
                  : c.notes
                    ? _('{{count}} notes', { count: c.notes })
                    : null,
                c.bookmarks === 1
                  ? _('1 bookmark')
                  : c.bookmarks
                    ? _('{{count}} bookmarks', { count: c.bookmarks })
                    : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <PiCaretDown
            aria-hidden='true'
            className={clsx('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
          />
        </button>
        {open && (
          <ul className='pb-2 ps-2'>
            {visible.map((note) => (
              <NoteRow
                key={note.id}
                note={note}
                query={query}
                color={
                  settings?.globalReadSettings
                    ? getHighlightColorHex(settings, note.color)
                    : undefined
                }
                onOpen={() => openNote(book, note)}
              />
            ))}
            {visible.length < notes.length && (
              <li className='px-3 py-1'>
                <button
                  type='button'
                  className='btn btn-ghost btn-sm'
                  onClick={() => setShowAll((prev) => new Set(prev).add(book.hash))}
                >
                  {_('Show all {{count}}', { count: notes.length })}
                </button>
              </li>
            )}
          </ul>
        )}
      </>
    );
  };

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex items-center gap-2 pb-3'>
        <label className='eink-bordered bg-base-200 not-eink:focus-within:bg-base-300/60 eink:focus-within:ring-2 eink:focus-within:ring-base-content flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full px-3.5'>
          <MdSearch aria-hidden='true' className='text-base-content/50 h-5 w-5 shrink-0' />
          <input
            type='search'
            aria-label={_('Search')}
            placeholder={_('Search quotes, notes and books')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className='min-w-0 flex-1 bg-transparent text-sm focus:outline-hidden [&::-webkit-search-cancel-button]:hidden'
          />
          {query && (
            <button
              type='button'
              aria-label={_('Clear')}
              onClick={() => setQuery('')}
              className='-me-2 flex h-8 w-8 shrink-0 items-center justify-center'
            >
              <IoMdCloseCircle className='text-base-content/50 h-4 w-4' />
            </button>
          )}
        </label>
      </div>

      <div
        role='group'
        aria-label={_('Filter')}
        className='no-scrollbar -mx-4 flex scroll-px-4 items-center gap-2 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:scroll-px-6 sm:px-6'
      >
        {kinds.map((k) => (
          <button
            key={k.value}
            type='button'
            aria-pressed={kind === k.value}
            onClick={() => setKind(k.value)}
            className={clsx(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm whitespace-nowrap',
              kind === k.value
                ? 'btn-contrast'
                : 'eink-bordered bg-base-200 not-eink:hover:bg-base-300/60',
            )}
          >
            <span>{k.label}</span>
            <span className='text-xs tabular-nums not-eink:opacity-60'>{k.count}</span>
          </button>
        ))}
      </div>

      <div className='border-base-content/10 flex items-center gap-3 border-t py-2 text-xs not-eink:opacity-70'>
        {loading ? (
          <>
            <span className='whitespace-nowrap'>
              {_('Reading notes from your books… {{done}} of {{total}}', {
                done: progress.done,
                total: progress.total,
              })}
            </span>
            <progress
              className='progress h-1 min-w-0 flex-1'
              value={progress.done}
              max={Math.max(progress.total, 1)}
            />
          </>
        ) : (
          <span className={shown.length ? undefined : 'invisible'}>
            {shown.length === 1
              ? _('From 1 book')
              : _('From {{count}} books', { count: shown.length })}
          </span>
        )}
      </div>

      <div ref={setScroller} className='min-h-0 flex-1 overflow-y-auto pb-4'>
        {shown.length > 0 && scroller && (
          <Virtuoso
            customScrollParent={scroller}
            data={shown}
            context={{ label: _('Books') }}
            components={listComponents}
            computeItemKey={(_index, { book }) => book.hash}
            itemContent={(_index, group) => renderBook(group)}
            increaseViewportBy={400}
          />
        )}
        {!shown.length && !loading && (
          <p className='p-6 text-center text-sm not-eink:opacity-60'>
            {nothingYet
              ? _(
                  'No quotes yet. Highlight text while you read and it appears here, grouped by book.',
                )
              : _('Nothing matches your search')}
          </p>
        )}
      </div>
    </div>
  );
};

export default QuotesView;
