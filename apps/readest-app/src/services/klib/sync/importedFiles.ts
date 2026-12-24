import type { PairedAudiobook } from '@/types/book';
import type { AppService, BaseDir } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import type { ImportedDictionary } from '@/services/dictionaries/types';
import type { CustomTexture } from '@/styles/textures';
import { getLibraryViewSettings } from '@/helpers/settings';
import { getAudiobookDirectory } from '@/services/audiobook/storage';
import { evictProvider } from '@/services/dictionaries/registry';
import { enumerateDictionaryFiles } from '@/services/sync/adapters/dictionary';
import { downloadFont } from '@/services/sync/file/fonts';
import { buildBasePath } from '@/services/sync/file/layout';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { migrateLegacyTextures, useCustomTextureStore } from '@/store/customTextureStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { getFilename } from '@/utils/path';
import { hasRecordingFiles, listRecordings, readBookLooks } from './bookLooks';
import { followLooks } from './followBookLooks';
import {
  fetchFolder,
  isPlainName,
  localSize,
  sendFile,
  waitsForWifi,
  type FileSizes,
} from './files';
import {
  canReceive,
  canSend,
  documentPath,
  isInStep,
  listFolder,
  markInStep,
  readDocument,
  writeDocument,
  type SyncPass,
} from './pass';
import { readStampedSettings } from './settingsTimes';
import { fingerprint } from './stampedValues';

/**
 * KLib Reader: the files of imported dictionaries and background pictures, and
 * of the recordings paired with ebooks. The settings and the books' looks say
 * which there are (settingsValues.ts, bookLooks.ts); this brings the files,
 * matched by their contents and not by where they came from.
 *
 * Dictionaries and pictures go everywhere by themselves. A recording can take
 * more room than all the rest: it is sent only with Upload Book Files on, as
 * books are, and fetched when the reader asks for it ({@link fetchRecording}).
 */
export const IMPORTED_FILES_DOCUMENT = 'imported-files.json';

type ImportList = 'customDictionaries' | 'customTextures';

interface ImportKind {
  list: ImportList;
  /** The folder in the storage: one folder in it for each import. */
  folder: string;
  base: BaseDir;
}

const RECORDINGS = 'recordings';
const KINDS: ImportKind[] = [
  { list: 'customDictionaries', folder: 'dictionaries', base: 'Dictionaries' },
  { list: 'customTextures', folder: 'backgrounds', base: 'Images' },
];

/** What the storage holds complete, by `folder/contentId`. */
interface ImportedFilesFile {
  schemaVersion: number;
  items: Record<string, { files: FileSizes }>;
}

interface FileSet {
  /** Its folder in the storage. */
  key: string;
  /** Its folder on this device. */
  dir: string;
  base: BaseDir;
  names: string[];
  /** Null while one of its files isn't on this device. */
  sizes: FileSizes | null;
  /** The entry of the settings it belongs to; none for a recording. */
  entry?: { list: ImportList; contentId: string };
}

const namesOf = (entry: ImportedDictionary | CustomTexture): string[] => {
  if ('path' in entry) return [getFilename(entry.path)];
  const { idxOffsets, synOffsets } = entry.files;
  return [
    ...enumerateDictionaryFiles(entry).map((file) => file.logical),
    ...[idxOffsets, synOffsets].filter((name) => !!name),
  ] as string[];
};

const sizesOf = async (
  pass: SyncPass,
  { dir, names, base }: Omit<FileSet, 'sizes'>,
): Promise<FileSizes | null> => {
  const sizes: FileSizes = {};
  for (const name of names) {
    const size = await localSize(pass, `${dir}/${name}`, base);
    if (size === null) return null;
    sizes[name] = size;
  }
  return sizes;
};

/** A recording's folder in the storage: another one when the reader pairs another recording. */
const recordingKey = (hash: string, recording: PairedAudiobook) =>
  `${RECORDINGS}/${hash}-${recording.createdAt}`;

const recordingSet = (hash: string, recording: PairedAudiobook): Omit<FileSet, 'sizes'> => ({
  key: recordingKey(hash, recording),
  dir: getAudiobookDirectory(hash),
  base: 'Books',
  names: recording.files.map((file) => getFilename(file.path)),
});

/**
 * Where the storage has the files of a set, if it does. A recording is there
 * once for a book, also when devices have different files of the book.
 */
const findStored = (
  items: ImportedFilesFile['items'],
  { key, names, entry }: Pick<FileSet, 'key' | 'names' | 'entry'>,
): { key: string; files: FileSizes } | undefined => {
  const own = items[key];
  if (own || entry) return own && { key, files: own.files };
  const createdAt = key.slice(key.lastIndexOf('-'));
  const other = Object.entries(items).find(
    ([stored, { files }]) =>
      stored.startsWith(`${RECORDINGS}/`) &&
      stored.endsWith(createdAt) &&
      names.every((name) => name in files),
  );
  return other && { key: other[0], files: other[1].files };
};

const listLocal = async (pass: SyncPass, settings: SystemSettings): Promise<FileSet[]> => {
  const sets: Omit<FileSet, 'sizes'>[] = [];
  for (const { list, folder, base } of KINDS) {
    for (const entry of settings[list] ?? []) {
      const { contentId, bundleDir, deletedAt } = entry;
      if (deletedAt || !bundleDir || !isPlainName(contentId)) continue;
      sets.push({
        key: `${folder}/${contentId}`,
        dir: bundleDir,
        base,
        names: namesOf(entry),
        entry: { list, contentId },
      });
    }
  }
  if (pass.sendBookFiles) {
    for (const [hash, { v }] of await listRecordings(pass.appService)) {
      if (v && !v.source) sets.push(recordingSet(hash, v));
    }
  }
  const plain = sets.filter(({ names }) => names.length > 0 && names.every(isPlainName));
  return Promise.all(plain.map(async (set) => ({ ...set, sizes: await sizesOf(pass, set) })));
};

/** The background now on screen, to show it once its picture is here. */
const shownTexture = (settings: SystemSettings): string => {
  const { bookKeys, getViewSettings } = useReaderStore.getState();
  const view = (bookKeys[0] && getViewSettings(bookKeys[0])) || getLibraryViewSettings(settings);
  return view.backgroundTextureId;
};

const putToUse = async (
  pass: SyncPass,
  { list, contentId }: NonNullable<FileSet['entry']>,
): Promise<void> => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const entries = (settings[list] ?? []) as { contentId?: string; unavailable?: boolean }[];
  const next = {
    ...settings,
    [list]: entries.map((entry) =>
      entry.contentId === contentId ? { ...entry, unavailable: undefined } : entry,
    ),
  } as SystemSettings;
  setSettings(next);
  await saveSettings(pass.envConfig, next);
  if (list === 'customDictionaries') {
    for (const dictionary of next.customDictionaries ?? []) {
      if (dictionary.contentId === contentId) evictProvider(dictionary.id);
    }
    await useCustomDictionaryStore.getState().loadCustomDictionaries(pass.envConfig);
    return;
  }
  const store = useCustomTextureStore.getState();
  await store.loadCustomTextures(pass.envConfig);
  const texture = next.customTextures?.find((entry) => entry.contentId === contentId);
  if (texture && shownTexture(next) === texture.id) {
    await store.applyTexture(pass.envConfig, texture.id);
  }
};

/** The folders in the storage whose import was deleted, on any device. */
const deletedSets = async (
  pass: SyncPass,
  settings: SystemSettings,
  keys: string[],
): Promise<string[]> => {
  const stamped = await readStampedSettings(pass.appService, settings);
  const recordings = await listRecordings(pass.appService);
  return keys.filter((key) => {
    const [folder, id = ''] = key.split('/');
    if (folder === RECORDINGS) {
      const at = id.lastIndexOf('-');
      const hash = id.slice(0, at);
      const paired = recordings.get(hash);
      if (!paired?.t) return false;
      return !paired.v || paired.v.createdAt > Number(id.slice(at + 1));
    }
    const list = KINDS.find((kind) => kind.folder === folder)?.list;
    const entry = list && stamped[`${list}#${id}`];
    return !!entry && entry.t > 0 && entry.v === undefined;
  });
};

const total = (sizes: FileSizes) => Object.values(sizes).reduce((sum, size) => sum + size, 0);

const syncDocument = async (pass: SyncPass): Promise<void> => {
  const { settings } = useSettingsStore.getState();
  const local = await listLocal(pass, settings);
  const state = (sets: FileSet[]) =>
    fingerprint(sets.map(({ key, sizes }) => [key, !!sizes]).sort());
  if (isInStep(pass, IMPORTED_FILES_DOCUMENT, state(local))) return;

  const file = await readDocument<ImportedFilesFile>(pass, IMPORTED_FILES_DOCUMENT);
  const items = { ...(file?.items ?? {}) };
  const failures: unknown[] = [];
  let changed = false;
  let waiting = false;
  for (const item of local) {
    const { key, base, dir, sizes, entry } = item;
    const remote = findStored(items, item)?.files;
    const remoteDir = documentPath(pass, key);
    try {
      if (sizes && !remote) {
        if (!canSend(pass)) continue;
        if (waitsForWifi(total(sizes))) {
          waiting = true;
          continue;
        }
        const there = await listFolder(pass.provider, remoteDir);
        for (const [name, size] of Object.entries(sizes)) {
          if (there.get(name)?.size === size) continue;
          await sendFile(pass, `${dir}/${name}`, base, `${remoteDir}/${name}`);
        }
        items[key] = { files: sizes };
        changed = true;
      } else if (!sizes && remote && entry && canReceive(pass)) {
        if (waitsForWifi(total(remote))) {
          waiting = true;
          continue;
        }
        if (await fetchFolder(pass, remoteDir, remote, dir, base)) await putToUse(pass, entry);
        else if (canSend(pass)) {
          // Listed, but not there: a device that has the files sends them again.
          delete items[key];
          changed = true;
        }
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (canSend(pass)) {
    for (const key of await deletedSets(pass, settings, Object.keys(items))) {
      try {
        await pass.provider.deleteDir(documentPath(pass, key));
        delete items[key];
        changed = true;
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (changed) await writeDocument(pass, IMPORTED_FILES_DOCUMENT, { items });
  if (failures.length) throw failures[0];
  if (changed || waiting) return;
  const now = await listLocal(pass, useSettingsStore.getState().settings);
  markInStep(pass, IMPORTED_FILES_DOCUMENT, state(now));
};

/**
 * Fetches a recording that was paired on another device, for the reader who
 * asked for it. False when the storage doesn't have it.
 */
export const fetchRecording = async (
  pass: Omit<SyncPass, 'files'>,
  hash: string,
): Promise<boolean> => {
  const recording = (await listRecordings(pass.appService)).get(hash)?.v;
  if (!recording || recording.source) return false;
  const files = await listFolder(pass.provider, buildBasePath(pass.provider.rootPath));
  const full: SyncPass = { ...pass, files };
  const file = await readDocument<ImportedFilesFile>(full, IMPORTED_FILES_DOCUMENT);
  const set = recordingSet(hash, recording);
  const stored = findStored(file?.items ?? {}, set);
  if (!stored) return false;
  const from = documentPath(full, stored.key);
  if (!(await fetchFolder(full, from, stored.files, set.dir, set.base))) return false;
  await followLooks(pass.appService, new Set([hash]));
  await deleteOldRecording(pass.appService, hash);
  return true;
};

/**
 * Frees what a book has here of a recording that was unpaired, or replaced by
 * another. Until the new one is on this device, the old one goes on playing.
 */
export const deleteOldRecording = async (appService: AppService, hash: string): Promise<void> => {
  const paired = (await listRecordings(appService)).get(hash);
  const dir = getAudiobookDirectory(hash);
  if (!paired || !(await appService.exists(dir, 'Books'))) return;
  const recording = paired.v;
  if (!recording || recording.source) {
    await appService.deleteDir(dir, 'Books', true);
    return;
  }
  if (!(await hasRecordingFiles(appService, recording))) return;
  const kept = new Set(recording.files.map((file) => getFilename(file.path)));
  for (const { path } of await appService.readDirectory(dir, 'Books')) {
    if (!kept.has(getFilename(path))) {
      await appService.deleteFile(`${dir}/${getFilename(path)}`, 'Books');
    }
  }
};

const FONT_SETTINGS = ['serifFont', 'sansSerifFont', 'monospaceFont', 'defaultCJKFont'] as const;

/**
 * Fetches the custom fonts the synced settings use. The font sync lists the
 * others and fetches each when the reader picks it, and these were picked on
 * another device.
 */
const fetchFontsInUse = async (pass: SyncPass): Promise<void> => {
  const { fonts, activateFontByContentId } = useCustomFontStore.getState();
  const missing = fonts.filter((font) => font.unavailable && !font.deletedAt && font.contentId);
  if (!missing.length || !canReceive(pass)) return;
  const { globalViewSettings } = useSettingsStore.getState().settings;
  const used = new Set<unknown>(FONT_SETTINGS.map((key) => globalViewSettings[key]));
  for (const [key, { v }] of Object.entries(await readBookLooks(pass.appService))) {
    if (FONT_SETTINGS.some((setting) => key.endsWith(`/view.${setting}`))) used.add(v);
  }
  for (const font of missing) {
    if (!used.has(font.family || font.name) || waitsForWifi(font.byteSize ?? 0)) continue;
    if (await downloadFont(pass.provider, pass.appService, font)) {
      await activateFontByContentId(pass.envConfig, font.contentId!);
    }
  }
};

export const syncImportedFiles = async (pass: SyncPass): Promise<void> => {
  await syncDocument(pass);
  await fetchFontsInUse(pass);
};

/**
 * Gives pictures imported by an early version the id they sync by. Before the
 * settings are compared, which list them by it.
 */
export const prepareImports = async ({ envConfig }: Pick<SyncPass, 'envConfig'>): Promise<void> => {
  const legacy = useSettingsStore
    .getState()
    .settings.customTextures?.some((texture) => !texture.contentId && !texture.deletedAt);
  if (!legacy) return;
  await useCustomTextureStore.getState().loadCustomTextures(envConfig);
  await migrateLegacyTextures(envConfig);
};

/** Frees the files of imports that were deleted on another device. */
export const deleteRemovedImports = async (
  { appService }: Pick<SyncPass, 'appService'>,
  previous: SystemSettings,
  next: SystemSettings,
): Promise<void> => {
  const gone = <T extends { bundleDir?: string }>(before: T[] = [], after: T[] = []): T[] => {
    const kept = new Set(after.map((entry) => entry.bundleDir));
    return before.filter((entry) => entry.bundleDir && !kept.has(entry.bundleDir));
  };
  try {
    for (const dictionary of gone(previous.customDictionaries, next.customDictionaries)) {
      evictProvider(dictionary.id);
      if (await appService.exists(dictionary.bundleDir, 'Dictionaries')) {
        await appService.deleteDictionary(dictionary);
      }
    }
    for (const texture of gone(previous.customTextures, next.customTextures)) {
      if (await appService.exists(texture.path, 'Images')) await appService.deleteImage(texture);
    }
  } catch (error) {
    console.warn('[klib sync] files of a deleted import are still here', error);
  }
};
