'use client';

/**
 * KLib Reader: the Folder Manager, following ReadEra's folders. It starts at
 * the places KLib knows (the phone's storage, Downloads, the folders KLib
 * reads books from, the copies folder, folders the reader added) and browses
 * the folders and books inside them. A book opens with a tap. Each folder and
 * file can be renamed, copied, moved or deleted, and new folders made; books
 * the library reads in place follow their file when it moves
 * (services/klib/fileManager.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  PiBookOpenText,
  PiCaretRight,
  PiCopy,
  PiDeviceMobile,
  PiDotsThreeVertical,
  PiDownloadSimple,
  PiFileArchive,
  PiFolderOpen,
  PiFolderSimple,
  PiFolderSimplePlus,
  PiHeadphones,
  PiPencilSimple,
  PiPlus,
  PiTrash,
  PiArrowBendUpRight,
} from 'react-icons/pi';
import type { IconType } from 'react-icons';
import { Virtuoso, type Components } from 'react-virtuoso';

import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useKLibFolderManager, type KLibFolderClipboard } from '@/store/klibFolderManagerStore';
import { saveSysSettings } from '@/helpers/settings';
import type { Book } from '@/types/book';
import { eventDispatcher } from '@/utils/event';
import { formatBytes } from '@/utils/book';
import { getLocale } from '@/utils/misc';
import {
  copyKLibEntry,
  deleteKLibEntry,
  isKLibAudioFileName,
  isKLibFileIn,
  isKLibPathInside,
  KLibFileError,
  klibBaseName,
  klibBooksAt,
  klibLibraryFiles,
  klibNameProblem,
  klibParentPath,
  makeKLibFolder,
  moveKLibEntry,
  remapKLibBookPaths,
  renameKLibEntry,
  tauriFsOps,
  visibleKLibEntries,
  type KLibFsEntry,
  type KLibFsOps,
} from '@/services/klib/fileManager';

export type KLibPlaceKind = 'storage' | 'downloads' | 'watched' | 'copies' | 'added';

export interface KLibPlace {
  path: string;
  label: string;
  kind: KLibPlaceKind;
}

export interface FolderManagerProps {
  places: KLibPlace[];
  /** Opens a book file in the reader, adding it to the library (read in place) first if needed. */
  onOpenFile: (path: string) => Promise<void> | void;
  /** The folder picker; a picked folder is one KLib may open. */
  onPickFolder: () => Promise<string | undefined>;
  /** Takes books whose files were deleted out of the library (notes are kept). */
  onRemoveBooks: (books: Book[]) => Promise<void> | void;
  /** Gets a folder ready to open (Android: All Files Access); false when it can't be. */
  prepareFolder?: (path: string) => Promise<boolean>;
  /** The file system; the app's by default. */
  ops?: KLibFsOps;
}

type Clipboard = KLibFolderClipboard;
type Editing = { mode: 'new' } | { mode: 'rename'; entry: KLibFsEntry };

const placeIcon: Record<KLibPlaceKind, IconType> = {
  storage: PiDeviceMobile,
  downloads: PiDownloadSimple,
  watched: PiFolderSimple,
  copies: PiFolderSimple,
  added: PiFolderSimple,
};

const entryIcon = (entry: KLibFsEntry): IconType => {
  if (entry.isDir) return PiFolderSimple;
  if (isKLibAudioFileName(entry.name)) return PiHeadphones;
  if (/\.(zip|rar|7z|cbz|cbr|cb7)$/i.test(entry.name)) return PiFileArchive;
  return PiBookOpenText;
};

const NO_BOOKS: Book[] = [];

/** The rows stay a list for screen readers while only those near the view are drawn. */
const listComponents: Components<KLibFsEntry> = {
  List: ({ context: _context, ref, ...props }) => (
    <ul {...props} ref={ref as React.Ref<HTMLUListElement>} />
  ),
  Item: ({ context: _context, item: _item, ...props }) => <li {...props} className='pb-0.5' />,
};

export const FolderManager: React.FC<FolderManagerProps> = ({
  places,
  onOpenFile,
  onPickFolder,
  onRemoveBooks,
  prepareFolder,
  ops: givenOps,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const {
    isOpen,
    folder: startFolder,
    clipboard: startClipboard,
    close,
    setAvailable,
  } = useKLibFolderManager();
  // The library page holds this window all the time: closed, it follows no book.
  const library = useLibraryStore((s) => (isOpen ? s.library : NO_BOOKS));
  const updateBooks = useLibraryStore((s) => s.updateBooks);
  const libraryFiles = useMemo(() => klibLibraryFiles(library), [library]);
  const ops = useMemo(() => givenOps ?? tauriFsOps(), [givenOps]);

  const [dir, setDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<KLibFsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState('');
  const [nameError, setNameError] = useState('');
  const [clipboard, setClipboard] = useState<Clipboard | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<KLibFsEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const loadId = useRef(0);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);

  const toast = (message: string, type: 'info' | 'error' = 'info') =>
    eventDispatcher.dispatch('toast', { type, message, timeout: type === 'error' ? 4000 : 2000 });

  const load = useCallback(
    async (path: string) => {
      const id = ++loadId.current;
      setDenied(false);
      try {
        const ready = prepareFolder ? await prepareFolder(path) : true;
        if (!ready) throw new Error('not allowed');
        const list = visibleKLibEntries(await ops.list(path));
        if (id === loadId.current) setEntries(list);
      } catch (error) {
        console.warn('KLib: cannot open folder', path, error);
        if (id === loadId.current) {
          setEntries([]);
          setDenied(true);
        }
      } finally {
        if (id === loadId.current) setLoading(false);
      }
    },
    [ops, prepareFolder],
  );

  const openDir = useCallback(
    (path: string | null) => {
      setDir(path);
      setActionsFor(null);
      setEditing(null);
      setConfirmDelete(null);
      if (path) {
        setLoading(true);
        void load(path);
      } else {
        loadId.current++;
        setEntries([]);
        setDenied(false);
        setLoading(false);
      }
    },
    [load],
  );

  useEffect(() => {
    if (isOpen) {
      openDir(startFolder);
      setClipboard(startClipboard);
    } else setClipboard(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, startFolder, startClipboard]);

  // A book's file actions open this window, so they are offered only where it is.
  useEffect(() => {
    setAvailable(true);
    return () => setAvailable(false);
  }, [setAvailable]);

  // The place a folder is in: the innermost one holding it.
  const place = useMemo(() => {
    if (!dir) return null;
    return (
      places
        .filter((p) => isKLibPathInside(dir, p.path))
        .sort((a, b) => b.path.length - a.path.length)[0] ?? null
    );
  }, [dir, places]);

  // Breadcrumbs: Places › the place › each folder below it.
  const crumbs = useMemo(() => {
    if (!dir) return [];
    const list: { label: string; path: string }[] = [];
    let path = dir;
    const top = place?.path;
    for (;;) {
      if (top && path.replace(/[\\/]+$/, '') === top.replace(/[\\/]+$/, '')) {
        list.unshift({ label: place!.label, path });
        break;
      }
      list.unshift({ label: klibBaseName(path) || path, path });
      const parent = klibParentPath(path);
      if (!parent || parent === path) break;
      path = parent;
    }
    return list;
  }, [dir, place]);

  const goUp = () => {
    if (!dir) return close();
    if (crumbs.length > 1) openDir(crumbs[crumbs.length - 2]!.path);
    else openDir(null);
  };

  // The rows stay while they are read again, and with them the place in the list.
  const refresh = () => dir && load(dir);

  // Books read in place follow a moved or renamed file or folder.
  const followMove = async (from: string, to: string) => {
    const moved = library
      .map((book) => remapKLibBookPaths(book, from, to))
      .filter((book): book is Book => !!book);
    if (moved.length) await updateBooks(envConfig, moved);
  };

  const errorText = (error: unknown, fallback: string) => {
    if (error instanceof KLibFileError) {
      switch (error.kind) {
        case 'exists':
          return _('Something with that name is already there');
        case 'intoItself':
          return _("A folder can't go inside itself");
        case 'sameFolder':
          return _("It's already in this folder");
        case 'name':
          return _('That name cannot be used');
      }
    }
    return fallback;
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (next: Editing) => {
    setEditing(next);
    setDraft(next.mode === 'rename' ? next.entry.name : '');
    setNameError('');
    setActionsFor(null);
  };

  const submitName = () =>
    run(async () => {
      if (!editing || !dir) return;
      const problem = klibNameProblem(draft);
      if (problem) {
        setNameError(
          problem === 'empty'
            ? _('Type a name')
            : problem === 'tooLong'
              ? _('That name is too long')
              : _('A name cannot hold / \\ : * ? " < > |'),
        );
        return;
      }
      try {
        if (editing.mode === 'new') {
          await makeKLibFolder(ops, dir, draft);
        } else {
          const from = editing.entry.path;
          const to = await renameKLibEntry(ops, from, draft);
          await followMove(from, to);
          if (clipboard && isKLibPathInside(clipboard.entry.path, from)) setClipboard(null);
        }
        setEditing(null);
        await refresh();
      } catch (error) {
        console.warn('KLib: name change failed', error);
        setNameError(errorText(error, _('That did not work')));
      }
    });

  const paste = () =>
    run(async () => {
      if (!clipboard || !dir) return;
      const { mode, entry } = clipboard;
      try {
        if (mode === 'copy') {
          await copyKLibEntry(ops, entry, dir);
          toast(_('Copied “{{name}}”', { name: entry.name }));
        } else {
          const to = await moveKLibEntry(ops, entry, dir);
          await followMove(entry.path, to);
          toast(_('Moved “{{name}}”', { name: entry.name }));
        }
        setClipboard(null);
        await refresh();
      } catch (error) {
        console.warn('KLib: paste failed', error);
        toast(
          errorText(
            error,
            mode === 'copy'
              ? _('Could not copy “{{name}}”', { name: entry.name })
              : _('Could not move “{{name}}”', { name: entry.name }),
          ),
          'error',
        );
      }
    });

  const doDelete = () =>
    run(async () => {
      const entry = confirmDelete;
      if (!entry) return;
      const books = klibBooksAt(library, entry.path);
      try {
        await deleteKLibEntry(ops, entry);
        setConfirmDelete(null);
        if (clipboard && isKLibPathInside(clipboard.entry.path, entry.path)) setClipboard(null);
        if (books.length) await onRemoveBooks(books);
        toast(_('Deleted “{{name}}”', { name: entry.name }));
        await refresh();
      } catch (error) {
        console.warn('KLib: delete failed', error);
        toast(_('Could not delete “{{name}}”', { name: entry.name }), 'error');
        await refresh();
      }
    });

  const addedPlaces = settings.klibFolderPlaces ?? [];

  const addPlace = () =>
    run(async () => {
      const picked = await onPickFolder();
      if (!picked) return;
      if (!places.some((p) => p.path === picked)) {
        await saveSysSettings(envConfig, 'klibFolderPlaces', [...addedPlaces, picked]);
      }
      openDir(picked);
    });

  const removePlace = (path: string) =>
    saveSysSettings(
      envConfig,
      'klibFolderPlaces',
      addedPlaces.filter((p) => p !== path),
    );

  const allowAccess = () =>
    run(async () => {
      const picked = await onPickFolder();
      if (!picked) return;
      openDir(picked);
    });

  const openEntry = async (entry: KLibFsEntry) => {
    if (busy) return;
    if (entry.isDir) return openDir(entry.path);
    close();
    await onOpenFile(entry.path);
  };

  const locale = getLocale();
  const pasteHere =
    !!clipboard &&
    !!dir &&
    !(clipboard.entry.isDir && isKLibPathInside(dir, clipboard.entry.path)) &&
    !(clipboard.mode === 'move' && klibParentPath(clipboard.entry.path) === dir);

  const deleteBooks = confirmDelete ? klibBooksAt(library, confirmDelete.path).length : 0;

  const header = (
    <nav
      aria-label={_('Folder path')}
      className='flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-sm'
    >
      <button
        type='button'
        className={clsx('btn btn-ghost btn-sm shrink-0 px-2', !dir && 'font-semibold')}
        onClick={() => openDir(null)}
      >
        {_('Places')}
      </button>
      {crumbs.map((crumb, i) => (
        <span key={crumb.path} className='flex shrink-0 items-center gap-1'>
          <PiCaretRight aria-hidden='true' className='h-3 w-3 opacity-50' />
          <button
            type='button'
            className={clsx(
              'btn btn-ghost btn-sm max-w-[12rem] px-2',
              i === crumbs.length - 1 && 'font-semibold',
            )}
            aria-current={i === crumbs.length - 1 ? 'page' : undefined}
            onClick={() => openDir(crumb.path)}
          >
            <span className='truncate'>{crumb.label}</span>
          </button>
        </span>
      ))}
    </nav>
  );

  const rowClass =
    'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-start hover:bg-base-200';

  const nameEditor = (
    <div className='flex flex-col gap-1 px-3 py-2'>
      <div className='flex items-center gap-2'>
        <input
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          type='text'
          className='input input-bordered input-sm min-w-0 flex-1'
          aria-label={editing?.mode === 'new' ? _('New folder name') : _('New name')}
          placeholder={editing?.mode === 'new' ? _('Folder name') : undefined}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setNameError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submitName();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditing(null);
            }
          }}
        />
        <button
          type='button'
          className='btn btn-primary btn-sm'
          disabled={busy}
          onClick={submitName}
        >
          {editing?.mode === 'new' ? _('Create') : _('Rename')}
        </button>
        <button type='button' className='btn btn-ghost btn-sm' onClick={() => setEditing(null)}>
          {_('Cancel')}
        </button>
      </div>
      {nameError && (
        <p role='alert' className='text-error text-xs'>
          {nameError}
        </p>
      )}
    </div>
  );

  const actionButton = (label: string, Icon: IconType, onClick: () => void, danger = false) => (
    <button
      type='button'
      className={clsx('btn btn-ghost btn-sm gap-1.5 font-normal', danger && 'text-error')}
      onClick={onClick}
    >
      <Icon aria-hidden='true' className='h-4 w-4' />
      {label}
    </button>
  );

  const renderEntry = (entry: KLibFsEntry) => {
    if (editing?.mode === 'rename' && editing.entry.path === entry.path) {
      return nameEditor;
    }
    const Icon = entryIcon(entry);
    const inLibrary = !entry.isDir && isKLibFileIn(libraryFiles, entry.path);
    const showActions = actionsFor === entry.path;
    const detail = entry.isDir
      ? ''
      : [formatBytes(entry.size, locale), inLibrary ? _('In library') : '']
          .filter(Boolean)
          .join(' · ');
    return (
      <div className='flex flex-col'>
        <div className='flex items-center'>
          <button
            type='button'
            className={clsx(rowClass, 'min-w-0 flex-1')}
            onClick={() => void openEntry(entry)}
          >
            <Icon
              aria-hidden='true'
              className={clsx('h-6 w-6 shrink-0', entry.isDir ? 'text-primary' : 'opacity-70')}
            />
            <span className='flex min-w-0 flex-1 flex-col'>
              <span className='truncate text-sm'>{entry.name}</span>
              {detail && <span className='text-base-content/60 text-xs'>{detail}</span>}
            </span>
          </button>
          <button
            type='button'
            className='btn btn-ghost btn-sm btn-square shrink-0'
            aria-label={_('Actions for {{name}}', { name: entry.name })}
            aria-expanded={showActions}
            onClick={() => setActionsFor(showActions ? null : entry.path)}
          >
            <PiDotsThreeVertical className='h-5 w-5' />
          </button>
        </div>
        {showActions && (
          <div className='bg-base-200 mx-2 mb-1 flex flex-wrap gap-1 rounded-lg p-1'>
            {actionButton(_('Rename'), PiPencilSimple, () => startEdit({ mode: 'rename', entry }))}
            {actionButton(_('Copy'), PiCopy, () => {
              setClipboard({ mode: 'copy', entry });
              setActionsFor(null);
            })}
            {actionButton(_('Move'), PiArrowBendUpRight, () => {
              setClipboard({ mode: 'move', entry });
              setActionsFor(null);
            })}
            {actionButton(
              _('Delete'),
              PiTrash,
              () => {
                setConfirmDelete(entry);
                setActionsFor(null);
              },
              true,
            )}
          </div>
        )}
      </div>
    );
  };

  const renderPlaces = () => (
    <ul className='flex flex-col gap-0.5'>
      {places.map((p) => {
        const Icon = placeIcon[p.kind];
        const showActions = actionsFor === p.path;
        return (
          <li key={`${p.kind}:${p.path}`} className='flex flex-col'>
            <div className='flex items-center'>
              <button
                type='button'
                className={clsx(rowClass, 'min-w-0 flex-1')}
                onClick={() => openDir(p.path)}
              >
                <Icon aria-hidden='true' className='text-primary h-6 w-6 shrink-0' />
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span className='truncate text-sm'>{p.label}</span>
                  <span className='text-base-content/60 truncate text-xs'>{p.path}</span>
                </span>
              </button>
              {p.kind === 'added' && (
                <button
                  type='button'
                  className='btn btn-ghost btn-sm btn-square shrink-0'
                  aria-label={_('Actions for {{name}}', { name: p.label })}
                  aria-expanded={showActions}
                  onClick={() => setActionsFor(showActions ? null : p.path)}
                >
                  <PiDotsThreeVertical className='h-5 w-5' />
                </button>
              )}
            </div>
            {showActions && (
              <div className='bg-base-200 mx-2 mb-1 flex flex-wrap gap-1 rounded-lg p-1'>
                {actionButton(_('Remove from Places'), PiTrash, () => {
                  void removePlace(p.path);
                  setActionsFor(null);
                })}
              </div>
            )}
          </li>
        );
      })}
      <li>
        <button type='button' className={rowClass} onClick={addPlace} disabled={busy}>
          <PiPlus aria-hidden='true' className='h-6 w-6 shrink-0 opacity-70' />
          <span className='text-sm'>{_('Add a Folder…')}</span>
        </button>
      </li>
    </ul>
  );

  const renderFolder = () => {
    if (loading) {
      return (
        <div className='flex justify-center py-10'>
          <span className='loading loading-spinner' aria-label={_('Loading')} />
        </div>
      );
    }
    if (denied) {
      return (
        <div className='flex flex-col items-center gap-3 px-4 py-10 text-center'>
          <PiFolderOpen aria-hidden='true' className='h-10 w-10 opacity-50' />
          <p className='text-sm'>{_("KLib can't open this folder yet.")}</p>
          <p className='text-base-content/60 max-w-sm text-xs'>
            {_('Choose it once with the folder picker to let KLib open it.')}
          </p>
          <button type='button' className='btn btn-primary btn-sm' onClick={allowAccess}>
            {_('Choose Folder')}
          </button>
        </div>
      );
    }
    return (
      <>
        {editing?.mode === 'new' && nameEditor}
        {entries.length > 0 && scroller && (
          <Virtuoso
            customScrollParent={scroller}
            data={entries}
            components={listComponents}
            computeItemKey={(_index, entry) => entry.path}
            itemContent={(_index, entry) => renderEntry(entry)}
            increaseViewportBy={400}
          />
        )}
        {entries.length === 0 && editing?.mode !== 'new' && (
          <p className='text-base-content/60 px-3 py-10 text-center text-sm'>
            {_('No books or folders here')}
          </p>
        )}
      </>
    );
  };

  return (
    <Dialog
      id='klib_folder_manager'
      isOpen={isOpen}
      title={_('Folder Manager')}
      onClose={close}
      onBack={goUp}
      boxClassName='sm:h-[85%]! sm:w-[640px]! sm:max-w-[90vw]!'
      contentClassName='px-2! sm:px-4! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex min-h-0 flex-1 flex-col'>
          <div className='border-base-300 flex items-center gap-2 border-b pb-2'>
            {header}
            {dir && !denied && (
              <button
                type='button'
                className='btn btn-ghost btn-sm shrink-0 gap-1.5 font-normal'
                onClick={() => startEdit({ mode: 'new' })}
                disabled={busy || loading}
              >
                <PiFolderSimplePlus aria-hidden='true' className='h-5 w-5' />
                <span className='hidden sm:inline'>{_('New Folder')}</span>
              </button>
            )}
          </div>
          <div ref={setScroller} className='min-h-0 flex-1 overflow-y-auto py-2'>
            {dir ? renderFolder() : renderPlaces()}
          </div>
          {confirmDelete && (
            <div role='alertdialog' className='border-base-300 flex flex-col gap-2 border-t p-3'>
              <p className='text-sm font-semibold'>
                {_('Delete “{{name}}”?', { name: confirmDelete.name })}
              </p>
              <p className='text-base-content/70 text-xs'>
                {confirmDelete.isDir
                  ? _('The folder and everything in it are deleted from your device.')
                  : _('The file is deleted from your device.')}{' '}
                {_("This can't be undone.")}
                {deleteBooks > 0 &&
                  ` ${_('{{count}} book(s) leave your library; their notes are kept if you add them again.', { count: deleteBooks })}`}
              </p>
              <div className='flex justify-end gap-2'>
                <button
                  type='button'
                  className='btn btn-ghost btn-sm'
                  onClick={() => setConfirmDelete(null)}
                >
                  {_('Cancel')}
                </button>
                <button
                  type='button'
                  className='btn btn-error btn-sm'
                  disabled={busy}
                  onClick={doDelete}
                >
                  {_('Delete')}
                </button>
              </div>
            </div>
          )}
          {clipboard && !confirmDelete && (
            <div className='border-base-300 flex flex-wrap items-center gap-2 border-t p-3'>
              <p className='min-w-0 flex-1 text-xs'>
                <span className='block truncate text-sm font-semibold'>
                  {clipboard.mode === 'copy'
                    ? _('Copy “{{name}}”', { name: clipboard.entry.name })
                    : _('Move “{{name}}”', { name: clipboard.entry.name })}
                </span>
                <span className='text-base-content/60'>
                  {_('Open the folder it goes to, then tap Paste Here.')}
                </span>
              </p>
              <button
                type='button'
                className='btn btn-ghost btn-sm'
                onClick={() => setClipboard(null)}
              >
                {_('Cancel')}
              </button>
              <button
                type='button'
                className='btn btn-primary btn-sm'
                disabled={!pasteHere || busy || denied}
                onClick={paste}
              >
                {_('Paste Here')}
              </button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default FolderManager;
