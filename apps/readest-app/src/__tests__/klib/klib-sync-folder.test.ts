// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Book, BookConfig, BookNote } from '@/types/book';
import {
  createGoogleDriveProvider,
  type FetchFn,
} from '@/services/sync/providers/gdrive/GoogleDriveProvider';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import { oldSyncFolder, syncOldFolder, withKLibSyncFolder } from '@/services/klib/syncFolder';
import { useLibraryStore } from '@/store/libraryStore';

const FOLDER = 'application/vnd.google-apps.folder';
const DAY = 24 * 60 * 60 * 1000;

interface DriveItem {
  id: string;
  name: string;
  parent: string;
  mimeType?: string;
  body?: string;
  trashed?: boolean;
}

/** Google Drive, as far as the provider talks to it. */
class FakeDrive {
  items = new Map<string, DriveItem>();
  requests: string[] = [];
  offline = false;
  private nextId = 1;

  private add(item: Omit<DriveItem, 'id'>): DriveItem {
    const added = { ...item, id: `id${String(this.nextId++).padStart(4, '0')}` };
    this.items.set(added.id, added);
    return added;
  }

  fetch: FetchFn = async (input, init) => {
    if (this.offline) throw new TypeError('network down');
    const url = new URL(input);
    const method = init?.method ?? 'GET';
    this.requests.push(`${method} ${url.pathname}`);
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    const meta = (item: DriveItem) => ({
      ...item,
      size: String(item.body?.length ?? 0),
      md5Checksum: item.body,
    });
    const id = /\/files\/([^/?]+)/.exec(url.pathname)?.[1];
    if (id) {
      const item = this.items.get(id);
      if (!item) return new Response('{}', { status: 404 });
      if (method === 'DELETE') {
        this.items.delete(id);
        return new Response(null, { status: 204 });
      }
      if (method === 'PATCH') {
        const text = await new Response(init?.body).text();
        if (url.pathname.includes('/upload/')) item.body = text;
        else Object.assign(item, JSON.parse(text));
        return json(meta(item));
      }
      return url.searchParams.get('alt') === 'media'
        ? new Response(item.body, { status: 200 })
        : json(meta(item));
    }
    if (method === 'POST') {
      const text = await new Response(init?.body).text();
      if (!url.pathname.includes('/upload/')) {
        const { name, mimeType, parents } = JSON.parse(text);
        return json(this.add({ name, mimeType, parent: parents[0] }));
      }
      const [, head, body] = text.split(/--readest-gdrive-multipart-\w+(?:--)?/);
      const part = (value: string) => value.slice(value.indexOf('\r\n\r\n') + 4, -2);
      const { name, parents } = JSON.parse(part(head!));
      return json(meta(this.add({ name, parent: parents[0], body: part(body!) })));
    }
    const query = url.searchParams.get('q')!;
    const name = /name = '([^']*)'/.exec(query)?.[1];
    const parent = /'([^']*)' in parents/.exec(query)?.[1];
    const files = [...this.items.values()].filter(
      (item) => !item.trashed && item.parent === parent && (!name || item.name === name),
    );
    return json({ files: files.map(meta) });
  };

  /** The names in the root, trash left out. */
  folders = () =>
    [...this.items.values()]
      .filter((item) => item.parent === 'root' && !item.trashed)
      .map((item) => item.name)
      .sort();
}

const makeBook = (hash: string, updatedAt = 100): Book => ({
  hash,
  format: 'EPUB',
  title: `Book ${hash}`,
  sourceTitle: `Book ${hash}`,
  author: 'A',
  createdAt: 1,
  updatedAt,
  downloadedAt: 1,
});

const note = (id: string, updatedAt: number): BookNote => ({
  id,
  type: 'annotation',
  cfi: `cfi-${id}`,
  note: `Note ${id}`,
  createdAt: updatedAt,
  updatedAt,
});

/** A phone or PC with its own library, on an old or a new build. */
class Device {
  library: Book[] = [];
  configs = new Map<string, BookConfig>();
  provider!: FileSyncProvider;

  constructor(
    private drive: FakeDrive,
    readonly name: string,
    private isOld: boolean,
  ) {
    this.restart();
  }

  restart() {
    const auth = { getAccessToken: async () => 'TOKEN' };
    const drive = createGoogleDriveProvider(auth, this.drive.fetch, { sleep: async () => {} });
    // An older build writes the index without the mark it doesn't know.
    const old: FileSyncProvider = {
      ...drive,
      writeText: (path, body, type) =>
        drive.writeText(path, body.replace(',"klib":true', ''), type),
    };
    this.provider = this.isOld ? old : withKLibSyncFolder(drive);
  }

  update() {
    this.isOld = false;
    this.restart();
  }

  add(hash: string) {
    this.library.push(makeBook(hash));
    this.configs.set(hash, { updatedAt: 100, booknotes: [] });
  }

  read(hash: string, page: number, at: number, notes: BookNote[] = []) {
    this.library = this.library.map((b) => (b.hash === hash ? { ...b, updatedAt: at } : b));
    const config = this.configs.get(hash)!;
    this.configs.set(hash, {
      ...config,
      progress: [page, 300],
      updatedAt: at,
      booknotes: [...(config.booknotes ?? []), ...notes],
    });
  }

  private setLibrary(library: Book[]) {
    this.library = library;
    useLibraryStore.setState({ library, libraryLoaded: true });
  }

  private store(): LocalStore {
    const change = (hash: string, next: Partial<Book>) =>
      this.setLibrary(this.library.map((b) => (b.hash === hash ? { ...b, ...next } : b)));
    const bytes = new TextEncoder().encode('book').buffer as ArrayBuffer;
    return {
      loadConfig: async (book) => this.configs.get(book.hash) ?? null,
      saveBookConfig: async (book, config) => void this.configs.set(book.hash, config),
      loadBookFile: async () => ({ bytes, size: 4 }),
      resolveLocalBookPath: async () => ({ path: '/book', size: 4 }),
      saveBookFile: async () => {},
      prepareLocalBookPath: async () => '/book',
      loadBookCover: async () => null,
      saveBookCover: async () => {},
      addBookToLibrary: async (book) => {
        if (!this.library.some((b) => b.hash === book.hash))
          this.setLibrary([...this.library, book]);
      },
      updateBookMetadata: async (book) => change(book.hash, book),
      deleteBookLocally: async (book) => change(book.hash, { deletedAt: book.deletedAt }),
      markBooksUploaded: async (hashes, uploadedAt) => {
        for (const hash of hashes) change(hash, { uploadedAt });
      },
    };
  }

  async sync(now?: number, syncBooks = false) {
    this.setLibrary(this.library);
    const options = { strategy: 'silent' as const, syncBooks, deviceId: this.name };
    if (!this.isOld) await syncOldFolder(this.provider, 'gdrive', this.store(), options, now);
    return new FileSyncEngine(this.provider, this.store()).syncLibrary(this.library, options);
  }

  page = (hash: string) => this.configs.get(hash)?.progress?.[0];
  notes = (hash: string) => (this.configs.get(hash)?.booknotes ?? []).map((n) => n.id).sort();
}

describe('the sync folder is called KLib Reader', () => {
  let drive: FakeDrive;
  const device = (name: string, isOld: boolean) => new Device(drive, name, isOld);

  beforeEach(() => {
    localStorage.clear();
    drive = new FakeDrive();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('starts one under that name on an empty Drive', async () => {
    const pc = device('pc', false);
    pc.add('h1');
    await pc.sync();
    expect(drive.folders()).toEqual(['KLib Reader']);
  });

  it('renames the old folder with everything in it, uploading nothing again', async () => {
    const phone = device('phone', true);
    phone.add('h1');
    phone.add('h2');
    phone.read('h1', 42, 200, [note('n1', 200)]);
    await phone.sync(undefined, true);
    expect(drive.folders()).toEqual(['Readest']);
    const before = new Set(drive.items.keys());

    phone.update();
    drive.requests = [];
    await phone.sync(undefined, true);

    expect(drive.folders()).toEqual(['KLib Reader']);
    expect(new Set(drive.items.keys())).toEqual(before);
    expect(drive.requests.filter((r) => /POST|DELETE|upload/.test(r))).toEqual([]);

    // A new PC finds the reading place and the highlight there.
    const pc = device('pc', false);
    pc.add('h1');
    await pc.sync();
    expect(pc.page('h1')).toBe(42);
    expect(pc.notes('h1')).toEqual(['n1']);
  });

  it('renames it when a book is opened before any library sync', async () => {
    const phone = device('phone', true);
    phone.add('h1');
    phone.read('h1', 42, 200);
    await phone.sync();
    phone.update();

    const engine = new FileSyncEngine(phone.provider, {} as LocalStore);
    const pulled = await engine.pullBookConfig(phone.library[0]!, { updatedAt: 0, booknotes: [] });
    expect(pulled.mergedConfig?.progress).toEqual([42, 300]);
    expect(drive.folders()).toEqual(['KLib Reader']);
  });

  it('keeps an updated phone and a PC on the old build in step, both ways', async () => {
    const phone = device('phone', true);
    const pc = device('pc', true);
    for (const d of [phone, pc]) d.add('h1');
    await phone.sync();
    await pc.sync();

    phone.update();
    phone.read('h1', 50, 300, [note('phone', 300)]);
    await phone.sync();
    expect(drive.folders()).toEqual(['KLib Reader']);

    // The PC restarts, doesn't find its folder and starts it again.
    pc.restart();
    pc.read('h1', 10, 250, [note('pc', 250)]);
    pc.add('pc-only');
    await pc.sync(undefined, true);
    expect(drive.folders()).toEqual(['KLib Reader', 'Readest']);

    await phone.sync();
    expect(phone.page('h1')).toBe(50);
    expect(phone.notes('h1')).toEqual(['pc', 'phone']);
    expect(phone.library.map((b) => b.hash)).toContain('pc-only');

    await pc.sync();
    expect(pc.page('h1')).toBe(50);
    expect(pc.notes('h1')).toEqual(['pc', 'phone']);

    // Read on the PC, then go on with the phone.
    pc.read('h1', 80, 400);
    await pc.sync();
    await phone.sync();
    expect(phone.page('h1')).toBe(80);

    // And the PC loses nothing when it is updated too.
    pc.update();
    await pc.sync();
    expect(pc.page('h1')).toBe(80);
    expect(pc.notes('h1')).toEqual(['pc', 'phone']);
  });

  it('does not upload the whole library to the folder an old build started', async () => {
    const phone = device('phone', false);
    for (let i = 0; i < 20; i++) phone.add(`h${i}`);
    await phone.sync();
    const pc = device('pc', true);
    pc.add('h1');
    await pc.sync();
    await phone.sync();

    const old = [...drive.items.values()].find((item) => item.name === 'Readest')!;
    const books = [...drive.items.values()].find((i) => i.name === 'books' && i.parent === old.id)!;
    expect([...drive.items.values()].filter((i) => i.parent === books.id)).toHaveLength(1);
  });

  it('puts the old folder in the trash once older builds have been quiet for two weeks', async () => {
    const phone = device('phone', false);
    const pc = device('pc', true);
    for (const d of [phone, pc]) d.add('h1');
    await pc.sync();
    await drive.fetch('https://x/drive/v3/files', {
      method: 'POST',
      body: JSON.stringify({ name: 'KLib Reader', mimeType: FOLDER, parents: ['root'] }),
    });
    const start = 1_000 * DAY;
    await phone.sync(start);
    await phone.sync(start + 13 * DAY);
    expect(drive.folders()).toEqual(['KLib Reader', 'Readest']);

    // The PC, still on the old build, reads on: two more weeks.
    pc.read('h1', 5, 500);
    await pc.sync();
    await phone.sync(start + 13 * DAY + 1);
    await phone.sync(start + 20 * DAY);
    expect(drive.folders()).toEqual(['KLib Reader', 'Readest']);

    await phone.sync(start + 28 * DAY);
    expect(drive.folders()).toEqual(['KLib Reader']);
    expect([...drive.items.values()].find((i) => i.name === 'Readest')?.trashed).toBe(true);
    expect(phone.page('h1')).toBe(5);
  });

  it('keeps the old folder while a book file is only there', async () => {
    const pc = device('pc', true);
    pc.add('pc-only');
    await pc.sync(undefined, true);
    const phone = device('phone', false);
    phone.add('h1');
    await drive.fetch('https://x/drive/v3/files', {
      method: 'POST',
      body: JSON.stringify({ name: 'KLib Reader', mimeType: FOLDER, parents: ['root'] }),
    });
    await phone.sync(0);
    phone.library = phone.library.map((b) =>
      b.hash === 'pc-only' ? { ...b, downloadedAt: null } : b,
    );
    await phone.sync(60 * DAY);
    expect(drive.folders()).toEqual(['KLib Reader', 'Readest']);

    const book = phone.library.find((b) => b.hash === 'pc-only')!;
    const store = { saveBookFile: vi.fn(async () => {}) } as unknown as LocalStore;
    const old = oldSyncFolder(phone.provider)!;
    expect(await new FileSyncEngine(old, store).downloadBookFile(book)).toBe(true);
  });

  it('tries the rename again after being offline', async () => {
    const phone = device('phone', true);
    phone.add('h1');
    await phone.sync();
    phone.update();
    drive.offline = true;
    await expect(phone.sync()).rejects.toThrow('network down');
    drive.offline = false;
    await phone.sync();
    expect(drive.folders()).toEqual(['KLib Reader']);
  });

  it('leaves a folder alone whose name only starts like the old one', async () => {
    const seen: string[] = [];
    const provider = withKLibSyncFolder({
      rootPath: '/me',
      readText: async (path: string) => (seen.push(path), null),
      list: async (path: string) => [
        { name: 'a.json', path: `${path}/a.json`, isDirectory: false },
      ],
    } as unknown as FileSyncProvider);
    await provider.readText('/me/Readest/library.json');
    await provider.readText('/me/Readest Library/x');
    expect(seen).toEqual(['/me/KLib Reader/library.json', '/me/Readest Library/x']);
    expect((await provider.list('/me/Readest/books'))[0]!.path).toBe('/me/Readest/books/a.json');
  });
});
