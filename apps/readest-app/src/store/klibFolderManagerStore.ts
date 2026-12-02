import { create } from 'zustand';

/** KLib Reader: the Folder Manager window (components/klib/FolderManager.tsx). */
interface KLibFolderManagerState {
  isOpen: boolean;
  /** The folder it opens at; null shows the list of places. */
  folder: string | null;
  open: (folder?: string | null) => void;
  close: () => void;
}

export const useKLibFolderManager = create<KLibFolderManagerState>((set) => ({
  isOpen: false,
  folder: null,
  open: (folder = null) => set({ isOpen: true, folder }),
  close: () => set({ isOpen: false }),
}));
