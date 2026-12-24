import { useEffect, useMemo, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useQuotaStats } from '@/hooks/useQuotaStats';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { SYNC_WANTED_EVENT } from '@/services/klib/sync/settingsTimes';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';

/**
 * Library-scoped auto-sync for every enabled third-party cloud backend (#5062) —
 * the parity counterpart of {@link useBooksSync} (native cloud).
 *
 * The reader's per-book `useFileSync` keeps a book's progress/notes in sync while
 * reading, but never touches the shared `library.json` index. This hook fills
 * that gap: it runs a sync pass whenever the library changes — importing,
 * deleting, or closing a book all mutate the library array — so `library.json`
 * (book metadata + tombstones) stays current on every mirror. The OPDS browser
 * mounts it too, since a catalog download imports a book off this screen.
 *
 * All the execution (engine construction, transport readiness, device ids,
 * strategy, progress, per-backend failure isolation, the held mutex) lives in
 * {@link runFileLibrarySyncPass}. This hook only decides WHEN to run.
 *
 * Convergence note: a pull that changes the library re-fires this effect, which
 * is exactly what lets a pass that only carried data forward (backend N learns
 * from backends 1..N-1, but not the reverse) converge on the following pass.
 */

/** Quiet window before an auto library sync fires; collapses import bursts. */
const SYNC_DEBOUNCE_MS = 5_000;

export const useLibraryFileSync = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const settings = useSettingsStore((s) => s.settings);
  const customFonts = useSettingsStore((s) => s.settings?.customFonts);
  const bookshelves = useSettingsStore((s) => s.settings?.bookshelves);
  const library = useLibraryStore((s) => s.library);
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);
  const { userProfilePlan } = useQuotaStats();

  const hasBackends = getActiveFileSyncBackends(settings, userProfilePlan ?? 'free').length > 0;

  // Keep one stable debounced trigger that always calls the latest pass (via
  // ref), so it isn't recreated — and lost — on every settings change.
  const passRef = useRef<() => void>(() => {});
  passRef.current = () => void runFileLibrarySyncPass(envConfig, _);
  const debouncedSync = useMemo(() => {
    const run = debounce(() => {
      // KLib Reader: a pass that is running may be past what changed, and a
      // second one is refused. Asked again, once this call is over, until it ends.
      if (useFileSyncStore.getState().activeKind) queueMicrotask(run);
      else passRef.current();
    }, SYNC_DEBOUNCE_MS);
    return run;
  }, []);
  // Leaving the screen inside the quiet window (opening a book right after an
  // import) runs the waiting pass now. Cancelling it kept a new book out of
  // library.json until the user next sat on this screen for 5 s (#7464).
  useEffect(() => () => debouncedSync.flush(), [debouncedSync]);

  // Library changes — import (adds a row), delete (sets deletedAt), book close
  // (bumps updatedAt) — all mutate `library`, so this single effect covers them
  // plus the initial load pull. A custom font import or delete saves a new
  // `customFonts` list, and the pass carries fonts too (#7793).
  useEffect(() => {
    if (!hasBackends || !libraryLoaded) return;
    debouncedSync();
  }, [library, customFonts, bookshelves, libraryLoaded, hasBackends, debouncedSync]);

  // KLib Reader: settings, words and statistics ride the same pass.
  useEffect(() => {
    if (!hasBackends || !libraryLoaded) return;
    const events = [SYNC_WANTED_EVENT, 'book-stats-changed'];
    for (const event of events) eventDispatcher.on(event, debouncedSync);
    return () => {
      for (const event of events) eventDispatcher.off(event, debouncedSync);
    };
  }, [libraryLoaded, hasBackends, debouncedSync]);
};
