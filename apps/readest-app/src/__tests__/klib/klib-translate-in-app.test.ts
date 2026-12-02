// @vitest-environment node
/** KLib Reader: send the selected text to a translation app (Android). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type OsFlags = { isMacOSApp: boolean; isIOSApp: boolean; isAndroidApp: boolean };

const env = vi.hoisted(() => ({ tauri: true }));
const appService = vi.hoisted(() => ({ value: null as OsFlags | null }));
const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => env.tauri,
  getInitializedAppService: () => appService.value,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main' }),
}));

import { annotationToolButtons } from '@/app/reader/components/annotator/AnnotationTools';
import {
  invokeTranslateInApp,
  isTranslateInAppSupported,
} from '@/services/dictionaries/systemDictionary';
import {
  ALL_ANNOTATION_TOOL_TYPES,
  DEFAULT_ANNOTATION_TOOLBAR_ITEMS,
  getAvailableToolTypes,
  getToolbarToolTypes,
} from '@/utils/annotationToolbar';

const PLUGIN_CMD = 'plugin:native-bridge|show_lookup_popover';

const flags = (os: 'macos' | 'ios' | 'android' | 'web'): OsFlags => ({
  isMacOSApp: os === 'macos',
  isIOSApp: os === 'ios',
  isAndroidApp: os === 'android',
});

beforeEach(() => {
  env.tauri = true;
  appService.value = flags('android');
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ success: true });
});

describe('KLib translate in another app: the handoff', () => {
  it('sends the trimmed text in translate mode on Android', async () => {
    expect(isTranslateInAppSupported()).toBe(true);
    await expect(invokeTranslateInApp('  bonjour  ')).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(PLUGIN_CMD, {
      payload: { word: 'bonjour', mode: 'translate' },
    });
  });

  it('asks which app first when told to choose', async () => {
    await invokeTranslateInApp('bonjour', true);
    expect(invokeMock).toHaveBeenCalledWith(PLUGIN_CMD, {
      payload: { word: 'bonjour', mode: 'translate-choose' },
    });
  });

  it('reports when no translation app is installed', async () => {
    invokeMock.mockResolvedValue({ success: false, unavailable: true });
    await expect(invokeTranslateInApp('bonjour')).resolves.toBe(false);
    invokeMock.mockRejectedValue(new Error('bridge down'));
    await expect(invokeTranslateInApp('bonjour')).resolves.toBe(false);
  });

  it('does nothing off Android or with no text', async () => {
    await expect(invokeTranslateInApp('   ')).resolves.toBe(false);
    for (const os of ['macos', 'ios', 'web'] as const) {
      appService.value = flags(os);
      expect(isTranslateInAppSupported()).toBe(false);
      await expect(invokeTranslateInApp('bonjour')).resolves.toBe(false);
    }
    appService.value = flags('android');
    env.tauri = false;
    await expect(invokeTranslateInApp('bonjour')).resolves.toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('KLib translate in another app: the toolbar button', () => {
  it('is opt-in, and offered only where text can go to another app', () => {
    expect(ALL_ANNOTATION_TOOL_TYPES).toContain('translateapp');
    expect(DEFAULT_ANNOTATION_TOOLBAR_ITEMS).not.toContain('translateapp');
    expect(annotationToolButtons.some((b) => b.type === 'translateapp')).toBe(true);
    expect(getAvailableToolTypes(DEFAULT_ANNOTATION_TOOLBAR_ITEMS, true, true)).toContain(
      'translateapp',
    );
    expect(getAvailableToolTypes(DEFAULT_ANNOTATION_TOOLBAR_ITEMS, true, false)).not.toContain(
      'translateapp',
    );
    expect(getToolbarToolTypes(['copy', 'translateapp'], true, true)).toEqual([
      'copy',
      'translateapp',
    ]);
    expect(getToolbarToolTypes(['copy', 'translateapp'], true, false)).toEqual(['copy']);
  });
});
