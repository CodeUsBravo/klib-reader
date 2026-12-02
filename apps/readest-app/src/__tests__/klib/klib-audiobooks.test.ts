// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Book } from '@/types/book';
import {
  groupKLibAudioSources,
  importKLibAudiobook,
  isKLibAudioName,
  klibAudiobookHash,
  klibBookFormatLabel,
  type KLibAudioImportService,
} from '@/services/klib/audiobooks';
import { isAudiobook } from '@/utils/audiobook';
import { getBookshelfField } from '@/services/bookshelves/fields';
import { LIBRARY_IMPORT_EXTS, SUPPORTED_BOOK_EXTS } from '@/services/constants';

// Two MP3 tracks of one audiobook (album, artist, composer, track numbers, a
// cover in the first) and an M4B with two chapters, all made with ffmpeg.
const fixture = (name: string) =>
  new Uint8Array(readFileSync(resolve(__dirname, '../fixtures/data', name)));

const DIR = '/storage/emulated/0/Audiobooks/Test Audiobook';
const TRACK1 = `${DIR}/klib-audio-01.mp3`;
const TRACK2 = `${DIR}/klib-audio-02.mp3`;
const M4B = '/storage/emulated/0/Audiobooks/klib-audio.m4b';

/** An in-memory file system with the device's files in it. */
const fakeService = (deviceFiles: Record<string, Uint8Array>) => {
  const stored = new Map<string, Uint8Array>();
  const key = (path: string, base: string) => `${base}:${path}`;
  for (const [path, bytes] of Object.entries(deviceFiles)) stored.set(key(path, 'None'), bytes);
  const opened: string[] = [];
  const service: KLibAudioImportService = {
    openFile: async (path) => {
      opened.push(path);
      const bytes = stored.get(key(path, 'None'));
      if (!bytes) throw new Error(`No such file: ${path}`);
      return new File([bytes as Uint8Array<ArrayBuffer>], path.split('/').pop()!);
    },
    copyFile: async (src, srcBase, dst, dstBase) => {
      stored.set(key(dst, dstBase), stored.get(key(src, srcBase))!);
    },
    writeFile: async (path, base, content) => {
      const bytes =
        typeof content === 'string'
          ? new TextEncoder().encode(content)
          : content instanceof File
            ? new Uint8Array(await content.arrayBuffer())
            : new Uint8Array(content);
      stored.set(key(path, base), bytes);
    },
    createDir: async () => {},
    exists: async (path, base) => stored.has(key(path, base)),
    readFile: async (path, base) => stored.get(key(path, base))!.slice().buffer,
    generateCoverImageUrl: async (book) => `cover:${book.hash}`,
    computeCoverHash: async () => 'cover-hash',
  };
  return { service, stored, opened, key };
};

const tracks = () => ({
  [TRACK1]: fixture('klib-audio-01.mp3'),
  [TRACK2]: fixture('klib-audio-02.mp3'),
});

describe('KLib audiobooks: grouping files into books', () => {
  it('knows audio files, and lets the library import them', () => {
    expect(isKLibAudioName('Capítulo 1.MP3')).toBe(true);
    expect(isKLibAudioName('book.m4b')).toBe(true);
    expect(isKLibAudioName('book.epub')).toBe(false);
    expect(LIBRARY_IMPORT_EXTS).toEqual(expect.arrayContaining(['m4b', 'mp3', 'epub']));
    // OPDS, WebDAV and the web browser read SUPPORTED_BOOK_EXTS as "books".
    expect(SUPPORTED_BOOK_EXTS).not.toContain('mp3');
  });

  it('makes an M4B a book alone, and other audio files one book per folder', () => {
    const groups = groupKLibAudioSources([
      { name: '01.mp3', path: '/a/Book One/01.mp3' },
      { name: 'whole.m4b', path: '/a/Book One/whole.m4b' },
      { name: '02.mp3', path: '/a/Book One/02.mp3' },
      { name: '01.mp3', path: 'C:\\Audio\\Book Two\\01.mp3' },
      { name: 'other.m4b', path: '/a/other.m4b' },
    ]);
    expect(groups.map((group) => group.map((source) => source.path))).toEqual([
      ['/a/Book One/01.mp3', '/a/Book One/02.mp3'],
      ['/a/Book One/whole.m4b'],
      ['C:\\Audio\\Book Two\\01.mp3'],
      ['/a/other.m4b'],
    ]);
  });

  it("puts files picked together from Android's picker in one book", () => {
    const groups = groupKLibAudioSources([
      { name: '01.mp3', path: 'content://com.android.providers/document/audio%3A1' },
      { name: '02.mp3', path: 'content://com.android.providers/document/audio%3A2' },
    ]);
    expect(groups).toHaveLength(1);
  });

  it('gives the same files the same book, in any order', () => {
    const a = { name: '01.mp3', size: 10 };
    const b = { name: '02.mp3', size: 20 };
    expect(klibAudiobookHash([a, b])).toBe(klibAudiobookHash([b, a]));
    expect(klibAudiobookHash([a, b])).not.toBe(klibAudiobookHash([a, { ...b, size: 21 }]));
  });
});

describe('KLib audiobooks: import', () => {
  it('reads a folder of MP3s in place: tags, track order, chapters and cover', async () => {
    const { service, stored, key } = fakeService(tracks());
    const books: Book[] = [];
    // Given in the wrong order: the track numbers put them right.
    const book = await importKLibAudiobook(
      service,
      [
        { name: 'klib-audio-02.mp3', path: TRACK2 },
        { name: 'klib-audio-01.mp3', path: TRACK1 },
      ],
      books,
      { inPlace: true, groupId: 'g1', groupName: 'Audiobooks' },
    );

    expect(books).toEqual([book]);
    expect(book.format).toBe('AUDIO');
    expect(isAudiobook(book)).toBe(true);
    expect(book.title).toBe('Test Audiobook');
    expect(book.author).toBe('Ana Autora');
    expect(book.klibAudio?.narrator).toBe('Rui Narrador');
    // The details page reads these instead of a document.
    expect(book.metadata).toMatchObject({ title: 'Test Audiobook', author: 'Ana Autora' });
    expect(klibBookFormatLabel(book)).toBe('MP3');
    expect(book.klibAudio?.inPlace).toBe(true);
    expect(book.klibAudio?.files.map((file) => file.path)).toEqual([TRACK1, TRACK2]);
    expect(book.klibAudio?.files.map((file) => file.mimeType)).toEqual([
      'audio/mpeg',
      'audio/mpeg',
    ]);
    // The watched-folder scan knows both files.
    expect(book.filePath).toBe(TRACK1);
    expect(book.altFilePaths).toEqual([TRACK2]);
    expect(book.groupName).toBe('Audiobooks');
    expect(book.downloadedAt).toBeGreaterThan(0);

    const [first, second] = book.klibAudio!.files;
    expect(first!.duration).toBeCloseTo(2.16, 1);
    expect(second!.duration).toBeCloseTo(3.17, 1);
    expect(book.duration).toBeCloseTo(first!.duration + second!.duration, 5);
    expect(book.klibAudio?.chapters).toEqual([
      { id: 0, start: 0, end: first!.duration, title: 'Capítulo um' },
      {
        id: 1,
        start: first!.duration,
        end: first!.duration + second!.duration,
        title: 'Capítulo dois',
      },
    ]);

    // The first track's picture is the cover.
    expect(stored.has(key(`${book.hash}/cover.png`, 'Books'))).toBe(true);
    expect(book.coverImageUrl).toBe(`cover:${book.hash}`);
    // Nothing was copied.
    expect([...stored.keys()].filter((k) => k.endsWith('.mp3') && k.startsWith('Books:'))).toEqual(
      [],
    );
  });

  it('finds the book again without reading the files twice', async () => {
    const { service, opened } = fakeService(tracks());
    const books: Book[] = [];
    const sources = [
      { name: 'klib-audio-01.mp3', path: TRACK1 },
      { name: 'klib-audio-02.mp3', path: TRACK2 },
    ];
    const book = await importKLibAudiobook(service, sources, books, { inPlace: true });
    const again = await importKLibAudiobook(service, [...sources].reverse(), books, {
      inPlace: true,
    });
    expect(again).toBe(book);
    expect(books).toHaveLength(1);
    expect(opened).toHaveLength(4);
  });

  it('brings a deleted audiobook back where the listener left it', async () => {
    const { service } = fakeService(tracks());
    const books: Book[] = [];
    const sources = [
      { name: 'klib-audio-01.mp3', path: TRACK1 },
      { name: 'klib-audio-02.mp3', path: TRACK2 },
    ];
    const book = await importKLibAudiobook(service, sources, books, { inPlace: true });
    books[0] = { ...book, title: 'My title', progress: [3, 5], deletedAt: Date.now() };
    const revived = await importKLibAudiobook(service, sources, books, { inPlace: true });
    expect(revived.deletedAt).toBeNull();
    expect(revived.progress).toEqual([3, 5]);
    expect(revived.title).toBe('My title');
    expect(books).toHaveLength(1);
  });

  it('copies files picked from elsewhere into the book folder', async () => {
    const { service, stored, key } = fakeService(tracks());
    const book = await importKLibAudiobook(
      service,
      [
        { name: 'klib-audio-01.mp3', path: TRACK1 },
        { name: 'klib-audio-02.mp3', path: TRACK2 },
      ],
      [],
    );
    const paths = book.klibAudio!.files.map((file) => file.path);
    expect(paths).toEqual([
      `${book.hash}/audiobook/001-klib-audio-01.mp3`,
      `${book.hash}/audiobook/002-klib-audio-02.mp3`,
    ]);
    for (const path of paths) expect(stored.has(key(path, 'Books'))).toBe(true);
    expect(book.klibAudio?.inPlace).toBeUndefined();
    expect(book.filePath).toBeUndefined();
    // The originals stay known to the watched-folder scan.
    expect(book.altFilePaths).toEqual([TRACK1, TRACK2]);
  });

  it('stores files dropped into the web version', async () => {
    const { service, stored, key } = fakeService({});
    const file = new File([fixture('klib-audio.m4b')], 'klib-audio.m4b');
    const book = await importKLibAudiobook(service, [{ name: file.name, file }], []);
    expect(stored.has(key(`${book.hash}/audiobook/001-klib-audio.m4b`, 'Books'))).toBe(true);
    expect(book.altFilePaths).toBeUndefined();
  });

  it("takes an M4B's chapters from the file", async () => {
    const { service } = fakeService({ [M4B]: fixture('klib-audio.m4b') });
    const book = await importKLibAudiobook(service, [{ name: 'klib-audio.m4b', path: M4B }], [], {
      inPlace: true,
    });
    expect(book.title).toBe('Livro Falado');
    expect(book.author).toBe('Bea Escritora');
    expect(book.klibAudio?.files[0]?.mimeType).toBe('audio/mp4');
    expect(klibBookFormatLabel(book)).toBe('M4B');
    // AAC's encoder delay makes the track a little longer than the 4 s of sound.
    expect(book.duration).toBeCloseTo(4, 0);
    const chapters = book.klibAudio!.chapters;
    expect(chapters.map((chapter) => chapter.title)).toEqual(['Primeiro', 'Segundo']);
    expect(chapters[0]!.start).toBe(0);
    expect(chapters[1]!.start).toBeCloseTo(1.5, 2);
    expect(chapters[1]!.end).toBe(book.duration);
  });

  it('names a book after its folder when the files have no album', async () => {
    const path = '/music/Contos Antigos/parte 1.mp3';
    const bytes = fixture('klib-audio-02.mp3');
    // Strip the ID3 tag: its size is in bytes 6-9 (syncsafe), after a 10-byte header.
    const size = (bytes[6]! << 21) | (bytes[7]! << 14) | (bytes[8]! << 7) | bytes[9]!;
    const untagged = bytes.slice(10 + size);
    const { service } = fakeService({ [path]: untagged });
    const book = await importKLibAudiobook(service, [{ name: 'parte 1.mp3', path }], []);
    expect(book.title).toBe('Contos Antigos');
    expect(book.author).toBe('');
  });

  it('refuses a file whose length cannot be read', async () => {
    const path = '/music/broken.mp3';
    const { service } = fakeService({ [path]: new TextEncoder().encode('not audio at all') });
    await expect(
      importKLibAudiobook(service, [{ name: 'broken.mp3', path }], []),
    ).rejects.toThrow();
  });

  it('lands on the Audiobooks shelf, on this device', async () => {
    const { service } = fakeService(tracks());
    const book = await importKLibAudiobook(
      service,
      [{ name: 'klib-audio-01.mp3', path: TRACK1 }],
      [],
      {
        inPlace: true,
      },
    );
    expect(getBookshelfField('audio')?.read(book)).toBe(true);
    expect(getBookshelfField('mediaType')?.read(book)).toBe('audiobook');
    expect(getBookshelfField('availability')?.read(book)).toBe('local');
  });
});
