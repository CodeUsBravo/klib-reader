// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import {
  createBackupZip,
  mergeBookConfigs,
  mergeBookMetadata,
  restoreFromBackupZip,
} from '@/services/backupService';
import type { Book, BookConfig, BookNote } from '@/types/book';
import type { AppService } from '@/types/system';

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

const makeBook = (hash: string, extra: Partial<Book> = {}): Book => ({
  hash,
  title: hash,
  author: '',
  format: 'EPUB',
  createdAt: 1,
  updatedAt: 1000,
  ...extra,
});

/** A device: its library and the files under Books. */
const makeDevice = (books: Book[], files: Record<string, string> = {}) => {
  let library = structuredClone(books);
  const service = {
    loadLibraryBooks: async () => structuredClone(library),
    saveLibraryBooks: async (saved: Book[]) => {
      library = structuredClone(saved);
    },
    loadSettings: async () => ({}),
    saveSettings: async () => {},
    resolveFilePath: async () => '/data/Books',
    readDirectory: async () => Object.keys(files).map((path) => ({ path, size: 1 })),
    exists: async (path: string) => path in files,
    createDir: async () => {},
    openFile: async (path: string) => new File([files[path]!], path),
    readFile: async (path: string, _base: string, mode: 'text' | 'binary') => {
      if (!(path in files)) throw new Error(`no ${path}`);
      return mode === 'binary' ? new TextEncoder().encode(files[path]!).buffer : files[path]!;
    },
    writeFile: async (path: string, _base: string, content: string | ArrayBuffer | Uint8Array) => {
      files[path] =
        typeof content === 'string' ? content : new TextDecoder().decode(content as Uint8Array);
    },
  } as unknown as AppService;
  return {
    service,
    files,
    row: (hash: string) => library.find((book) => book.hash === hash)!,
    config: (hash: string): BookConfig => JSON.parse(files[`${hash}/config.json`]!),
    order: () => [...library].sort((a, b) => b.updatedAt - a.updatedAt).map((b) => b.hash),
  };
};

const restore = async (from: ReturnType<typeof makeDevice>, to: ReturnType<typeof makeDevice>) => {
  const zip = await createBackupZip(from.service, { includeSettings: false });
  await restoreFromBackupZip(to.service, new Blob([zip]));
};

const config = (extra: Partial<BookConfig>) => JSON.stringify({ updatedAt: 1, ...extra });

beforeEach(() => {
  vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('no statistics.db'));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('restoring a backup over books already in the library', () => {
  it('shows a book at the place it opens at, the furthest of the two', async () => {
    const backup = makeDevice([makeBook('far', { progress: [90, 100], updatedAt: 500 })], {
      'far/config.json': config({ progress: [90, 100], location: 'cfi-90', updatedAt: 500 }),
    });
    const device = makeDevice([makeBook('far', { progress: [40, 100], updatedAt: 2000 })], {
      'far/config.json': config({ progress: [40, 100], location: 'cfi-40', updatedAt: 2000 }),
    });
    await restore(backup, device);
    expect(device.row('far').progress).toEqual([90, 100]);
    expect(device.config('far')).toMatchObject({ progress: [90, 100], location: 'cfi-90' });
    // Later than both, so that Google Drive sync sends it on.
    expect(device.row('far').updatedAt).toBeGreaterThan(2000);
    expect(device.config('far').updatedAt).toBeGreaterThan(2000);
  });

  it('keeps the place of a book read further here, though its backup row is newer', async () => {
    const backup = makeDevice([makeBook('a', { progress: [10, 100], updatedAt: 5000 })], {
      'a/config.json': config({ progress: [10, 100], location: 'cfi-10', updatedAt: 5000 }),
    });
    const device = makeDevice([makeBook('a', { progress: [60, 100], updatedAt: 2000 })], {
      'a/config.json': config({ progress: [60, 100], location: 'cfi-60', updatedAt: 2000 }),
    });
    await restore(backup, device);
    expect(device.row('a').progress).toEqual([60, 100]);
    expect(device.config('a').location).toBe('cfi-60');
  });

  it('gives a library imported again all the reader had set', async () => {
    const backup = makeDevice(
      [
        makeBook('read', {
          updatedAt: 500,
          progress: [100, 100],
          readingStatus: 'finished',
          readingStatusUpdatedAt: 400,
          klibReview: { rating: 5, text: 'Loved it', updatedAt: 410 },
          tags: ['Favorites'],
          metadataUpdatedAt: 420,
          groupId: 'g',
          groupName: 'Best',
          groupUpdatedAt: 430,
          filePath: '/old phone/read.epub',
        }),
        makeBook('older', { updatedAt: 300, progress: [5, 10] }),
        makeBook('oldest', { updatedAt: 200, progress: [5, 10] }),
      ],
      { 'read/config.json': config({ progress: [100, 100], location: 'cfi-end' }) },
    );
    const now = Date.now();
    const device = makeDevice([
      makeBook('oldest', { updatedAt: now - 5000, filePath: '/books/oldest.epub' }),
      makeBook('older', { updatedAt: now - 6000, filePath: '/books/older.epub' }),
      makeBook('read', { updatedAt: now - 7000, filePath: '/books/read.epub' }),
    ]);
    await restore(backup, device);
    expect(device.row('read')).toMatchObject({
      progress: [100, 100],
      readingStatus: 'finished',
      klibReview: { rating: 5, text: 'Loved it' },
      tags: ['Favorites'],
      groupName: 'Best',
      filePath: '/books/read.epub',
    });
    expect(device.config('read').location).toBe('cfi-end');
    expect(device.order()).toEqual(['read', 'older', 'oldest']);
  });

  it('leaves a row the backup adds nothing to as it was', async () => {
    const same = makeBook('same', { progress: [3, 10], tags: ['x'] });
    const files = { 'same/config.json': config({ progress: [3, 10], location: 'cfi' }) };
    const device = makeDevice([same], { ...files });
    await restore(makeDevice([same], { ...files }), device);
    expect(device.row('same').updatedAt).toBe(1000);
    expect(device.config('same').updatedAt).toBe(1);
  });

  it('restores the other books when the settings of one are cut short', async () => {
    const own = { 'a/config.json': config({ progress: [2, 10], location: 'here' }) };
    const device = makeDevice([makeBook('a', { progress: [2, 10] }), makeBook('b')], own);
    const backup = makeDevice([makeBook('a'), makeBook('b')], {
      'a/config.json': '{"progress":[5,',
      'b/config.json': config({ progress: [7, 10], location: 'there' }),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await restore(backup, device);
    expect(device.config('a').location).toBe('here');
    expect(device.config('b').location).toBe('there');
    expect(device.row('b').progress).toEqual([7, 10]);
  });

  it('keeps a cover changed since the backup', async () => {
    const backup = makeDevice([makeBook('c', { coverHash: 'old', coverUpdatedAt: 1 })], {
      'c/cover.png': 'old cover',
    });
    const device = makeDevice([makeBook('c', { coverHash: 'new', coverUpdatedAt: 2 })], {
      'c/cover.png': 'new cover',
    });
    await restore(backup, device);
    expect(device.files['c/cover.png']).toBe('new cover');
    expect(device.row('c').coverHash).toBe('new');
  });
});

describe('merging one book', () => {
  it('compares how much is read, not page numbers', () => {
    const merged = mergeBookConfigs(
      { progress: [60, 100], location: 'here', updatedAt: 2 },
      { progress: [90, 400], location: 'there', updatedAt: 1 },
    );
    expect(merged).toMatchObject({ progress: [60, 100], location: 'here', updatedAt: 2 });
  });

  it('takes the place whole and keeps what only the other side has', () => {
    const merged = mergeBookConfigs(
      {
        progress: [10, 100],
        location: 'here',
        xpointer: '/here',
        hardcover: { bookId: 1 } as unknown as BookConfig['hardcover'],
        updatedAt: 2,
      },
      { progress: [20, 100], location: 'there', updatedAt: 1 },
    );
    expect(merged).toMatchObject({ location: 'there', hardcover: { bookId: 1 }, updatedAt: 3 });
    expect(merged.xpointer).toBeUndefined();
  });

  it('keeps a note deleted after its last change in the backup deleted', () => {
    const note = { id: 'n', type: 'annotation', cfi: 'c', note: '', createdAt: 1 } as BookNote;
    const merged = mergeBookConfigs(
      { booknotes: [{ ...note, updatedAt: 1, deletedAt: 50 }] },
      { booknotes: [{ ...note, updatedAt: 40 }] },
    );
    expect(merged.booknotes![0]!.deletedAt).toBe(50);
  });

  it('keeps a removed group and tag removed', () => {
    const merged = mergeBookMetadata(
      makeBook('a', { groupUpdatedAt: 50, metadataUpdatedAt: 50, readingStatusUpdatedAt: 50 }),
      makeBook('a', {
        updatedAt: 5000,
        groupId: 'g',
        groupName: 'G',
        groupUpdatedAt: 40,
        tags: ['t'],
        metadataUpdatedAt: 40,
        readingStatus: 'finished',
        readingStatusUpdatedAt: 40,
      }),
    );
    expect(merged.groupId).toBeUndefined();
    expect(merged.tags).toBeUndefined();
    expect(merged.readingStatus).toBeUndefined();
  });

  it('brings back the bookmarks of an audiobook', () => {
    const audio = (ids: string[], path: string): Book['klibAudio'] => ({
      files: [{ name: 'a.mp3', path, duration: 9, mimeType: 'audio/mpeg', size: 1 }],
      chapters: [],
      bookmarks: ids.map((id, i) => ({ id, position: Number(id), createdAt: i })),
    });
    const merged = mergeBookMetadata(
      makeBook('a', { klibAudio: audio(['3'], 'here') }),
      makeBook('a', { klibAudio: audio(['3', '1'], 'there') }),
    );
    expect(merged.klibAudio!.bookmarks!.map(({ id }) => id)).toEqual(['1', '3']);
    expect(merged.klibAudio!.files[0]!.path).toBe('here');
  });
});
