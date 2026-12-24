// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import { SyncTurnedOffError, stopWhenTurnedOff } from '@/services/klib/syncStop';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';

/**
 * KLib Reader: clearing Google Drive's checkbox while it synced left the sync
 * running, holding the library-sync lock, so turning Drive back on seemed to
 * do nothing. Now the sync stops at its next request, quietly.
 */

const { provider, writes, gate } = vi.hoisted(() => {
  const writes: string[] = [];
  const gate = { hold: null as Promise<void> | null };
  const files = new Map<string, string>();
  const provider = {
    rootPath: '/',
    readText: async (path: string) => files.get(path) ?? null,
    readBinary: async () => null,
    head: async (path: string) => (files.has(path) ? { size: files.get(path)!.length } : null),
    list: async () => [],
    writeText: async (path: string, body: string) => {
      if (gate.hold) await gate.hold;
      writes.push(path);
      files.set(path, body);
    },
    writeBinary: async () => {},
    ensureDir: async () => {},
    deleteDir: async () => {},
  };
  return { provider, writes, gate };
});

vi.mock('@/services/sync/file/providerRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/file/providerRegistry')>()),
  createFileSyncProvider: vi.fn(async () => provider),
}));
vi.mock('@/services/sync/file/appLocalStore', () => ({
  createAppLocalStore: vi.fn(() => makeStore()),
}));
vi.mock('@/services/klib/syncFolder', () => ({
  oldSyncFolder: () => undefined,
  syncOldFolder: async () => {},
}));
vi.mock('@/services/klib/sync/afterLibrarySync', () => ({ syncTheRest: async () => {} }));
vi.mock('@/services/sync/file/fonts', () => ({
  syncFonts: async () => {},
  downloadFont: async () => false,
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isWebAppPlatform: () => false,
}));

import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';

const makeStore = (): LocalStore => ({
  loadConfig: async (): Promise<BookConfig> => ({ updatedAt: 50, booknotes: [] }),
  saveBookConfig: async () => {},
  loadBookFile: async () => null,
  resolveLocalBookPath: async () => null,
  saveBookFile: async () => {},
  prepareLocalBookPath: async () => '/local/path',
  loadBookCover: async () => null,
  saveBookCover: async () => {},
  addBookToLibrary: async () => {},
  updateBookMetadata: async () => {},
  deleteBookLocally: async () => {},
  markBooksUploaded: async () => {},
});

const makeBook = (i: number): Book => ({
  hash: `hash${i}`,
  format: 'EPUB',
  title: `Book ${i}`,
  author: 'A',
  createdAt: 1,
  updatedAt: 100 + i,
});

const setDrive = (enabled: boolean) => {
  const settings = useSettingsStore.getState().settings;
  useSettingsStore.getState().setSettings({
    ...settings,
    googleDrive: { ...settings.googleDrive, enabled, deviceId: 'd1' },
  } as SystemSettings);
};

const translate = ((key: string) => key) as never;
const envConfig = {
  getAppService: async () => ({ saveSettings: async () => {} }),
} as never;

beforeEach(() => {
  writes.length = 0;
  gate.hold = null;
  useSettingsStore.getState().setSettings({ version: 1 } as unknown as SystemSettings);
  setDrive(true);
  useLibraryStore.setState({ library: Array.from({ length: 40 }, (_, i) => makeBook(i)) });
  useLibraryStore.setState({ libraryLoaded: true });
  useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('turning a provider off stops its library sync', () => {
  test('the engine stops at the next request and writes no index', async () => {
    let configWrites = 0;
    const counting: FileSyncProvider = {
      ...provider,
      writeText: async (path, body) => {
        if (path.endsWith('config.json') && ++configWrites === 3) setDrive(false);
        return provider.writeText(path, body);
      },
    };
    const engine = new FileSyncEngine(stopWhenTurnedOff(counting, 'gdrive'), makeStore());
    const books = Array.from({ length: 40 }, (_, i) => makeBook(i));

    await expect(
      engine.syncLibrary(books, {
        strategy: 'silent',
        syncBooks: false,
        deviceId: 'd1',
        concurrency: 2,
      }),
    ).rejects.toBeInstanceOf(SyncTurnedOffError);
    // The requests already under way finish; nothing new starts.
    expect(writes.filter((p) => p.endsWith('config.json')).length).toBeLessThanOrEqual(4);
    expect(writes.some((p) => p.endsWith('library.json'))).toBe(false);
  });

  test('turned off mid-pass: the lock is let go, no error is shown, and turning it on syncs again', async () => {
    let release = () => {};
    gate.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = runFileLibrarySyncPass(envConfig, translate);
    await vi.waitFor(() => expect(useFileSyncStore.getState().activeKind).toBe('gdrive'));

    // The person clears Google Drive's checkbox, then the stuck write goes through.
    setDrive(false);
    release();
    gate.hold = null;
    await expect(first).resolves.toBeNull();

    const state = useFileSyncStore.getState();
    expect(state.activeKind).toBeNull();
    expect(state.byKind.gdrive?.isSyncing ?? false).toBe(false);
    expect(state.lastErrorByKind.gdrive ?? null).toBeNull();
    expect(writes.some((p) => p.endsWith('library.json'))).toBe(false);

    // Back on: the next pass runs to the end and writes the index.
    setDrive(true);
    const second = await runFileLibrarySyncPass(envConfig, translate);
    expect(second).not.toBeNull();
    expect(writes.some((p) => p.endsWith('library.json'))).toBe(true);
    expect(useFileSyncStore.getState().lastErrorByKind.gdrive ?? null).toBeNull();
  });
});
