import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SyncLibraryResult } from '@/services/sync/file/engine';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, TestDevice } from './testDevice';

const cloud = vi.hoisted(() => ({ storage: null as unknown }));
vi.mock('@/services/sync/file/providerRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/file/providerRegistry')>()),
  createFileSyncProvider: async () => cloud.storage,
}));

/** The app's own sync pass, as it runs by itself and from the menu. */
describe('a sync pass of the app', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 10) });
    cloud.storage = storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.doUnmock('@/services/klib/sync/everything');
    localStorage.clear();
    await removeDevices();
  });

  const later = () => vi.setSystemTime(Date.now() + 60_000);

  const runPass = (device: TestDevice): Promise<SyncLibraryResult | null> => {
    later();
    // Loaded when it is used, which here would load it for the last device made.
    const { syncEverything } = device.app;
    vi.doMock('@/services/klib/sync/everything', () => ({ syncEverything }));
    return device.use(() =>
      device.app.runFileLibrarySyncPass(device.env, ((key: string) => key) as never),
    );
  };
  const lastError = (device: TestDevice) =>
    device.app.useFileSyncStore.getState().lastErrorByKind.webdav;

  test('brings settings and words along with the books', async () => {
    later();
    await phone.changeView({ lineHeight: 2.2, defaultFontSize: 24 });
    await phone.use(() => {
      phone.app.useVocabularyStore.getState().recordLookup({ word: 'quaint', lang: 'en' });
    });
    expect((await runPass(phone))?.restFailures).toEqual([]);
    await runPass(pc);
    expect(pc.settings.globalViewSettings).toMatchObject({ lineHeight: 2.2, defaultFontSize: 24 });
    expect(Object.keys(pc.app.useVocabularyStore.getState().entries)).toEqual(['en:quaint']);
    expect(lastError(phone)).toBeNull();
    expect(lastError(pc)).toBeNull();
    expect(pc.settings.webdav.lastSyncedAt).toBe(Date.now());
  });

  test('leaves font size and margins with a device that keeps its own', async () => {
    const { webdav } = pc.settings;
    await pc.change({ webdav: { ...webdav, syncTextSize: false } });
    later();
    await phone.changeView({ lineHeight: 2.2, defaultFontSize: 24, marginTopPx: 99 });
    await runPass(phone);
    await runPass(pc);
    const { lineHeight, defaultFontSize, marginTopPx } = pc.settings.globalViewSettings;
    expect(lineHeight).toBe(2.2);
    expect(defaultFontSize).not.toBe(24);
    expect(marginTopPx).not.toBe(99);
    // Nor does its own size go to the others.
    later();
    await pc.changeView({ defaultFontSize: 13 });
    await runPass(pc);
    await runPass(phone);
    expect(phone.settings.globalViewSettings.defaultFontSize).toBe(24);
    // That switch is the device's own as well.
    expect(phone.settings.webdav.syncTextSize).not.toBe(false);
  });

  test('says so when something did not sync, and tries again', async () => {
    later();
    await phone.changeView({ lineHeight: 2.2 });
    const write = storage.writeText.bind(storage);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.writeText = async (path, body) => {
      if (path.endsWith('/settings.json')) throw new Error('the storage is full');
      return write(path, body);
    };
    const result = await runPass(phone);
    expect(result?.restFailures).toEqual(['the storage is full']);
    expect(lastError(phone)).toContain('the storage is full');
    expect(phone.settings.webdav.lastSyncedAt).toBeFalsy();

    storage.writeText = write;
    await runPass(phone);
    expect(lastError(phone)).toBeNull();
    await runPass(pc);
    expect(pc.settings.globalViewSettings.lineHeight).toBe(2.2);
  });
});
