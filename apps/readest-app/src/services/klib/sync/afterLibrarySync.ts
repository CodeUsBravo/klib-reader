import type { EnvConfigType } from '@/services/environment';
import type { SyncLibraryResult, SyncStrategy } from '@/services/sync/file/engine';
import {
  createFileSyncProvider,
  type FileSyncBackendKind,
} from '@/services/sync/file/providerRegistry';
import { stopWhenTurnedOff, stoppedByTurningOff } from '@/services/klib/syncStop';
import { settingsKeyForBackend } from '@/services/sync/cloudSyncProvider';
import { useSettingsStore } from '@/store/settingsStore';

/**
 * KLib Reader: syncs all that isn't a book (everything.ts) with a storage whose
 * library sync just ended with `result`, as the reader set that storage up.
 * What fails is noted in the result. Throws only when the sync was turned off.
 */
export const syncTheRest = async (
  envConfig: EnvConfigType,
  kind: FileSyncBackendKind,
  result: SyncLibraryResult,
  options: { strategy: SyncStrategy; fullSync: boolean },
): Promise<void> => {
  const { settings } = useSettingsStore.getState();
  const { syncBooks, syncTextSize } = settings[settingsKeyForBackend(kind)] ?? {};
  try {
    const provider = await createFileSyncProvider(kind, settings);
    if (!provider) return;
    // Loaded on use: it reaches into every part of the app.
    const { syncEverything } = await import('./everything');
    const failures = await syncEverything({
      ...options,
      provider: stopWhenTurnedOff(provider, kind),
      kind,
      sameBooks: result.sameBooks,
      sendBookFiles: !!syncBooks,
      sameTextSize: syncTextSize !== false,
      appService: await envConfig.getAppService(),
      envConfig,
    });
    result.restFailures = failures.map((error) => error.message);
  } catch (error) {
    if (stoppedByTurningOff(kind, error)) throw error;
    console.warn('[klib sync] settings, words and the rest did not sync', kind, error);
    result.restFailures = [error instanceof Error ? error.message : String(error)];
  }
};
