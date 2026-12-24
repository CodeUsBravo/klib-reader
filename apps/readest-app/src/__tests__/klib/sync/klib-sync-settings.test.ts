import { readdir, rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_DICTIONARY_SETTINGS } from '@/services/dictionaries/defaults';
import type { SystemSettings } from '@/types/settings';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, settle, TestDevice } from './testDevice';

describe('settings between two devices', () => {
  let storage: MemoryStorage;
  let phone: TestDevice;
  let pc: TestDevice;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:00:00Z') });
    storage = new MemoryStorage();
    phone = await TestDevice.create({ phone: true });
    pc = await TestDevice.create();
  });

  afterEach(async () => {
    vi.useRealTimers();
    localStorage.clear();
    await removeDevices();
  });

  const later = (minutes = 1) => vi.setSystemTime(Date.now() + minutes * 60_000);

  test('changes of different settings on both devices all arrive', async () => {
    await settle(storage, phone, pc);
    later();
    await phone.changeView({ lineHeight: 1.9 });
    later();
    await pc.changeView({ defaultFont: 'Sans-serif' });
    await settle(storage, phone, pc);
    for (const { settings } of [phone, pc]) {
      expect(settings.globalViewSettings.lineHeight).toBe(1.9);
      expect(settings.globalViewSettings.defaultFont).toBe('Sans-serif');
    }
  });

  test('the later change of one setting wins, whichever device syncs last', async () => {
    await pc.changeView({ lineHeight: 1.3 });
    later();
    await phone.changeView({ lineHeight: 2.1 });
    await phone.sync(storage);
    await pc.sync(storage);
    await phone.sync(storage);
    expect(pc.settings.globalViewSettings.lineHeight).toBe(2.1);
    expect(phone.settings.globalViewSettings.lineHeight).toBe(2.1);
  });

  test('a device nobody changed takes the settings and never resets them', async () => {
    await phone.changeView({ lineHeight: 1.7, uiLanguage: 'pt' });
    await phone.change({ libraryViewMode: 'grid' });
    // The untouched PC syncs first.
    await settle(storage, pc, phone);
    expect(phone.settings.globalViewSettings.lineHeight).toBe(1.7);
    expect(pc.settings.globalViewSettings.lineHeight).toBe(1.7);
    expect(pc.settings.globalViewSettings.uiLanguage).toBe('pt');
    expect(pc.settings.libraryViewMode).toBe('grid');
  });

  test('a new device has nothing to send, also once the app filled in its dictionaries', async () => {
    const sent = () =>
      storage.text().includes('settings.json')
        ? Object.keys(storage.json<{ values: object }>('settings.json').values)
        : [];
    await pc.sync(storage);
    expect(sent()).toEqual([]);
    // What loading the dictionaries makes of the order a new device starts with.
    const { providerOrder } = pc.settings.dictionarySettings;
    const missing = DEFAULT_DICTIONARY_SETTINGS.providerOrder.filter(
      (id) => !providerOrder.includes(id),
    );
    expect(missing).not.toEqual([]);
    const dictionarySettings = {
      ...DEFAULT_DICTIONARY_SETTINGS,
      providerOrder: [...providerOrder, ...missing],
    };
    await pc.change({ dictionarySettings });
    await pc.sync(storage);
    expect(sent()).toEqual([]);
  });

  test('settings changed before the update sync, and give way to dated ones', async () => {
    // Settings an older KLib left, with no record of when they were changed.
    const older = await TestDevice.create();
    await older.changeView({ lineHeight: 1.4, wordSpacing: 3 });
    await rm(`${older.root}/klib-setting-times.json`);
    await older.start();
    later();
    await phone.changeView({ lineHeight: 2 });
    await settle(storage, older, phone);
    expect(older.settings.globalViewSettings).toMatchObject({ lineHeight: 2, wordSpacing: 3 });
    expect(phone.settings.globalViewSettings).toMatchObject({ lineHeight: 2, wordSpacing: 3 });
  });

  test('a change made while the app was closed to sync is dated when it was made', async () => {
    await settle(storage, phone, pc);
    later();
    await phone.changeView({ lineHeight: 1.2 });
    await phone.start();
    later();
    await pc.changeView({ lineHeight: 1.8 });
    later();
    await settle(storage, phone, pc);
    expect(phone.settings.globalViewSettings.lineHeight).toBe(1.8);
  });

  test('a lost settings file takes the settings back instead of resetting the others', async () => {
    await phone.changeView({ lineHeight: 1.7 });
    await settle(storage, phone, pc);
    later();
    for (const name of await readdir(pc.root)) {
      if (name.startsWith('settings.json')) await rm(`${pc.root}/${name}`);
    }
    await pc.start();
    expect(pc.settings.globalViewSettings.lineHeight).not.toBe(1.7);
    await settle(storage, pc, phone);
    expect(phone.settings.globalViewSettings.lineHeight).toBe(1.7);
    expect(pc.settings.globalViewSettings.lineHeight).toBe(1.7);
  });

  test('themes, highlight colors and text replacement rules merge entry by entry', async () => {
    const theme = (name: string) =>
      ({ name, label: name, colors: { light: {}, dark: {} } }) as unknown as NonNullable<
        SystemSettings['globalReadSettings']['customThemes']
      >[number];
    const read = (device: TestDevice) => device.settings.globalReadSettings;
    await settle(storage, phone, pc);
    later();
    await phone.change({
      globalReadSettings: {
        ...read(phone),
        customThemes: [theme('Sea')],
        userHighlightColors: [{ hex: '#112233', label: 'Quotes' }],
      },
    });
    later();
    await pc.change({
      globalReadSettings: { ...read(pc), customThemes: [theme('Forest.v2')] },
    });
    await settle(storage, phone, pc);
    for (const device of [phone, pc]) {
      expect(
        read(device)
          .customThemes.map((t) => t.name)
          .sort(),
      ).toEqual(['Forest.v2', 'Sea']);
      expect(read(device).userHighlightColors).toEqual([{ hex: '#112233', label: 'Quotes' }]);
    }
    expect(read(phone).customThemes).toEqual(read(pc).customThemes);

    // Deleting one on the PC deletes it on the phone, and only that one.
    later();
    await pc.change({
      globalReadSettings: {
        ...read(pc),
        customThemes: read(pc).customThemes.filter((t) => t.name !== 'Sea'),
      },
    });
    await settle(storage, phone, pc);
    expect(read(phone).customThemes.map((t) => t.name)).toEqual(['Forest.v2']);
  });

  test('the theme, voices and keyboard shortcuts sync too', async () => {
    await settle(storage, phone, pc);
    later();
    await phone.use(() => {
      phone.app.useThemeStore.getState().setScopedThemeMode('reader', 'dark');
      phone.app.useThemeStore.getState().setScopedThemeColor('reader', 'sepia');
      localStorage.setItem('ttsPreferredVoices', JSON.stringify({ 'edge-tts-en': 'Ava' }));
    });
    await pc.use(() => {
      localStorage.setItem('customShortcuts', JSON.stringify({ onOpenSearch: ['ctrl+k'] }));
      localStorage.setItem('ttsPreferredVoices', JSON.stringify({ 'edge-tts-pt': 'Raquel' }));
    });
    await settle(storage, phone, pc);
    expect(pc.app.useThemeStore.getState()).toMatchObject({
      readerThemeMode: 'dark',
      readerThemeColor: 'sepia',
    });
    for (const device of [phone, pc]) {
      expect(device.storedItem('themeMode')).toBe('dark');
      expect(JSON.parse(device.storedItem('customShortcuts')!)).toEqual({
        onOpenSearch: ['ctrl+k'],
      });
      expect(JSON.parse(device.storedItem('ttsPreferredVoices')!)).toEqual({
        'edge-tts-en': 'Ava',
        'edge-tts-pt': 'Raquel',
      });
    }
  });

  test('a theme that follows the light in the room stays off a device without the sensor', async () => {
    await phone.use(() => localStorage.setItem('themeMode', 'ambient'));
    await settle(storage, phone, pc);
    expect(pc.app.useThemeStore.getState().readerThemeMode).toBe('auto');
    later();
    await settle(storage, pc, phone);
    expect(phone.storedItem('themeMode')).toBe('ambient');
  });

  test('font size and margins can stay separate on each device', async () => {
    await phone.changeView({ defaultFontSize: 22, marginTopPx: 10, lineHeight: 1.9 });
    await pc.changeView({ defaultFontSize: 17 });
    await phone.sync(storage, { sameTextSize: false });
    await pc.sync(storage, { sameTextSize: false });
    expect(pc.settings.globalViewSettings).toMatchObject({ defaultFontSize: 17, lineHeight: 1.9 });
    expect(pc.settings.globalViewSettings.marginTopPx).not.toBe(10);
    expect(storage.text()).not.toContain('defaultFontSize');

    // Turned on again, the later choice goes to both.
    later();
    await pc.changeView({ defaultFontSize: 18 });
    await settle(storage, phone, pc);
    expect(phone.settings.globalViewSettings).toMatchObject({
      defaultFontSize: 18,
      marginTopPx: 10,
    });
    expect(pc.settings.globalViewSettings).toMatchObject({ defaultFontSize: 18, marginTopPx: 10 });
  });

  test('the window layout stays with its kind of device', async () => {
    const laptop = await TestDevice.create();
    await pc.change({
      globalReadSettings: { ...pc.settings.globalReadSettings, sideBarWidth: '31%' },
    });
    await settle(storage, pc, phone, laptop);
    expect(laptop.settings.globalReadSettings.sideBarWidth).toBe('31%');
    expect(phone.settings.globalReadSettings.sideBarWidth).not.toBe('31%');
  });

  test('only sends, or only receives, when set to', async () => {
    await phone.changeView({ lineHeight: 1.9 });
    await phone.sync(storage, { strategy: 'receive' });
    expect(storage.writes).toEqual([]);
    await phone.sync(storage, { strategy: 'send' });
    later();
    await pc.changeView({ wordSpacing: 4 });
    await pc.sync(storage, { strategy: 'send' });
    expect(pc.settings.globalViewSettings.lineHeight).not.toBe(1.9);
    await phone.sync(storage, { strategy: 'send' });
    expect(phone.settings.globalViewSettings.wordSpacing).not.toBe(4);
    await phone.sync(storage, { strategy: 'receive' });
    expect(phone.settings.globalViewSettings.wordSpacing).toBe(4);
  });

  test('nothing is read or written again when nothing changed', async () => {
    await phone.changeView({ lineHeight: 1.9 });
    await settle(storage, phone, pc);
    storage.reads = [];
    storage.writes = [];
    await phone.sync(storage);
    await pc.sync(storage);
    expect(storage.reads).toEqual([]);
    expect(storage.writes).toEqual([]);
  });

  test('a write lost to another device writing at the same time is made again', async () => {
    await settle(storage, phone, pc);
    later();
    await phone.changeView({ lineHeight: 1.9 });
    await phone.sync(storage);
    const path = '/Readest/settings.json';
    // The PC had read the document before the phone wrote it, and writes over it.
    await storage.writeText(
      path,
      JSON.stringify({
        schemaVersion: 1,
        values: { 'globalViewSettings.wordSpacing': { t: Date.now(), v: 7 } },
      }),
    );
    await settle(storage, phone, pc);
    expect(pc.settings.globalViewSettings).toMatchObject({ lineHeight: 1.9, wordSpacing: 7 });
    expect(phone.settings.globalViewSettings).toMatchObject({ lineHeight: 1.9, wordSpacing: 7 });
  });

  test('a document from a newer KLib is left alone', async () => {
    const newer = JSON.stringify({ schemaVersion: 2, values: {} });
    await storage.writeText('/Readest/settings.json', newer);
    await phone.changeView({ lineHeight: 1.9 });
    await expect(phone.sync(storage)).rejects.toThrow('newer version');
    expect(storage.files.get('/Readest/settings.json')!.data).toBe(newer);
  });
});
