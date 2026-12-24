import { stoppedByTurningOff } from '@/services/klib/syncStop';
import { buildBasePath } from '@/services/sync/file/layout';
import { syncBookshelves } from './bookshelves';
import { syncDictionaryWords } from './dictionaryWords';
import { prepareImports, syncImportedFiles } from './importedFiles';
import { errorCode, listFolder, type SyncPass } from './pass';
import { syncSettings } from './settings';
import { syncStatistics } from './statistics';
import { syncBookLooks } from './syncBookLooks';

/**
 * KLib Reader: everything the reader has in KLib besides the books, which
 * Readest's library sync carries. Passwords and sign-ins never leave the
 * device (settingsValues.ts), nor do its folders.
 */
const PARTS: [name: string, sync: (pass: SyncPass) => Promise<void>][] = [
  ['settings', syncSettings],
  ['shelves', syncBookshelves],
  ["books' looks", syncBookLooks],
  ['dictionary words', syncDictionaryWords],
  ['reading statistics', syncStatistics],
  // Last, as these can be large.
  ['imported files', syncImportedFiles],
];

/** Runs every part; one that fails doesn't stop the others. Returns the failures. */
export const syncEverything = async (options: Omit<SyncPass, 'files'>): Promise<Error[]> => {
  const { provider, kind } = options;
  await prepareImports(options);
  const files = await listFolder(provider, buildBasePath(provider.rootPath));
  const failures: Error[] = [];
  for (const [name, sync] of PARTS) {
    try {
      await sync({ ...options, files });
    } catch (error) {
      // Signed out or turned off: the other parts would fail the same way.
      if (stoppedByTurningOff(kind, error) || errorCode(error) === 'AUTH_FAILED') throw error;
      console.warn(`[klib sync] ${name} did not sync`, error);
      failures.push(error instanceof Error ? error : new Error(String(error)));
    }
  }
  return failures;
};
