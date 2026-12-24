// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SYNC_WANTED_EVENT } from '@/services/klib/sync/settingsTimes';
import { eventDispatcher } from '@/utils/event';

const mocks = vi.hoisted(() => ({
  backends: ['gdrive'] as string[],
  runPass: vi.fn(async () => null),
  isRecordingElsewhere: vi.fn(async () => true),
  downloadRecording: vi.fn(async () => true),
}));
const env = { envConfig: {}, appService: {} };
vi.mock('@/context/EnvContext', () => ({ useEnv: () => env }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/hooks/useQuotaStats', () => ({ useQuotaStats: () => ({ userProfilePlan: 'free' }) }));
vi.mock('@/services/sync/cloudSyncProvider', () => ({
  getActiveFileSyncBackends: () => mocks.backends,
}));
vi.mock('@/services/sync/file/runLibrarySync', () => ({ runFileLibrarySyncPass: mocks.runPass }));
vi.mock('@/services/klib/sync/downloadRecording', () => ({
  isRecordingElsewhere: mocks.isRecordingElsewhere,
  downloadRecording: mocks.downloadRecording,
}));

import { useLibraryFileSync } from '@/app/library/hooks/useLibraryFileSync';
import { DownloadRecordingItem } from '@/components/klib/DownloadRecordingItem';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useVocabularyStore } from '@/store/vocabularyStore';

afterEach(cleanup);

describe('when a sync runs', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    mocks.runPass.mockClear();
    useFileSyncStore.setState({ byKind: {}, activeKind: null });
    useLibraryStore.setState({ library: [], libraryLoaded: true });
    renderHook(() => useLibraryFileSync());
    // The pass on opening the library.
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.runPass).toHaveBeenCalledTimes(1);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('after a setting or a word changes, once for changes close together', async () => {
    void eventDispatcher.dispatch(SYNC_WANTED_EVENT);
    useVocabularyStore.getState().recordLookup({ word: 'quaint', lang: 'en' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.runPass).toHaveBeenCalledTimes(2);
  });

  test('not after words that came from the sync itself', async () => {
    const { entries, applyRemote } = useVocabularyStore.getState();
    applyRemote(Object.values(entries).map((entry) => ({ ...entry, modifiedAt: 5 })));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.runPass).toHaveBeenCalledTimes(1);
  });

  test('a change made while a sync runs goes once that one has ended', async () => {
    useFileSyncStore.setState({ activeKind: 'gdrive' });
    void eventDispatcher.dispatch(SYNC_WANTED_EVENT);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.runPass).toHaveBeenCalledTimes(1);
    useFileSyncStore.setState({ activeKind: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.runPass).toHaveBeenCalledTimes(2);
  });
});

describe('Download Audiobook in the book menu', () => {
  const toasts: string[] = [];
  const onToast = (event: CustomEvent) => {
    toasts.push(event.detail.message);
  };
  beforeEach(() => {
    toasts.length = 0;
    eventDispatcher.on('toast', onToast);
  });
  afterEach(() => eventDispatcher.off('toast', onToast));

  test('is offered for a recording paired on another device, and says how it went', async () => {
    const onClose = vi.fn();
    render(<DownloadRecordingItem hash='a' onClose={onClose} />);
    fireEvent.click(await screen.findByText('Download Audiobook'));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(toasts.at(-1)).toBe('The audiobook is on this device.'));

    mocks.downloadRecording.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText('Download Audiobook'));
    await waitFor(() => expect(toasts.at(-1)).toContain('turn on Upload Book Files'));

    mocks.downloadRecording.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByText('Download Audiobook'));
    await waitFor(() => expect(toasts.at(-1)).toBe('The audiobook could not be downloaded.'));
  });

  test('is not there otherwise', async () => {
    mocks.isRecordingElsewhere.mockResolvedValueOnce(false);
    render(<DownloadRecordingItem hash='b' onClose={() => {}} />);
    await waitFor(() => expect(mocks.isRecordingElsewhere).toHaveBeenLastCalledWith({}, 'b'));
    expect(screen.queryByText('Download Audiobook')).toBeNull();
  });
});
