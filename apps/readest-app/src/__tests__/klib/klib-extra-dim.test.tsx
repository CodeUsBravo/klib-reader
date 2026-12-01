import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import KLibDimOverlay from '@/app/reader/components/KLibDimOverlay';
import { EXTRA_DIM_MAX, clampExtraDim, setExtraDim } from '@/app/reader/utils/klibExtraDim';
import { useSettingsStore } from '@/store/settingsStore';
import type { EnvConfigType } from '@/services/environment';
import type { SystemSettings } from '@/types/settings';

const saveSettings = vi.fn(async () => {});
const envConfig = {} as EnvConfigType;

beforeEach(() => {
  vi.useFakeTimers();
  useSettingsStore.setState({
    settings: { globalReadSettings: {} } as unknown as SystemSettings,
    saveSettings,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  saveSettings.mockClear();
});

describe('Extra Dim (darker than the lowest brightness)', () => {
  test('levels stay between off and 80%', () => {
    expect(clampExtraDim(undefined)).toBe(0);
    expect(clampExtraDim(-5)).toBe(0);
    expect(clampExtraDim(42.4)).toBe(42);
    expect(clampExtraDim(200)).toBe(EXTRA_DIM_MAX);
    expect(clampExtraDim(Number.NaN)).toBe(0);
  });

  test('no layer while it is off', () => {
    render(<KLibDimOverlay />);
    expect(screen.queryByTestId('klib-dim-overlay')).toBeNull();
  });

  test('the layer follows the slider at once and lets taps through', () => {
    render(<KLibDimOverlay />);
    act(() => setExtraDim(envConfig, 60));
    const layer = screen.getByTestId('klib-dim-overlay');
    expect(layer.style.opacity).toBe('0.6');
    expect(layer.className).toContain('pointer-events-none');
    act(() => setExtraDim(envConfig, 0));
    expect(screen.queryByTestId('klib-dim-overlay')).toBeNull();
  });

  test('saves once the slider stops moving', () => {
    setExtraDim(envConfig, 10);
    setExtraDim(envConfig, 20);
    setExtraDim(envConfig, 30);
    expect(saveSettings).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings.klibExtraDim).toBe(30);
  });
});
