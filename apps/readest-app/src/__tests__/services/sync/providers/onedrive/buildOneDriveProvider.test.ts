// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: vi.fn(),
  isWebAppPlatform: vi.fn(),
}));
vi.mock('@/utils/bridge', () => ({
  isSyncKeychainAvailable: vi.fn(),
  getSecureItem: vi.fn(),
  setSecureItem: vi.fn(),
  clearSecureItem: vi.fn(),
}));

import { isTauriAppPlatform, isWebAppPlatform } from '@/services/environment';
import { isSyncKeychainAvailable } from '@/utils/bridge';
import {
  buildOneDriveProvider,
  getMicrosoftClientId,
} from '@/services/sync/providers/onedrive/buildOneDriveProvider';

const CLIENT_ID = 'ms-client-id';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('buildOneDriveProvider', () => {
  // KLib Reader bakes in no Microsoft client (Readest's would show Readest's name
  // on the sign-in page), so OneDrive stays off until a build sets one.
  test('has no client id and builds nothing when the env override is unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', '');
    expect(getMicrosoftClientId()).toBeUndefined();
    vi.mocked(isWebAppPlatform).mockReturnValue(false);
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(isSyncKeychainAvailable).mockResolvedValue({ available: true });
    expect(await buildOneDriveProvider()).toBeNull();
  });

  test('the env override wins over the baked default', () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', CLIENT_ID);
    expect(getMicrosoftClientId()).toBe(CLIENT_ID);
  });

  test('web: builds a provider when a client id is configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', CLIENT_ID);
    vi.mocked(isWebAppPlatform).mockReturnValue(true);
    const provider = await buildOneDriveProvider();
    expect(provider).not.toBeNull();
    expect(provider?.rootPath).toBe('/');
    // The web path never touches the keychain.
    expect(isSyncKeychainAvailable).not.toHaveBeenCalled();
  });

  test('web: builds nothing when no client id is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', '');
    vi.mocked(isWebAppPlatform).mockReturnValue(true);
    expect(await buildOneDriveProvider()).toBeNull();
  });

  test('returns null off-Tauri (no secure token storage for the refresh token)', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', CLIENT_ID);
    vi.mocked(isWebAppPlatform).mockReturnValue(false);
    vi.mocked(isTauriAppPlatform).mockReturnValue(false);
    expect(await buildOneDriveProvider()).toBeNull();
    expect(isSyncKeychainAvailable).not.toHaveBeenCalled();
  });

  test('returns null when the keychain is unavailable', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', CLIENT_ID);
    vi.mocked(isWebAppPlatform).mockReturnValue(false);
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(isSyncKeychainAvailable).mockResolvedValue({ available: false });
    expect(await buildOneDriveProvider()).toBeNull();
  });

  test('builds a provider when client id + keychain are available', async () => {
    vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', CLIENT_ID);
    vi.mocked(isWebAppPlatform).mockReturnValue(false);
    vi.mocked(isTauriAppPlatform).mockReturnValue(true);
    vi.mocked(isSyncKeychainAvailable).mockResolvedValue({ available: true });
    const provider = await buildOneDriveProvider();
    expect(provider).not.toBeNull();
    expect(provider?.rootPath).toBe('/');
  });
});
