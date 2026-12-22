import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { createThrottledCheckpoint } from '@/utils/checkpoint';

// How often the books that came in show on the shelf. Each time rebuilds the
// library's lists, groups and sorting, which once per book is most of an
// import's time in a library of thousands.
const SHELF_INTERVAL_MS = 2 * 1000;
// How often the library index is persisted during a long import (#5601). A
// crash/kill mid-run loses at most this much work instead of the entire run;
// keep it long enough that the full-library serialization stays a rounding
// error next to the per-file parse/copy work.
const SAVE_INTERVAL_MS = 15 * 1000;

/** Takes an import run's books into the library as they come, in groups. */
export const createImportCommits = (envConfig: EnvConfigType) => {
  const incoming: Book[] = [];
  const show = () =>
    useLibraryStore.getState().updateBooks(envConfig, incoming.splice(0), { skipSave: true });
  const shelf = createThrottledCheckpoint(show, SHELF_INTERVAL_MS);
  const disk = createThrottledCheckpoint(async () => {
    await show();
    const appService = await envConfig.getAppService();
    await appService.saveLibraryBooks(useLibraryStore.getState().library);
  }, SAVE_INTERVAL_MS);
  return {
    add(book: Book) {
      incoming.push(book);
      shelf.touch();
      disk.touch();
    },
    /** Shows and saves what the last intervals haven't covered. */
    flush: () => disk.flush(),
  };
};
