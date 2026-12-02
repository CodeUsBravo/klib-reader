import { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import { eventDispatcher } from '@/utils/event';
import { SelectedFile } from '@/hooks/useFileSelector';
import { isTauriAppPlatform } from '@/services/environment';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { LibraryGroupByType } from '@/types/settings';
import { ensureLibraryGroupByType } from '../utils/libraryUtils';
import { LIBRARY_IMPORT_ACCEPT, LIBRARY_IMPORT_EXTS } from '@/services/constants';
import { hasAllowedExtension, toastSkippedBooks } from '@/hooks/useFileSelector';
import { getFilename } from '@/utils/path';
import { useSearchParams } from 'next/navigation';
import {
  filterKLibFolderFiles,
  readDroppedItems,
  rememberKLibFolderCovers,
} from '@/services/klib/folderImport';

const hasSupportedBookExt = (name: string) => {
  return hasAllowedExtension(name, LIBRARY_IMPORT_EXTS);
};

const itemName = (item: File | string) =>
  typeof item === 'string' ? getFilename(item) : item.name;

export const useDragDropImport = () => {
  const _ = useTranslation();
  const searchParams = useSearchParams();
  const { settings } = useSettingsStore();
  const groupBy = ensureLibraryGroupByType(searchParams?.get('groupBy'), settings.libraryGroupBy);
  const group = groupBy === LibraryGroupByType.Group ? searchParams?.get('group') || '' : '';

  const { appService } = useEnv();
  const [isDragging, setIsDragging] = useState(false);

  const handleDroppedFiles = async (droppedItems: File[] | string[]) => {
    if (droppedItems.length === 0 || !appService) return;

    const fileItems: (File | string)[] = [];
    const directoryPaths: string[] = [];
    for (const item of droppedItems) {
      if (typeof item === 'string' && (await appService.isDirectory(item, 'None'))) {
        directoryPaths.push(item);
      } else {
        fileItems.push(item);
      }
    }

    const supportedItems = fileItems.filter((item) => hasSupportedBookExt(itemName(item)));
    const skippedItems = fileItems.filter((item) => !hasSupportedBookExt(itemName(item)));

    const fileSelections: SelectedFile[] = supportedItems.map((item) => ({
      file: typeof item === 'string' ? undefined : item,
      path: typeof item === 'string' ? item : undefined,
    }));

    if (fileSelections.length === 0 && directoryPaths.length === 0) {
      eventDispatcher.dispatch('toast', {
        message: _('No supported files found. Supported formats: {{formats}}', {
          formats: LIBRARY_IMPORT_ACCEPT,
        }),
        type: 'error',
      });
      return;
    }

    if (appService.hasHaptics) {
      impactFeedback('medium');
    }

    // A mixed drop must not make the whitelist-dropped files vanish without a
    // trace while the rest imports — the picker path names them for the same
    // reason (#5959). An all-unsupported drop is answered above with the
    // supported-format list instead.
    const skipped = skippedItems.map(itemName);
    // Folders first: import runs are serialized, and a folder imported after
    // the loose files would toast its result over the one naming the skipped
    // files (#6991).
    await Promise.allSettled(
      directoryPaths.map((path) => eventDispatcher.dispatch('import-book-directory', { path })),
    );
    if (fileSelections.length > 0) {
      // Reported with the import's own result: a toast of their own was
      // replaced by its success or failure toast.
      eventDispatcher.dispatch('import-book-files', {
        files: fileSelections,
        groupId: group,
        skipped,
      });
    } else {
      // Folders and unsupported files only: named once the folders are in.
      toastSkippedBooks(_, skipped);
    }
  };

  // KLib Reader: folders dropped in the web version, with their subfolders and
  // files; the subfolders become groups, as in the folder import.
  const handleDroppedFolders = ({ files, folderFiles }: { files: File[]; folderFiles: File[] }) => {
    rememberKLibFolderCovers(folderFiles);
    const books = filterKLibFolderFiles(folderFiles, { extensions: LIBRARY_IMPORT_EXTS });
    if (books.length === 0 && files.length === 0) {
      eventDispatcher.dispatch('toast', {
        message: _('No supported files found. Supported formats: {{formats}}', {
          formats: LIBRARY_IMPORT_ACCEPT,
        }),
        type: 'error',
      });
      return;
    }
    if (books.length > 0) {
      eventDispatcher.dispatch('import-book-files', {
        files: books.map((file) => ({ file, name: file.name })),
        keepFolders: true,
      });
    }
    if (files.length > 0) void handleDroppedFiles(files);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement> | DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement> | DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement> | DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);

    // The dropped items can only be read while the drop is handled: take the
    // folders and the files now, read the folders after.
    const folders = isTauriAppPlatform() ? null : readDroppedItems(event.dataTransfer?.items);
    const files = Array.from(event.dataTransfer?.files ?? []);
    const dropped = folders ? await folders.catch(() => null) : null;
    if (dropped) {
      handleDroppedFolders(dropped);
      return;
    }
    if (files.length > 0) handleDroppedFiles(files);
  };

  useEffect(() => {
    const libraryPage = document.querySelector('.library-page');
    if (!appService?.isMobile) {
      libraryPage?.addEventListener('dragover', handleDragOver as unknown as EventListener);
      libraryPage?.addEventListener('dragleave', handleDragLeave as unknown as EventListener);
      libraryPage?.addEventListener('drop', handleDrop as unknown as EventListener);
    }

    if (isTauriAppPlatform()) {
      const unlisten = getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'over') {
          setIsDragging(true);
        } else if (event.payload.type === 'drop') {
          setIsDragging(false);
          handleDroppedFiles(event.payload.paths);
        } else {
          setIsDragging(false);
        }
      });
      return () => {
        unlisten.then((fn) => fn());
      };
    }

    return () => {
      if (!appService?.isMobile) {
        libraryPage?.removeEventListener('dragover', handleDragOver as unknown as EventListener);
        libraryPage?.removeEventListener('dragleave', handleDragLeave as unknown as EventListener);
        libraryPage?.removeEventListener('drop', handleDrop as unknown as EventListener);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group]);

  return { isDragging };
};
