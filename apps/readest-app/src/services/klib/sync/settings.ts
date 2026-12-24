import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import { followSettingsLists, followViewSettings } from '@/helpers/followSettings';
import { deleteRemovedImports } from './importedFiles';
import { applySettingsValues, isSettingsValueForDevice, isTextSizeValue } from './settingsValues';
import {
  deviceForm,
  noteAdoptedSettings,
  noteSentSettings,
  readStampedSettings,
} from './settingsTimes';
import { syncStampedDocument, type StampedSide } from './stampedDocument';
import type { StampedValues } from './stampedValues';
import type { SyncPass } from './pass';

/**
 * KLib Reader: the app's settings, in one document of the sync folder. What
 * syncs is in settingsValues.ts, when each was changed in settingsTimes.ts.
 */
export const SETTINGS_DOCUMENT = 'settings.json';

const THEME_KEYS = ['themeMode', 'themeColor', 'libraryThemeMode', 'libraryThemeColor'];

const only = (values: StampedValues, keep: (key: string) => boolean): StampedValues =>
  Object.fromEntries(Object.entries(values).filter(([key]) => keep(key)));

const writeStored = (stored: Map<string, string | null>, hasLightSensor: boolean): void => {
  for (const [key, value] of stored) {
    // Follows the light in the room: a device that can't see it keeps its own.
    if (key.endsWith('hemeMode') && value === 'ambient' && !hasLightSensor) continue;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  if (THEME_KEYS.some((key) => stored.has(key))) useThemeStore.getState().loadStoredTheme();
  if (stored.has('customShortcuts')) window.dispatchEvent(new Event('shortcutUpdate'));
};

const settingsSide = (pass: SyncPass): StampedSide => {
  const { appService, envConfig, sameTextSize } = pass;
  const form = deviceForm(appService);
  const isIncluded = (key: string) => sameTextSize || !isTextSizeValue(key);
  const read = async () =>
    only(await readStampedSettings(appService, useSettingsStore.getState().settings), isIncluded);
  return {
    read,
    takes: (key) => isIncluded(key) && isSettingsValueForDevice(key, form),
    apply: async (newer) => {
      // Leaves out what the reader changed here while the document was read.
      const mine = await read();
      const taken = only(newer, (key) => newer[key]!.t > (mine[key]?.t ?? -1));
      if (!Object.keys(taken).length) return;

      const { settings: previous, setSettings, applyUILanguage } = useSettingsStore.getState();
      const { settings, stored } = applySettingsValues(previous, taken);
      setSettings(settings);
      followViewSettings(previous, settings);
      writeStored(stored, appService.hasAmbientLightSensor);
      await noteAdoptedSettings(appService, settings, taken);
      await appService.saveSettings(settings);

      const { uiLanguage } = settings.globalViewSettings;
      if (uiLanguage !== previous.globalViewSettings.uiLanguage) applyUILanguage(uiLanguage);
      await followSettingsLists(envConfig, previous, settings);
      await deleteRemovedImports(pass, previous, settings);
    },
    setTimes: (sent) => noteSentSettings(appService, sent),
  };
};

export const syncSettings = (pass: SyncPass, now?: number): Promise<void> =>
  syncStampedDocument(pass, SETTINGS_DOCUMENT, settingsSide(pass), now);
