import { create } from 'zustand';

/** KLib Reader: the Find Duplicates window (components/klib/DuplicatesDialog.tsx). */
interface KLibDuplicatesState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

export const useKLibDuplicates = create<KLibDuplicatesState>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
}));
