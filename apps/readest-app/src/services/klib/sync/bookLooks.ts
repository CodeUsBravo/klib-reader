import type {
  Book,
  BookConfig,
  BookSearchConfig,
  PairedAudiobook,
  ProofreadRule,
  ViewSettings,
} from '@/types/book';
import type { AppService } from '@/types/system';
import { DEFAULT_BOOK_SEARCH_CONFIG } from '@/services/constants';
import { createCoalescedRunner, runWithConcurrency } from '@/utils/concurrency';
import { eventDispatcher } from '@/utils/event';
import { ownViewSettings } from '@/utils/serializer';
import { SYNC_WANTED_EVENT } from './settingsTimes';
import { TEXT_SIZE_FIELDS, withoutSecrets } from './settingsValues';
import { canonicalJson, editTime, type StampedValue, type StampedValues } from './stampedValues';

/**
 * KLib Reader: how each book looks, which Readest keeps on the device: the view
 * settings a book has for itself, its own text replacements and search options,
 * its links to book websites and the recording paired with it.
 *
 * They stay in the book's config.json. This list holds the same values with the
 * time each was changed, for every book on any device, by the book's hash: it is
 * what the sync sends, without reading thousands of config files, and a book
 * that comes to this device later finds its look here.
 */
export const BOOK_LOOKS_FILENAME = 'klib-book-looks.json';

/** What the reader doesn't choose, or what belongs to one device or to another sync. */
const LEFT_OUT = new Set<string>([
  // Read from the book when it opens.
  'vertical',
  'rtl',
  // Where the reader last was.
  'sideBarTab',
  'ttsLocation',
  'autoScrollRunning',
  // This device's screen, and the app's language.
  'isEink',
  'isColorEink',
  'uiLanguage',
  // In the book's own synced file (services/sync/file/wire.ts).
  'referencePageCount',
  'userStylesheet',
  'userUIStylesheet',
  'userStylesheetsUpdatedAt',
  // One by one, as `rule.<id>`.
  'proofreadRules',
] satisfies (keyof ViewSettings)[]);
const SEARCH_FIELDS = ['scope', 'mode', 'matchCase', 'matchDiacritics', 'nearbyWords'] as const;
const LINKS = ['hardcover', 'pagebound', 'neodb', 'audiobook'] as const;

/** Another window may have changed the list: it is read again after this long. */
const REFRESH_MS = 2000;
const SCAN_CONCURRENCY = 4;

type Host = Pick<AppService, 'exists' | 'readFile' | 'writeFile'>;
/** A book's look, by field: `view.<setting>`, `rule.<id>`, `search.<option>` or a link's name. */
export type BookLook = Record<string, StampedValue>;

interface LooksFile {
  version: 1;
  /** By `hash/field`. */
  values: StampedValues;
  /** The books that were here before this list are in it. */
  scanned?: boolean;
}

interface State {
  looks: Map<string, BookLook>;
  scanned: boolean;
  touched: Set<string>;
  readAt: number;
  loading: Promise<void> | null;
  write: (host: Host) => Promise<void>;
}

const states = new WeakMap<object, State>();

const splitKey = (key: string): [hash: string, field: string] => {
  const slash = key.indexOf('/');
  return [key.slice(0, slash), key.slice(slash + 1)];
};

const readLooksFile = async (host: Host): Promise<LooksFile | null> => {
  if (!(await host.exists(BOOK_LOOKS_FILENAME, 'Settings'))) return null;
  try {
    const text = (await host.readFile(BOOK_LOOKS_FILENAME, 'Settings', 'text')) as string;
    const file = JSON.parse(text) as LooksFile;
    return file?.values && typeof file.values === 'object' ? file : null;
  } catch (error) {
    // Unreadable: made again from the books' own files.
    console.warn("[klib sync] the list of books' looks could not be read", error);
    return null;
  }
};

const takeIn = (state: State, file: LooksFile | null): void => {
  if (!file) return;
  state.scanned ||= !!file.scanned;
  for (const [key, value] of Object.entries(file.values)) {
    if (!value || !Number.isFinite(value.t)) continue;
    const [hash, field] = splitKey(key);
    const look = state.looks.get(hash) ?? {};
    if (look[field] && look[field].t >= value.t) continue;
    look[field] = value;
    state.looks.set(hash, look);
  }
};

const writeLooks = async (host: Host, state: State): Promise<void> => {
  if (!state.touched.size) return;
  const touched = state.touched;
  state.touched = new Set();
  try {
    takeIn(state, await readLooksFile(host));
    const values: StampedValues = {};
    for (const [hash, look] of state.looks) {
      for (const [field, value] of Object.entries(look)) values[`${hash}/${field}`] = value;
    }
    const file: LooksFile = { version: 1, values, scanned: state.scanned };
    await host.writeFile(BOOK_LOOKS_FILENAME, 'Settings', JSON.stringify(file));
    state.readAt = Date.now();
  } catch (error) {
    for (const key of touched) state.touched.add(key);
    throw error;
  }
};

const loadState = async (host: Host, { fresh = false } = {}): Promise<State> => {
  let state = states.get(host);
  if (!state) {
    const created: State = {
      looks: new Map(),
      scanned: false,
      touched: new Set(),
      readAt: 0,
      loading: null,
      write: createCoalescedRunner((h: Host) => writeLooks(h, created)),
    };
    states.set(host, created);
    state = created;
  }
  const { readAt } = state;
  if (!state.loading && (fresh || !readAt || Math.abs(Date.now() - readAt) > REFRESH_MS)) {
    const current = state;
    current.loading = readLooksFile(host)
      .then((file) => {
        takeIn(current, file);
        current.readAt = Date.now();
      })
      .finally(() => {
        current.loading = null;
      });
  }
  await state.loading;
  return state;
};

const put = (state: State, hash: string, field: string, value: StampedValue): void => {
  state.looks.set(hash, { ...state.looks.get(hash), [field]: value });
  state.touched.add(`${hash}/${field}`);
};

const isRecordingFile = (audiobook: PairedAudiobook) => !audiobook.source;

/** Whether the files of a paired recording are on this device; a streamed one has none. */
export const hasRecordingFiles = async (
  host: Pick<AppService, 'exists'>,
  audiobook: PairedAudiobook,
): Promise<boolean> => {
  if (!isRecordingFile(audiobook)) return true;
  for (const file of audiobook.files) {
    if (!(await host.exists(file.path, 'Books'))) return false;
  }
  return true;
};

/** The search options that aren't the usual ones. */
const ownSearchConfig = (config: Partial<BookSearchConfig>): Partial<BookSearchConfig> =>
  Object.fromEntries(
    SEARCH_FIELDS.filter((key) => config[key] !== DEFAULT_BOOK_SEARCH_CONFIG[key]).map((key) => [
      key,
      config[key],
    ]),
  );

/** What syncs of a book's config file, by field: it holds only what the book has for itself. */
const readFields = (config: Partial<BookConfig>): Map<string, unknown> => {
  const fields = new Map<string, unknown>();
  const { proofreadRules, ...view } = config.viewSettings ?? {};
  for (const [key, value] of Object.entries(view)) {
    if (value !== undefined && !LEFT_OUT.has(key)) fields.set(`view.${key}`, value);
  }
  for (const rule of proofreadRules ?? []) {
    if (rule?.id && !rule.deletedAt && rule.scope !== 'library') {
      fields.set(`rule.${rule.id}`, rule);
    }
  }
  for (const key of SEARCH_FIELDS) {
    const value = config.searchConfig?.[key];
    if (value !== undefined) fields.set(`search.${key}`, value);
  }
  for (const key of LINKS) if (config[key]) fields.set(key, config[key]);
  for (const [key, value] of fields) fields.set(key, withoutSecrets(value));
  return fields;
};

/** The same of a config in use, which also holds what the book shares with the others. */
const readOwnFields = (config: Partial<BookConfig>, shared: ViewSettings): Map<string, unknown> =>
  readFields({
    ...config,
    viewSettings: ownViewSettings(config.viewSettings ?? {}, shared),
    searchConfig: ownSearchConfig({ ...DEFAULT_BOOK_SEARCH_CONFIG, ...config.searchConfig }),
  });

/**
 * The look a config was read with, or last saved with. Only what differs from
 * it was changed by the reader: a config that differs from the list can also be
 * older than what another device just sent, or be of a file that is damaged.
 *
 * It travels with the config: copies of the object share it, and it is never
 * written to a file.
 */
const LOOK_READ = Symbol('klibLookRead');
interface LookRead {
  fields: Map<string, unknown>;
}
type WithLookRead = { [LOOK_READ]?: LookRead };

/**
 * Notes that `config` shows what `file` says, a config file or the list, and
 * nothing the reader changed yet. The file also tells what the book has for
 * itself where the shared value happens to be the same.
 */
export const markLookRead = <T extends Partial<BookConfig>>(
  config: T,
  shared: ViewSettings,
  file: Partial<BookConfig>,
): T => {
  const kept = [...readFields(file)].filter(([field]) => field.startsWith('view.'));
  const read: LookRead = { fields: new Map([...kept, ...readOwnFields(config, shared)]) };
  return { ...config, [LOOK_READ]: read };
};

/**
 * A book's view settings after the shared ones changed. The book holds a full
 * copy, and what differs from the shared ones when it is saved becomes its own:
 * what it had from the `previous` ones it takes from `next`.
 */
export const followShared = (
  own: ViewSettings,
  previous: ViewSettings,
  next: ViewSettings,
  config: Partial<BookConfig> | null,
): ViewSettings => {
  const isSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const read = (config as WithLookRead | null)?.[LOOK_READ];
  const keys = Object.keys({ ...previous, ...next }) as (keyof ViewSettings)[];
  const moved = keys.filter(
    (key) =>
      // A book holds only its own proofread rules, not the global ones.
      key !== 'proofreadRules' &&
      !isSame(previous[key], next[key]) &&
      isSame(own[key], previous[key]) &&
      !read?.fields.has(`view.${key}`),
  );
  if (!moved.length) return own;
  return { ...own, ...Object.fromEntries(moved.map((key) => [key, next[key]])) };
};

/** Takes in what a config file says that the list doesn't know, as of `time`. */
const adopt = (state: State, hash: string, config: Partial<BookConfig>, time: number): void => {
  const look = state.looks.get(hash);
  for (const [field, v] of readFields(config)) {
    if (!look?.[field]) put(state, hash, field, { t: time, v });
  }
};

/**
 * `config` with the values of `look`. One removed there reads as `shared` has
 * it; without `shared` it is left out, as in a config file.
 */
export const withLook = <T extends Partial<BookConfig>>(
  config: T,
  look: BookLook,
  shared?: ViewSettings,
): T => {
  const viewSettings = { ...config.viewSettings } as Record<string, unknown>;
  const searchConfig = { ...config.searchConfig } as Record<string, unknown>;
  const next = { ...config } as Record<string, unknown>;
  const set = (target: Record<string, unknown>, key: string, value: unknown) => {
    if (value === undefined) delete target[key];
    else target[key] = value;
  };
  const usual = (values: object, key: string) => shared && (values as Record<string, unknown>)[key];
  const rules = new Map((config.viewSettings?.proofreadRules ?? []).map((r) => [r.id, r]));
  let hasRules = false;
  for (const [field, { v }] of Object.entries(look)) {
    const [kind = '', ...rest] = field.split('.');
    const key = rest.join('.');
    if (kind === 'view') {
      if (!LEFT_OUT.has(key)) set(viewSettings, key, v ?? usual(shared!, key));
    } else if (kind === 'search') {
      set(searchConfig, key, v ?? usual(DEFAULT_BOOK_SEARCH_CONFIG, key));
      // Derived again from the mode when the config is read.
      delete searchConfig['matchWholeWords'];
    } else if (kind === 'rule') {
      hasRules = true;
      if (v) rules.set(key, v as ProofreadRule);
      else rules.delete(key);
    } else if ((LINKS as readonly string[]).includes(field)) {
      set(next, field, v);
    }
  }
  if (hasRules) viewSettings['proofreadRules'] = [...rules.values()];
  const isUsed = (values: object, before: object | undefined) =>
    !!before || Object.keys(values).length > 0;
  if (isUsed(viewSettings, config.viewSettings)) next['viewSettings'] = viewSettings;
  if (isUsed(searchConfig, config.searchConfig)) next['searchConfig'] = searchConfig;
  return next as T;
};

/** The book's look as this device can show it: without a recording whose files aren't here. */
export const readUsableLook = async (host: Host, hash: string): Promise<BookLook> => {
  const state = await loadState(host);
  const look = state.looks.get(hash) ?? {};
  const recording = look['audiobook']?.v as PairedAudiobook | undefined;
  if (!recording || (await hasRecordingFiles(host, recording))) return look;
  const { audiobook: _held, ...rest } = look;
  return rest;
};

export const parseConfig = (json: string): Partial<BookConfig> | null => {
  try {
    const config: unknown = JSON.parse(json);
    return config && typeof config === 'object' ? config : null;
  } catch {
    return null;
  }
};

/**
 * A book's config file with the look last chosen for the book on any device; a
 * damaged file still gets that. Never throws.
 */
export const withSyncedLook = async (host: Host, hash: string, json: string): Promise<string> => {
  try {
    const state = await loadState(host);
    const config = parseConfig(json) ?? {};
    adopt(state, hash, config, config.updatedAt ?? 0);
    if (state.touched.size) void state.write(host).catch(() => {});
    if (!state.looks.has(hash)) return json;
    return JSON.stringify(withLook(config, await readUsableLook(host, hash)));
  } catch (error) {
    console.warn("[klib sync] a book's look could not be read", error);
    return json;
  }
};

/**
 * Puts the look into the book's config file, so that a backup has it too. A
 * file that can't be read stays as it is: it finds its look in the list.
 */
export const writeLookToFile = async (
  host: Host & Pick<AppService, 'saveBookConfig'>,
  book: Book,
): Promise<void> => {
  const path = `${book.hash}/config.json`;
  if (!(await host.exists(path, 'Books'))) return;
  const look = await readUsableLook(host, book.hash);
  // Read last: another window may be saving the reader's place.
  const json = (await host.readFile(path, 'Books', 'text')) as string;
  const config = parseConfig(json);
  if (config) await host.saveBookConfig(book, withLook(config, look) as BookConfig);
};

/**
 * Called with a book's config before it is saved: dates what the reader changed
 * since it was read. Never throws.
 */
export const noteBookLook = async (
  host: Host,
  hash: string,
  config: Partial<BookConfig>,
  shared: ViewSettings,
  now = Date.now(),
): Promise<void> => {
  // Read now: the reader may go on changing the same object.
  const own = readOwnFields(config, shared);
  const all = readFields(config);
  // One made from nothing removes nothing.
  const read: LookRead = (config as WithLookRead)[LOOK_READ] ?? { fields: new Map() };
  try {
    const state = await loadState(host);
    const look = state.looks.get(hash) ?? {};
    const same = (a: unknown, b: unknown) =>
      a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b);
    let changed = false;
    const stamp = (field: string, v?: unknown) => {
      put(state, hash, field, { t: editTime(look[field]?.t, now), ...(v !== undefined && { v }) });
      changed = true;
    };
    for (const [field, value] of own) {
      if (!same(value, read.fields.get(field)) && !same(value, look[field]?.v)) {
        stamp(field, value);
      }
    }
    const kept = new Map(own);
    for (const [field, value] of read.fields) {
      if (own.has(field)) continue;
      // Still the book's own: the shared value only became the same.
      if (same(value, all.get(field))) kept.set(field, value);
      else if (look[field]?.v !== undefined) stamp(field);
    }
    read.fields = kept;
    if (changed) void eventDispatcher.dispatch(SYNC_WANTED_EVENT);
    if (state.touched.size) await state.write(host);
  } catch (error) {
    console.warn("[klib sync] a book's look could not be saved", error);
  }
};

/** Forgets a book's look, when the reader erases every trace of the book. */
export const forgetBookLook = async (host: Host, hash: string, now = Date.now()): Promise<void> => {
  const state = await loadState(host);
  for (const [field, { t, v }] of Object.entries(state.looks.get(hash) ?? {})) {
    if (v !== undefined) put(state, hash, field, { t: editTime(t, now) });
  }
  if (state.touched.size) await state.write(host);
};

/** Takes in the books that were on this device before the list was, once. */
export const scanBookLooks = async (host: Host, hashes: string[]): Promise<void> => {
  const state = await loadState(host);
  if (state.scanned) return;
  await runWithConcurrency(hashes, SCAN_CONCURRENCY, async (hash) => {
    const path = `${hash}/config.json`;
    if (!(await host.exists(path, 'Books'))) return;
    // One that can't be read now is taken in when the book is opened.
    const json = await host.readFile(path, 'Books', 'text').catch(() => '');
    const config = parseConfig(json as string);
    if (!config) return;
    adopt(state, hash, config, config.updatedAt ?? 0);
  });
  state.scanned = true;
  state.touched.add('');
  await state.write(host);
};

/** Dates the looks a backup brought back as chosen now, and keeps them over the list's. */
export const noteRestoredLooks = async (
  host: Host,
  configs: Iterable<[hash: string, config: Partial<BookConfig>]>,
  now = Date.now(),
): Promise<void> => {
  const state = await loadState(host);
  for (const [hash, config] of configs) {
    const look = state.looks.get(hash);
    for (const [field, v] of readFields(config)) {
      const last = look?.[field];
      if (last && canonicalJson(last.v) === canonicalJson(v)) continue;
      put(state, hash, field, { t: last ? editTime(last.t, now) : (config.updatedAt ?? now), v });
    }
  }
  if (state.touched.size) await state.write(host);
};

export const isTextSizeLook = (key: string): boolean => {
  const [, field] = splitKey(key);
  return field.startsWith('view.') && TEXT_SIZE_FIELDS.has(field.slice('view.'.length));
};

/** Every book's look, as `hash/field`. */
export const readBookLooks = async (host: Host): Promise<StampedValues> => {
  const { looks } = await loadState(host, { fresh: true });
  const values: StampedValues = {};
  for (const [hash, look] of looks) {
    for (const [field, value] of Object.entries(look)) values[`${hash}/${field}`] = value;
  }
  return values;
};

/** Keeps the looks other devices sent. Returns the books they are of. */
export const adoptBookLooks = async (host: Host, newer: StampedValues): Promise<Set<string>> => {
  const state = await loadState(host);
  const hashes = new Set<string>();
  for (const [key, value] of Object.entries(newer)) {
    const [hash, field] = splitKey(key);
    // The reader changed it here while the document was read.
    if ((state.looks.get(hash)?.[field]?.t ?? -1) >= value.t) continue;
    put(state, hash, field, value);
    hashes.add(hash);
  }
  if (state.touched.size) await state.write(host);
  return hashes;
};

/** A recording as another file of the book has it: its files are in that one's folder. */
const recordingOf = (
  recording: PairedAudiobook | undefined,
  from: string,
  to: string,
): PairedAudiobook | undefined =>
  recording && {
    ...recording,
    files: recording.files.map((file) => ({
      ...file,
      path: file.path.startsWith(`${from}/`) ? `${to}${file.path.slice(from.length)}` : file.path,
    })),
  };

/**
 * Gives books the looks chosen later for another file of them, on a device that
 * has that one (services/klib/sameBook.ts). Returns the fields that changed.
 */
export const shareBookLooks = async (
  host: Host,
  sameBooks: Map<string, string[]>,
  isIncluded: (key: string) => boolean,
): Promise<StampedValues> => {
  const state = await loadState(host);
  const newer: StampedValues = {};
  for (const [hash, others] of sameBooks) {
    for (const other of others) {
      for (const [field, value] of Object.entries(state.looks.get(other) ?? {})) {
        const key = `${hash}/${field}`;
        const last = newer[key] ?? state.looks.get(hash)?.[field];
        if (!isIncluded(key) || (last && last.t >= value.t)) continue;
        const v = value.v as PairedAudiobook | undefined;
        newer[key] = field === 'audiobook' ? { ...value, v: recordingOf(v, other, hash) } : value;
      }
    }
  }
  return newer;
};

/** The recordings paired with books on any device, by the book's hash. */
export const listRecordings = async (
  host: Host,
): Promise<Map<string, StampedValue & { v?: PairedAudiobook }>> => {
  const { looks } = await loadState(host);
  const recordings = new Map<string, StampedValue & { v?: PairedAudiobook }>();
  for (const [hash, { audiobook }] of looks) {
    if (audiobook) recordings.set(hash, audiobook as StampedValue & { v?: PairedAudiobook });
  }
  return recordings;
};
