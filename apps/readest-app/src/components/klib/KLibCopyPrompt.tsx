'use client';

/**
 * KLib Reader: books are read where they are. When an import has files that
 * can only come in as a copy, this window asks first, says why, and shows
 * where the copies go, with a way to choose another folder. Opened from the
 * settings menu it only holds those choices.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { MdFolderOpen } from 'react-icons/md';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useKLibCopyPrompt } from '@/store/klibCopyPromptStore';
import { saveSysSettings } from '@/helpers/settings';
import { isTauriAppPlatform } from '@/services/environment';
import type { KLibCopyReason } from '@/services/klib/importCopies';

interface KLibCopyPromptProps {
  /** Opens the folder picker; resolves with the chosen folder, if any. */
  onPickCopyFolder: () => Promise<string | undefined>;
}

const REASON_ORDER: KLibCopyReason[] = ['web', 'picker', 'converted', 'archive'];

export const KLibCopyPrompt: React.FC<KLibCopyPromptProps> = ({ onPickCopyFolder }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const { counts, answer, settingsOpen, closeSettings } = useKLibCopyPrompt();
  const [dontAsk, setDontAsk] = useState(false);
  const [picking, setPicking] = useState(false);

  const isOpen = !!counts || settingsOpen;
  const canChooseFolder = isTauriAppPlatform();
  const copyFolder = settings.klibCopyFolder || '';

  const reasonText = (reason: KLibCopyReason, count: number) => {
    switch (reason) {
      case 'web':
        return _(
          "{{count}} file(s): the web version can't read books from your folders later, so it keeps its own copy of each one in this browser's storage.",
          { count },
        );
      case 'picker':
        return _(
          "{{count}} file(s) chosen with Android's file picker, which only lends them to KLib. To read books in place, import their folder with + then From Directory.",
          { count },
        );
      case 'converted':
        return _(
          '{{count}} Word or RTF document(s): they are converted to EPUB, and the EPUB is the copy.',
          { count },
        );
      case 'archive':
        return _(
          '{{count}} archive(s) (ZIP, RAR, 7z, CBR, CB7): the books in them are unpacked into copies.',
          { count },
        );
    }
  };

  const chooseFolder = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const folder = await onPickCopyFolder();
      if (folder) await saveSysSettings(envConfig, 'klibCopyFolder', folder);
    } finally {
      setPicking(false);
    }
  };

  const resetToLibraryStorage = () => saveSysSettings(envConfig, 'klibCopyFolder', '');

  const respond = async (response: 'copy' | 'skip' | 'cancel') => {
    if (dontAsk && response === 'copy') {
      await saveSysSettings(envConfig, 'klibAskBeforeCopy', false);
    }
    setDontAsk(false);
    answer(response);
  };

  const close = () => {
    if (counts) void respond('cancel');
    else closeSettings();
  };

  const toggle = (key: 'klibReadInPlace' | 'klibAskBeforeCopy') =>
    saveSysSettings(envConfig, key, settings[key] === false);

  return (
    <Dialog
      id='klib_copy_prompt'
      isOpen={isOpen}
      title={counts ? _('Make copies?') : _('Copies of books')}
      onClose={close}
      boxClassName='sm:w-[500px]! sm:max-w-[90vw]! sm:h-auto! sm:max-h-[85%]!'
      contentClassName='px-4! sm:px-6! pb-4'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 text-sm'>
          {counts ? (
            <>
              <p>
                {_('KLib reads your books where they are. These files can only come in as a copy:')}
              </p>
              <ul className='flex list-disc flex-col gap-1.5 ps-5'>
                {REASON_ORDER.filter((reason) => counts[reason]).map((reason) => (
                  <li key={reason}>{reasonText(reason, counts[reason]!)}</li>
                ))}
              </ul>
            </>
          ) : (
            <div className='flex flex-col gap-2'>
              {canChooseFolder && (
                <label className='flex cursor-pointer items-start gap-2'>
                  <input
                    type='checkbox'
                    className='checkbox checkbox-sm mt-0.5'
                    checked={settings.klibReadInPlace !== false}
                    onChange={() => void toggle('klibReadInPlace')}
                  />
                  <span>
                    <span className='block'>{_('Read books where they are')}</span>
                    <span className='text-base-content/60 block text-xs'>
                      {_('Books you import stay in their folders; KLib makes no copy of them.')}
                    </span>
                  </span>
                </label>
              )}
              <label className='flex cursor-pointer items-start gap-2'>
                <input
                  type='checkbox'
                  className='checkbox checkbox-sm mt-0.5'
                  checked={settings.klibAskBeforeCopy !== false}
                  onChange={() => void toggle('klibAskBeforeCopy')}
                />
                <span>
                  <span className='block'>{_('Ask before making a copy')}</span>
                  <span className='text-base-content/60 block text-xs'>
                    {_(
                      'For Word and RTF documents, archives, files lent by the Android file picker, and everything in the web version.',
                    )}
                  </span>
                </span>
              </label>
            </div>
          )}

          {canChooseFolder && (
            <div className='flex flex-col gap-1.5'>
              <span className='text-base-content/70 text-xs'>{_('Copies are saved in')}</span>
              <button
                type='button'
                onClick={chooseFolder}
                disabled={picking}
                className={clsx(
                  'eink-bordered flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start',
                  'border-base-300 bg-base-200/40 hover:bg-base-200/70',
                  picking && 'opacity-60',
                )}
                title={copyFolder || _("KLib's own library storage")}
              >
                <MdFolderOpen className='text-base-content/70 h-5 w-5 shrink-0' />
                <span className='min-w-0 flex-1 truncate'>
                  {copyFolder || _("KLib's own library storage")}
                </span>
                <span className='text-base-content/60 shrink-0 text-xs'>{_('Change')}</span>
              </button>
              <span className='text-base-content/60 text-xs'>
                {copyFolder
                  ? _(
                      'Copies are ordinary files in this folder, read from there. Removing a book from KLib leaves its file.',
                    )
                  : _(
                      "Inside KLib's data folder, which you can move with Settings, Advanced Settings, Change Data Location.",
                    )}
              </span>
              {copyFolder && (
                <button
                  type='button'
                  className='btn btn-ghost btn-xs self-start'
                  onClick={() => void resetToLibraryStorage()}
                >
                  {_("Use KLib's own library storage")}
                </button>
              )}
            </div>
          )}

          {counts ? (
            <>
              <label className='flex cursor-pointer items-center gap-2'>
                <input
                  type='checkbox'
                  className='checkbox checkbox-sm'
                  checked={dontAsk}
                  onChange={(e) => setDontAsk(e.target.checked)}
                />
                <span>{_('Make copies without asking next time')}</span>
              </label>
              <div className='flex flex-wrap justify-end gap-2'>
                <button
                  type='button'
                  className='btn btn-ghost btn-sm'
                  onClick={() => void respond('skip')}
                >
                  {_('Skip these files')}
                </button>
                <button
                  type='button'
                  className='btn btn-contrast btn-sm'
                  onClick={() => void respond('copy')}
                >
                  {_('Make copies')}
                </button>
              </div>
            </>
          ) : (
            <div className='flex justify-end'>
              <button type='button' className='btn btn-contrast btn-sm' onClick={closeSettings}>
                {_('Done')}
              </button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default KLibCopyPrompt;
