import { create } from 'zustand';
import type { KLibFsEntry } from '@/services/klib/fileManager';

/** A file or folder waiting to be copied or moved where "Paste Here" is tapped. */
export interface KLibFolderClipboard {
  mode: 'copy' | 'move';
  entry: KLibFsEntry;
}

/** KLib Reader: the Folder Manager window (components/klib/FolderManager.tsx). */
interface KLibFolderManagerState {
  isOpen: boolean;
  /** The folder it opens at; null shows the list of places. */
  folder: string | null;
  /** Something to copy or move, given when it opens (a book's Move File). */
  clipboard: KLibFolderClipboard | null;
  /** The window is on the page (the library), so it can be opened. */
  available: boolean;
  open: (folder?: string | null, clipboard?: KLibFolderClipboard | null) => void;
  close: () => void;
  setAvailable: (available: boolean) => void;
}

export const useKLibFolderManager = create<KLibFolderManagerState>((set) => ({
  isOpen: false,
  folder: null,
  clipboard: null,
  available: false,
  open: (folder = null, clipboard = null) => set({ isOpen: true, folder, clipboard }),
  close: () => set({ isOpen: false, clipboard: null }),
  setAvailable: (available) => set({ available }),
}));
