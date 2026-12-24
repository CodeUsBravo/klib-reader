import { useEffect, useState } from 'react';
import type { AppService } from '@/types/system';
import { isTauriAppPlatform } from '@/services/environment';
import { ANDROID_DOWNLOADS_FOLDER } from '../utils/klibFolders';

/**
 * KLib Reader: the device's Downloads folder, for the main menu's Downloads.
 * On iPhone, where apps cannot read a shared Downloads folder, it is KLib's own
 * folder in Files, which a PC can fill with the cable. Null in the web version,
 * which cannot read folders.
 */
export const useKLibDownloadsFolder = (appService: AppService | null | undefined) => {
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const find = async (): Promise<string | null> => {
      if (!appService || !isTauriAppPlatform()) return null;
      if (!appService.canReadExternalDir) return null;
      if (appService.isAndroidApp) return ANDROID_DOWNLOADS_FOLDER;
      const { documentDir, downloadDir } = await import('@tauri-apps/api/path');
      if (appService.isIOSApp) return documentDir();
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
