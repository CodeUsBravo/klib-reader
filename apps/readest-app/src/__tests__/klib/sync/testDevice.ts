import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { EnvConfigType } from '@/services/environment';
import type { SameBooks } from '@/services/klib/sameBook';
import type { SyncStrategy } from '@/services/sync/file/engine';
import type { Book, BookConfig, ViewSettings } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { MemoryStorage } from './memoryStorage';

/**
 * KLib Reader tests: one device, with its own copy of the app's modules (so its
 * own stores), its own files in a temporary folder and its own web storage.
 * Several of them sync through one {@link MemoryStorage}.
 */
type Modules = typeof import('@/services/nodeAppService') &
  typeof import('@/store/settingsStore') &
  typeof import('@/store/vocabularyStore') &
  typeof import('@/store/libraryStore') &
  typeof import('@/store/themeStore') &
  typeof import('@/services/klib/sync/settingsTimes') &
  typeof import('@/services/klib/sync/everything') &
  typeof import('@/services/bookshelves/persistence') &
  typeof import('@/services/bookshelves/state') &
  typeof import('@/services/statistics/statisticsDb') &
  typeof import('@/store/bookDataStore') &
  typeof import('@/store/readerStore') &
  typeof import('@/services/sync/file/appLocalStore') &
  typeof import('@/services/backupService') &
  typeof import('@/store/customDictionaryStore') &
  typeof import('@/store/customTextureStore') &
  typeof import('@/store/customFontStore') &
  typeof import('@/services/klib/sync/importedFiles') &
  typeof import('@/services/sync/file/engine') &
  typeof import('@/services/sync/file/runLibrarySync') &
  typeof import('@/store/fileSyncStore');

const loadModules = async (): Promise<Modules> => {
  vi.resetModules();
  const modules = await Promise.all([
    import('@/services/nodeAppService'),
    import('@/store/settingsStore'),
    import('@/store/vocabularyStore'),
    import('@/store/libraryStore'),
    import('@/store/themeStore'),
    import('@/services/klib/sync/settingsTimes'),
    import('@/services/klib/sync/everything'),
    import('@/services/bookshelves/persistence'),
    import('@/services/bookshelves/state'),
    import('@/services/statistics/statisticsDb'),
    import('@/store/bookDataStore'),
    import('@/store/readerStore'),
    import('@/services/sync/file/appLocalStore'),
    import('@/services/backupService'),
    import('@/store/customDictionaryStore'),
    import('@/store/customTextureStore'),
    import('@/store/customFontStore'),
    import('@/services/klib/sync/importedFiles'),
    import('@/services/sync/file/engine'),
    import('@/services/sync/file/runLibrarySync'),
    import('@/store/fileSyncStore'),
  ]);
  return Object.assign({}, ...modules) as Modules;
};

type AppServiceOfDevice = InstanceType<Modules['NodeAppService']>;

export interface SyncOptions {
  strategy?: SyncStrategy;
  fullSync?: boolean;
  sameTextSize?: boolean;
  sendBookFiles?: boolean;
  sameBooks?: SameBooks;
}

const roots: string[] = [];
export const removeDevices = async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
};

export class TestDevice {
  app!: Modules;
  appService!: AppServiceOfDevice;
  env!: EnvConfigType;
  private stored: [string, string][] = [];

  private constructor(
    readonly root: string,
    readonly phone: boolean,
  ) {}

  static async create({ phone = false } = {}): Promise<TestDevice> {
    const root = await mkdtemp(join(tmpdir(), 'klib-device-'));
    roots.push(root);
    // The database doesn't make its own folder.
    await mkdir(join(root, 'Readest'));
    const device = new TestDevice(root, phone);
    await device.start();
    return device;
  }

  /** Starts the app, or starts it again over the files it left. */
  async start(): Promise<void> {
    await this.use(async () => {
      this.app = await loadModules();
      this.appService = new this.app.NodeAppService(this.root);
      this.appService.isMobile = this.phone;
      await this.appService.init();
      this.env = { getAppService: async () => this.appService };
      const settings = await this.appService.loadSettings();
      this.app.useSettingsStore.getState().setSettings({
        ...settings,
        webdav: { ...settings.webdav, enabled: true },
      });
      await this.app.useVocabularyStore.getState().load(this.appService);
      this.app.useLibraryStore.getState().setLibrary(await this.appService.loadLibraryBooks());
    });
  }

  /** Runs something on this device, with this device's web storage in place. */
  async use<T>(work: () => Promise<T> | T): Promise<T> {
    localStorage.clear();
    for (const [key, value] of this.stored) localStorage.setItem(key, value);
    try {
      return await work();
    } finally {
      if (this.appService) await this.app.flushSettingsTimes(this.appService);
      this.stored = Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]);
      localStorage.clear();
    }
  }

  get settings(): SystemSettings {
    return this.app.useSettingsStore.getState().settings;
  }

  /** The reader changes settings, as the settings screens save them. */
  async change(patch: Partial<SystemSettings>): Promise<void> {
    await this.use(async () => {
      const { setSettings, saveSettings } = this.app.useSettingsStore.getState();
      setSettings({ ...this.settings, ...patch });
      await saveSettings(this.env, this.settings);
    });
  }

  changeView(patch: Partial<ViewSettings>): Promise<void> {
    return this.change({ globalViewSettings: { ...this.settings.globalViewSettings, ...patch } });
  }

  /** Imports a file where it is, as from a watched folder. */
  async importFile(name: string, content: Uint8Array): Promise<Book> {
    const folder = join(this.root, this.phone ? 'sdcard' : 'My Books');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, name), content);
    return this.use(async () => {
      const { library, setLibrary } = this.app.useLibraryStore.getState();
      const books = [...library];
      const book = await this.appService.importBook(join(folder, name), books, { inPlace: true });
      setLibrary(books);
      await this.appService.saveLibraryBooks(books);
      return book!;
    });
  }

  get library(): Book[] {
    return this.app.useLibraryStore.getState().library.filter((book) => !book.deletedAt);
  }

  /** The library sync, then everything else, as one pass of the app runs them. */
  async syncAll(storage: MemoryStorage, options: SyncOptions = {}): Promise<void> {
    const { sameBooks } = await this.use(async () => {
      const store = this.app.createAppLocalStore({
        appService: this.appService,
        settings: this.settings,
        envConfig: this.env,
      });
      return new this.app.FileSyncEngine(storage, store).syncLibrary(
        this.app.useLibraryStore.getState().library,
        {
          strategy: options.strategy ?? 'silent',
          syncBooks: !!options.sendBookFiles,
          fullSync: !!options.fullSync,
          deviceId: this.phone ? 'phone' : 'pc',
        },
      );
    });
    await this.sync(storage, { ...options, sameBooks });
  }

  /** Puts books in the library, as an import does. */
  async addBooks(...books: Book[]): Promise<void> {
    await this.use(async () => {
      for (const book of books) {
        await this.appService.createDir(book.hash, 'Books', true);
        await this.appService.saveBookConfig(book, { updatedAt: 0 });
      }
      const { library, setLibrary } = this.app.useLibraryStore.getState();
      setLibrary([...library, ...books]);
      await this.appService.saveLibraryBooks(this.app.useLibraryStore.getState().library);
    });
  }

  config(book: Book): Promise<BookConfig> {
    return this.use(() => this.appService.loadBookConfig(book, this.settings));
  }

  /** The reader opens a book, changes how it looks and closes it. */
  async changeBook(book: Book, change: (config: BookConfig) => void): Promise<void> {
    const config = await this.config(book);
    change(config);
    config.updatedAt = Date.now();
    await this.use(() => this.appService.saveBookConfig(book, config, this.settings));
  }

  pass(storage: MemoryStorage, options: SyncOptions = {}) {
    return {
      provider: storage,
      kind: 'webdav' as const,
      strategy: 'silent' as const,
      fullSync: false,
      sendBookFiles: false,
      sameTextSize: true,
      appService: this.appService,
      envConfig: this.env,
      ...options,
    };
  }

  async sync(storage: MemoryStorage, options: SyncOptions = {}): Promise<void> {
    await this.use(async () => {
      const failures = await this.app.syncEverything(this.pass(storage, options));
      if (failures.length) throw failures[0];
    });
  }

  storedItem(key: string): string | undefined {
    return this.stored.find(([name]) => name === key)?.[1];
  }
}

export const makeBook = (hash: string, fields: Partial<Book> = {}): Book => ({
  hash,
  format: 'EPUB',
  title: `Title ${hash}`,
  author: 'Author',
  createdAt: 1,
  updatedAt: 1,
  ...fields,
});

/** Syncs the devices in turn until nothing more is written; fails if they never settle. */
export const settle = (storage: MemoryStorage, ...devices: TestDevice[]): Promise<void> =>
  settleWith({}, storage, ...devices);

export const settleWith = async (
  options: SyncOptions,
  storage: MemoryStorage,
  ...devices: TestDevice[]
): Promise<void> => {
  await repeatUntilQuiet(storage, async () => {
    for (const device of devices) await device.sync(storage, options);
  });
};

/** The same with whole passes, the library sync included. */
export const settleAll = (
  storage: MemoryStorage,
  devices: TestDevice[],
  options: SyncOptions = {},
): Promise<void> =>
  repeatUntilQuiet(storage, async () => {
    for (const device of devices) await device.syncAll(storage, options);
  });

const repeatUntilQuiet = async (storage: MemoryStorage, round: () => Promise<void>) => {
  for (let i = 0; i < 6; i++) {
    const before = storage.writes.length;
    await round();
    if (storage.writes.length === before) return;
  }
  throw new Error(`The devices keep writing: ${storage.writes.slice(-6).join(', ')}`);
};
