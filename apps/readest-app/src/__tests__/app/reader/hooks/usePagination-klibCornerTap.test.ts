// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  viewSettings: { scrolled: false } as Record<string, unknown>,
  bookData: {} as Record<string, unknown>,
  setHoveredBookKey: vi.fn(),
  hoveredBookKey: null as string | null,
  toggleDayNight: vi.fn(),
}));

vi.mock('@/utils/bridge', () => ({
  interceptKeys: vi.fn(),
  getScreenBrightness: vi.fn(),
  setScreenBrightness: vi.fn(),
}));
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isMobileApp: false } }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: Object.assign(
    () => ({
      getViewSettings: () => h.viewSettings,
      getViewState: () => ({ inited: true }),
      hoveredBookKey: h.hoveredBookKey,
      setHoveredBookKey: h.setHoveredBookKey,
    }),
    { getState: () => ({ hoveredBookKey: h.hoveredBookKey }) },
  ),
}));
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({ getBookData: () => h.bookData })),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    (selector?: (s: { settings: Record<string, unknown> }) => unknown) => {
      const state = { settings: {} };
      return selector ? selector(state) : state;
    },
    { getState: () => ({ settings: {} }) },
  ),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: Object.assign(() => ({}), { getState: () => ({ sideBarBookKey: 'book-1' }) }),
}));

vi.mock('@/app/reader/utils/klibCornerTap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/reader/utils/klibCornerTap')>()),
  toggleDayNight: h.toggleDayNight,
}));

import { usePagination } from '@/app/reader/hooks/usePagination';
import type { FoliateView } from '@/types/view';

const BOOK_KEY = 'book-1';

// KLib Reader: a tap in the page's top-right corner switches day and night.
const setup = () => {
  const view = {
    renderer: {
      scrolled: false,
      columnCount: 1,
      scrollHeight: 800,
      clientHeight: 800,
      getAttribute: () => null,
    },
    book: { dir: 'ltr' as const, rendition: {} },
    next: vi.fn(),
    prev: vi.fn(),
  };
  const container = document.createElement('div');
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }) as DOMRect;
  const { result } = renderHook(() =>
    usePagination(BOOK_KEY, { current: view as unknown as FoliateView }, { current: container }),
  );
  const tap = async (x: number, y: number) => {
    await act(async () => {
      await result.current.handlePageFlip(
        new MessageEvent('message', {
          data: {
            bookKey: BOOK_KEY,
            type: 'iframe-single-click',
            screenX: x,
            windowX: x,
            windowY: y,
          },
          source: window,
        }),
      );
    });
  };
  return { view, tap };
};

beforeEach(() => {
  h.viewSettings = { scrolled: false };
  h.hoveredBookKey = null;
  h.setHoveredBookKey.mockClear();
  h.toggleDayNight.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('usePagination: top-right corner switches day/night (KLib)', () => {
  test('a tap in the corner switches day/night and does not turn the page', async () => {
    const { view, tap } = setup();
    await tap(980, 20);
    expect(h.toggleDayNight).toHaveBeenCalledTimes(1);
    expect(view.next).not.toHaveBeenCalled();
  });

  test('just below the corner the page turns as before', async () => {
    const { view, tap } = setup();
    await tap(980, 200);
    expect(h.toggleDayNight).not.toHaveBeenCalled();
    expect(view.next).toHaveBeenCalledTimes(1);
  });

  test('works with tap-to-turn switched off', async () => {
    h.viewSettings = { scrolled: false, disableClick: true };
    const { tap } = setup();
    await tap(980, 20);
    expect(h.toggleDayNight).toHaveBeenCalledTimes(1);
  });

  test('can be switched off', async () => {
    h.viewSettings = { scrolled: false, cornerTapThemeToggle: false };
    const { view, tap } = setup();
    await tap(980, 20);
    expect(h.toggleDayNight).not.toHaveBeenCalled();
    expect(view.next).toHaveBeenCalledTimes(1);
  });

  test('while the toolbars show, the tap only hides them', async () => {
    h.hoveredBookKey = BOOK_KEY;
    const { tap } = setup();
    await tap(980, 20);
    expect(h.toggleDayNight).not.toHaveBeenCalled();
    expect(h.setHoveredBookKey).toHaveBeenCalledWith(null);
  });
});
