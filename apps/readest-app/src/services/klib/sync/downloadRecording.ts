import type { AppService } from '@/types/system';
import type { EnvConfigType } from '@/services/environment';
import { stopWhenTurnedOff } from '@/services/klib/syncStop';
import { settingsKeyForBackend } from '@/services/sync/cloudSyncProvider';
import { createFileSyncProvider } from '@/services/sync/file/providerRegistry';
import { getReadyFileSyncBackends } from '@/services/sync/file/runLibrarySync';
import { useSettingsStore } from '@/store/settingsStore';
import { hasRecordingFiles, listRecordings } from './bookLooks';
import { fetchRecording } from './importedFiles';

/** Whether a recording was paired with the book on another device and isn't on this one. */
export const isRecordingElsewhere = async (
  appService: AppService,
  hash: string,
): Promise<boolean> => {
  const recording = (await listRecordings(appService)).get(hash)?.v;
  return !!recording && !(await hasRecordingFiles(appService, recording));
};

/** Fetches it from the first storage that has it. False when none does. */
export const downloadRecording = async (
  envConfig: EnvConfigType,
  hash: string,
): Promise<boolean> => {
  const { settings } = useSettingsStore.getState();
  const appService = await envConfig.getAppService();
  let failure: unknown;
  for (const kind of getReadyFileSyncBackends(settings)) {
    const provider = await createFileSyncProvider(kind, settings);
    if (!provider) continue;
    const { syncBooks, syncTextSize } = settings[settingsKeyForBackend(kind)] ?? {};
    try {
      const fetched = await fetchRecording(
        {
          provider: stopWhenTurnedOff(provider, kind),
          kind,
          strategy: 'receive',
          fullSync: false,
          sendBookFiles: !!syncBooks,
          sameTextSize: syncTextSize !== false,
          appService,
          envConfig,
        },
        hash,
      );
      if (fetched) return true;
    } catch (error) {
      console.warn('[klib sync] the recording could not be fetched', kind, error);
      failure = error;
    }
  }
  if (failure) throw failure;
  return false;
};
