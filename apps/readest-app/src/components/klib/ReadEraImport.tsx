'use client';

/**
 * KLib Reader: the whole-library ReadEra import on the library page. While it
 * runs, a card at the bottom shows how far it is and can stop it; when it
 * ends, a window says what came over and which ReadEra books are not in the
 * library yet.
 */
import { useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import { useReadEraImportJob } from '@/services/klib/readEraImportJob';

const formatCount = (value: number) => value.toLocaleString();
/** A `count` for a translated string: a text count skips the singular form, so 1 stays a number. */
const pluralCount = (value: number) => (value === 1 ? value : formatCount(value));

export const ReadEraImportProgress = () => {
  const _ = useTranslation();
  const { status, done, total, current, stop } = useReadEraImportJob();
  if (status !== 'reading' && status !== 'matching' && status !== 'notes') return null;

  const step =
    status === 'reading'
      ? _('Reading the backup…')
      : status === 'matching'
        ? _('Finding your books…')
        : _('Placing quotes and positions: {{done}} of {{total}} books', {
            done: formatCount(done),
            total: formatCount(total),
          });
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div
      role='status'
      aria-live='polite'
      className='pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4'
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
    >
      <div className='bg-base-100 border-base-300 pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-xl border p-4 shadow-lg'>
        <div className='flex items-center justify-between gap-3'>
          <span className='text-sm font-semibold'>{_('Importing from ReadEra')}</span>
          <button
            type='button'
            onClick={stop}
            className='btn btn-ghost btn-sm text-base-content/80 h-8 min-h-8 px-3'
          >
            {_('Stop')}
          </button>
        </div>
        <span className='text-base-content/80 text-sm'>{step}</span>
        <progress
          className='progress progress-primary h-1.5 w-full'
          value={status === 'reading' ? undefined : percent}
          max={100}
          aria-label={step}
        />
        {status === 'notes' && current && (
          <span className='text-base-content/60 line-clamp-1 text-xs'>{current}</span>
        )}
      </div>
    </div>
  );
};

const Row = ({ label, value }: { label: string; value: number }) =>
  value > 0 ? (
    <li className='flex justify-between gap-4 py-1'>
      <span>{label}</span>
      <span className='tabular-nums'>{formatCount(value)}</span>
    </li>
  ) : null;

export const ReadEraImportSummaryDialog = () => {
  const _ = useTranslation();
  const { status, summary, error, dismiss } = useReadEraImportJob();
  const [showMissing, setShowMissing] = useState(false);
  const isOpen = status === 'done' || status === 'stopped' || status === 'failed';
  const close = () => {
    setShowMissing(false);
    dismiss();
  };

  const title =
    status === 'failed'
      ? _('ReadEra import failed')
      : status === 'stopped'
        ? _('ReadEra import stopped')
        : _('ReadEra import finished');

  return (
    <Dialog
      id='klib_readera_import'
      isOpen={isOpen}
      title={title}
      onClose={close}
      boxClassName='sm:w-[520px]! sm:max-w-[90vw]! sm:h-auto! sm:max-h-[85%]!'
      contentClassName='px-4! sm:px-6! pb-4'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 text-sm'>
          {error === 'not-a-backup' && <p>{_('This is not a ReadEra backup file.')}</p>}
          {error === 'failed' && !summary && (
            <p>{_('Something went wrong while reading the backup.')}</p>
          )}
          {summary && (
            <>
              <p className='text-base'>
                {_('{{matched}} of {{docs}} ReadEra books were found in your library.', {
                  matched: formatCount(summary.matched),
                  docs: formatCount(summary.docs),
                })}
              </p>
              <ul className='divide-base-200 divide-y'>
                <Row
                  label={_('Favorites', { context: 'books' })}
                  value={summary.library.favorites}
                />
                <Row label={_('To read')} value={summary.library.toRead} />
                <Row label={_('Have read')} value={summary.library.haveRead} />
                <Row label={_('Reading progress')} value={summary.library.progress} />
                <Row label={_('Collections')} value={summary.library.collections} />
                <Row
                  label={_('Titles, authors and descriptions')}
                  value={summary.library.details}
                />
                <Row label={_('Series', { context: 'list' })} value={summary.library.series} />
                <Row label={_('Reviews')} value={summary.library.reviews} />
                <Row label={_('Quotes, notes and bookmarks')} value={summary.notesAdded} />
                <Row label={_('Reading positions')} value={summary.positions} />
                <Row label={_('Dictionary words')} value={summary.dictionary.words} />
                <Row
                  label={_('Your notes on dictionary words')}
                  value={summary.dictionary.withNotes}
                />
                <Row
                  label={_('Dictionary sentences placed in their books')}
                  value={summary.wordsPlaced}
                />
              </ul>
              {status === 'stopped' && summary.booksOpened < summary.booksToOpen && (
                <p className='text-base-content/80'>
                  {_(
                    '{{left}} books still have quotes or positions to place. Import the same backup again to carry on where it stopped.',
                    { left: formatCount(summary.booksToOpen - summary.booksOpened) },
                  )}
                </p>
              )}
              {summary.notesUnplaced > 0 && (
                <p className='text-base-content/80'>
                  {_(
                    '{{count}} notes could not be matched to their text and were put at the start of their chapter.',
                    { count: pluralCount(summary.notesUnplaced) },
                  )}
                </p>
              )}
              {summary.failed.length > 0 && (
                <div className='flex flex-col gap-1'>
                  <p className='text-base-content/80'>
                    {_('These books could not be opened, so their notes were not placed:')}
                  </p>
                  <ul className='text-base-content/70 list-disc ps-5'>
                    {summary.failed.slice(0, 50).map((name, i) => (
                      <li key={`${name}-${i}`}>{name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {summary.missing.length > 0 && (
                <div className='flex flex-col gap-2'>
                  <p className='text-base-content/80'>
                    {_(
                      '{{count}} ReadEra books are not in your library. Add them, then import the backup again to bring their notes.',
                      { count: pluralCount(summary.missing.length) },
                    )}
                  </p>
                  <button
                    type='button'
                    className='btn btn-sm self-start'
                    aria-expanded={showMissing}
                    onClick={() => setShowMissing((value) => !value)}
                  >
                    {showMissing ? _('Hide the list') : _('Show the list')}
                  </button>
                  {showMissing && (
                    <ul className='divide-base-200 max-h-72 divide-y overflow-y-auto'>
                      {summary.missing.map((book, i) => (
                        <li key={`${book.title}-${i}`} className='flex flex-col py-1.5'>
                          <span className='line-clamp-2'>{book.title}</span>
                          <span className='text-base-content/60 text-xs'>
                            {[
                              book.author,
                              book.notes > 0
                                ? _('{{count}} notes', { count: pluralCount(book.notes) })
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          <button type='button' className='btn btn-primary btn-sm self-end' onClick={close}>
            {_('Done')}
          </button>
        </div>
      )}
    </Dialog>
  );
};
