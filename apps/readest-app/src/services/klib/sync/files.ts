import type { BaseDir } from '@/types/system';
import { ancestorsOf } from '@/services/sync/file/layout';
import { getDirPath } from '@/utils/path';
import { isMetered } from '@/utils/network';
import { errorCode, type SyncPass } from './pass';

/** KLib Reader: moves files of any size between this device and the sync folder. */

/** On a connection that is paid by the megabyte, larger files wait for another one. */
const METERED_LIMIT = 5 * 1024 * 1024;

export const waitsForWifi = (size: number): boolean => size > METERED_LIMIT && isMetered();

/** One plain part of a path, so nothing another device wrote leads outside its folder. */
export const isPlainName = (name: unknown): name is string =>
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/]/.test(name);

type Files = Pick<SyncPass, 'appService'>;

/** The size of a file on this device, or null when it isn't here. */
export const localSize = async (
  { appService }: Files,
  path: string,
  base: BaseDir,
): Promise<number | null> => {
  if (!(await appService.exists(path, base))) return null;
  const file = await appService.openFile(path, base);
  const { size } = file;
  await (file as File & { close?: () => Promise<void> }).close?.();
  return size;
};

export const sendFile = async (
  { provider, appService }: SyncPass,
  path: string,
  base: BaseDir,
  remotePath: string,
): Promise<void> => {
  await provider.ensureDir(ancestorsOf(remotePath));
  if (provider.uploadStream) {
    const source = await appService.resolveFilePath(path, base);
    let sent = false;
    try {
      sent = await provider.uploadStream(remotePath, source);
    } catch (error) {
      if (errorCode(error) === 'AUTH_FAILED') throw error;
    }
    // Once more: the folder may have been made again meanwhile.
    if (!sent) {
      await provider.ensureDir(ancestorsOf(remotePath));
      sent = await provider.uploadStream(remotePath, source);
    }
    if (!sent) throw new Error(`Could not upload ${remotePath}`);
    return;
  }
  const bytes = (await appService.readFile(path, base, 'binary')) as ArrayBuffer;
  await provider.writeBinary(remotePath, bytes);
};

/** Fetches a file; false when the storage doesn't have it. */
export const fetchFile = async (
  { provider, appService }: SyncPass,
  remotePath: string,
  path: string,
  base: BaseDir,
): Promise<boolean> => {
  await appService.createDir(getDirPath(path), base, true);
  if (provider.downloadStream) {
    return provider.downloadStream(remotePath, await appService.resolveFilePath(path, base));
  }
  const bytes = await provider.readBinary(remotePath);
  if (!bytes) return false;
  await appService.writeFile(path, base, bytes);
  return true;
};

/** The files of one thing (a dictionary, a recording) in the sync folder, with their sizes. */
export type FileSizes = Record<string, number>;

/**
 * Fetches a folder's files into `dir`, all of them or none: they are collected
 * next to it first, so one cut short is never taken for the whole thing.
 */
export const fetchFolder = async (
  pass: SyncPass,
  remoteDir: string,
  files: FileSizes,
  dir: string,
  base: BaseDir,
): Promise<boolean> => {
  const { appService } = pass;
  const partial = `${dir}.part`;
  if (!Object.keys(files).every(isPlainName)) return false;
  const fetched: string[] = [];
  for (const [name, size] of Object.entries(files)) {
    // Moved there before the app was closed.
    if ((await localSize(pass, `${dir}/${name}`, base)) === size) continue;
    const path = `${partial}/${name}`;
    fetched.push(name);
    if ((await localSize(pass, path, base)) === size) continue;
    if (!(await fetchFile(pass, `${remoteDir}/${name}`, path, base))) return false;
    if ((await localSize(pass, path, base)) !== size) {
      await appService.deleteFile(path, base);
      throw new Error(`${name} arrived incomplete`);
    }
  }
  await appService.createDir(dir, base, true);
  for (const name of fetched) {
    await appService.copyFile(`${partial}/${name}`, base, `${dir}/${name}`, base);
    // One at a time: a recording can be as large as the space that is left.
    await appService.deleteFile(`${partial}/${name}`, base);
  }
  if (await appService.exists(partial, base)) await appService.deleteDir(partial, base, true);
  return true;
};
