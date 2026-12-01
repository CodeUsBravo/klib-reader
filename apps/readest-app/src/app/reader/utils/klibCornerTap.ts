/**
 * KLib Reader (from ReadEra): a tap in the top-right corner of the page
 * switches between day and night. The corner is small, so the rest of the
 * right side still turns the page. Settings > Control > Pagination turns it off.
 */
import { useThemeStore } from '@/store/themeStore';

/** The corner is at most this many pixels wide and tall... */
export const THEME_CORNER_MAX_PX = 96;
/** ...and never more than this share of the page's width and height. */
const THEME_CORNER_WIDTH_SHARE = 0.2;
const THEME_CORNER_HEIGHT_SHARE = 0.15;

export interface PageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Whether a tap at (x, y), in window coordinates, lands in the page's top-right corner. */
export const isInThemeCorner = (x: unknown, y: unknown, rect: PageRect): boolean => {
  if (typeof x !== 'number' || typeof y !== 'number') return false;
  if (rect.width <= 0 || rect.height <= 0) return false;
  const width = Math.min(THEME_CORNER_MAX_PX, rect.width * THEME_CORNER_WIDTH_SHARE);
  const height = Math.min(THEME_CORNER_MAX_PX, rect.height * THEME_CORNER_HEIGHT_SHARE);
  const right = rect.left + rect.width;
  return x >= right - width && x <= right && y >= rect.top && y <= rect.top + height;
};

/** Day to night or night to day, whatever the theme was set to before (including Auto). */
export const toggleDayNight = (): void => {
  const { isDarkMode, setThemeMode } = useThemeStore.getState();
  setThemeMode(isDarkMode ? 'light' : 'dark');
};
