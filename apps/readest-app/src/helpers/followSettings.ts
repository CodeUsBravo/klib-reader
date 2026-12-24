import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import { followShared } from '@/services/klib/sync/bookLooks';
import { useABSServerStore } from '@/store/absServerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useCustomTextureStore } from '@/store/customTextureStore';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import { useCustomTTSStore } from '@/store/customTTSStore';
import { useReaderStore } from '@/store/readerStore';
import { getSharedViewSettings } from '@/utils/sharedViewSettings';
import { applyTranslationStyle, getStyles } from '@/utils/style';

/**
 * KLib Reader: open books take over the view settings that changed outside this
 * window, where they had the shared ones. To be called with nothing awaited
 * since the settings were set: a page turned in between would save the old
 * values as the book's own.
 */
export const followViewSettings = (previous: SystemSettings, next: SystemSettings): void => {
  if (!previous.globalViewSettings || !next.globalViewSettings) return;
  const { bookKeys, getView, getViewSettings, setViewSettings } = useReaderStore.getState();
  const { getBookData, getConfig, setConfig } = useBookDataStore.getState();
  for (const bookKey of bookKeys) {
    const own = getViewSettings(bookKey);
    const book = getBookData(bookKey)?.book;
    if (!own || !book) continue;
    const followed = followShared(
      own,
      getSharedViewSettings(book, previous),
      getSharedViewSettings(book, next),
      getConfig(bookKey),
    );
    if (followed === own) continue;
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
 * them): what keeps its own copy of a list in them takes it over.
 */
export const followSettingsLists = async (
  envConfig: EnvConfigType,
  previous: SystemSettings,
  next: SystemSettings,
): Promise<void> => {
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
