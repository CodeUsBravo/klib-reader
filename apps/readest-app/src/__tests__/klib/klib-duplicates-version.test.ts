// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';

const mockOpen = vi.hoisted(() => vi.fn());
vi.mock('@/libs/document', async () => {
  const actual = await vi.importActual<typeof import('@/libs/document')>('@/libs/document');
  class MockDocumentLoader {
    open() {
      return mockOpen();
    }
  }
  return { ...actual, DocumentLoader: MockDocumentLoader };
});
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));

import * as BookSvc from '@/services/bookService';
import type { FileSystem } from '@/types/system';
import {
  findKLibDuplicates,
  planKLibRemoval,
  removeKLibCopies,
  type KLibDuplicatesReader,
} from '@/services/klib/duplicates';
import { memoryFs } from './klibMemoryFs';

/** KLib's own storage (Books/) and the device's files, in memory. */
const makeFileSystem = (device: ReturnType<typeof memoryFs>) => {
  const own = new Map<string, string>();
  const fileSystem = {
    openFile: async (path: string, base: string) => {
      const content = base === 'None' ? device.files.get(path) : own.get(path);
      if (content === undefined) throw new Error(`No ${path}`);
      return new File([content], path);
    },
    exists: async (path: string, base: string) =>
      base === 'None' ? device.exists(path) : own.has(path),
    readFile: async (path: string) => own.get(path) ?? '',
    writeFile: async (path: string, _base: string, content: string) => void own.set(path, content),
    createDir: async () => {},
    removeDir: async () => {},
    readDir: async () => [],
    getPrefix: async () => '/klib/Books',
  };
  return { own, fileSystem: fileSystem as unknown as FileSystem };
};

describe('KLib duplicates: keeping another version of a book', () => {
  it('imports the kept version, carries the notes over, then deletes the other file', async () => {
    const metadata = { title: 'Dune', author: 'Herbert', language: 'en', identifier: 'isbn-1' };
    mockOpen.mockResolvedValue({ book: { metadata, getCover: async () => null }, format: 'EPUB' });
    const device = memoryFs(['/b/old.epub', '/b/new.epub']);
    const { own, fileSystem } = makeFileSystem(device);
    let library: Book[] = [];
    const saveBookConfig = async (book: Book, config: unknown) =>
      void own.set(`${book.hash}/config.json`, JSON.stringify(config));
    const importInPlace = async (path: string) => {
      await BookSvc.importBook(fileSystem, path, library, {
        inPlace: true,
        saveBookConfig,
        generateCoverImageUrl: async () => '',
        osPlatform: 'linux',
      } as Parameters<typeof BookSvc.importBook>[3]);
    };
    await importInPlace('/b/old.epub');
    await importInPlace('/b/new.epub');
    const live = () => library.filter((book) => !book.deletedAt);
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ filePath: '/b/new.epub', altFilePaths: ['/b/old.epub'] });
    const config = { bookHash: live()[0]!.hash, booknotes: [{ id: 'n1', updatedAt: 1 }] };
    own.set(`${live()[0]!.hash}/config.json`, JSON.stringify(config));
    live()[0]!.readingStatus = 'finished';

    const reader: KLibDuplicatesReader = {
      openFile: (path) => fileSystem.openFile(path, 'None'),
      getBookFileSize: async (book) => device.files.get(book.filePath!)?.length ?? null,
      loadNotes: async () => [],
    };
    const groups = await findKLibDuplicates(library, reader);
    expect(groups[0]!.copies.map((c) => [c.path, c.identical])).toEqual([
      ['/b/new.epub', false],
      ['/b/old.epub', false],
    ]);
    const plan = planKLibRemoval(groups, new Set([groups[0]!.copies[0]!.id]));
    const result = await removeKLibCopies(plan, false, {
      ops: device,
      reader,
      getLibrary: () => library,
      updateBooks: async (books) => {
        library = [...new Map([...library, ...books].map((b) => [b.hash, b])).values()];
      },
      removeBooks: async () => {},
      readBookFrom: importInPlace,
    });

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect([...device.files.keys()]).toEqual(['/b/old.epub']);
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({
      filePath: '/b/old.epub',
      altFilePaths: undefined,
      readingStatus: 'finished',
    });
    expect(JSON.parse(own.get(`${live()[0]!.hash}/config.json`)!).booknotes).toHaveLength(1);
  });
});
