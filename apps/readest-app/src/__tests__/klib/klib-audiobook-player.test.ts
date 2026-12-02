import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

const created = vi.hoisted(() => ({
  controllers: [] as {
    source: Record<string, unknown> & { resolveUrl: (path: string) => string };
    clock: { kind: string; loader?: (path: string) => Promise<Blob> };
    hooks: Record<string, (position: number) => void>;
  }[],
  claims: [] as { bookKey: string; meta: Record<string, unknown> }[],
  isTauri: false,
}));

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
  invoke: vi.fn(),
  addPluginListener: vi.fn(),
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTauriAppPlatform: () => created.isTauri,
}));
vi.mock('@/services/audiobook/AudiobookClock', () => ({
  HtmlAudioClock: class {
    kind = 'element';
  },
  BlobAudioClock: class {
    kind = 'blob';
    constructor(public loader: (path: string) => Promise<Blob>) {}
  },
}));
vi.mock('@/services/audiobook/NativeAudiobookClock', () => ({
  NativeAudiobookClock: class {
    kind = 'native';
  },
}));
vi.mock('@/services/audiobook/AudiobookController', () => ({
  AudiobookController: class {
    kind = 'audiobook';
    terminated = false;
    constructor(source: never, clock: never, hooks: never) {
      created.controllers.push({ source, clock, hooks });
    }
    getCurrentChapter() {
      return undefined;
    }
  },
}));
vi.mock('@/services/tts/TTSSessionManager', () => ({
  ttsSessionManager: {
    getSessionByHash: () => undefined,
    claim: (bookKey: string, _controller: unknown, meta: Record<string, unknown>) =>
      created.claims.push({ bookKey, meta }),
  },
}));

const { openKLibAudiobookSession, KLibAudioMissingError } = await import(
  '@/services/klib/openKLibAudiobook'
);
const { useLibraryStore } = await import('@/store/libraryStore');

const audiobook = (overrides: Partial<Book> = {}): Book =>
  ({
    hash: 'abc',
    format: 'AUDIO',
    title: 'Test Audiobook',
    author: 'Ana Autora',
    createdAt: 1,
    updatedAt: 1,
    klibAudio: {
      inPlace: true,
      files: [
        {
          name: '01.mp3',
          path: '/sdcard/Book/01.mp3',
          duration: 2,
          mimeType: 'audio/mpeg',
          size: 10,
        },
        {
          name: '02.mp3',
          path: '/sdcard/Book/02.mp3',
          duration: 3,
          mimeType: 'audio/mpeg',
          size: 20,
        },
      ],
      chapters: [
        { id: 0, start: 0, end: 2, title: 'One' },
        { id: 1, start: 2, end: 5, title: 'Two' },
      ],
    },
    ...overrides,
  }) as Book;

const service = (overrides: Partial<AppService> = {}) =>
  ({
    isAndroidApp: false,
    isIOSApp: false,
    isLinuxApp: false,
    exists: vi.fn(async () => true),
    resolveFilePath: vi.fn(async (path: string) => `/data/Books/${path}`),
    readFile: vi.fn(async () => new ArrayBuffer(4)),
    saveLibraryBooks: vi.fn(async () => {}),
    ...overrides,
  }) as unknown as AppService;

describe('KLib audiobook player', () => {
  beforeEach(() => {
    created.controllers.length = 0;
    created.claims.length = 0;
    created.isTauri = false;
  });

  it('plays from the files on Android with the native player, where it left off', async () => {
    created.isTauri = true;
    const book = audiobook({ progress: [3, 5] });
    useLibraryStore.setState({ library: [book] });
    const session = await openKLibAudiobookSession({
      appService: service({ isAndroidApp: true }),
      book,
    });
    expect(session?.bookKey).toMatch(/^abc-/);
    const [{ source, clock }] = created.controllers as [(typeof created.controllers)[0]];
    expect(clock.kind).toBe('native');
    expect(source['startAt']).toBe(3);
    expect(source['chapters']).toEqual(book.klibAudio!.chapters);
    expect(source['tracks']).toEqual([
      expect.objectContaining({
        index: 0,
        startOffset: 0,
        duration: 2,
        contentUrl: '/sdcard/Book/01.mp3',
      }),
      expect.objectContaining({
        index: 1,
        startOffset: 2,
        duration: 3,
        contentUrl: '/sdcard/Book/02.mp3',
      }),
    ]);
    expect(source.resolveUrl('/sdcard/Book/01.mp3')).toBe('/sdcard/Book/01.mp3');
    expect(created.claims[0]!.meta).toMatchObject({
      title: 'Test Audiobook',
      ownsAudioFocus: true,
    });
    // The shelf learns the book's length.
    expect(useLibraryStore.getState().library[0]!.duration).toBe(5);
  });

  it("plays copied files through the WebView's audio element on Windows", async () => {
    created.isTauri = true;
    const book = audiobook({
      klibAudio: {
        ...audiobook().klibAudio!,
        inPlace: undefined,
        files: audiobook().klibAudio!.files.map((file, index) => ({
          ...file,
          path: `abc/audiobook/00${index + 1}-${file.name}`,
        })),
      },
    });
    const appService = service();
    await openKLibAudiobookSession({ appService, book });
    const [{ source, clock }] = created.controllers as [(typeof created.controllers)[0]];
    expect(clock.kind).toBe('element');
    expect(appService.exists).toHaveBeenCalledWith('abc/audiobook/001-01.mp3', 'Books');
    const url = (source['tracks'] as { contentUrl: string }[])[0]!.contentUrl;
    expect(url).toBe('/data/Books/abc/audiobook/001-01.mp3');
    expect(source.resolveUrl(url)).toBe('asset://localhost//data/Books/abc/audiobook/001-01.mp3');
    expect(created.claims[0]!.meta).toMatchObject({ ownsAudioFocus: false });
  });

  it('reads each track into memory in the web version', async () => {
    const book = audiobook({
      klibAudio: { ...audiobook().klibAudio!, inPlace: undefined },
    });
    const appService = service();
    await openKLibAudiobookSession({ appService, book });
    const [{ clock }] = created.controllers as [(typeof created.controllers)[0]];
    expect(clock.kind).toBe('blob');
    const blob = await clock.loader!('/sdcard/Book/02.mp3');
    expect(appService.readFile).toHaveBeenCalledWith('/sdcard/Book/02.mp3', 'Books', 'binary');
    expect(blob.type).toBe('audio/mpeg');
  });

  it('starts a finished audiobook again from the beginning', async () => {
    const book = audiobook({ progress: [5, 5] });
    await openKLibAudiobookSession({ appService: service(), book });
    expect(created.controllers[0]!.source['startAt']).toBe(0);
  });

  it('saves the listening position on the book', async () => {
    const book = audiobook();
    useLibraryStore.setState({ library: [book] });
    const appService = service();
    await openKLibAudiobookSession({ appService, book });
    created.controllers[0]!.hooks['onPause']!(4.4);
    expect(useLibraryStore.getState().library[0]!.progress).toEqual([4, 5]);
    expect(appService.saveLibraryBooks).toHaveBeenCalled();
  });

  it('says so when the files were moved or deleted', async () => {
    await expect(
      openKLibAudiobookSession({
        appService: service({ exists: vi.fn(async () => false) }),
        book: audiobook(),
      }),
    ).rejects.toBeInstanceOf(KLibAudioMissingError);
    expect(created.claims).toHaveLength(0);
  });
});
