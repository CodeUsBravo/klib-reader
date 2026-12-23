// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Readest's accounts and paid plans, which KLib Reader turns off (src/klib.ts).
vi.mock('@/klib', async (orig) => ({
  ...(await orig<typeof import('@/klib')>()),
  KLIB_ACCOUNTS_ENABLED: true,
  KLIB_ALL_FEATURES_FREE: false,
}));

/**
 * #7755: opening a Premium cloud-sync row while signed out went to /user,
 * which showed "Loading profile..." for a second before bouncing to /auth.
 * A signed-out reader now goes straight to sign-in; a signed-in free one
 * still gets the plans page.
 */

const push = vi.fn();
const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isDesktopApp: true, isMacOSApp: true } }),
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, o?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(o?.[k] ?? '')),
}));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'free', customizationPurchased: false }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: {},
    requestedSubPage: null,
    setRequestedSubPage: vi.fn(),
  }),
}));
vi.mock('@/services/sync/dataFlow/connectors', () => ({ getFlowConnectors: () => [] }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));
// KLib Reader shows iCloud only where this copy of the app may use it.
const icloud = vi.hoisted(() => ({ available: true }));
vi.mock('@/services/sync/providers/icloud/buildICloudProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/sync/providers/icloud/buildICloudProvider')
  >()),
  isICloudSupportedPlatform: () => true,
}));
vi.mock('@/utils/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/bridge')>()),
  getICloudContainerStatus: async () => ({
    available: icloud.available,
    documentsPath: icloud.available ? '/icloud/Documents' : undefined,
  }),
}));

import IntegrationsPanel from '@/components/settings/IntegrationsPanel';

const premiumRows = ['Google Drive', 'WebDAV', 'S3 Storage', 'OneDrive', 'iCloud'];

// KLib Reader shows OneDrive only once it has a Microsoft app of its own.
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', 'test-microsoft-id');
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  push.mockClear();
  auth.user = null;
  icloud.available = true;
});

describe('IntegrationsPanel premium cloud-sync rows', () => {
  it.each(premiumRows)('opens sign-in directly for %s when signed out', async (title) => {
    render(<IntegrationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: title }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]![0]).toMatch(/^\/auth\?redirect=/);
  });

  it.each(premiumRows)('opens the plans page for %s on a free plan', async (title) => {
    auth.user = { id: 'u1' };
    render(<IntegrationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: title }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]![0]).toMatch(/^\/user\?redirect=/);
  });

  it('leaves iCloud out of a copy signed with a free Apple ID', async () => {
    icloud.available = false;
    render(<IntegrationsPanel />);
    await screen.findByRole('button', { name: 'Google Drive' });
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'iCloud' })).toBeNull();
  });
});
