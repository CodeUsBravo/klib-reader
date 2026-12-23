import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { MdCheckCircle, MdCheckCircleOutline, MdChevronRight, MdChevronLeft } from 'react-icons/md';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { BooksGroup } from '@/types/book';
import { LibraryViewModeType, LibraryCoverFitType } from '@/types/settings';
import BookCover from '@/components/BookCover';
import { useSettingsStore } from '@/store/settingsStore';
import { getDirFromUILanguage } from '@/utils/rtl';

/** A list row mounts its covers in steps of this many, one step past the view. */
const COVER_STEP = 8;

/** The width `count` covers take in a list row: `h-28` tall, 28:41, `gap-2` apart. */
const coversWidth = (count: number) => `calc(${count} * (7rem * 28 / 41 + 0.5rem) - 0.5rem)`;

interface GroupItemProps {
  mode: LibraryViewModeType;
  group: BooksGroup;
  coverFit?: LibraryCoverFitType;
  skeuomorphicCovers?: boolean;
  coverOnly?: boolean;
  isSelectMode: boolean;
  groupSelected: boolean;
}

const GroupItem: React.FC<GroupItemProps> = ({
  mode,
  group,
  coverFit,
  skeuomorphicCovers,
  coverOnly = false,
  isSelectMode,
  groupSelected,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  // Status groups carry an i18n key in `displayName`; series/author/tag/subject
  // groups carry user-authored text that must never be translated.
  const groupLabel = group.localized ? _(group.displayName) : group.displayName;
  const { settings } = useSettingsStore();
  const iconSize15 = useResponsiveSize(15);
  // The start arrow sits on the right in an RTL UI; name each by its side.
  const isRtl = getDirFromUILanguage() === 'rtl';
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  // KLib opens as a list grouped by folder, so one row can stand for thousands
  // of books. Only the covers near the view are mounted; spacers hold the rest.
  const [coverRange, setCoverRange] = useState<[number, number]>([0, 2 * COVER_STEP]);

  const checkScrollArrows = () => {
    if (mode === 'list' && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      const hasOverflow = container.scrollWidth > container.clientWidth;
      // scrollLeft is 0 at the start in both directions and goes negative
      // toward the end in RTL, so compare its magnitude.
      const offset = Math.abs(container.scrollLeft);

      const stepWidth = (container.scrollWidth / group.books.length) * COVER_STEP;
      if (stepWidth > 0) {
        const start = Math.max(0, Math.floor(offset / stepWidth) - 1) * COVER_STEP;
        const end = (Math.ceil((offset + container.clientWidth) / stepWidth) + 1) * COVER_STEP;
        setCoverRange((range) => (range[0] === start && range[1] === end ? range : [start, end]));
      }

      if (hasOverflow) {
        const isAtStart = offset <= 5;
        const isAtEnd = offset >= container.scrollWidth - container.clientWidth - 5;
        setShowLeftArrow(!isAtStart);
        setShowRightArrow(!isAtEnd);
      } else {
        setShowLeftArrow(false);
        setShowRightArrow(false);
      }
    } else {
      setShowLeftArrow(false);
      setShowRightArrow(false);
    }
  };

  useEffect(() => {
    if (mode === 'list' && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      setTimeout(() => {
        container.style.transform = 'translateZ(0)';
        container.scrollLeft = 0;
      }, 0);
    }
  }, [mode, group.books.length]);

  const handleScroll = () => {
    checkScrollArrows();
  };

  const handleScrollRef = useRef(handleScroll);
  handleScrollRef.current = handleScroll;
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (mode !== 'list' || !container) return;
    if (typeof ResizeObserver === 'undefined') {
      handleScrollRef.current();
      return;
    }
    // It reports the first size too, once the page is laid out. Asking for the
    // size here lays out the whole page again for every row that comes into view.
    const observer = new ResizeObserver(() => handleScrollRef.current());
    observer.observe(container);
    return () => observer.disconnect();
  }, [mode, group.books.length]);

  const [firstCover, lastCover] = mode === 'list' ? coverRange : [0, 4];
  const coversAfter = mode === 'list' ? group.books.length - lastCover : 0;

  // direction: -1 toward the start of the row, 1 toward the end. The browser
  // clamps scrollBy to the row, and RTL rows grow toward negative scrollLeft.
  const scrollByHalf = (direction: -1 | 1) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const rtl = getComputedStyle(container).direction === 'rtl';
    container.scrollBy({
      left: direction * (rtl ? -1 : 1) * container.clientWidth * 0.5,
      behavior: 'smooth',
    });
  };

  const stopEvent = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleLeftArrowClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    scrollByHalf(-1);
  };

  const handleRightArrowClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    scrollByHalf(1);
  };

  return (
    <div className={clsx('group-item', appService?.hasContextMenu ? 'cursor-pointer' : '')}>
      <div
        title={coverOnly ? groupLabel : undefined}
        className={clsx(
          'groupitem-main relative flex overflow-hidden rounded-sm',
          mode === 'grid' && 'bg-base-100 aspect-[28/41] items-center justify-center shadow-md',
          mode === 'list' && 'items-center justify-start gap-4 py-2',
        )}
      >
        <div
          className={clsx(
            mode === 'grid' && 'flex h-full w-full p-2',
            mode === 'list' && 'relative min-w-0 max-w-[85%]',
          )}
        >
          <div
            ref={mode === 'list' ? scrollContainerRef : undefined}
            className={clsx(
              mode === 'grid' && 'grid w-full grid-cols-2 grid-rows-2 gap-1 overflow-hidden',
              mode === 'list' && 'flex h-28 gap-2 overflow-x-auto overflow-y-hidden',
              mode === 'list' ? 'library-list-item' : 'library-grid-item',
            )}
            style={
              mode === 'list'
                ? {
                    scrollbarWidth: 'none',
                    msOverflowStyle: 'none',
                    WebkitOverflowScrolling: 'touch',
                    transform: 'translateZ(0)',
                    willChange: 'scroll-position',
                  }
                : undefined
            }
            onScroll={mode === 'list' ? handleScroll : undefined}
          >
            {firstCover > 0 && (
              <div className='shrink-0' style={{ width: coversWidth(firstCover) }} />
            )}
            {group.books.slice(firstCover, lastCover).map((book) => (
              <div
                key={book.hash}
                className={clsx(
                  'relative aspect-[28/41] h-full',
                  mode === 'grid' && 'w-full',
                  mode === 'list' && 'shrink-0',
                )}
              >
                <BookCover
                  book={book}
                  coverFit={coverFit}
                  isPreview
                  showSpine={skeuomorphicCovers ?? settings.librarySkeuomorphicCovers}
                  imageClassName='rounded-[2px]'
                />
              </div>
            ))}
            {coversAfter > 0 && (
              <div className='shrink-0' style={{ width: coversWidth(coversAfter) }} />
            )}
          </div>
          {mode === 'list' && showLeftArrow && (
            <div className='absolute start-[-0.5px] top-0 h-full w-12'>
              <div className='from-base-200/85 via-base-200/20 absolute inset-0 bg-linear-to-r to-transparent rtl:bg-linear-to-l'></div>
              <button
                aria-label={isRtl ? _('Scroll right') : _('Scroll left')}
                onClick={handleLeftArrowClick}
                onPointerDown={(e) => stopEvent(e)}
                onPointerUp={(e) => stopEvent(e)}
                onPointerMove={(e) => stopEvent(e)}
                onPointerCancel={(e) => stopEvent(e)}
                onPointerLeave={(e) => stopEvent(e)}
                className='absolute start-2 top-1/2 -translate-y-1/2 transition-all duration-200 hover:scale-110'
              >
                <div className='bg-base-100 border-base-content/10 hover:border-base-content/30 rounded-full border p-1 shadow-xs transition-colors duration-200'>
                  <MdChevronLeft
                    size={16}
                    className='text-base-content/50 hover:text-base-content/70 rtl:-scale-x-100'
                  />
                </div>
              </button>
            </div>
          )}
          {mode === 'list' && showRightArrow && (
            <div className='absolute end-[-0.5px] top-0 h-full w-12'>
              <div className='from-base-200/85 via-base-200/20 absolute inset-0 bg-linear-to-l to-transparent rtl:bg-linear-to-r'></div>
              <button
                aria-label={isRtl ? _('Scroll left') : _('Scroll right')}
                onClick={handleRightArrowClick}
                onPointerDown={(e) => stopEvent(e)}
                onPointerUp={(e) => stopEvent(e)}
                onPointerMove={(e) => stopEvent(e)}
                onPointerCancel={(e) => stopEvent(e)}
                onPointerLeave={(e) => stopEvent(e)}
                className='absolute end-2 top-1/2 -translate-y-1/2 transition-all duration-200 hover:scale-110'
              >
                <div className='bg-base-100 border-base-content/10 hover:border-base-content/30 rounded-full border p-1 shadow-xs transition-colors duration-200'>
                  <MdChevronRight
                    size={16}
                    className='text-base-content/50 hover:text-base-content/70 rtl:-scale-x-100'
                  />
                </div>
              </button>
            </div>
          )}
        </div>
        {mode === 'list' && (
          <div
            title={groupLabel}
            dir='auto'
            className='text-base-content/75 w-28 min-w-24 max-w-40 overflow-hidden text-ellipsis text-base font-semibold [text-align:-webkit-match-parent] [text-align:match-parent]'
          >
            {groupLabel}
          </div>
        )}
        {groupSelected && (
          <div className='absolute inset-0 bg-black opacity-30 transition-opacity duration-300'></div>
        )}
        {isSelectMode && (
          <div className='absolute bottom-1 end-1'>
            {groupSelected ? (
              <MdCheckCircle className='fill-blue-500' />
            ) : (
              <MdCheckCircleOutline className='fill-gray-300 drop-shadow-xs' />
            )}
          </div>
        )}
      </div>
      {mode === 'grid' && !coverOnly && (
        <div className={clsx('flex w-full flex-col pt-2')}>
          <div className='min-w-0 flex-1'>
            {/* Its own direction, as for book titles in BookItem. */}
            <h4
              title={groupLabel}
              dir='auto'
              className='block overflow-hidden text-ellipsis whitespace-nowrap text-xs font-semibold [text-align:-webkit-match-parent] [text-align:match-parent]'
            >
              {groupLabel}
            </h4>
          </div>
          <div className='placeholder' style={{ height: `${iconSize15}px` }}></div>
        </div>
      )}
    </div>
  );
};

export default GroupItem;
