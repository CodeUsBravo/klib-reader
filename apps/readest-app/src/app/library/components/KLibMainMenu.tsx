'use client';

/**
 * KLib Reader main menu (UI design A), following ReadEra's main menu:
 *
 *   Books & Documents · Audiobooks           (audiobooks are a library of their own:
 *                                            the Audiobooks shelf, services/klib/audiobooks.ts)
 *   Favorites · To read · Have read          (reading lists; Favorites and To read hold
 *                                            only books the reader adds, see klibLists.ts)
 *   Collections · Authors · Series
 *   Downloads · Folders · Folder Manager     (device files; the manager browses
 *                                            and manages them, components/klib/FolderManager)
 *   Find Duplicates                          (components/klib/DuplicatesDialog)
 *   Quotes · Dictionary
 *   Settings
 *
 * - Wide screens (lg and up): a sidebar that is always visible beside the books.
 * - Phones and narrow windows: a drawer that slides in from the left, opened by
 *   the ☰ button in the library's top bar.
 *
 * Sections reuse views Readest already has (reading-status groups, the
 * library's group-by modes, the vocabulary list); Quotes opens KLib's all-notes
 * page (components/klib/QuotesDialog). Downloads and Folders show the books
 * KLib reads in place, by folder (utils/klibFolders.ts); the first visit
 * offers to find books there. They need the app: the web version cannot read
 * the device's folders.
 */
import clsx from 'clsx';
import Image from 'next/image';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { useRouter, useSearchParams } from 'next/navigation';
import type { IconType } from 'react-icons';
import {
  PiBooks,
  PiBookmarkSimple,
  PiCheckCircle,
  PiCopy,
  PiDownloadSimple,
  PiFolderOpen,
  PiFolderSimple,
  PiGear,
  PiHeadphones,
  PiList,
  PiListNumbers,
  PiQuotes,
  PiStack,
  PiStar,
  PiTranslate,
  PiUser,
  PiX,
} from 'react-icons/pi';

import type { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { setVocabularyDialogVisible } from '@/components/vocabulary/VocabularyDialog';
import { setQuotesDialogVisible } from '@/components/klib/QuotesDialog';
import { useKLibDuplicates } from '@/store/klibDuplicatesStore';
import { useKLibFolderManager } from '@/store/klibFolderManagerStore';
import { groupFingerprint } from '@/utils/groupId';
import { navigateToLibrary } from '@/utils/nav';
import { isAudiobook } from '@/utils/audiobook';
import { AUDIOBOOKS_BOOKSHELF_ID } from '@/services/bookshelves/definitions';
import { isInKLibList, klibListGroupId, klibListParams } from '../utils/klibLists';
import {
  getBookFolders,
  klibFolderGroupId,
  klibFolderParams,
  normalizeFolder,
} from '../utils/klibFolders';

/** What the library page lends the menu for Downloads and Folders. */
export interface KLibFolderActions {
  /** The device's Downloads folder; null where folders cannot be read. */
  downloadsFolder: string | null;
  /** What the entry for that folder is called; "Downloads" when unset. */
  downloadsLabel?: string;
  /** Opens the folder import with "read in place" and "auto-import" ticked. */
  findBooksInFolder: (folder?: string) => void;
}

interface KLibMenuState {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
}

const useKLibMenuStore = create<KLibMenuState>((set) => ({
  isOpen: false,
  setOpen: (isOpen) => set({ isOpen }),
}));

type StatusValue = 'finished';

/** Same rule as the library's "Reading status" field (services/bookshelves/fields.ts). */
const statusOf = (book: Book): string =>
  book.readingStatus || (book.progress ? 'reading' : 'unread');

const statusParams = (status: StatusValue) =>
  `groupBy=status&group=${groupFingerprint(`status:${status}`)}&shelf=default`;

interface MenuEntry {
  id: string;
  label: string;
  Icon: IconType;
  params?: string;
  count?: number;
  onSelect?: () => void;
  /** Not built yet: shown greyed out with a "Soon" label. */
  soon?: boolean;
  /** Needs the app (folders can't be read on the web): greyed out. */
  appOnly?: boolean;
}

const useMenuGroups = (folderActions?: KLibFolderActions): MenuEntry[][] => {
  const _ = useTranslation();
  const router = useRouter();
  const library = useLibraryStore((s) => s.library);
  const { settings, setSettingsDialogOpen } = useSettingsStore();
  const watched = settings.autoImportFolders;

  return useMemo(() => {
    const all = library.filter((book) => !book.deletedAt);
    const books = all.filter((book) => !isAudiobook(book));
    const audiobooks = all.length - books.length;
    const downloads = folderActions?.downloadsFolder ?? null;
    const watchedFolders = (watched ?? []).map(normalizeFolder);
    const folderOf = new Map(books.map((book) => [book, getBookFolders(book, watchedFolders)]));
    const folders = new Set([...folderOf.values()].flat());
    const downloadsKey = downloads ? normalizeFolder(downloads) : '';
    const downloadsCount = downloads
      ? books.filter((book) => folderOf.get(book)?.includes(downloadsKey)).length
      : 0;
    const countStatus = (status: StatusValue) =>
      books.filter((book) => statusOf(book) === status).length;
    return [
      [
        {
          id: 'all',
          label: _('Books & Documents'),
          Icon: PiBooks,
          params: '',
          count: books.length,
        },
        {
          id: 'audiobooks',
          label: _('Audiobooks'),
          Icon: PiHeadphones,
          params: `shelf=${AUDIOBOOKS_BOOKSHELF_ID}`,
          count: audiobooks,
        },
      ],
      [
        {
          id: 'favorites',
          label: _('Favorites', { context: 'books' }),
          Icon: PiStar,
          params: klibListParams('favorites'),
          count: books.filter((book) => isInKLibList(book, 'favorites')).length,
        },
        {
          id: 'toRead',
          label: _('To read'),
          Icon: PiBookmarkSimple,
          params: klibListParams('toRead'),
          count: books.filter((book) => isInKLibList(book, 'toRead')).length,
        },
        {
          id: 'finished',
          label: _('Have read'),
          Icon: PiCheckCircle,
          params: statusParams('finished'),
          count: countStatus('finished'),
        },
      ],
      [
        { id: 'group', label: _('Collections'), Icon: PiStack, params: 'groupBy=group' },
        { id: 'author', label: _('Authors'), Icon: PiUser, params: 'groupBy=author' },
        {
          id: 'series',
          label: _('Series', { context: 'list' }),
          Icon: PiListNumbers,
          params: 'groupBy=series',
        },
      ],
      [
        {
          id: 'downloads',
          label: folderActions?.downloadsLabel ?? _('Downloads'),
          Icon: PiDownloadSimple,
          appOnly: !downloads,
          count: downloads ? downloadsCount : undefined,
          onSelect: () => {
            if (!downloads || !folderActions) return;
            // Watched already: show its books; otherwise offer to find them.
            if (watchedFolders.includes(downloadsKey)) {
              navigateToLibrary(router, klibFolderParams(downloads));
            } else {
              folderActions.findBooksInFolder(downloads);
            }
          },
        },
        {
          id: 'folders',
          label: _('Folders'),
          Icon: PiFolderSimple,
          appOnly: !folderActions?.downloadsFolder,
          count: folderActions?.downloadsFolder ? folders.size : undefined,
          onSelect: () => {
            if (!folderActions) return;
            if (folders.size > 0) navigateToLibrary(router, 'groupBy=folder');
            else folderActions.findBooksInFolder();
          },
        },
        {
          id: 'folderManager',
          label: _('Folder Manager'),
          Icon: PiFolderOpen,
          appOnly: !folderActions?.downloadsFolder,
          onSelect: () => {
            if (folderActions?.downloadsFolder) useKLibFolderManager.getState().open();
          },
        },
        {
          id: 'duplicates',
          label: _('Find Duplicates'),
          Icon: PiCopy,
          onSelect: () => useKLibDuplicates.getState().open(),
        },
      ],
      [
        {
          id: 'quotes',
          label: _('Quotes'),
          Icon: PiQuotes,
          onSelect: () => setQuotesDialogVisible(true),
        },
        {
          id: 'dictionary',
          label: _('Dictionary'),
          Icon: PiTranslate,
          onSelect: () => setVocabularyDialogVisible(true),
        },
      ],
      [
        {
          id: 'settings',
          label: _('Settings'),
          Icon: PiGear,
          onSelect: () => setSettingsDialogOpen(true),
        },
      ],
    ];
  }, [_, router, library, watched, folderActions, setSettingsDialogOpen]);
};

/** Which entry the current address shows, so it can be highlighted. */
const useActiveId = (downloadsFolder: string | null = null): string => {
  const searchParams = useSearchParams();
  const groupBy = searchParams?.get('groupBy') || '';
  const group = searchParams?.get('group') || '';
  if (searchParams?.get('shelf') === AUDIOBOOKS_BOOKSHELF_ID) return group ? '' : 'audiobooks';
  if (groupBy === 'folder') {
    if (!group) return 'folders';
    return downloadsFolder && group === klibFolderGroupId(downloadsFolder) ? 'downloads' : '';
  }
  if (groupBy === 'status') {
    return group === groupFingerprint('status:finished') ? 'finished' : '';
  }
  if (groupBy === 'tag') {
    if (group === klibListGroupId('toRead')) return 'toRead';
    if (group === klibListGroupId('favorites')) return 'favorites';
    return '';
  }
  if (['group', 'author', 'series'].includes(groupBy)) return group ? '' : groupBy;
  return group ? '' : 'all';
};

const MenuSections: React.FC<{ onNavigate?: () => void; folderActions?: KLibFolderActions }> = ({
  onNavigate,
  folderActions,
}) => {
  const _ = useTranslation();
  const router = useRouter();
  const groups = useMenuGroups(folderActions);
  const activeId = useActiveId(folderActions?.downloadsFolder);

  const select = (entry: MenuEntry) => {
    if (entry.onSelect) entry.onSelect();
    else navigateToLibrary(router, entry.params);
    onNavigate?.();
  };

  return (
    <div className='flex flex-col py-2'>
      {groups.map((entries, index) => (
        <ul
          key={index}
          className={clsx('flex flex-col gap-0.5 py-1.5', index > 0 && 'border-base-300 border-t')}
        >
          {entries.map((entry) => {
            const active = entry.id === activeId;
            // An empty reading list has no group to open, so it waits for books.
            const empty =
              !!entry.params && /^groupBy=(status|tag)&/.test(entry.params) && entry.count === 0;
            const disabled = empty || !!entry.soon || !!entry.appOnly;
            return (
              <li key={entry.id} className='px-2'>
                <button
                  type='button'
                  aria-current={active ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => select(entry)}
                  className={clsx(
                    'flex h-11 w-full items-center gap-3 rounded-full px-3 text-start text-sm',
                    'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
                    'eink-bordered',
                    active
                      ? 'bg-primary/10 text-primary font-semibold eink:bg-base-content eink:text-base-100'
                      : disabled
                        ? 'text-base-content/50 cursor-default'
                        : 'hover:bg-base-200',
                  )}
                >
                  <entry.Icon aria-hidden='true' className='h-5 w-5 shrink-0' />
                  <span className='flex-1 truncate'>{entry.label}</span>
                  {entry.soon || entry.appOnly ? (
                    <span className='shrink-0 text-xs'>
                      {entry.soon ? _('Soon') : _('App only')}
                    </span>
                  ) : (
                    entry.count !== undefined && (
                      <span className='text-neutral-content text-xs tabular-nums'>
                        {entry.count}
                      </span>
                    )
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
};

const MenuHeader: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const _ = useTranslation();
  const library = useLibraryStore((s) => s.library);
  const count = library.filter((book) => !book.deletedAt && !isAudiobook(book)).length;
  return (
    <div className='flex items-center gap-3 px-5 py-5'>
      <Image src='/icon.png' alt='' width={40} height={40} className='h-10 w-10' />
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='text-base font-bold'>KLib Reader</span>
        <span className='text-xs opacity-80'>{_('{{count}} books', { count })}</span>
      </div>
      {onClose && (
        <button
          type='button'
          aria-label={_('Close')}
          onClick={onClose}
          className='flex h-11 w-11 items-center justify-center rounded-full'
        >
          <PiX aria-hidden='true' className='h-5 w-5' />
        </button>
      )}
    </div>
  );
};

/** ☰ button for the top bar; hidden where the sidebar is always shown. */
export const KLibMenuButton: React.FC = () => {
  const _ = useTranslation();
  const setOpen = useKLibMenuStore((state) => state.setOpen);
  return (
    <button
      type='button'
      aria-label={_('Open main menu')}
      title={_('Open main menu')}
      onClick={() => setOpen(true)}
      className='exclude-title-bar-mousedown touch-target ms-2 me-0 flex h-9 w-9 shrink-0 items-center justify-center rounded-full lg:hidden'
    >
      <PiList aria-hidden='true' className='h-6 w-6' />
    </button>
  );
};

// Tailwind's lg, from which the sidebar is shown.
const WIDE_SCREEN = '(min-width: 1024px)';
const onScreenWidthChange = (listener: () => void) => {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};
const isWideScreen = () => window.matchMedia(WIDE_SCREEN).matches;

/** Always-visible sidebar on wide screens. */
export const KLibSidebar: React.FC<{ folderActions?: KLibFolderActions }> = ({ folderActions }) => {
  const _ = useTranslation();
  const isWide = useSyncExternalStore(onScreenWidthChange, isWideScreen, () => false);
  // Hidden on phones, where counting every book for it on each change is wasted.
  if (!isWide) return null;
  return (
    <nav
      aria-label={_('Main menu')}
      className='bg-base-100 border-base-300 hidden w-60 shrink-0 flex-col overflow-y-auto border-e lg:flex'
    >
      <MenuSections folderActions={folderActions} />
    </nav>
  );
};

/** Slide-in drawer on phones and narrow windows. */
export const KLibMenuDrawer: React.FC<{ folderActions?: KLibFolderActions }> = ({
  folderActions,
}) => {
  const _ = useTranslation();
  const { isOpen, setOpen } = useKLibMenuStore();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, setOpen]);

  if (!isOpen) return null;
  return (
    <div className='fixed inset-0 z-50 lg:hidden'>
      <button
        type='button'
        aria-label={_('Close main menu')}
        className='absolute inset-0 bg-black/50 eink:bg-transparent'
        onClick={() => setOpen(false)}
      />
      <nav
        aria-label={_('Main menu')}
        className='bg-base-100 eink:border-e eink:border-base-content absolute inset-y-0 start-0 flex w-[304px] max-w-[85vw] flex-col overflow-y-auto shadow-xl'
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div style={{ paddingTop: 'env(safe-area-inset-top)' }} className='klib-menu-header-wrap'>
          <MenuHeader onClose={() => setOpen(false)} />
        </div>
        <MenuSections onNavigate={() => setOpen(false)} folderActions={folderActions} />
      </nav>
    </div>
  );
};
