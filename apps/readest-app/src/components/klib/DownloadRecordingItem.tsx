import React, { useEffect, useState } from 'react';
import MenuItem from '@/components/MenuItem';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';

/** Books whose recording is on its way: the menu is closed and opened again meanwhile. */
const underWay = new Set<string>();

interface DownloadRecordingItemProps {
  hash: string;
  onClose: () => void;
}

/** KLib Reader: offers the recording that was paired with the book on another device. */
export const DownloadRecordingItem: React.FC<DownloadRecordingItemProps> = ({ hash, onClose }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const [isOffered, setIsOffered] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    setIsOffered(false);
    if (!appService) return;
    import('@/services/klib/sync/downloadRecording')
      .then(({ isRecordingElsewhere }) => isRecordingElsewhere(appService, hash))
      .then((isElsewhere) => {
        if (isCurrent) setIsOffered(isElsewhere);
      })
      .catch((error) => console.warn('[klib sync] the recordings could not be read', error));
    return () => {
      isCurrent = false;
    };
  }, [appService, hash]);

  const download = async () => {
    onClose();
    const say = (type: 'info' | 'error', message: string) =>
      eventDispatcher.dispatch('toast', { type, message });
    underWay.add(hash);
    void say('info', _('Downloading the audiobook. You can go on reading.'));
    try {
      const { downloadRecording } = await import('@/services/klib/sync/downloadRecording');
      if (await downloadRecording(envConfig, hash)) {
        void say('info', _('The audiobook is on this device.'));
      } else {
        void say(
          'error',
          _(
            'The audiobook is not in your storage yet. On the device that has it, turn on Upload Book Files and sync.',
          ),
        );
      }
    } catch {
      void say('error', _('The audiobook could not be downloaded.'));
    } finally {
      underWay.delete(hash);
    }
  };

  if (!isOffered) return null;
  return (
    <MenuItem
      label={underWay.has(hash) ? _('Downloading Audiobook…') : _('Download Audiobook')}
      disabled={underWay.has(hash)}
      onClick={download}
    />
  );
};
