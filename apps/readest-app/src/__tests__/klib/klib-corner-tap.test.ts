import { describe, expect, test } from 'vitest';
import { isInThemeCorner, toggleDayNight } from '@/app/reader/utils/klibCornerTap';
import { useThemeStore } from '@/store/themeStore';
import { DEFAULT_BOOK_LAYOUT } from '@/services/constants';

const phone = { left: 0, top: 0, width: 400, height: 800 };
const desktop = { left: 200, top: 50, width: 1200, height: 900 };

describe('top-right corner for day/night', () => {
  test('is on by default', () => {
    expect(DEFAULT_BOOK_LAYOUT.cornerTapThemeToggle).toBe(true);
  });

  test('on a phone the corner is 20% wide and at most 96 px tall', () => {
    expect(isInThemeCorner(399, 1, phone)).toBe(true);
    expect(isInThemeCorner(321, 95, phone)).toBe(true);
    expect(isInThemeCorner(319, 10, phone)).toBe(false); // the rest of the right side turns pages
    expect(isInThemeCorner(390, 97, phone)).toBe(false);
  });

  test('on a wide page the corner stays 96 px and follows the page', () => {
    expect(isInThemeCorner(1399, 51, desktop)).toBe(true);
    expect(isInThemeCorner(1305, 145, desktop)).toBe(true);
    expect(isInThemeCorner(1303, 60, desktop)).toBe(false);
    expect(isInThemeCorner(1399, 40, desktop)).toBe(false); // above the page
  });

  test('ignores taps without coordinates', () => {
    expect(isInThemeCorner(undefined, 10, phone)).toBe(false);
    expect(isInThemeCorner(390, undefined, phone)).toBe(false);
  });

  test('switches day to night and back', () => {
    useThemeStore.getState().setThemeMode('light');
    toggleDayNight();
    expect(useThemeStore.getState().themeMode).toBe('dark');
    expect(useThemeStore.getState().isDarkMode).toBe(true);
    toggleDayNight();
    expect(useThemeStore.getState().themeMode).toBe('light');
  });
});
