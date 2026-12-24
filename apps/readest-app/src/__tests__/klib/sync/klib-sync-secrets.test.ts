import { afterEach, describe, expect, test } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import { MemoryStorage } from './memoryStorage';
import { removeDevices, settle, TestDevice } from './testDevice';

const SECRET = 'S3CRET';
/** Every password, key and sign-in KLib keeps, each holding {@link SECRET}. */
const secrets = (settings: SystemSettings) =>
  ({
    pinCodeEnabled: true,
    pinCodeHash: `${SECRET}-pin-hash`,
    pinCodeSalt: `${SECRET}-pin-salt`,
    biometricUnlockEnabled: true,
    webdav: { ...settings.webdav, username: `${SECRET}-user`, password: `${SECRET}-webdav` },
    s3: { ...settings.s3, accessKeyId: `${SECRET}-s3`, secretAccessKey: `${SECRET}-s3-key` },
    googleDrive: { ...settings.googleDrive, accountLabel: `${SECRET}@example.com` },
    kosync: {
      ...settings.kosync,
      username: `${SECRET}-ko`,
      userkey: `${SECRET}-ko-key`,
      password: `${SECRET}-ko-password`,
      serverUrl: `https://${SECRET}.example`,
    },
    readwise: { ...settings.readwise, enabled: true, accessToken: `${SECRET}-readwise` },
    hardcover: { ...settings.hardcover, enabled: true, accessToken: `${SECRET}-hardcover` },
    notion: { ...settings.notion, accessToken: `${SECRET}-notion` },
    aiSettings: {
      ...settings.aiSettings,
      openrouterApiKey: `${SECRET}-openrouter`,
      aiGatewayApiKey: `${SECRET}-gateway`,
    },
    opdsCatalogs: [
      {
        id: 'catalog',
        contentId: 'catalog-1',
        name: 'My catalog',
        url: `https://${SECRET}-user:${SECRET}-pass@books.example/opds`,
        username: `${SECRET}-opds`,
        password: `${SECRET}-opds-password`,
        customHeaders: { Authorization: `${SECRET}-header` },
      },
    ],
    customTranslators: [
      {
        id: 't1',
        name: 'Mine',
        baseUrl: 'https://ai.example/v1',
        model: 'm',
        apiKey: `${SECRET}-t`,
      },
    ],
    customTTSServices: [
      {
        id: 's1',
        name: 'Voices',
        baseUrl: 'https://tts.example',
        model: 'm',
        apiKey: `${SECRET}-v`,
      },
    ],
  }) as unknown as Partial<SystemSettings>;

describe('passwords never sync', () => {
  afterEach(async () => {
    localStorage.clear();
    await removeDevices();
  });

  test('no password, key, PIN or sign-in reaches the storage or this device’s records', async () => {
    const storage = new MemoryStorage();
    const phone = await TestDevice.create({ phone: true });
    const pc = await TestDevice.create();
    await phone.change(secrets(phone.settings));
    await settle(storage, phone, pc);

    expect(storage.text()).not.toContain(SECRET);
    // Nor what tells one device from another.
    expect(storage.text()).not.toMatch(/device_?(id|name)/i);
    // What they belong to is there, without them.
    const { settings } = pc;
    expect(settings.opdsCatalogs).toMatchObject([
      { name: 'My catalog', url: 'https://books.example/opds' },
    ]);
    expect(settings.customTranslators).toMatchObject([{ name: 'Mine', model: 'm' }]);
    expect(settings.customTTSServices).toMatchObject([{ name: 'Voices' }]);
    expect(JSON.stringify(settings)).not.toContain(SECRET);
    expect(settings.pinCodeEnabled).toBe(false);
    expect(settings.readwise.enabled).toBe(false);
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(`${phone.root}/klib-setting-times.json`, 'utf-8')).not.toContain(SECRET);
  });

  test('a device keeps its own passwords when the rest of an entry changes', async () => {
    const storage = new MemoryStorage();
    const phone = await TestDevice.create({ phone: true });
    const pc = await TestDevice.create();
    await phone.change(secrets(phone.settings));
    await settle(storage, phone, pc);
    await pc.change({
      opdsCatalogs: pc.settings.opdsCatalogs.map((c) => ({ ...c, name: 'Renamed' })),
      customTranslators: pc.settings.customTranslators!.map((t) => ({
        ...t,
        // Another server: the key typed for the old one must not go to it.
        baseUrl: 'https://other.example/v1',
      })),
    });
    await settle(storage, phone, pc);
    expect(phone.settings.opdsCatalogs).toMatchObject([
      {
        name: 'Renamed',
        username: `${SECRET}-opds`,
        password: `${SECRET}-opds-password`,
        url: `https://${SECRET}-user:${SECRET}-pass@books.example/opds`,
      },
    ]);
    expect(phone.settings.customTranslators![0]).toMatchObject({
      baseUrl: 'https://other.example/v1',
    });
    expect(JSON.stringify(phone.settings.customTranslators)).not.toContain(SECRET);
    expect(phone.settings.webdav.password).toBe(`${SECRET}-webdav`);
    expect(phone.settings.pinCodeHash).toBe(`${SECRET}-pin-hash`);
  });
});
