/**
 * KLib Reader: copies saved in the folder the reader chose for them
 * (settings.klibCopyFolder), as ordinary files that KLib then reads in place.
 * Without such a folder, copies go to KLib's own library storage as before.
 */
import type { AppService } from '@/types/system';
import { copyURIToPath } from '@/utils/bridge';
import { getFilename } from '@/utils/path';
import { isContentURI } from '@/utils/misc';
import {
  klibConvertedCopyName,
  klibSafeCopyName,
  klibUniqueCopyPath,
  type KLibCopyReason,
} from './importCopies';

type CopyService = Pick<
  AppService,
  'exists' | 'writeFile' | 'createDir' | 'openFile' | 'allowPathsInScopes'
>;

const existsIn = (service: CopyService) => (path: string) =>
  service.exists(path, 'None').catch(() => false);

const sepOf = (folder: string) => (folder.includes('\\') && !folder.includes('/') ? '\\' : '/');

/** Let the app write in the copies folder (desktop scopes). */
export const prepareKLibCopyFolder = async (service: CopyService, folder: string) => {
  await service.allowPathsInScopes?.([folder], true);
  if (!(await existsIn(service)(folder))) await service.createDir(folder, 'None', true);
};

/** Save `file` in the copies folder (in `subfolder` when given); returns its path. */
export const saveKLibCopy = async (
  service: CopyService,
  folder: string,
  file: File,
  subfolder?: string,
): Promise<string> => {
  let target = folder.replace(/[\\/]+$/, '');
  if (subfolder) {
    target = `${target}${sepOf(folder)}${klibSafeCopyName(subfolder)}`;
    if (!(await existsIn(service)(target))) await service.createDir(target, 'None', true);
  }
  const path = await klibUniqueCopyPath(target, file.name, existsIn(service));
  await service.writeFile(path, 'None', file);
  return path;
};

const DOC_KIND = (name: string): 'docx' | 'doc' | 'rtf' =>
  /\.docx$/i.test(name) ? 'docx' : /\.doc$/i.test(name) ? 'doc' : 'rtf';

/**
 * Make the copy of one picked file in the copies folder: a file the Android
 * picker lent is copied as it is; a Word or RTF document is converted to
 * EPUB first. Returns the copy's path, or null to leave the file to the usual
 * import (which copies into KLib's library storage).
 */
export const makeKLibCopy = async (
  service: CopyService,
  folder: string,
  source: { path?: string; name?: string },
  reason: KLibCopyReason,
): Promise<string | null> => {
  const path = source.path;
  if (!path) return null;
  const name = source.name || (isContentURI(path) ? '' : getFilename(path)) || 'book';
  if (reason === 'converted') {
    const opened = await service.openFile(path, 'None');
    try {
      const bytes = await opened.arrayBuffer();
      const { convertToEpubWithWorker } = await import(
        '@/services/send/conversion/conversionWorker'
      );
      const { file } = await convertToEpubWithWorker({
        kind: DOC_KIND(name),
        bytes,
        fileName: name,
      });
      const epub = new File([file], klibConvertedCopyName(name), { type: 'application/epub+zip' });
      return await saveKLibCopy(service, folder, epub);
    } finally {
      const closable = opened as File & { close?: () => Promise<void> };
      await closable.close?.().catch(() => undefined);
    }
  }
  if (reason === 'picker' && isContentURI(path)) {
    const dst = await klibUniqueCopyPath(folder.replace(/[\\/]+$/, ''), name, existsIn(service));
    const result = await copyURIToPath({ uri: path, dst });
    return result.success ? dst : null;
  }
  return null;
};
