import type { ViewSettings } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import { useABSServerStore } from '@/store/absServerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useCustomTextureStore } from '@/store/customTextureStore';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import { useCustomTTSStore } from '@/store/customTTSStore';
import { useReaderStore } from '@/store/readerStore';
import { applyTranslationStyle, getStyles } from '@/utils/style';

/**
 * KLib Reader: open books take over a changed view setting where they had the
 * old one. A book holds a full copy, and what differs from the global settings
 * when it is saved becomes its own: the old value would stay with that book.
 */
const followViewSettings = (previous: ViewSettings, next: ViewSettings): void => {
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const keys = Object.keys({ ...previous, ...next }) as (keyof ViewSettings)[];
  // A book holds only its own proofread rules, not the global ones.
  const changed = keys.filter((k) => k !== 'proofreadRules' && !same(previous[k], next[k]));
  if (!changed.length) return;
  const { bookKeys, getView, getViewSettings, setViewSettings } = useReaderStore.getState();
  const { getConfig, setConfig } = useBookDataStore.getState();
  for (const bookKey of bookKeys) {
    const own = getViewSettings(bookKey);
    const moved = own ? changed.filter((key) => same(own[key], previous[key])) : [];
    if (!own || !moved.length) continue;
    const followed = {
      ...own,
      ...Object.fromEntries(moved.map((key) => [key, next[key]])),
    } as ViewSettings;
    // The time of a book's config is that of the reading place, which didn't move.
    const updatedAt = getConfig(bookKey)?.updatedAt;
    setViewSettings(bookKey, followed);
    if (updatedAt) setConfig(bookKey, { updatedAt });
    getView(bookKey)?.renderer?.setStyles?.(getStyles(followed));
    applyTranslationStyle(followed);
  }
};

/**
 * After settings changed outside this window (another window or device saved
 * them): what keeps its own copy of a part of them takes it over.
 */
export const followSettings = async (
  envConfig: EnvConfigType,
  previous: SystemSettings,
  next: SystemSettings,
): Promise<void> => {
  if (previous.globalViewSettings && next.globalViewSettings) {
    followViewSettings(previous.globalViewSettings, next.globalViewSettings);
  }
  // These stores save their own copy of a list back whole: reload the
  // ones whose list changed (#8548). The merge keeps unchanged lists.
  const changed = (key: keyof SystemSettings) => next[key] !== previous[key];
  // First the stores that only copy their list, so none is left stale
  // while the font, texture and dictionary reloads read files.
  if (changed('opdsCatalogs')) {
    await useCustomOPDSStore.getState().loadCustomOPDSCatalogs(envConfig);
  }
  if (changed('absServers')) await useABSServerStore.getState().loadABSServers(envConfig);
  if (changed('customTranslators') || changed('translationPrompts')) {
    await useCustomTranslatorStore.getState().loadCustomTranslators(envConfig);
  }
  if (changed('customTTSServices')) {
    await useCustomTTSStore.getState().loadCustomTTSServices(envConfig);
  }
  if (changed('customDictionaries') || changed('dictionarySettings')) {
    await useCustomDictionaryStore.getState().loadCustomDictionaries(envConfig);
  }
  if (changed('customFonts')) await useCustomFontStore.getState().loadCustomFonts(envConfig);
  if (changed('customTextures')) {
    await useCustomTextureStore.getState().loadCustomTextures(envConfig);
  }
};
