import type { SystemSettings } from '@/types/settings';
import type { ViewSettings } from '@/types/book';
import {
  BACKUP_SETTINGS_BLACKLIST,
  BACKUP_SETTINGS_CREDENTIAL_FIELDS,
} from '@/services/backupSettingsPaths';
import { DEFAULT_DICTIONARY_SETTINGS } from '@/services/dictionaries/defaults';
import { BUILTIN_PROVIDER_IDS } from '@/services/dictionaries/types';
import { uniqueId } from '@/utils/misc';
import type { StampedValue } from './stampedValues';

/**
 * KLib Reader: the app's settings as separate values that sync one by one.
 *
 * Everything syncs except what is listed here: passwords and sign-ins, what
 * belongs to one device (its folders, ids and screen), and what other parts of
 * the sync carry. A setting added later syncs without being named anywhere.
 */

/** A phone or tablet, or a computer: they keep their own window layout. */
export type DeviceForm = 'phone' | 'computer';

/** Left out by name, with everything under it. */
const LEFT_OUT = new Set<string>([
  // Folders, device ids, sync cursors and running state, as in a backup.
  ...BACKUP_SETTINGS_BLACKLIST,
  // Sign-ins, with the server each one goes to.
  ...BACKUP_SETTINGS_CREDENTIAL_FIELDS,
  'pinCodeEnabled',
  'pinCodeHash',
  'pinCodeSalt',
  'biometricUnlockEnabled',
  // How this device syncs.
  'readestCloud',
  'webdav',
  'googleDrive',
  's3',
  'onedrive',
  'icloud',
  'dropbox',
  'syncCategories',
  // This device's screen.
  'autoScreenBrightness',
  'klibExtraDim',
  'globalViewSettings.isEink',
  'globalViewSettings.isColorEink',
  // What was last open.
  'dictionarySettings.defaultProviderId',
  'globalReadSettings.notebookActiveTab',
  'globalViewSettings.sideBarTab',
  'globalViewSettings.ttsLocation',
  'globalViewSettings.autoScrollRunning',
  // Synced on their own.
  'bookshelves',
  'customFonts',
]);

/** Never sent, wherever it is: in a list's entry or in a setting added later. */
const SECRET =
  /password|secret|(api|access)_?key|userkey|username|cipher|pincode|customheaders|oauth|token$/i;
/** Bookkeeping of one device, wherever it is. */
const BOOKKEEPING = /^(lastSync|lastLibrarySync|providerSelectedAt$)|device(Id|Name)$/i;

const isLeftOut = (path: string, key: string): boolean =>
  LEFT_OUT.has(path) || SECRET.test(key) || BOOKKEEPING.test(key);

/** The window's layout: it syncs between phones, and between computers. */
const WINDOW_LAYOUT = new Set<string>([
  'alwaysOnTop',
  'openBookInNewWindow',
  'libraryAutoColumns',
  'libraryColumns',
  'libraryBookDetailsPinned',
  'libraryBookDetailsWidth',
  'globalReadSettings.sideBarWidth',
  'globalReadSettings.isSideBarPinned',
  'globalReadSettings.notebookWidth',
  'globalReadSettings.isNotebookPinned',
]);

/** Font size and margins, which the reader can keep separate on each device. */
export const TEXT_SIZE_FIELDS: ReadonlySet<string> = new Set<keyof ViewSettings>([
  'defaultFontSize',
  'minimumFontSize',
  'headerFooterFontSize',
  'marginTopPx',
  'marginBottomPx',
  'marginLeftPx',
  'marginRightPx',
  'marginPx',
  'compactMarginTopPx',
  'compactMarginBottomPx',
  'compactMarginLeftPx',
  'compactMarginRightPx',
  'compactMarginPx',
  'gapPercent',
  'columnGapPx',
  'maxColumnCount',
  'maxInlineSize',
  'maxBlockSize',
  'zoomLevel',
  'zoomMode',
  'spreadMode',
  'duoBookMode',
]);

/** Lists whose entries sync one by one, with what tells an entry apart. */
const LISTS: Record<string, string> = {
  'globalReadSettings.customThemes': 'name',
  'globalReadSettings.userHighlightColors': 'hex',
  'globalViewSettings.proofreadRules': 'id',
  'dictionarySettings.webSearches': 'id',
  'ankiProfiles.profiles': 'id',
  opdsCatalogs: 'contentId',
  absServers: 'id',
  customTranslators: 'id',
  translationPrompts: 'id',
  customTTSServices: 'id',
  webSources: 'id',
  coverSearchEngines: 'id',
  customDictionaries: 'contentId',
  customTextures: 'contentId',
};

/**
 * Fields of a list's entries that belong to one device: where its files are
 * and whether they are here, sign-ins, and marks of Readest's account sync.
 * An entry keeps this device's own when it is replaced.
 */
const ENTRY_LEFT_OUT: Record<string, readonly string[]> = {
  opdsCatalogs: ['username', 'id'],
  absServers: ['username'],
  customDictionaries: ['id', 'bundleDir', 'unavailable'],
  // Its id comes from its name, and the settings choose a background by it.
  customTextures: ['path', 'url', 'blobUrl', 'bundleDir', 'unavailable', 'loaded', 'error'],
};
const ENTRY_ALWAYS_LEFT_OUT = ['reincarnation', 'deletedAt'];
/** Lists of things imported from files, which sync after them (importedFiles.ts). */
const IMPORTED_FILES = new Set(['customDictionaries', 'customTextures']);

/** Preferences kept outside settings.json, in the web view's storage. */
const STORED = [
  'themeMode',
  'themeColor',
  'libraryThemeMode',
  'libraryThemeColor',
  'readest_rsvp_split_hyphens',
  'readest_rsvp_cjk_char_mode',
  'readest_rsvp_start_delay',
  'readest_rsvp_chunk_size',
  'readest_rsvp_warmup',
  'readest_rsvp_long_word_delay',
  'readest_rsvp_in_page',
  'readest_rsvp_orp_color',
  'readest_rsvp_context',
  'readest_rsvp_cjk_highlight_word',
] as const;
/** Those that hold several choices as JSON, which sync one by one: an object or a list of names. */
const STORED_JSON: Record<string, 'object' | 'names'> = {
  customShortcuts: 'object',
  ttsPreferredVoices: 'object',
  ttsFavoriteVoices: 'names',
};
/** The same for text sizes, which can stay separate. */
const STORED_TEXT_SIZES = [
  'readest_rsvp_fontsize',
  'readest_paragraph_fontsize',
  'ttsLyricsFontSize',
] as const;
/** The same, one for each book: speed reading's speed, pause and place. */
const STORED_PER_BOOK = ['readest_rsvp_wpm_', 'readest_rsvp_pause_', 'readest_rsvp_pos_'] as const;
const STORED_DEFAULTS: Record<string, string> = {
  themeMode: 'auto',
  themeColor: 'default',
};
/** Begins the path of a preference kept outside settings.json. */
export const STORED_PREFIX = 'stored/';

const DICTIONARY_ORDER = 'dictionarySettings.providerOrder';
const DEFAULT_ORDER = DEFAULT_DICTIONARY_SETTINGS.providerOrder;
const completeOrder = (order: readonly string[]) => [
  ...order,
  ...DEFAULT_ORDER.filter((id) => !order.includes(id)),
];
/** A new device starts with these two, and the app adds the rest after them. */
const FIRST_ORDER = completeOrder([
  BUILTIN_PROVIDER_IDS.wiktionary,
  BUILTIN_PROVIDER_IDS.wikipedia,
]);

/** The dictionaries' order, reading the same however the app itself wrote it. */
const readDictionaryOrder = (value: unknown): unknown => {
  if (!Array.isArray(value)) return value;
  const order = completeOrder(value);
  return FIRST_ORDER.every((id, i) => order[i] === id) && order.length === FIRST_ORDER.length
    ? DEFAULT_ORDER
    : order;
};

type PlainObject = Record<string, unknown>;
const isPlainObject = (value: unknown): value is PlainObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A key can hold the marks that separate a path's parts (a web address, a
// voice's name), so those are written another way in it.
const encode = (key: string) =>
  key.replace(/[%.#@/]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
const decode = (key: string) =>
  key.replace(/%([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/** A web address without the name and password it can carry. */
const withoutSignIn = (value: unknown): unknown =>
  typeof value === 'string' && /^[a-z][a-z\d+.-]*:\/\/[^/?#]*@/i.test(value)
    ? value.replace(/^([a-z][a-z\d+.-]*:\/\/)[^/?#]*@/i, '$1')
    : value;

/** `value` without secrets, at any depth. */
export const withoutSecrets = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!isPlainObject(value)) return withoutSignIn(value);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, v]) => v !== undefined && !SECRET.test(key) && !BOOKKEEPING.test(key))
      .map(([key, v]) => [key, withoutSecrets(v)]),
  );
};

const entryKey = (list: string, entry: unknown): string | null => {
  if (!isPlainObject(entry)) return null;
  const key = entry[LISTS[list]!];
  return typeof key === 'string' && key ? key : null;
};

const leftOutOfEntry = (list: string) => [
  ...ENTRY_ALWAYS_LEFT_OUT,
  ...(ENTRY_LEFT_OUT[list] ?? []),
];

const syncedEntry = (list: string, entry: PlainObject): PlainObject => {
  const rest = { ...entry };
  // A background's file name is part of its path on this device.
  if (list === 'customTextures' && typeof entry['path'] === 'string') {
    rest['file'] = entry['path'].split(/[\\/]/).pop();
  }
  for (const field of leftOutOfEntry(list)) delete rest[field];
  return withoutSecrets(rest) as PlainObject;
};

const isLive = (entry: unknown): entry is PlainObject =>
  isPlainObject(entry) && !entry['deletedAt'];

const readStoredJson = (key: string): PlainObject => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (STORED_JSON[key] === 'object') return isPlainObject(parsed) ? parsed : {};
    const names = Array.isArray(parsed) ? parsed.filter((name) => typeof name === 'string') : [];
    return Object.fromEntries(names.map((name) => [name, true]));
  } catch {
    return {};
  }
};

const writeStoredJson = (key: string, value: PlainObject): string =>
  JSON.stringify(STORED_JSON[key] === 'object' ? value : Object.keys(value));

const storedKeys = (): string[] => {
  const keys: string[] = [...STORED, ...STORED_TEXT_SIZES];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && STORED_PER_BOOK.some((prefix) => key.startsWith(prefix))) keys.push(key);
  }
  return keys;
};

/** Every setting that syncs, as `path -> value`; a list's order is the value at `path#`. */
export const readSettingsValues = (
  settings: Partial<SystemSettings>,
  form: DeviceForm,
): Map<string, unknown> => {
  const values = new Map<string, unknown>();
  const walk = (node: PlainObject, parent: string) => {
    for (const [key, value] of Object.entries(node)) {
      const plain = parent ? `${parent}.${key}` : key;
      const path = parent ? `${parent}.${encode(key)}` : encode(key);
      if (value === undefined || isLeftOut(plain, key)) continue;
      if (path in LISTS) {
        if (!Array.isArray(value)) continue;
        const live = value.filter(isLive).filter((entry) => entryKey(path, entry));
        for (const entry of live) {
          values.set(`${path}#${encode(entryKey(path, entry)!)}`, syncedEntry(path, entry));
        }
        if (live.length) {
          values.set(
            `${path}#`,
            live.map((entry) => entryKey(path, entry)),
          );
        }
      } else if (isPlainObject(value)) {
        walk(value, path);
      } else {
        const synced = path === DICTIONARY_ORDER ? readDictionaryOrder(value) : value;
        values.set(WINDOW_LAYOUT.has(path) ? `${path}@${form}` : path, withoutSecrets(synced));
      }
    }
  };
  walk(settings as PlainObject, '');
  if (typeof localStorage !== 'undefined') {
    for (const key of storedKeys()) {
      const value = localStorage.getItem(key);
      if (value !== null) values.set(`${STORED_PREFIX}${encode(key)}`, value);
    }
    for (const key of Object.keys(STORED_JSON)) {
      for (const [name, value] of Object.entries(readStoredJson(key))) {
        values.set(`${STORED_PREFIX}${key}#${encode(name)}`, value);
      }
    }
  }
  return values;
};

type ImportList = 'customDictionaries' | 'customTextures';

/** The path of the entry of an imported dictionary or picture. */
export const importKey = (list: ImportList, contentId: string): string =>
  `${list}#${encode(contentId)}`;

/** Whether a path is of an import, whose files go when it is removed. */
export const isImportValue = (key: string): boolean => {
  const [list = '', entry] = key.split('#');
  return !!entry && IMPORTED_FILES.has(list);
};

/** The imports the reader deleted: they stay in their lists, marked. */
export const deletedImports = (settings: Partial<SystemSettings>): Set<string> => {
  const deleted = new Set<string>();
  for (const list of ['customDictionaries', 'customTextures'] as const) {
    for (const { contentId, deletedAt } of settings[list] ?? []) {
      if (contentId && deletedAt) deleted.add(importKey(list, contentId));
    }
  }
  return deleted;
};

/** The value an untouched device has, which never replaces another device's choice. */
export const defaultSettingsValues = (
  defaults: Partial<SystemSettings>,
  form: DeviceForm,
): Map<string, unknown> => {
  const values = readSettingsValues(defaults, form);
  for (const key of values.keys()) if (key.startsWith(STORED_PREFIX)) values.delete(key);
  for (const [key, value] of Object.entries(STORED_DEFAULTS)) {
    values.set(`${STORED_PREFIX}${encode(key)}`, value);
  }
  return values;
};

const TEXT_SIZE_VALUES = new Set([
  ...[...TEXT_SIZE_FIELDS].map((field) => `globalViewSettings.${field}`),
  ...STORED_TEXT_SIZES.map((key) => `${STORED_PREFIX}${encode(key)}`),
]);

export const isTextSizeValue = (key: string): boolean => TEXT_SIZE_VALUES.has(key);

/** Whether a value another device sent has a place on this one. */
export const isSettingsValueForDevice = (key: string, form: DeviceForm): boolean => {
  if (key.startsWith(STORED_PREFIX)) {
    const [stored = '', name] = key.slice(STORED_PREFIX.length).split('#').map(decode);
    if (name !== undefined) return !!name && stored in STORED_JSON;
    return (
      ([...STORED, ...STORED_TEXT_SIZES] as string[]).includes(stored) ||
      STORED_PER_BOOK.some((prefix) => stored.startsWith(prefix))
    );
  }
  const [path = '', forForm] = key.split('@');
  if (forForm && forForm !== form) return false;
  const [list = '', entry] = path.split('#');
  if (entry !== undefined && !(list in LISTS)) return false;
  // Whatever another version sent, a value this one keeps out never comes in.
  const parts = list.split('.').map(decode);
  return !parts.some(
    (part, i) => part === '__proto__' || isLeftOut(parts.slice(0, i + 1).join('.'), part),
  );
};

const setIn = (root: PlainObject, parts: string[], value: unknown): void => {
  let node = root;
  for (const part of parts.slice(0, -1)) {
    // A copy, so nothing that still holds the old settings changes with it.
    const next = isPlainObject(node[part]) ? { ...(node[part] as PlainObject) } : {};
    node[part] = next;
    node = next;
  }
  const last = parts[parts.length - 1]!;
  if (value === undefined) delete node[last];
  else node[last] = value;
};

const getIn = (root: PlainObject, parts: string[]): unknown =>
  parts.reduce<unknown>((node, part) => (isPlainObject(node) ? node[part] : undefined), root);

/** An imported file from another device, listed here until its files are too. */
const newImport = (list: string, entry: PlainObject): PlainObject => {
  const bundleDir = uniqueId();
  if (list === 'customDictionaries') {
    return { ...entry, id: entry['contentId'], bundleDir, unavailable: true };
  }
  const { file, ...texture } = entry;
  return { id: bundleDir, ...texture, bundleDir, path: `${bundleDir}/${file}`, unavailable: true };
};

/** `entry` from another device, with what this device keeps in its own copy of it. */
const adoptEntry = (list: string, entry: PlainObject, own: PlainObject | undefined) => {
  if (!own) {
    if (list === 'opdsCatalogs') return { ...entry, id: uniqueId() };
    return IMPORTED_FILES.has(list) ? newImport(list, entry) : { ...entry };
  }
  const adopted = { ...entry };
  if (list === 'customTextures') delete adopted['file'];
  for (const field of leftOutOfEntry(list)) {
    if (field !== 'deletedAt' && own[field] !== undefined) adopted[field] = own[field];
  }
  for (const [field, value] of Object.entries(own)) {
    if (BOOKKEEPING.test(field)) adopted[field] = value;
  }
  // A password goes only to the server it was typed for.
  const sameServer = (field: string) => withoutSignIn(own[field]) === entry[field];
  if (['url', 'baseUrl'].every(sameServer)) {
    for (const [field, value] of Object.entries(own)) {
      if (SECRET.test(field)) adopted[field] = value;
    }
    // The address itself can hold one.
    if (own['url']) adopted['url'] = own['url'];
  } else if (list === 'opdsCatalogs' || list === 'absServers') {
    delete adopted['username'];
  }
  return adopted;
};

interface ListChanges {
  changes: Map<string, unknown>;
  order?: unknown;
}

const applyList = (list: string, own: unknown, { changes, order }: ListChanges): PlainObject[] => {
  const entries = new Map<string, PlainObject>();
  // Entries nothing tells apart stay as they are, at the end.
  const unkeyed: PlainObject[] = [];
  for (const entry of Array.isArray(own) ? own : []) {
    const key = entryKey(list, entry);
    if (key) entries.set(key, entry);
    else if (isPlainObject(entry)) unkeyed.push(entry);
  }
  for (const [key, value] of changes) {
    if (isPlainObject(value)) {
      const current = entries.get(key);
      entries.set(key, adoptEntry(list, value, current && isLive(current) ? current : undefined));
    } else {
      entries.delete(key);
    }
  }
  const wanted = Array.isArray(order) ? order.filter((key): key is string => entries.has(key)) : [];
  // An entry the order doesn't know yet comes last, the same way everywhere.
  const known = new Set(wanted);
  const keys = Array.isArray(order)
    ? [...known, ...[...entries.keys()].filter((key) => !known.has(key)).sort()]
    : [...entries.keys()];
  return [...keys.map((key) => entries.get(key)!), ...unkeyed];
};

export interface AppliedSettings {
  settings: SystemSettings;
  /** Preferences to write to the web view's storage; null removes one. */
  stored: Map<string, string | null>;
}

/** `settings` with other devices' values in place. The given object is left as it is. */
export const applySettingsValues = (
  settings: SystemSettings,
  newer: Record<string, StampedValue>,
): AppliedSettings => {
  const next = { ...settings } as unknown as PlainObject;
  const stored = new Map<string, string | null>();
  const lists = new Map<string, ListChanges>();
  const storedJson = new Map<string, PlainObject>();
  for (const [key, { v }] of Object.entries(newer)) {
    if (key.startsWith(STORED_PREFIX)) {
      const [name = '', entry] = key.slice(STORED_PREFIX.length).split('#').map(decode);
      if (entry === undefined) {
        stored.set(name, typeof v === 'string' ? v : null);
        continue;
      }
      const json = storedJson.get(name) ?? readStoredJson(name);
      if (v === undefined) delete json[entry];
      else json[entry] = v;
      storedJson.set(name, json);
      continue;
    }
    const [path = '', entry] = key.split('@')[0]!.split('#');
    if (entry === undefined) {
      setIn(next, path.split('.').map(decode), v);
      continue;
    }
    const list: ListChanges = lists.get(path) ?? { changes: new Map() };
    if (entry) list.changes.set(decode(entry), v);
    else list.order = v;
    lists.set(path, list);
  }
  for (const [path, list] of lists) {
    const parts = path.split('.').map(decode);
    setIn(next, parts, applyList(path, getIn(next, parts), list));
  }
  for (const [name, json] of storedJson) stored.set(name, writeStoredJson(name, json));
  return { settings: next as unknown as SystemSettings, stored };
};
