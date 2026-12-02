import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve as resolvePath } from 'path';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import {
  extractReadEraLibrary,
  parseReadEraBackup,
  parseReadEraCollections,
  type ReadEraDoc,
} from '@/utils/readera';
import {
  applyReadEraToBook,
  collectionByDoc,
  importReadEraNotesIntoBook,
  matchReadEraLibrary,
  parseReadEraSeries,
  readEraImportOrder,
} from '@/services/klib/readEraLibrary';

const position = (ratio: number, xPath?: string) =>
  JSON.stringify({ ratio, page: 3, pagesCount: 100, ...(xPath ? { xPath } : {}) });

const rawDoc = (
  uri: string,
  title: string,
  file: string,
  size: number,
  data: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({
  uri,
  data: {
    doc_format: 'EPUB',
    doc_title: title,
    doc_authors: 'Lewis Carroll',
    doc_file_name_title: file.replace(/\.[^.]+$/, ''),
    doc_file_size: size,
    doc_md5: `${uri.slice(-1).repeat(32)}`,
    doc_position: position(0),
    ...data,
  },
  citations: [],
  bookmarks: [],
  reviews: [],
  links: [{ link_uri: `gdrive:${uri}`, file_name: file, file_size: size, link_broken: 0 }],
  ...extra,
});

const zip = async (files: Record<string, string>): Promise<ArrayBuffer> => {
  const { configureZip } = await import('@/utils/zip');
  await configureZip();
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
  return (await writer.close()).arrayBuffer();
};

const book = (hash: string, title: string, extra: Partial<Book> = {}): Book =>
  ({
    hash,
    format: 'EPUB',
    title,
    author: 'Lewis Carroll',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }) as Book;

const doc = (extra: Partial<ReadEraDoc>): ReadEraDoc => ({
  citations: [],
  bookmarks: [],
  ...extra,
});

describe('reading the whole backup', () => {
  it('keeps the file names, reading lists, series and collections', async () => {
    const data = await zip({
      'colls.json': JSON.stringify([
        { uri: 'c1', data: { coll_title: 'Wonderland' }, docs: ['sha-1:a', 'sha-1:b'] },
        { uri: 'c2', data: { coll_title: 'Empty' }, docs: [] },
      ]),
      'docs_1.json': JSON.stringify([
        rawDoc('sha-1:a', 'Alice', 'Alice in Wonderland.epub', 100, {
          doc_favorites_time: 5,
          doc_have_read_time: 6,
          user_series: 'Alice #2',
          doc_last_read_time: 7,
        }),
        rawDoc('sha-1:b', 'Looking-Glass', 'Looking-Glass.epub', 200, { doc_to_read_time: 9 }),
      ]),
    });
    const content = (await extractReadEraLibrary(data))!;
    const [alice, glass] = parseReadEraBackup(content)!;
    expect(alice).toMatchObject({
      uri: 'sha-1:a',
      files: [{ name: 'Alice in Wonderland.epub', size: 100 }],
      favorite: true,
      toRead: false,
      haveRead: true,
      series: 'Alice #2',
      lastReadAt: 7,
    });
    expect(glass).toMatchObject({ toRead: true, favorite: false, haveRead: false });
    expect(parseReadEraCollections(content)).toEqual([
      { title: 'Wonderland', docs: ['sha-1:a', 'sha-1:b'] },
    ]);
  });
});

describe('finding the backup books in the library', () => {
  const docs = parseReadEraBackup(
    JSON.stringify({
      docs: [
        rawDoc('sha-1:1', 'Alice', 'alice.epub', 100),
        rawDoc('sha-1:2', 'Sequel', 'same name.epub', 200),
        rawDoc('sha-1:3', 'Other', 'same name.epub', 300),
        rawDoc('sha-1:4', 'Through the Looking-Glass (Illustrated)', 'x.epub', 400),
        rawDoc('sha-1:5', 'Renamed', 'old name.epub', 500),
        rawDoc('sha-1:6', 'Not here', 'missing.epub', 600),
      ],
    }),
  )!;

  it('pairs by file name, by size for two of the same name, by title, then by md5', async () => {
    const books = [
      book('h1', 'Something else', { originalFilename: 'Alice.EPUB' }),
      book('h2', 'Same name', { filePath: '/storage/emulated/0/Books/same name.epub' }),
      book('h4', 'Through the Looking-Glass'),
      book('h5', 'A new title', { originalFilename: 'new name.epub' }),
      book('audio', 'Alice', { format: 'AUDIO' as Book['format'], originalFilename: 'alice.epub' }),
      book('gone', 'Sequel', { deletedAt: 5 }),
    ];
    const sizes: Record<string, number> = { h2: 300, h5: 500 };
    const hashed: string[] = [];
    const { matches, unmatchedDocs } = await matchReadEraLibrary(docs, books, {
      getFileSize: async ({ hash }) => sizes[hash] ?? 1,
      getFileMd5: async ({ hash }) => {
        hashed.push(hash);
        return hash === 'h5' ? '5'.repeat(32) : null;
      },
    });
    const paired = Object.fromEntries(matches.map((m) => [m.book.hash, [m.doc.uri, m.by]]));
    expect(paired).toEqual({
      h1: ['sha-1:1', 'file'],
      h2: ['sha-1:3', 'file'],
      h4: ['sha-1:4', 'title'],
      h5: ['sha-1:5', 'md5'],
    });
    // Only the book with the size of an unpaired document is read whole.
    expect(hashed).toEqual(['h5']);
    expect(unmatchedDocs.map((d) => d.uri)).toEqual(['sha-1:2', 'sha-1:6']);
  });

  it('gives a document to one book only', async () => {
    const { matches } = await matchReadEraLibrary(docs, [
      book('a', 'Alice', { originalFilename: 'alice.epub' }),
      book('b', 'Alice'),
    ]);
    expect(matches.map((m) => m.book.hash)).toEqual(['a']);
  });

  it('pairs 3,000 books with 3,000 documents quickly', async () => {
    const many = parseReadEraBackup(
      JSON.stringify({
        docs: Array.from({ length: 3000 }, (_, i) =>
          rawDoc(`sha-1:${i}`, `Volume ${i} of a very long saga`, `saga-${i}.epub`, 1000 + i),
        ),
      }),
    )!;
    // Half keep their file name; the other half were renamed and pair by title.
    const books = Array.from({ length: 3000 }, (_, i) =>
      book(`b${i}`, `Volume ${i} of a very long saga`, {
        originalFilename: i % 2 ? `saga-${i}.epub` : `renamed-${i}.epub`,
      }),
    );
    const started = performance.now();
    const { matches } = await matchReadEraLibrary(many, books);
    expect(matches).toHaveLength(3000);
    expect(matches.every((m) => m.book.hash === `b${m.doc.uri!.split(':')[1]}`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('what the library rows get', () => {
  it('lists, status, review, series, collection and progress', () => {
    const { book: next, changes } = applyReadEraToBook(
      book('h', 'Alice', { pageCount: 200 }),
      doc({
        favorite: true,
        toRead: true,
        series: 'Alice #2',
        review: { rating: 4, text: 'Lovely', updatedAt: 3 },
        position: { ratio: 0.25 },
      }),
      { collection: 'Wonderland', now: 10 },
    );
    expect(next.tags).toEqual(['Favorites', 'To read']);
    expect(next.klibReview).toEqual({ rating: 4, text: 'Lovely', updatedAt: 10 });
    expect(next.metadata?.series).toBe('Alice');
    expect(next.metadata?.seriesIndex).toBe(2);
    expect(next.groupName).toBe('Wonderland');
    expect(next.groupId).toBeTruthy();
    expect(next.progress).toEqual([50, 200]);
    expect(next.updatedAt).toBe(10);
    expect(changes).toEqual({
      favorites: 1,
      toRead: 1,
      reviews: 1,
      series: 1,
      collections: 1,
      progress: 1,
    });
  });

  it('marks a finished book as read, without progress', () => {
    const { book: next } = applyReadEraToBook(
      book('h', 'Alice'),
      doc({ haveRead: true, position: { ratio: 0.5 } }),
    );
    expect(next.readingStatus).toBe('finished');
    expect(next.progress).toBeUndefined();
  });

  it('keeps what the reader already set in KLib', () => {
    const own = book('h', 'Alice', {
      tags: ['Favorites'],
      readingStatus: 'abandoned',
      klibReview: { rating: 2, updatedAt: 1 },
      metadata: { title: 'Alice', author: 'L', language: 'en', series: 'Mine' },
      groupId: 'g',
      groupName: 'Mine',
      progress: [5, 10],
    });
    const result = applyReadEraToBook(
      own,
      doc({
        favorite: true,
        haveRead: true,
        series: 'Alice #2',
        review: { rating: 5, updatedAt: 3 },
        position: { ratio: 0.9 },
      }),
      { collection: 'Wonderland' },
    );
    expect(result.book).toBe(own);
    expect(result.changes).toEqual({});
  });

  it('reads series numbers', () => {
    expect(parseReadEraSeries('Mother of Learning #3')).toEqual({
      name: 'Mother of Learning',
      index: 3,
    });
    expect(parseReadEraSeries('Saga #1.5')).toEqual({ name: 'Saga', index: 1.5 });
    expect(parseReadEraSeries('Just a name')).toEqual({ name: 'Just a name' });
    expect(parseReadEraSeries('  ')).toBeNull();
  });

  it('takes the first collection of a book in two', () => {
    const map = collectionByDoc([
      { title: 'A', docs: ['x'] },
      { title: 'B', docs: ['x', 'y'] },
    ]);
    expect(map.get('x')).toBe('A');
    expect(map.get('y')).toBe('B');
  });
});

describe('placing notes in the books', () => {
  const note = (uri: string, body: string, xPath: string) => ({
    uri,
    body,
    note: '',
    mark: 2,
    position: { xPath },
    createdAt: 1,
    updatedAt: 1,
  });
  const alice = doc({
    title: "Alice's Adventures in Wonderland",
    position: { ratio: 0.12, xPath: '/body/DocFragment[5]/body/body/div/div/div/p[1]/text().0' },
    citations: [
      note(
        'opening',
        'Alice was beginning to get very tired of sitting by her sister on the bank',
        '/body/DocFragment[4]/body/body/div/div/div/p[1]/text().0',
      ),
    ],
    bookmarks: [
      note('pool', 'The Pool of Tears', '/body/DocFragment[5]/body/body/div/div/div/p[2]/text().0'),
    ],
  });

  const fakeApp = (config: Partial<BookConfig> = {}) => {
    let saved: BookConfig = { updatedAt: 0, ...config };
    let opened = 0;
    const buffer = readFileSync(resolvePath(__dirname, '../fixtures/data/sample-alice.epub'));
    return {
      get saved() {
        return saved;
      },
      get opened() {
        return opened;
      },
      service: {
        loadBookConfig: async () => saved,
        saveBookConfig: async (_book: Book, next: BookConfig) => {
          saved = next;
        },
        loadBookContent: async (b: Book) => {
          opened += 1;
          return { book: b, file: new File([buffer], 'sample-alice.epub') };
        },
        resolveNativeBookFilePath: async () => null,
      },
    };
  };

  it('places quotes, bookmarks and the position, once', async () => {
    const app = fakeApp();
    const target = book('alice', "Alice's Adventures in Wonderland");
    const settings = {} as SystemSettings;
    const first = await importReadEraNotesIntoBook(app.service, settings, target, alice);
    expect(first).toMatchObject({ added: 2, located: true });
    expect(app.saved.booknotes?.map((n) => [n.id, n.type])).toEqual([
      ['readera-opening', 'annotation'],
      ['readera-pool', 'bookmark'],
    ]);
    expect(app.saved.location).toMatch(/^epubcfi\(/);

    // Run again (an import that was stopped and started over): nothing to open.
    const again = await importReadEraNotesIntoBook(app.service, settings, target, alice);
    expect(again.skipped).toBe('done');
    expect(app.opened).toBe(1);
  }, 60000);

  it('leaves a book its own reading position', async () => {
    const app = fakeApp({ location: 'epubcfi(/6/2!/4/2)' });
    const result = await importReadEraNotesIntoBook(
      app.service,
      {} as SystemSettings,
      book('alice', 'Alice'),
      { ...alice, citations: [], bookmarks: [] },
    );
    expect(result.skipped).toBe('done');
    expect(app.opened).toBe(0);
  });

  it('opens the books with notes first, latest read first', () => {
    const match = (uri: string, extra: Partial<ReadEraDoc>) => ({
      book: book(uri, uri),
      doc: doc({ uri, ...extra }),
      by: 'file' as const,
    });
    const order = readEraImportOrder([
      match('nothing', {}),
      match('position-only', { position: { ratio: 0.5, xPath: '/body/DocFragment[2]' } }),
      match('old-notes', { citations: alice.citations, lastReadAt: 1 }),
      match('new-notes', { bookmarks: alice.bookmarks, lastReadAt: 9 }),
    ]);
    expect(order.map((m) => m.doc.uri)).toEqual(['new-notes', 'old-notes', 'position-only']);
  });
});
