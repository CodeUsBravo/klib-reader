/**
 * KLib Reader (from ReadEra): "Extra Dim" darkens the reading screen further
 * than the lowest system brightness, for reading in the dark. It lays a black
 * layer over the reader (components/KLibDimOverlay.tsx), so it works on every
 * platform, with or without system brightness control. Stored per device in
 * SystemSettings.klibExtraDim (not synced: the right level depends on the screen).
 */
import type { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { debounce } from '@/utils/debounce';

/** Darkest setting, in percent. Beyond this the page is too dark to read. */
export const EXTRA_DIM_MAX = 80;

/** The saved level, 0 (off) to {@link EXTRA_DIM_MAX}. */
export const clampExtraDim = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(EXTRA_DIM_MAX, value)))
    : 0;

const saveSoon = debounce((envConfig: EnvConfigType) => {
  const { settings, saveSettings } = useSettingsStore.getState();
  void saveSettings(envConfig, settings);
}, 500);

/** Applies a level at once (the slider is live) and saves it shortly after. */
export const setExtraDim = (envConfig: EnvConfigType, value: number): void => {
  const { settings, setSettings } = useSettingsStore.getState();
  const level = clampExtraDim(value);
  if ((settings.klibExtraDim ?? 0) === level) return;
  setSettings({ ...settings, klibExtraDim: level });
  saveSoon(envConfig);
};
