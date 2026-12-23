import { create } from 'zustand';

/** KLib Reader: the Find Duplicates window (components/klib/DuplicatesDialog.tsx). */
interface KLibDuplicatesState {
  isOpen: boolean;
  /**
   * Files (by `klibCopyKey`) of the books the window opens on: an import just
   * brought a second file of them.
   */
  justAdded: string[];
  /** Such files found since it last opened. */
  waiting: string[];
  /** Keeps the files for the next time the window opens. */
  addNew: (paths: string[]) => void;
  open: () => void;
  close: () => void;
}

export const useKLibDuplicates = create<KLibDuplicatesState>((set) => ({
  isOpen: false,
  justAdded: [],
  waiting: [],
  addNew: (paths) => set(({ waiting }) => ({ waiting: [...waiting, ...paths] })),
  open: () =>
    set((state) =>
      state.isOpen ? state : { isOpen: true, justAdded: state.waiting, waiting: [] },
    ),
  close: () => set({ isOpen: false, justAdded: [] }),
}));
