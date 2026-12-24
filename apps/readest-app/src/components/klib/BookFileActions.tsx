'use client';

/**
 * KLib Reader: a book's file, in its details. For a book read in place from
 * the reader's folders it shows the file's path and offers Rename File,
 * Move File, Copy File and Show Location, following ReadEra's book menu.
 * Rename happens here; Move, Copy and Show Location open the Folder Manager
 * (components/klib/FolderManager.tsx) at the book's folder, with the file
 * ready to paste for Move and Copy. The library follows the renamed or moved
 * file (services/klib/fileManager.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { PiArrowBendUpRight, PiCopy, PiFolderOpen, PiPencilSimple } from 'react-icons/pi';
import type { IconType } from 'react-icons';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useKLibFolderManager, type KLibFolderClipboard } from '@/store/klibFolderManagerStore';
import { isTauriAppPlatform } from '@/services/environment';
import { folderPathLabel } from '@/app/library/utils/klibFolders';
import type { Book } from '@/types/book';
import { eventDispatcher } from '@/utils/event';
import {
  KLibFileError,
  klibBaseName,
  klibBookIsOneFile,
  klibBookLocalFile,
  klibNameProblem,
  klibParentPath,
  remapKLibBookPaths,
  renameKLibEntry,
  tauriFsOps,
  type KLibFsOps,
} from '@/services/klib/fileManager';

/** A file name split into the part to edit and its extension, kept as it is. */
const splitName = (name: string): { stem: string; ext: string } => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' };
};

/**
 * What a book's file allows here. Everything needs the Folder Manager on the
 * page (the library) and a file read in place; Rename, Move and Copy also need
 * the book to be one file.
 */
export const useKLibBookFile = (book: Book, onOpenManager?: () => void) => {
  const available = useKLibFolderManager((state) => state.available);
  const path = klibBookLocalFile(book);
  const canShow = available && isTauriAppPlatform() && !!path;
  const canChange = canShow && klibBookIsOneFile(book);

  const openManager = (mode?: KLibFolderClipboard['mode']) => {
    if (!path) return;
    onOpenManager?.();
    const entry = { name: klibBaseName(path), path, isDir: false };
    useKLibFolderManager.getState().open(klibParentPath(path), mode ? { mode, entry } : null);
  };

  return {
    path,
    canShow,
    canChange,
    move: () => openManager('move'),
    copy: () => openManager('copy'),
    showLocation: () => openManager(),
  };
};

interface BookFileActionsProps {
  book: Book;
  /** The rename box is open (also opened from the details' menu). */
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  /** Called before the Folder Manager opens, to close the details. */
  onOpenManager?: () => void;
  /** The book after its file was renamed. */
  onBookFileChange?: (book: Book) => void;
  /** The file system; the app's by default. */
  ops?: KLibFsOps;
}

const BookFileActions: React.FC<BookFileActionsProps> = ({
  book,
  renaming,
  onRenamingChange,
  onOpenManager,
  onBookFileChange,
  ops: givenOps,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const ops = useMemo(() => givenOps ?? tauriFsOps(), [givenOps]);
  const file = useKLibBookFile(book, onOpenManager);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const blockRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const path = file.path;
  const { stem, ext } = splitName(path ? klibBaseName(path) : '');

  useEffect(() => {
    if (!renaming) return;
    setDraft(stem);
    setError('');
    // Opened from the menu at the top: bring the box into view.
    blockRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    inputRef.current?.focus();
    inputRef.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming]);

  if (!book.filePath) return null;

  const errorText = (err: unknown) => {
    if (err instanceof KLibFileError) {
      return err.kind === 'exists'
        ? _('Something with that name is already there')
        : _('That name cannot be used');
    }
    return _(
      "KLib can't rename this file. Use Show Location, choose its folder once, then try again.",
    );
  };

  const submit = async () => {
    if (!path || busy) return;
    const name = `${draft.trim()}${ext}`;
    const problem = klibNameProblem(draft) ?? klibNameProblem(name);
    if (problem) {
      setError(
        problem === 'empty'
          ? _('Type a name')
          : problem === 'tooLong'
            ? _('That name is too long')
            : _('A name cannot hold / \\ : * ? " < > |'),
      );
      return;
    }
    setBusy(true);
    try {
      // Android: let KLib change files in this folder (All Files Access is the real gate).
      if (appService?.isAndroidApp) {
        await appService.allowPathsInScopes?.([klibParentPath(path)], true);
      }
      const to = await renameKLibEntry(ops, path, name);
      if (to !== path) {
        const { library, updateBooks } = useLibraryStore.getState();
        const moved = library
          .map((item) => remapKLibBookPaths(item, path, to))
          .filter((item): item is Book => !!item);
        if (moved.length) await updateBooks(envConfig, moved);
        const renamed = moved.find((item) => item.hash === book.hash);
        if (renamed) onBookFileChange?.(renamed);
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('Renamed to “{{name}}”', { name: klibBaseName(to) }),
          timeout: 2000,
        });
      }
      onRenamingChange(false);
    } catch (err) {
      console.warn('KLib: book file rename failed', err);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const actionButton = (label: string, Icon: IconType, onClick: () => void) => (
    <button
      type='button'
      className='btn btn-ghost btn-xs h-7 min-h-7 gap-1 px-2 font-normal'
      onClick={onClick}
    >
      <Icon className='h-4 w-4' aria-hidden />
      {label}
    </button>
  );

  return (
    <div ref={blockRef} className='col-span-2 overflow-hidden sm:col-span-3'>
      <span className='font-bold'>{_('File Path')}</span>
      <p className='text-neutral-content break-all text-sm' title={folderPathLabel(book.filePath)}>
        {folderPathLabel(book.filePath)}
      </p>
      {renaming && file.canChange ? (
        <form
          className='mt-2 flex flex-col gap-2'
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className='flex items-center gap-1'>
            <input
              ref={inputRef}
              type='text'
              aria-label={_('New file name')}
              className='input input-bordered input-sm min-w-0 flex-1'
              value={draft}
              disabled={busy}
              onChange={(e) => {
                setDraft(e.target.value);
                setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  onRenamingChange(false);
                }
              }}
            />
            {ext && <span className='text-neutral-content shrink-0 text-sm'>{ext}</span>}
          </div>
          {error && (
            <p role='alert' className='text-error text-sm'>
              {error}
            </p>
          )}
          <div className='flex gap-2'>
            <button type='submit' className='btn btn-primary btn-sm' disabled={busy}>
              {_('Rename')}
            </button>
            <button
              type='button'
              className='btn btn-ghost btn-sm'
              disabled={busy}
              onClick={() => onRenamingChange(false)}
            >
              {_('Cancel')}
            </button>
          </div>
        </form>
      ) : (
        file.canShow && (
          <div className='-ms-2 mt-1 flex flex-wrap gap-1'>
            {file.canChange && (
              <>
                {actionButton(_('Rename File'), PiPencilSimple, () => onRenamingChange(true))}
                {actionButton(_('Move File'), PiArrowBendUpRight, file.move)}
                {actionButton(_('Copy File'), PiCopy, file.copy)}
              </>
            )}
            {actionButton(_('Show Location'), PiFolderOpen, file.showLocation)}
          </div>
        )
      )}
    </div>
  );
};

export default BookFileActions;
