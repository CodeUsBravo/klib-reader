import { useEffect, useState } from 'react';
import type { AppService } from '@/types/system';
import { isTauriAppPlatform } from '@/services/environment';
import { ANDROID_DOWNLOADS_FOLDER } from '../utils/klibFolders';

/**
 * KLib Reader: the device's Downloads folder, for the main menu's Downloads.
 * Null where KLib cannot read folders (the web version and iPhone).
 */
export const useKLibDownloadsFolder = (appService: AppService | null | undefined) => {
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const find = async (): Promise<string | null> => {
      if (!appService || !isTauriAppPlatform() || appService.isIOSApp) return null;
      if (!appService.canReadExternalDir) return null;
      if (appService.isAndroidApp) return ANDROID_DOWNLOADS_FOLDER;
      const { downloadDir } = await import('@tauri-apps/api/path');
      return (await downloadDir()) || null;
    };
    find()
      .then((path) => !cancelled && setFolder(path))
      .catch((error) => console.warn('KLib: could not find the Downloads folder', error));
    return () => {
      cancelled = true;
    };
  }, [appService]);
  return folder;
};
