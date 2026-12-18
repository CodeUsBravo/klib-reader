// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAbsOfflineAllowed,
  isAnkiAllowed,
  isCloudSyncAllowed,
  isCustomTranslatorAllowed,
  isCustomTTSAllowed,
  isNearbyPairingAllowed,
  isTTSCacheAllowed,
} from '@/utils/access';
import { KLIB_ACCOUNTS_ENABLED, KLIB_ALL_FEATURES_FREE, KLIB_READEST_VOICE_ENABLED } from '@/klib';
import { azureProvider } from '@/services/translators/providers/azure';
import { yandexProvider } from '@/services/translators/providers/yandex';
import { getTranslatorDisplayLabel, isTranslatorAvailable } from '@/services/translators/providers';
import { ReadestVoiceProvider } from '@/services/tts/providers/readest';

const _ = (key: string) => key;

describe('KLib Reader has no premium locks', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps the switches that make every feature free', () => {
    expect(KLIB_ALL_FEATURES_FREE).toBe(true);
    expect(KLIB_ACCOUNTS_ENABLED).toBe(false);
    expect(KLIB_READEST_VOICE_ENABLED).toBe(false);
  });

  it('opens every premium feature to a reader with no account', () => {
    for (const allowed of [
      isCloudSyncAllowed,
      isTTSCacheAllowed,
      isAbsOfflineAllowed,
      isAnkiAllowed,
      isNearbyPairingAllowed,
    ]) {
      expect(allowed('free', false)).toBe(true);
    }
    expect(isCustomTranslatorAllowed(null)).toBe(true);
    expect(isCustomTTSAllowed(undefined)).toBe(true);
  });

  it('offers Azure and Yandex on the web without "Login Required"', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'web');
    for (const translator of [azureProvider, yandexProvider]) {
      expect(translator.authRequired).toBe(false);
      expect(isTranslatorAvailable(translator, false, true)).toBe(true);
      expect(getTranslatorDisplayLabel(translator, false, true, _)).toBe(translator.label);
    }
  });

  it('calls the web translation proxy without an account', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'web');
    const fetchMock = vi.fn(async () => new Response('not json', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    window.fetch = fetchMock as unknown as typeof window.fetch;
    // The proxy fails here, but the request must go out, with no Authorization header.
    await expect(azureProvider.translate(['Hello'], 'en', 'pt', null)).rejects.toThrow(
      /status 500/,
    );
    expect(fetchMock).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/azure-translate');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
  });

  it('lists no Readest Voice voices, so no locked Plus or Pro voices', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ReadestVoiceProvider();
    await expect(provider.getAllVoices()).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
