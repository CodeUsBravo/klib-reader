'use client';

/**
 * KLib Reader: the Find Duplicates window. It lists the books the library
 * holds more than once, extra files of one book and books with the same title
 * and author, so the reader can tick the copies to remove
 * (services/klib/duplicates.ts). Nothing is ticked to begin with, one copy of
 * each book always stays, and nothing is removed before a last question. After
 * an import that brought a second file of a book, it opens on those books
 * (app/library/utils/klibNewCopies.ts).
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { PiCheckCircle } from 'react-icons/pi';
import { Virtuoso } from 'react-virtuoso';

import BookCover from '@/components/BookCover';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useKLibDuplicates } from '@/store/klibDuplicatesStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import type { Book } from '@/types/book';
import { formatBytes } from '@/utils/book';
import { eventDispatcher } from '@/utils/event';
import { getLocale } from '@/utils/misc';
import { klibBookFormatLabel } from '@/services/klib/audiobooks';
import {
  klibBaseName,
  klibParentPath,
  tauriFsOps,
  type KLibFsOps,
} from '@/services/klib/fileManager';
import {
  extraKLibCopies,
  findKLibDuplicates,
  klibCopyKey,
  klibOwnFolderOf,
  matchesKLibFilter,
  planKLibRemoval,
  removeKLibCopies,
  type KLibCopy,
  type KLibDuplicateFilter,
  type KLibDuplicateGroup,
} from '@/services/klib/duplicates';

export interface DuplicatesDialogProps {
  /** Takes books out of the library (their notes are kept). */
  onRemoveBooks: (books: Book[]) => Promise<void>;
  /**
   * Makes the library read a book from this file (another version of it); `own`
   * for one in KLib's own Books folder.
   */
  onUseFile: (path: string, own: boolean) => Promise<void>;
  /** Gets a folder ready to change (Android: All Files Access). */
  prepareFolder?: (path: string) => Promise<boolean>;
  /** The file system; the app's by default. */
  ops?: KLibFsOps;
}

type Progress = { done: number; total: number };
/** `new`: the books an import just brought a second file of. */
type Filter = 'new' | KLibDuplicateFilter;

/**
 * A file's name or folder in full, for telling copies apart: on a narrow window
 * it goes on to the next line, after a slash where it can.
 */
const FullPath: React.FC<{ path: string }> = ({ path }) =>
  (path.match(/[^\\/]+[\\/]*|[\\/]+/g) ?? []).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));

export const DuplicatesDialog: React.FC<DuplicatesDialogProps> = ({
  onRemoveBooks,
  onUseFile,
  prepareFolder,
  ops,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { isOpen, justAdded, close } = useKLibDuplicates();
  const { safeAreaInsets } = useThemeStore();
  const [groups, setGroups] = useState<KLibDuplicateGroup[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<Progress | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [removing, setRemoving] = useState(false);
  /** Where KLib keeps its own copies. */
  const [ownFolder, setOwnFolder] = useState('');
  const lastProgressAt = useRef(0);
  const scanRef = useRef<AbortController | null>(null);
  const placeId = useId();

  // Android's shared storage ignores case, as Windows and macOS do.
  const ignoreCase = appService?.osPlatform !== 'linux';

  const showProgress = (done: number, total: number) => {
    const now = Date.now();
    if (done < total && now - lastProgressAt.current < 150) return;
    lastProgressAt.current = now;
    setProgress({ done, total });
  };

  const openFile = (path: string, own?: boolean) =>
    appService!.openFile(path, own ? 'Books' : 'None');
  const openBook = async (book: Book) => (await appService!.loadBookContent(book)).file;

  const scan = async () => {
    if (!appService) return;
    scanRef.current?.abort();
    const controller = new AbortController();
    scanRef.current = controller;
    setOwnFolder(await appService.resolveFilePath('', 'Books').catch(() => ''));
    const { settings } = useSettingsStore.getState();
    const found = await findKLibDuplicates(
      useLibraryStore.getState().library,
      {
        openFile,
        openBook,
        getBookFileSize: (book) => appService.getBookFileSize(book),
        loadNotes: async (book) => (await appService.loadBookConfig(book, settings)).booknotes,
      },
      {
        ignoreCase,
        signal: controller.signal,
        onProgress: (done, total) => {
          if (!controller.signal.aborted) showProgress(done, total);
        },
      },
    );
    if (controller.signal.aborted) return;
    setTicked(new Set());
    setGroups(found);
    setProgress(null);
  };

  useEffect(() => {
    if (!isOpen) return;
    setGroups(null);
    setProgress(null);
    setFilter(justAdded.length > 0 ? 'new' : 'all');
    setConfirming(false);
    void scan();
    return () => scanRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, appService]);

  const byFilter = useMemo(() => {
    const added = new Set(justAdded);
    const under = (value: KLibDuplicateFilter) =>
      (groups ?? []).filter((group) => matchesKLibFilter(group, value));
    return {
      new: (groups ?? []).filter(({ copies }) =>
        copies.some((copy) => added.has(klibCopyKey(copy, ignoreCase))),
      ),
      all: under('all'),
      identical: under('identical'),
      title: under('title'),
    };
  }, [groups, justAdded, ignoreCase]);
  const shown = byFilter[filter];

  // Only what this list shows is removed; ticks under another filter wait there.
  const tickedCopies = shown.flatMap((group) => group.copies.filter((copy) => ticked.has(copy.id)));
  const plan = useMemo(() => planKLibRemoval(shown, ticked), [shown, ticked]);
  const extraFiles = plan.staying.reduce((sum, { copies }) => sum + copies.length, 0);
  const canDeleteFiles = plan.leaving.some(({ copies }) => copies.some((copy) => !copy.own));
  const locale = getLocale();

  const tick = (ids: string[], on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const tickExtras = () => {
    tick(
      shown.flatMap((group) => group.copies.map((copy) => copy.id)),
      false,
    );
    tick(extraKLibCopies(shown, filter === 'new' ? 'all' : filter), true);
  };

  const remove = async () => {
    setConfirming(false);
    setRemoving(true);
    try {
      const { removed, failed } = await removeKLibCopies(plan, deleteFiles, {
        ops: ops ?? tauriFsOps(),
        reader: { openFile, openBook },
        ignoreCase,
        prepareFolder,
        getLibrary: () => useLibraryStore.getState().library,
        updateBooks: (books) => useLibraryStore.getState().updateBooks(envConfig, books),
        removeBooks: onRemoveBooks,
        readBookFrom: onUseFile,
        deleteOwnFile: (path) => appService!.deleteFile(path, 'Books'),
        ownFolder,
        onProgress: showProgress,
      });
      eventDispatcher.dispatch(
        'toast',
        failed
          ? {
              type: 'error',
              timeout: 5000,
              message: _('{{count}} copies could not be removed and are still there', {
                count: failed,
              }),
            }
          : { type: 'info', message: _('Removed {{count}} copies', { count: removed }) },
      );
    } catch (error) {
      console.error('KLib: removing copies failed', error);
      eventDispatcher.dispatch('toast', { type: 'error', message: _('That did not work') });
    } finally {
      await scan();
      setRemoving(false);
    }
  };

  const handleClose = () => {
    if (!removing) close();
  };

  const startConfirming = () => {
    setDeleteFiles(false);
    setConfirming(true);
  };

  const renderCopy = (group: KLibDuplicateGroup, copy: KLibCopy) => {
    const { book } = copy;
    const isTicked = ticked.has(copy.id);
    const isLast =
      !isTicked && group.copies.every((other) => other.id === copy.id || ticked.has(other.id));
    const [page, pages] = book.progress ?? [0, 0];
    // A picker's link or a web address says nothing of where the file is.
    const isOwn = copy.own && copy.size !== null && (copy.extra || !book.filePath);
    const folder = !copy.own
      ? klibParentPath(copy.path!)
      : isOwn && ownFolder && appService?.isDesktopApp
        ? `${ownFolder}/${klibOwnFolderOf(copy)}`
        : null;
    const hasPlace = isOwn || !!folder;
    const name = copy.path && book.format !== 'AUDIO' ? klibBaseName(copy.path) : book.title;
    const details = [
      klibBookFormatLabel(book),
      copy.size === null ? _('Not on this device') : formatBytes(copy.size, locale),
      copy.identical
        ? _('Identical file')
        : copy.extra
          ? _('Another version')
          : group.copies.some((other) => other.extra && other.book === book)
            ? _('The file KLib opens')
            : null,
      copy.notes && !copy.extra ? _('{{count}} notes', { count: copy.notes }) : null,
      copy.extra
        ? null
        : book.readingStatus === 'finished'
          ? _('Have read')
          : pages
            ? _('{{percent}}% read', { percent: Math.round((page / pages) * 100) })
            : null,
    ].filter(Boolean);
    return (
      <li key={copy.id}>
        <label
          className={clsx(
            'flex min-h-14 items-center gap-3 px-3 py-2',
            isLast ? 'cursor-default' : 'cursor-pointer hover:bg-base-200/60',
          )}
        >
          <input
            type='checkbox'
            className='checkbox checkbox-sm shrink-0'
            aria-label={_('Remove {{name}}', { name })}
            aria-describedby={hasPlace ? `${placeId}${copy.id}` : undefined}
            checked={isTicked}
            disabled={isLast || removing}
            title={isLast ? _('One copy always stays') : undefined}
            onChange={() => tick([copy.id], !isTicked)}
          />
          <span className='h-12 w-8 shrink-0 overflow-hidden rounded'>
            <BookCover book={book} mode='list' />
          </span>
          <span className='flex min-w-0 flex-1 flex-col'>
            <span className='flex flex-wrap items-center gap-x-2'>
              <span dir='auto' className='wrap-anywhere text-sm font-medium'>
                <FullPath path={name} />
              </span>
              {copy.id === group.bestId && (
                <span className='border-base-content/30 shrink-0 rounded-full border px-2 text-xs eink:border-base-content'>
                  {_('Best Copy')}
                </span>
              )}
            </span>
            {!group.sure && (
              <span dir='auto' className='text-sm'>
                {[book.title, book.author || _('Unknown author')].join(' · ')}
              </span>
            )}
            <span className='text-neutral-content text-xs'>{details.join(' · ')}</span>
            {hasPlace && (
              <span
                id={`${placeId}${copy.id}`}
                className='text-neutral-content flex flex-col text-start text-xs'
              >
                {isOwn && <span dir='auto'>{_("KLib's own copy")}</span>}
                {folder && (
                  <span dir='ltr' className='wrap-anywhere'>
                    <FullPath path={folder.includes('\\') ? folder.replace(/\//g, '\\') : folder} />
                  </span>
                )}
              </span>
            )}
          </span>
        </label>
      </li>
    );
  };

  const renderGroup = (group: KLibDuplicateGroup) => {
    const { book } = group.copies.find((copy) => copy.id === group.bestId) ?? group.copies[0]!;
    return (
      <section aria-label={book.title} className='pb-4'>
        <h3 dir='auto' className='truncate px-1 text-sm font-semibold'>
          {book.title}
        </h3>
        {book.author && (
          <p dir='auto' className='text-neutral-content truncate px-1 text-xs'>
            {book.author}
          </p>
        )}
        {!group.sure && (
          <p className='text-neutral-content px-1 text-xs'>
            {_('Check first: title or author may differ')}
          </p>
        )}
        <ul className='eink-bordered border-base-200 mt-1.5 divide-base-200 divide-y overflow-hidden rounded-lg border'>
          {group.copies.map((copy) => renderCopy(group, copy))}
        </ul>
      </section>
    );
  };

  const filters: { value: Filter; label: string }[] = [
    ...(justAdded.length > 0 ? [{ value: 'new' as const, label: _('Just Added') }] : []),
    { value: 'all', label: _('All') },
    { value: 'identical', label: _('Identical Files') },
    { value: 'title', label: _('Same Title and Author') },
  ];

  const progressBar = (label: string) => (
    <div role='status' className='flex flex-col items-center gap-3 px-4 py-10 text-sm'>
      <span>{label}</span>
      <progress
        className='progress w-full max-w-xs'
        value={progress?.done}
        max={progress ? Math.max(progress.total, 1) : undefined}
      />
      {progress && (
        <span className='text-neutral-content text-xs tabular-nums'>
          {_('{{done}} of {{total}}', { done: progress.done, total: progress.total })}
        </span>
      )}
    </div>
  );

  const confirmation = (
    <div role='alertdialog' aria-label={_('Remove copies')} className='flex flex-col gap-2'>
      <p className='text-sm font-semibold'>
        {_('Remove {{count}} copies?', { count: tickedCopies.length })}
      </p>
      <p className='text-sm'>
        {[
          extraFiles > 0 &&
            _('{{count}} extra files are deleted from this device.', { count: extraFiles }),
          plan.leaving.length > 0 &&
            _('{{count}} books leave your library; their notes come back if you add them again.', {
              count: plan.leaving.length,
            }),
          (extraFiles > 0 || deleteFiles) && _("Deleted files can't be brought back."),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
      {canDeleteFiles && (
        <label className='flex min-h-11 cursor-pointer items-center gap-2 text-sm'>
          <input
            type='checkbox'
            className='checkbox checkbox-sm'
            checked={deleteFiles}
            onChange={(e) => setDeleteFiles(e.target.checked)}
          />
          <span>
            {_('Also delete the files of the books that leave')}
            <span className='text-neutral-content block text-xs'>
              {_('Otherwise the files stay in their folders.')}
            </span>
          </span>
        </label>
      )}
      <div className='flex justify-end gap-2'>
        <button type='button' className='btn btn-ghost btn-sm' onClick={() => setConfirming(false)}>
          {_('Cancel')}
        </button>
        <button type='button' className='btn btn-error btn-sm' onClick={() => void remove()}>
          {_('Remove')}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      id='klib_duplicates'
      isOpen={isOpen}
      title={_('Find Duplicates')}
      onClose={handleClose}
      onBack={confirming ? () => setConfirming(false) : handleClose}
      boxClassName='sm:h-[85%]! sm:w-[680px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div
          className='flex min-h-0 flex-1 flex-col'
          style={{ paddingBottom: safeAreaInsets?.bottom || 0 }}
        >
          {removing ? (
            progressBar(_('Removing copies…'))
          ) : !groups ? (
            progressBar(_('Looking for duplicates…'))
          ) : groups.length === 0 ? (
            <div className='flex flex-col items-center gap-3 px-4 py-10 text-center text-sm'>
              <PiCheckCircle aria-hidden='true' className='h-10 w-10' />
              <p>{_('No duplicates. Every book is in your library once.')}</p>
            </div>
          ) : (
            <>
              <div
                role='group'
                aria-label={_('Filter')}
                className='no-scrollbar -mx-4 flex shrink-0 items-center gap-2 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6'
              >
                {filters.map(({ value, label }) => (
                  <button
                    key={value}
                    type='button'
                    aria-pressed={filter === value}
                    onClick={() => {
                      setFilter(value);
                      setConfirming(false);
                    }}
                    className={clsx(
                      'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm whitespace-nowrap',
                      filter === value
                        ? 'btn-contrast'
                        : 'eink-bordered bg-base-200 not-eink:hover:bg-base-300/60',
                    )}
                  >
                    <span>{label}</span>
                    <span className='text-xs tabular-nums'>{byFilter[value].length}</span>
                  </button>
                ))}
              </div>
              <div className='flex shrink-0 flex-wrap items-center justify-between gap-x-2 pb-2'>
                <span className='text-neutral-content text-xs'>
                  {filter === 'new'
                    ? _('These books now have more than one file. Tick the copies to remove.')
                    : _('Tick the copies to remove.')}
                </span>
                <button
                  type='button'
                  className='btn btn-ghost btn-sm ms-auto font-normal'
                  onClick={tickExtras}
                >
                  {_('Tick Extra Copies')}
                </button>
              </div>
              {shown.length === 0 ? (
                <p className='text-neutral-content px-4 py-10 text-center text-sm'>
                  {_('None of this kind')}
                </p>
              ) : (
                <Virtuoso
                  className='min-h-0 flex-1'
                  data={shown}
                  computeItemKey={(_index, group) => group.id}
                  itemContent={(_index, group) => renderGroup(group)}
                />
              )}
              {tickedCopies.length > 0 && (
                <div className='border-base-300 shrink-0 border-t py-3 eink:border-base-content'>
                  {confirming ? (
                    confirmation
                  ) : (
                    <div className='flex items-center gap-2'>
                      <span className='min-w-0 flex-1 text-sm'>
                        {[
                          _('{{count}} copies ticked', { count: tickedCopies.length }),
                          formatBytes(
                            tickedCopies.reduce((sum, copy) => sum + (copy.size ?? 0), 0),
                            locale,
                          ),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <button
                        type='button'
                        className='btn btn-ghost btn-sm'
                        onClick={() =>
                          tick(
                            tickedCopies.map((copy) => copy.id),
                            false,
                          )
                        }
                      >
                        {_('Clear')}
                      </button>
                      <button
                        type='button'
                        className='btn btn-contrast btn-sm'
                        onClick={startConfirming}
                      >
                        {_('Remove…')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default DuplicatesDialog;
