// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Book } from '@/types/book';

const mockOpen = vi.hoisted(() => vi.fn());
const mockPartialMD5 = vi.hoisted(() => vi.fn());

vi.mock('@/utils/md5', async () => {
  const actual = await vi.importActual<typeof import('@/utils/md5')>('@/utils/md5');
  return { ...actual, partialMD5: mockPartialMD5 };
});

vi.mock('@/libs/document', async () => {
  const actual = await vi.importActual<typeof import('@/libs/document')>('@/libs/document');
  class MockDocumentLoader {
    open() {
      return mockOpen();
    }
  }
  return { ...actual, DocumentLoader: MockDocumentLoader };
});

vi.mock('@/utils/txt', () => ({ TxtToEpubConverter: vi.fn() }));
vi.mock('@/utils/svg', () => ({ svg2png: vi.fn() }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/libs/storage', () => ({
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  createProgressHandler: vi.fn(),
  batchGetDownloadUrls: vi.fn(),
}));

import { BaseAppService } from '@/services/appService';
import { buildBookLookupIndex } from '@/services/bookService';
import { deleteBook } from '@/services/cloudService';
import { stripDeviceLocalFields } from '@/services/sync/file/wire';
import { useLibraryStore } from '@/store/libraryStore';
import type { FileSystem } from '@/types/system';

class TestAppService extends BaseAppService {
  protected fs = {
    openFile: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    copyFile: vi.fn(),
    removeFile: vi.fn(),
    readDir: vi.fn(),
    createDir: vi.fn(),
    removeDir: vi.fn(),
    exists: vi.fn(),
    stats: vi.fn(),
    resolvePath: vi.fn(),
    getURL: vi.fn(),
    getBlobURL: vi.fn().mockResolvedValue(''),
    getImageURL: vi.fn(),
    getPrefix: vi.fn(),
  };

  protected resolvePath() {
    return { baseDir: 0, basePrefix: async () => '', fp: '', base: 'Books' as const };
  }

  override osPlatform = 'linux' as BaseAppService['osPlatform'];

  async init() {}
  async setCustomRootDir() {}
  async selectDirectory() {
    return '';
  }
  async selectFiles() {
    return [];
  }
  async saveFile() {
    return false;
  }
  async saveImageToGallery() {
    return false;
  }
  async ask() {
    return false;
  }
  async openDatabase() {
    return {} as ReturnType<BaseAppService['openDatabase']>;
  }
  async createWindow() {}
  async getCacheDir() {
    return '';
  }
  async clearWebviewCache() {}
  async showNotification() {}

  getFs() {
    return this.fs;
  }
}

const TEST_METADATA = {
  title: 'Duplicated Book',
  author: 'Author',
  language: 'en',
  identifier: 'isbn-dup',
};

const OLD = '/lib/one/book.epub';
const NEW = '/lib/two/book.epub';
const OLD_COPY = 'hash-old/Duplicated Book.epub';
const NEW_COPY = 'hash-new/Duplicated Book.epub';

/**
 * KLib Reader: a second file of a book (other bytes, same details) takes over
 * the book's one entry. Both files stay until the reader chooses in Find
 * Duplicates which one to delete, KLib's own copy of the older file too.
 */
describe('importing a second file of a book', () => {
  let service: TestAppService;
  let files: Set<string>;
  let library: Book[];
  let retired: string[];

  const importFile = (path: string, inPlace: boolean, keep = true) =>
    service.importBook(path, library, {
      lookupIndex: buildBookLookupIndex(library, 'linux'),
      inPlace,
      klibKeepReplaced: keep,
      klibOnRetired: (row) => retired.push(row.hash),
    });
  const live = () => {
    const rows = library.filter((book) => !book.deletedAt);
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };
  const bookFiles = () => [...files].filter((file) => file.endsWith('.epub')).sort();

  beforeEach(() => {
    vi.clearAllMocks();
    service = new TestAppService();
    files = new Set();
    library = [];
    useLibraryStore.setState({ library: [] });
    retired = [];
    const fs = service.getFs();
    fs.exists.mockImplementation(async (path: string) =>
      [...files].some((file) => file === path || file.startsWith(`${path}/`)),
    );
    fs.copyFile.mockImplementation(async (_src: string, _base: string, dst: string) => {
      files.add(dst);
    });
    fs.writeFile.mockImplementation(async (path: string) => {
      files.add(path);
    });
    fs.removeFile.mockImplementation(async (path: string) => {
      files.delete(path);
    });
    fs.removeDir.mockImplementation(async (dir: string) => {
      for (const file of [...files]) if (file.startsWith(`${dir}/`)) files.delete(file);
    });
    fs.readDir.mockImplementation(async (dir: string) =>
      [...files]
        .filter((file) => file.startsWith(`${dir}/`))
        .map((file) => ({ path: file.slice(dir.length + 1), size: 7 })),
    );
    fs.stats.mockResolvedValue({ size: 7 });
    fs.readFile.mockResolvedValue('{}');
    fs.openFile.mockImplementation(async (path: string) => new File(['content'], path));
    mockPartialMD5.mockImplementation(async (file: File) =>
      file.name === OLD ? 'hash-old' : file.name === NEW ? 'hash-new' : 'hash-third',
    );
    mockOpen.mockResolvedValue({
      book: { metadata: TEST_METADATA, getCover: vi.fn().mockResolvedValue(null) },
      format: 'EPUB',
    });
  });

  it("keeps KLib's own copy of the older file, and nothing else of it", async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);

    expect(live().hash).toBe('hash-new');
    expect(live().klibKeptCopies).toEqual([OLD_COPY]);
    expect([...files].filter((file) => file.startsWith('hash-old/'))).toEqual([OLD_COPY]);
    expect(library.find((book) => book.deletedAt)!.klibKeptCopies).toBeUndefined();
  });

  it('goes back to the older file with the newer one kept, when it is imported again', async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);
    await importFile(OLD, false);

    expect(live().hash).toBe('hash-old');
    expect(live().klibKeptCopies).toEqual([NEW_COPY]);
    expect(bookFiles()).toEqual([NEW_COPY, OLD_COPY]);
  });

  it('remembers an older file read in place when the newer one is copied', async () => {
    await importFile(OLD, true);
    await importFile(NEW, false);

    // KLib reads its own copy now, so the old path is not the book's file.
    expect(live().filePath).toBeUndefined();
    expect(live().altFilePaths).toEqual([OLD]);
    expect(live().klibKeptCopies).toBeUndefined();
  });

  it("keeps KLib's copy when the newer file is read in place", async () => {
    await importFile(OLD, false);
    await importFile(NEW, true);

    expect(live().filePath).toBe(NEW);
    expect(live().klibKeptCopies).toEqual([OLD_COPY]);
    expect(bookFiles()).toEqual([OLD_COPY]);
  });

  it('knows both files in place whichever is imported last', async () => {
    await importFile(OLD, true);
    await importFile(NEW, true);
    expect(live()).toMatchObject({ filePath: NEW, altFilePaths: [OLD] });

    await importFile(OLD, true);
    expect(live()).toMatchObject({ filePath: OLD, altFilePaths: [NEW] });
  });

  it('reports every row an import retires, so that it can be saved', async () => {
    await importFile(OLD, true);
    await importFile(NEW, true);
    expect(retired).toEqual(['hash-old']);

    await importFile(OLD, true);
    expect(retired).toEqual(['hash-old', 'hash-new']);
  });

  it('removes the older copy when not asked to keep it, as an updated feed does', async () => {
    await importFile(OLD, false, false);
    await importFile(NEW, false, false);

    expect(live().klibKeptCopies).toBeUndefined();
    expect(bookFiles()).toEqual([NEW_COPY]);
  });

  for (const action of ['both', 'local', 'purge'] as const) {
    it(`deletes the kept copies with the book (${action})`, async () => {
      await importFile(OLD, false);
      await importFile(NEW, false);
      const book = live();
      expect(bookFiles()).toEqual([NEW_COPY, OLD_COPY]);
      await deleteBook(service.getFs() as unknown as FileSystem, book, action);

      expect(bookFiles()).toEqual([]);
      expect(book.klibKeptCopies).toBeUndefined();
    });
  }

  it('leaves a kept copy alone when a sync brought its own book back', async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);
    const book = live();
    useLibraryStore.setState({ library: [book, { ...book, hash: 'hash-old' }] });
    await deleteBook(service.getFs() as unknown as FileSystem, book, 'both');

    expect(bookFiles()).toEqual([OLD_COPY]);
  });

  it('hands the kept copies on when a sync or feed import takes the entry over', async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);
    await importFile('/lib/three/book.epub', false, false);

    expect(live().hash).toBe('hash-third');
    expect(live().klibKeptCopies).toEqual([OLD_COPY]);
    expect(library.filter((book) => book.klibKeptCopies)).toHaveLength(1);
  });

  it('never tells other devices about the kept copies', async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);
    expect(live()).toHaveProperty('klibKeptCopies');
    expect(stripDeviceLocalFields(live())).not.toHaveProperty('klibKeptCopies');
  });
});
