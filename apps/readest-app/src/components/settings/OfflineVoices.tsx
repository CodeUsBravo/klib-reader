import React, { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { getVoiceLanguageName } from '@/components/tts/VoiceList';
import { LOCAL_VOICE_MODELS, type LocalVoiceModel } from '@/services/tts/local/catalog';
import { getLocalVoiceStore, type InstallProgress } from '@/services/tts/local/voiceStore';
import { BoxedList, SettingsRow, Tips } from './primitives';
import SubPageHeader from './SubPageHeader';

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

// KLib Reader: download and remove the offline voices. A downloaded voice
// appears in the voice list for books in its language and reads with no
// internet.
const OfflineVoices: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const store = appService ? getLocalVoiceStore(appService) : null;
  const [installed, setInstalled] = useState<string[]>([]);
  const [busy, setBusy] = useState<Record<string, InstallProgress | 'removing'>>({});
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!store) return;
    const refresh = async () => {
      setInstalled((await store.installedModels()).map((model) => model.id));
      const next: Record<string, number> = {};
      for (const model of LOCAL_VOICE_MODELS) next[model.id] = await store.downloadBytes(model);
      setSizes(next);
    };
    void refresh();
    return store.subscribe(() => void refresh());
  }, [store]);

  const setModelBusy = (id: string, value: InstallProgress | 'removing' | null) =>
    setBusy((current) => {
      const { [id]: _done, ...rest } = current;
      return value ? { ...rest, [id]: value } : rest;
    });

  const handleDownload = async (model: LocalVoiceModel) => {
    if (!store) return;
    setError(null);
    setModelBusy(model.id, { stage: 'voice', loaded: 0, total: model.archiveBytes });
    try {
      await store.install(model, (progress) => setModelBusy(model.id, progress));
    } catch (e) {
      console.error('[KLib voices] download failed', e);
      setError(
        _('Could not download {{name}}. Check the internet connection and try again.', {
          name: model.label,
        }),
      );
    } finally {
      setModelBusy(model.id, null);
    }
  };

  const handleRemove = async (model: LocalVoiceModel) => {
    if (!store) return;
    setModelBusy(model.id, 'removing');
    try {
      await store.remove(model);
    } finally {
      setModelBusy(model.id, null);
    }
  };

  const statusOf = (model: LocalVoiceModel): string => {
    const state = busy[model.id];
    if (state === 'removing') return _('Removing…');
    if (state) {
      if (state.stage === 'unpack') return _('Unpacking…');
      const percent = state.total ? Math.round((state.loaded / state.total) * 100) : 0;
      return state.stage === 'engine'
        ? _('Downloading the voice engine… {{percent}}%', { percent })
        : _('Downloading… {{percent}}%', { percent });
    }
    const speed = model.live ? _('Reads as you listen') : _('Best for preparing chapters ahead');
    if (installed.includes(model.id)) return `${_('Downloaded')} · ${speed}`;
    return `${megabytes(sizes[model.id] ?? model.archiveBytes)} · ${speed}`;
  };

  const speakers = (model: LocalVoiceModel) =>
    model.speakers.map((speaker) => speaker.name).join(', ');

  return (
    <div className='my-4 w-full space-y-6'>
      <SubPageHeader
        parentLabel={_('TTS')}
        currentLabel={_('Offline Voices')}
        description={_(
          'Natural voices that read on this device, with no internet once downloaded. A downloaded voice appears in the voice list for books in its language.',
        )}
        onBack={onBack}
      />
      {[...new Set(LOCAL_VOICE_MODELS.map((model) => model.lang))].map((lang) => (
        <BoxedList key={lang} title={getVoiceLanguageName(lang)} cardClassName='overflow-hidden'>
          {LOCAL_VOICE_MODELS.filter((model) => model.lang === lang).map((model) => {
            const isInstalled = installed.includes(model.id);
            const isBusy = !!busy[model.id];
            return (
              <SettingsRow
                key={model.id}
                label={
                  <span>
                    {model.label}
                    <span className='text-base-content/60 ms-2 text-sm font-normal'>
                      {speakers(model)}
                    </span>
                  </span>
                }
                description={statusOf(model)}
              >
                {isInstalled ? (
                  <button
                    type='button'
                    className='text-error min-h-11 min-w-11 cursor-pointer text-sm focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50'
                    disabled={isBusy}
                    onClick={() => handleRemove(model)}
                  >
                    {_('Delete')}
                  </button>
                ) : (
                  <button
                    type='button'
                    className='btn btn-contrast btn-sm'
                    disabled={isBusy || !store}
                    onClick={() => handleDownload(model)}
                  >
                    {_('Download')}
                  </button>
                )}
              </SettingsRow>
            );
          })}
        </BoxedList>
      ))}
      {error && <p className='text-error px-1 text-sm'>{error}</p>}
      <Tips>
        <li>{_('Kitten nano is the fastest: it keeps up at 2× and above on a phone.')}</li>
        <li>
          {_(
            'Slower voices sound richer; prepare chapters ahead with Offline Audio in the read-aloud player.',
          )}
        </li>
        <li>
          {_(
            'Voices come from the sherpa-onnx project. Kitten voices are Apache-2.0; the Dii voice is for personal, non-commercial use.',
          )}
        </li>
      </Tips>
    </div>
  );
};

export default OfflineVoices;
