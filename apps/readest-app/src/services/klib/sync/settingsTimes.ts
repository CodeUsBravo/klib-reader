import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { md5 } from '@/utils/md5';
import { eventDispatcher } from '@/utils/event';
import {
  defaultSettingsValues,
  deletedImports,
  importKey,
  isImportValue,
  readSettingsValues,
  STORED_PREFIX,
  type DeviceForm,
} from './settingsValues';
import { canonicalJson, editTime, type StampedValues } from './stampedValues';

/**
 * KLib Reader: when each setting was last changed on any device, kept next to
 * settings.json. Every load and save of the settings compares them with what
 * was there before, so a change is dated when it is made and not when it
 * happens to sync.
 */
export const SETTINGS_TIMES_FILENAME = 'klib-setting-times.json';
/** Something that syncs changed on this device. */
export const SYNC_WANTED_EVENT = 'klib-sync-wanted';

const WRITE_DELAY_MS = 500;
/** An order the app also changes by itself: only the reader's own moves count. */
const PROVIDER_ORDER = 'dictionarySettings.providerOrder';

/** What a setting read when it was last looked at (`h`, empty once removed), and its time. */
interface SeenValue {
  h: string;
  t: number;
}

interface TimesFile {
  version: 1;
  values: Record<string, SeenValue>;
}

type TimesHost = Pick<AppService, 'exists' | 'readFile' | 'writeFile' | 'isMobile'> & {
  getDefaultSettings?: () => Partial<SystemSettings>;
};

let seen: Map<string, SeenValue> | null = null;
let loading: Promise<void> | null = null;
let isFirstLook = false;
let touched = new Set<string>();
/** Values found lost, with the time each had until then. */
let lost = new Map<string, number>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let work: Promise<unknown> = Promise.resolve();
let orderMoved = false;
/** Imports the reader replaced, which leave their list without a mark. */
let replaced = new Set<string>();
/** What an untouched device's settings read, by host: they don't change while it runs. */
let untouched = new WeakMap<object, Map<string, string>>();

/** The reader's next change of the dictionaries' order is one to sync. */
export const noteDictionaryOrderMoved = (): void => {
  orderMoved = true;
};

/** Another import took the place of these: they leave the list `list` for good. */
export const noteImportsReplaced = (
  list: Parameters<typeof importKey>[0],
  contentIds: string[],
): void => {
  for (const contentId of contentIds) replaced.add(importKey(list, contentId));
};

export const deviceForm = (host: Pick<AppService, 'isMobile'>): DeviceForm =>
  host.isMobile ? 'phone' : 'computer';

const hashOf = (value: unknown): string => {
  const json = canonicalJson(value);
  return json.length > 32 ? md5(json) : json;
};

const readTimesFile = async (host: TimesHost): Promise<Map<string, SeenValue> | null> => {
  if (!(await host.exists(SETTINGS_TIMES_FILENAME, 'Settings'))) return null;
  try {
    const text = (await host.readFile(SETTINGS_TIMES_FILENAME, 'Settings', 'text')) as string;
    const file = JSON.parse(text) as TimesFile;
    return new Map(
      Object.entries(file.values).filter(
        ([, value]) => typeof value?.h === 'string' && Number.isFinite(value.t),
      ),
    );
  } catch (error) {
    console.warn('[klib sync] the settings times could not be read', error);
    return null;
  }
};

const untouchedHashes = (host: TimesHost): Map<string, string> => {
  let hashes = untouched.get(host);
  if (!hashes) {
    const defaults = defaultSettingsValues(host.getDefaultSettings?.() ?? {}, deviceForm(host));
    hashes = new Map([...defaults].map(([key, value]) => [key, hashOf(value)]));
    untouched.set(host, hashes);
  }
  return hashes;
};

const ensureLoaded = async (host: TimesHost): Promise<void> => {
  loading ??= readTimesFile(host).then((values) => {
    isFirstLook = !values;
    seen = values ?? new Map();
  });
  await loading;
};

/** Takes in what another window wrote: its edits are dated there. */
const refresh = async (host: TimesHost): Promise<void> => {
  if (!seen) return;
  for (const [key, value] of (await readTimesFile(host)) ?? []) {
    if (value.t > (seen.get(key)?.t ?? -1) && lost.get(key) !== value.t) seen.set(key, value);
  }
};

const writeTimes = async (host: TimesHost): Promise<void> => {
  if (!seen || !touched.size) return;
  const changed = touched;
  touched = new Set();
  try {
    // Another window may have written since: only this window's changes go in.
    const values = (await readTimesFile(host)) ?? new Map(seen);
    for (const key of changed) {
      const value = seen.get(key);
      const time = values.get(key)?.t ?? 0;
      // A lost one gives up its time, unless another window dated it since.
      if (value && (value.t >= time || lost.get(key) === time)) values.set(key, value);
    }
    seen = values;
    lost.clear();
    const file: TimesFile = { version: 1, values: Object.fromEntries(values) };
    await host.writeFile(SETTINGS_TIMES_FILENAME, 'Settings', JSON.stringify(file));
  } catch (error) {
    for (const key of changed) touched.add(key);
    console.warn('[klib sync] the settings times could not be saved', error);
  }
};

const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const run = work.then(task);
  work = run.catch(() => {});
  return run;
};

const scheduleWrite = (host: TimesHost) => {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void enqueue(() => writeTimes(host));
  }, WRITE_DELAY_MS);
};

const put = (key: string, value: SeenValue) => {
  seen!.set(key, value);
  touched.add(key);
};

interface Look {
  now: number;
  /** The settings were just read from the disk, not saved by the reader. */
  loaded?: boolean;
  /** The reader moved the dictionaries around. */
  explicitOrder?: boolean;
  /** The imports the reader deleted. */
  deleted: Set<string>;
}

/** Dates what differs from the last look; returns whether anything changed. */
const compare = (
  values: Map<string, unknown>,
  defaults: Map<string, string>,
  { now, loaded, explicitOrder, deleted }: Look,
): boolean => {
  let changed = false;
  // A setting that reads as untouched on a load was not changed by the reader:
  // the settings file was lost or damaged, or the web view's storage cleared.
  // Without a time it gives way to the copy the other devices have, instead of
  // resetting them too.
  const hasStored = [...values.keys()].some((key) => key.startsWith(STORED_PREFIX));
  // So is an import that left its list unmarked, whenever it did: a window
  // that didn't know of it yet saved its own list. Taken for a deletion, it
  // would delete the files on every device.
  const isLost = (key: string, h: string) =>
    (!h && isImportValue(key) && !deleted.has(key) && !replaced.has(key)) ||
    (loaded && (key.startsWith(STORED_PREFIX) ? !hasStored : !h || defaults.get(key) === h));
  const stamp = (key: string, h: string) => {
    const last = seen!.get(key)?.t;
    if (isFirstLook) put(key, { h, t: 0 });
    else if (isLost(key, h)) {
      if (last) lost.set(key, last);
      put(key, { h, t: 0 });
    } else if (key === PROVIDER_ORDER && !explicitOrder) put(key, { h, t: last ?? 0 });
    else {
      put(key, { h, t: editTime(last, now) });
      changed = true;
    }
  };
  for (const [key, value] of values) {
    const h = hashOf(value);
    const last = seen!.get(key);
    if (last ? last.h === h : defaults.get(key) === h) continue;
    stamp(key, h);
  }
  for (const [key, last] of [...seen!]) if (last.h && !values.has(key)) stamp(key, '');
  for (const key of [...replaced]) if (!values.has(key)) replaced.delete(key);
  return changed;
};

const look = async (
  host: TimesHost,
  values: Map<string, unknown>,
  options: Look,
): Promise<void> => {
  await ensureLoaded(host);
  const changed = compare(values, untouchedHashes(host), options);
  isFirstLook = false;
  if (touched.size) scheduleWrite(host);
  if (changed) void eventDispatcher.dispatch(SYNC_WANTED_EVENT);
};

/** Called with the settings each time they are loaded or saved. Never throws. */
export const noteSettings = async (
  host: TimesHost,
  settings: SystemSettings,
  { loaded = false, now = Date.now() } = {},
): Promise<void> => {
  // Before the settings have loaded there is nothing to compare.
  if (!settings?.globalViewSettings || typeof localStorage === 'undefined') return;
  const explicitOrder = orderMoved;
  orderMoved = false;
  try {
    // Read now: some callers change the same object again after this.
    const values = readSettingsValues(settings, deviceForm(host));
    const deleted = deletedImports(settings);
    await enqueue(async () => {
      if (loaded) await refresh(host);
      await look(host, values, { now, loaded, explicitOrder, deleted });
    });
  } catch (error) {
    console.warn('[klib sync] the settings could not be compared', error);
  }
};

/** This device's settings with the time of each, as the sync sends them. */
export const readStampedSettings = async (
  host: TimesHost,
  settings: SystemSettings,
  now = Date.now(),
): Promise<StampedValues> => {
  // Compared before they have loaded, every setting would read as removed.
  if (!settings?.globalViewSettings) throw new Error('The settings are not loaded');
  const values = readSettingsValues(settings, deviceForm(host));
  const deleted = deletedImports(settings);
  return enqueue(async () => {
    await look(host, values, { now, deleted });
    const stamped: StampedValues = {};
    for (const [key, { h, t }] of seen!) {
      stamped[key] = h && values.has(key) ? { t, v: values.get(key) } : { t };
    }
    return stamped;
  });
};

/**
 * Keeps the times of values other devices sent, now in `settings`. Also takes
 * note of what moved with them (a list's order), so neither reads as an edit
 * made here. Call it before the settings are saved.
 */
export const noteAdoptedSettings = (
  host: TimesHost,
  settings: SystemSettings,
  adopted: StampedValues,
): Promise<void> => {
  const values = readSettingsValues(settings, deviceForm(host));
  return enqueue(async () => {
    await ensureLoaded(host);
    for (const [key, { t }] of Object.entries(adopted)) {
      put(key, { h: values.has(key) ? hashOf(values.get(key)) : '', t });
      if (!key.includes('#')) continue;
      const order = `${key.split('#')[0]}#`;
      if (order in adopted || !values.has(order)) continue;
      put(order, { h: hashOf(values.get(order)), t: seen!.get(order)?.t ?? 0 });
    }
    // Now, not after the delay: other windows read these times when the
    // settings are saved, and would date the values themselves without them.
    await writeTimes(host);
  });
};

/** Keeps the time given to values that had none when they were first sent. */
export const noteSentSettings = (host: TimesHost, sent: StampedValues): Promise<void> =>
  enqueue(async () => {
    await ensureLoaded(host);
    for (const [key, { t }] of Object.entries(sent)) {
      const own = seen!.get(key);
      if (own && !own.t) put(key, { ...own, t });
    }
    scheduleWrite(host);
  });

/** Writes the times now instead of after the delay. */
export const flushSettingsTimes = (host: TimesHost): Promise<void> => {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  return enqueue(() => writeTimes(host));
};

/** Forgets what is in memory, as a restart does. For tests. */
export const resetSettingsTimes = (): void => {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  seen = null;
  loading = null;
  isFirstLook = false;
  orderMoved = false;
  replaced = new Set();
  touched = new Set();
  lost = new Map();
  untouched = new WeakMap();
  work = Promise.resolve();
};
