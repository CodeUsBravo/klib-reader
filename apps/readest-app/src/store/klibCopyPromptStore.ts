import { create } from 'zustand';
import type { KLibCopyAnswer, KLibCopyCounts } from '@/services/klib/importCopies';

/**
 * KLib Reader: the question an import asks before it copies files, and the
 * same window opened from the settings menu to choose where copies go
 * (components/klib/KLibCopyPrompt.tsx).
 */
interface KLibCopyPromptState {
  counts: KLibCopyCounts | null;
  resolve: ((answer: KLibCopyAnswer) => void) | null;
  /** The window opened from the settings menu, with no question in it. */
  settingsOpen: boolean;
  /** Ask about these copies; resolves with the reader's answer. */
  ask: (counts: KLibCopyCounts) => Promise<KLibCopyAnswer>;
  answer: (answer: KLibCopyAnswer) => void;
  openSettings: () => void;
  closeSettings: () => void;
}

export const useKLibCopyPrompt = create<KLibCopyPromptState>((set, get) => ({
  counts: null,
  resolve: null,
  settingsOpen: false,
  ask: (counts) =>
    new Promise<KLibCopyAnswer>((resolve) => {
      // A question still open is answered "cancel": only one is shown.
      get().resolve?.('cancel');
      set({ counts, resolve, settingsOpen: false });
    }),
  answer: (answer) => {
    const { resolve } = get();
    set({ counts: null, resolve: null });
    resolve?.(answer);
  },
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
}));
