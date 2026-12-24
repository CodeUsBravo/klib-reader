import type { DictionarySettings } from './types';
import { BUILTIN_PROVIDER_IDS, BUILTIN_WEB_SEARCH_IDS } from './types';

/**
 * Built-in web-search ids are seeded into `providerOrder` but disabled by
 * default — users opt in. This preserves the principle that we don't push
 * users onto external pages without consent, while still surfacing the
 * options in the settings list.
 */
const BUILTIN_WEB_ORDER = [
  BUILTIN_WEB_SEARCH_IDS.google,
  BUILTIN_WEB_SEARCH_IDS.urban,
  BUILTIN_WEB_SEARCH_IDS.merriamWebster,
  BUILTIN_WEB_SEARCH_IDS.goodreads,
];

export const DEFAULT_DICTIONARY_SETTINGS: DictionarySettings = {
  providerOrder: [
    BUILTIN_PROVIDER_IDS.systemDictionary,
    BUILTIN_PROVIDER_IDS.wiktionary,
    BUILTIN_PROVIDER_IDS.wikipedia,
    BUILTIN_PROVIDER_IDS.context,
    BUILTIN_PROVIDER_IDS.xray,
    ...BUILTIN_WEB_ORDER,
  ],
  providerEnabled: {
    // System dictionary is opt-in — enabling it disables the rest (and
    // vice versa) via the settings UI's exclusivity rule. Default off
    // so existing users see no behavior change on upgrade.
    [BUILTIN_PROVIDER_IDS.systemDictionary]: false,
    [BUILTIN_PROVIDER_IDS.wiktionary]: true,
    [BUILTIN_PROVIDER_IDS.wikipedia]: true,
    // Opt-in: it needs an OpenAI-compatible custom translator and spends
    // the user's own API tokens on every lookup.
    [BUILTIN_PROVIDER_IDS.context]: false,
    [BUILTIN_PROVIDER_IDS.xray]: false,
    [BUILTIN_WEB_SEARCH_IDS.google]: false,
    [BUILTIN_WEB_SEARCH_IDS.urban]: false,
    [BUILTIN_WEB_SEARCH_IDS.merriamWebster]: false,
    [BUILTIN_WEB_SEARCH_IDS.goodreads]: false,
  },
  webSearches: [],
  fontScale: 1,
  autoPlayPronunciation: false,
};
