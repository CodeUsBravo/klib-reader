// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { klibDuplicatesReader } from '@/app/library/utils/klibDuplicatesReader';
import type { AppService, FileSystem } from '@/types/system';
import {
  findKLibDuplicates,
  planKLibRemoval,
  removeKLibCopies,
  type KLibCopy,
  type KLibDuplicatesReader,
} from '@/services/klib/duplicates';
import { memoryFs } from './klibMemoryFs';

const OWN_FOLDER = '/klib/Books';

/** KLib's own storage (Books/) and the device's files, in memory. */
const makeFileSystem = (device: ReturnType<typeof memoryFs>) => {
  const own = new Map<string, string>();
  const read = (path: string, base: string) => {
    const content = base === 'None' ? device.files.get(path) : own.get(path);
    if (content === undefined) throw new Error(`No ${path}`);
    return content;
  };
  const inside = (dir: string) => [...own.keys()].filter((path) => path.startsWith(`${dir}/`));
  const fileSystem = {
    openFile: async (path: string, base: string) =>
      new File([read(path, base)], path.split('/').pop()!),
    exists: async (path: string, base: string) =>
      base === 'None' ? device.exists(path) : own.has(path) || inside(path).length > 0,
    readFile: async (path: string) => own.get(path) ?? '',
    writeFile: async (path: string, _base: string, content: string | File | ArrayBuffer) =>
      void own.set(
        path,
        typeof content === 'string' ? content : await new Response(content).text(),
      ),
    copyFile: async (from: string, base: string, to: string) => void own.set(to, read(from, base)),
    removeFile: async (path: string) => {
      if (!own.delete(path)) throw new Error(`No ${path}`);
    },
    createDir: async () => {},
    removeDir: async (dir: string) => inside(dir).forEach((path) => own.delete(path)),
    readDir: async (dir: string) =>
      inside(dir).map((path) => ({ path: path.slice(dir.length + 1), size: 1 })),
    stats: async (path: string, base: string) => ({ size: read(path, base).length }),
    getPrefix: async () => OWN_FOLDER,
  };
  return { own, fileSystem: fileSystem as unknown as FileSystem };
};

const OLD = '/b/old.epub';
const NEW = '/b/new.epub';

/** Two versions of one book, imported by the library's own import. */
describe('KLib duplicates: two versions of a book', () => {
  let device: ReturnType<typeof memoryFs>;
  let own: Map<string, string>;
  let fileSystem: FileSystem;
  let library: Book[];

  const importFile = (file: string | File, inPlace: boolean) =>
    BookSvc.importBook(fileSystem, file, library, {
      inPlace,
      klibKeepReplaced: true,
      saveBookConfig: async (book: Book, config: unknown) =>
        void own.set(`${book.hash}/config.json`, JSON.stringify(config)),
      generateCoverImageUrl: async () => '',
      osPlatform: 'linux',
    } as Parameters<typeof BookSvc.importBook>[3]);
  const live = () => {
    const books = library.filter((book) => !book.deletedAt);
    expect(books).toHaveLength(1);
    return books[0]!;
  };
  const deviceFiles = () => [...device.files.keys()].sort();
  /** What the files in KLib's own folder hold. */
  const ownFiles = () =>
    [...own].flatMap(([path, content]) => (path.endsWith('.epub') ? [content] : [])).sort();
  const reader: KLibDuplicatesReader = {
    ...klibDuplicatesReader({
      osPlatform: 'linux',
      openFile: (path: string, base: string) => fileSystem.openFile(path, base as 'Books'),
      loadBookContent: (book: Book) => BookSvc.loadBookContent(fileSystem, book),
      getBookFileSize: (book: Book) => BookSvc.getBookFileSize(fileSystem, book),
      resolveFilePath: async () => OWN_FOLDER,
      readDirectory: async (path: string) =>
        [...own.keys()]
          .filter((file) => `${OWN_FOLDER}/${file}`.startsWith(`${path}/`))
          .map((file) => ({ path: `${OWN_FOLDER}/${file}`.slice(path.length + 1), size: 1 })),
    } as unknown as AppService),
    loadNotes: async () => [],
  };
  /** Finds the copies and removes the ones picked. */
  const remove = async (pick: (copy: KLibCopy) => boolean) => {
    const [group] = await findKLibDuplicates(library, reader);
    const ticked = group!.copies.filter(pick).map((copy) => copy.id);
    return removeKLibCopies(planKLibRemoval([group!], new Set(ticked)), false, {
      ops: device,
      reader,
      getLibrary: () => library,
      updateBooks: async (books) => {
        library = [...new Map([...library, ...books].map((b) => [b.hash, b])).values()];
      },
      removeBooks: async () => {},
      readBookFrom: async (path, isOwn) => {
        await importFile(isOwn ? await reader.openFile(path, true) : path, !isOwn);
      },
      deleteOwnFile: (path) => fileSystem.removeFile(path, 'Books'),
      ownFolder: OWN_FOLDER,
    });
  };
  const listed = async () =>
    (await findKLibDuplicates(library, reader)).map(({ copies }) =>
      copies.map(({ path, own: isOwn, extra, identical }) => [
        isOwn ? 'own' : path,
        extra ? (identical ? 'identical' : 'version') : 'read',
      ]),
    );
  /** The reader's place in the book, to see it move over. */
  const readTheBook = () => {
    const config = { bookHash: live().hash, booknotes: [{ id: 'n1', updatedAt: 1 }] };
    own.set(`${live().hash}/config.json`, JSON.stringify(config));
    live().readingStatus = 'finished';
  };
  const expectReadingKept = () => {
    expect(live().readingStatus).toBe('finished');
    expect(JSON.parse(own.get(`${live().hash}/config.json`)!).booknotes).toHaveLength(1);
  };

  beforeEach(() => {
    const metadata = { title: 'Dune', author: 'Herbert', language: 'en', identifier: 'isbn-1' };
    mockOpen.mockResolvedValue({ book: { metadata, getCover: async () => null }, format: 'EPUB' });
    device = memoryFs([OLD, NEW]);
    device.files.set(OLD, 'the older version');
    device.files.set(NEW, 'the newer version, longer');
    ({ own, fileSystem } = makeFileSystem(device));
    library = [];
  });

  it('imports the kept version, carries the notes over, then deletes the other file', async () => {
    await importFile(OLD, true);
    await importFile(NEW, true);
    readTheBook();
    expect(await listed()).toEqual([
      [
        [NEW, 'read'],
        [OLD, 'version'],
      ],
    ]);
    expect(await remove((copy) => !copy.extra)).toEqual({ removed: 1, failed: 0 });
    expect(deviceFiles()).toEqual([OLD]);
    expect(live()).toMatchObject({ filePath: OLD, altFilePaths: undefined });
    expectReadingKept();
  });

  it('lists the older file KLib kept, and deletes it when that is the choice', async () => {
    await importFile(OLD, false);
    await importFile(NEW, false);
    readTheBook();
    expect(await listed()).toEqual([
      [
        ['own', 'read'],
        ['own', 'version'],
      ],
    ]);
    expect(await remove((copy) => copy.extra)).toEqual({ removed: 1, failed: 0 });
    expect(ownFiles()).toEqual(['the newer version, longer']);
    expect(live().klibKeptCopies).toBeUndefined();
    expectReadingKept();
    expect(await listed()).toEqual([]);
    // The reader's own files were only copied from.
    expect(deviceFiles()).toEqual([NEW, OLD]);
  });

  it('goes back to the older file KLib kept, with the notes, and deletes the newer', async () => {
    await importFile(OLD, false);
    const older = live().hash;
    await importFile(NEW, false);
    readTheBook();
    expect(await remove((copy) => !copy.extra)).toEqual({ removed: 1, failed: 0 });
    expect(live().hash).toBe(older);
    expect(live().klibKeptCopies).toBeUndefined();
    expect(ownFiles()).toEqual(['the older version']);
    expectReadingKept();
    expect(await listed()).toEqual([]);
  });

  it('goes back to the older file in its folder, and deletes the copy KLib made', async () => {
    await importFile(OLD, true);
    await importFile(NEW, false);
    readTheBook();
    expect(await listed()).toEqual([
      [
        ['own', 'read'],
        [OLD, 'version'],
      ],
    ]);
    expect(await remove((copy) => copy.own)).toEqual({ removed: 1, failed: 0 });
    expect(live()).toMatchObject({ filePath: OLD, altFilePaths: undefined });
    expect(live().klibKeptCopies).toBeUndefined();
    expect(ownFiles()).toEqual([]);
    expect(deviceFiles()).toEqual([NEW, OLD]);
    expectReadingKept();
  });

  it('deletes the older file in its folder and keeps the copy KLib made', async () => {
    await importFile(OLD, true);
    await importFile(NEW, false);
    expect(await remove((copy) => !copy.own)).toEqual({ removed: 1, failed: 0 });
    expect(live().altFilePaths).toBeUndefined();
    expect(ownFiles()).toEqual(['the newer version, longer']);
    expect(deviceFiles()).toEqual([NEW]);
  });

  it('reads the book from its folder again when its identical copy in KLib goes', async () => {
    await importFile(OLD, true);
    await importFile(NEW, false);
    await importFile(OLD, false);
    expect(await listed()).toEqual([
      [
        ['own', 'read'],
        [OLD, 'identical'],
        ['own', 'version'],
      ],
    ]);
    readTheBook();
    expect(await remove((copy) => copy.own)).toEqual({ removed: 2, failed: 0 });
    expect(live()).toMatchObject({ filePath: OLD, altFilePaths: undefined });
    expect(ownFiles()).toEqual([]);
    expect(await reader.openBook(live()).then((file) => file.text())).toBe('the older version');
    expectReadingKept();
  });

  describe('a book KLib copied, and later read from its folder', () => {
    beforeEach(async () => {
      await importFile(OLD, false);
      await importFile(OLD, true);
      readTheBook();
    });

    it('lists the copy KLib made, as the file it opens', async () => {
      expect(live().filePath).toBe(OLD);
      expect(await listed()).toEqual([
        [
          [OLD, 'read'],
          ['own', 'identical'],
        ],
      ]);
      const [group] = await findKLibDuplicates(library, reader);
      expect(group!.copies.map(({ opened }) => opened)).toEqual([false, true]);
      expect(group!.copies[1]!.path).toMatch(new RegExp(`^${live().hash}/.+\\.epub$`));
    });

    it('deletes that copy, and reads the file in the folder', async () => {
      expect(await remove((copy) => copy.own)).toEqual({ removed: 1, failed: 0 });
      expect(ownFiles()).toEqual([]);
      expect(live().filePath).toBe(OLD);
      expect(await reader.openBook(live()).then((file) => file.text())).toBe('the older version');
      expectReadingKept();
      expect(await listed()).toEqual([]);
    });

    it('keeps that copy, and deletes the file in the folder', async () => {
      const { hash } = live();
      expect(await remove((copy) => !copy.own)).toEqual({ removed: 1, failed: 0 });
      expect(deviceFiles()).toEqual([NEW]);
      expect(live()).toMatchObject({ hash, filePath: undefined, altFilePaths: undefined });
      expect(await reader.openBook(live()).then((file) => file.text())).toBe('the older version');
      expectReadingKept();
      expect(await listed()).toEqual([]);
    });

    it('deletes it with the file in the folder when another folder has the same file', async () => {
      device.files.set('/c/old.epub', 'the older version');
      live().altFilePaths = ['/c/old.epub'];
      expect(await remove((copy) => copy.path !== '/c/old.epub')).toEqual({
        removed: 2,
        failed: 0,
      });
      expect(live()).toMatchObject({ filePath: '/c/old.epub', altFilePaths: undefined });
      expect(ownFiles()).toEqual([]);
      expect(deviceFiles()).toEqual([NEW, '/c/old.epub']);
      expectReadingKept();
    });

    it('deletes it with the file in the folder when a newer version is kept', async () => {
      await importFile(NEW, true);
      readTheBook();
      expect(await listed()).toEqual([
        [
          [NEW, 'read'],
          [OLD, 'version'],
          ['own', 'version'],
        ],
      ]);
      expect(await remove((copy) => copy.extra)).toEqual({ removed: 2, failed: 0 });
      expect(live()).toMatchObject({ filePath: NEW, altFilePaths: undefined });
      expect(live().klibKeptCopies).toBeUndefined();
      expect(ownFiles()).toEqual([]);
      expect(deviceFiles()).toEqual([NEW]);
      expectReadingKept();
    });

    it('deletes both when an older version in a folder is kept', async () => {
      live().altFilePaths = [NEW];
      expect(await remove((copy) => copy.path !== NEW)).toEqual({ removed: 2, failed: 0 });
      expect(live()).toMatchObject({ filePath: NEW, altFilePaths: undefined });
      expect(live().klibKeptCopies).toBeUndefined();
      expect(ownFiles()).toEqual([]);
      expect(deviceFiles()).toEqual([NEW]);
      expectReadingKept();
    });

    it('deletes neither when their bytes differ after all', async () => {
      const [group] = await findKLibDuplicates(library, reader);
      own.set(group!.copies[1]!.path!, 'the older versioM');
      for (const pick of [(copy: KLibCopy) => copy.own, (copy: KLibCopy) => !copy.own]) {
        const ticked = new Set(group!.copies.filter(pick).map(({ id }) => id));
        const result = await removeKLibCopies(planKLibRemoval([group!], ticked), false, {
          ops: device,
          reader,
          getLibrary: () => library,
          updateBooks: async () => {},
          removeBooks: async () => {},
          readBookFrom: async () => {},
          deleteOwnFile: (path) => fileSystem.removeFile(path, 'Books'),
        });
        expect(result).toEqual({ removed: 0, failed: 1 });
      }
      expect(ownFiles()).toHaveLength(1);
      expect(deviceFiles()).toEqual([NEW, OLD]);
    });

    it('lists nothing when the file in the folder is gone: one copy is left', async () => {
      device.files.delete(OLD);
      expect(await listed()).toEqual([]);
    });
  });

  it("never deletes the kept file by another name, when a folder is KLib's own", async () => {
    // The reader watches KLib's own folder, so the library knows a file twice.
    const knowTwice = (path: string, content: string) => {
      device.files.set(`${OWN_FOLDER}/${path}`, content);
      live().altFilePaths = [`${OWN_FOLDER}/${path}`];
    };
    await importFile(OLD, false);
    knowTwice(`${live().hash}/Dune.epub`, 'the older version');
    expect(await remove((copy) => copy.own)).toEqual({ removed: 0, failed: 1 });
    expect(ownFiles()).toEqual(['the older version']);

    library = library.map((book) => ({ ...book, filePath: undefined, altFilePaths: undefined }));
    await importFile(NEW, false);
    knowTwice(live().klibKeptCopies![0]!, 'the older version');
    expect(await remove((copy) => copy.own)).toEqual({ removed: 1, failed: 1 });
    expect(ownFiles()).toEqual(['the older version']);
  });

  it("leaves KLib's kept file alone when a sync brought its own book back", async () => {
    await importFile(OLD, false);
    const older = { ...live() };
    await importFile(NEW, false);
    const [group] = await findKLibDuplicates(library, reader);
    const kept = group!.copies.find((copy) => copy.extra)!;
    library = [...library.filter((book) => book.hash !== older.hash), older];
    const result = await removeKLibCopies(planKLibRemoval([group!], new Set([kept.id])), false, {
      ops: device,
      reader,
      getLibrary: () => library,
      updateBooks: async () => {},
      removeBooks: async () => {},
      readBookFrom: async () => {},
      deleteOwnFile: (path) => fileSystem.removeFile(path, 'Books'),
    });
    expect(result).toEqual({ removed: 0, failed: 1 });
    expect(ownFiles()).toHaveLength(2);
  });
});
