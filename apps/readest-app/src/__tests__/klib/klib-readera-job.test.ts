import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve as resolvePath } from 'path';
import type { Book, BookConfig } from '@/types/book';
import type { AppService } from '@/types/system';
import type { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { useReadEraImportJob } from '@/services/klib/readEraImportJob';

const alice = readFileSync(resolvePath(__dirname, '../fixtures/data/sample-alice.epub'));

const backup = async (docs: unknown[]): Promise<ArrayBuffer> => {
  const { configureZip } = await import('@/utils/zip');
  await configureZip();
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  await writer.add('docs_1.json', new TextReader(JSON.stringify(docs)));
  return (await writer.close()).arrayBuffer();
};

const doc = (
  id: string,
  data: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({
  uri: `sha-1:${id}`,
  data: { doc_format: 'EPUB', doc_title: id, doc_file_name_title: id, ...data },
  citations: [],
  bookmarks: [],
  reviews: [],
  links: [{ link_uri: id, file_name: `${id}.epub`, file_size: 1 }],
  ...extra,
});

const book = (hash: string, extra: Partial<Book> = {}): Book =>
  ({
    hash,
    format: 'EPUB',
    title: hash,
    author: '',
    originalFilename: `${hash}.epub`,
    createdAt: 1,
    updatedAt: 1000,
    ...extra,
  }) as Book;

const xPath = '/body/DocFragment[5]/body/body/div/div/div/p[1]/text().0';

const setup = (books: Book[], configs: Record<string, BookConfig>) => {
  const service = {
    loadBookConfig: async ({ hash }: Book) => configs[hash] ?? { updatedAt: 0 },
    saveBookConfig: async ({ hash }: Book, config: BookConfig) => {
      configs[hash] = config;
    },
    loadBookContent: async (b: Book) => ({ book: b, file: new File([alice], 'alice.epub') }),
    resolveNativeBookFilePath: async () => null,
    getBookFileSize: async () => 1,
    saveLibraryBooks: vi.fn(async () => {}),
  };
  useLibraryStore.getState().setLibrary(books);
  const envConfig = { getAppService: async () => service } as unknown as EnvConfigType;
  const run = async (docs: unknown[]) => {
    await useReadEraImportJob
      .getState()
      .start(service as unknown as AppService, envConfig, await backup(docs));
    return useReadEraImportJob.getState();
  };
  return { service, run };
};

const row = (hash: string) => useLibraryStore.getState().library.find((b) => b.hash === hash)!;

describe('the whole-library ReadEra import', () => {
  beforeEach(() => useReadEraImportJob.getState().dismiss());

  it('finishes a book left half read in KLib, on the shelf and where it opens', async () => {
    const configs: Record<string, BookConfig> = {
      done: { updatedAt: 5, location: 'epubcfi(/6/2!/4/2)', progress: [50, 100] },
    };
    const { run, service } = setup([book('done', { progress: [50, 100] })], configs);
    const { status, summary } = await run([
      doc('done', {
        doc_have_read_time: 500,
        doc_last_read_time: 400,
        doc_position: JSON.stringify({ ratio: 1, page: 3, pagesCount: 100, xPath }),
      }),
    ]);
    expect(status).toBe('done');
    expect(summary).toMatchObject({ matched: 1, positions: 1, library: { haveRead: 1 } });
    expect(row('done')).toMatchObject({ readingStatus: 'finished', progress: [100, 100] });
    expect(configs['done']).toMatchObject({ progress: [100, 100], klibReadEraReadAt: 400 });
    expect(configs['done']!.location).toMatch(/^epubcfi\(\/6\/10!/);
    // Once for the statuses, once for the places: never once a book.
    expect(service.saveLibraryBooks).toHaveBeenCalledTimes(2);

    const before = row('done');
    await run([
      doc('done', {
        doc_have_read_time: 500,
        doc_last_read_time: 400,
        doc_position: JSON.stringify({ ratio: 1, page: 3, pagesCount: 100, xPath }),
      }),
    ]);
    expect(row('done')).toBe(before);
  }, 60000);

  it('gives the row of a book with new notes a later date, which Drive sync goes by', async () => {
    const { run } = setup([book('quoted')], {});
    const note = {
      note_uri: 'n1',
      note_body: 'Alice was beginning to get very tired of sitting by her sister on the bank',
      note_mark: 1,
      note_insert_time: 1,
      note_modified_time: 1,
      note_data: JSON.stringify({ xPath: xPath.replace('[5]', '[4]') }),
    };
    const { summary } = await run([doc('quoted', {}, { citations: [note] })]);
    expect(summary!.notesAdded).toBe(1);
    expect(row('quoted').updatedAt).toBe(1001);
  }, 60000);

  it('keeps the order the books were read in', async () => {
    const { run } = setup(
      [
        book('kept', { updatedAt: 900 }),
        book('a'),
        book('b'),
        book('c'),
        // Read in KLib since the others were added.
        book('reading', { updatedAt: 5000, progress: [80, 100] }),
      ],
      {},
    );
    const read = (at: number) => ({
      doc_last_read_time: at,
      doc_position: JSON.stringify({ ratio: 0.5, page: 1, pagesCount: 2 }),
    });
    await run([
      doc('a', read(20)),
      doc('b', read(30)),
      doc('c', read(10)),
      doc('kept'),
      doc('reading', { ...read(40), doc_favorites_time: 1 }),
    ]);
    const order = [...useLibraryStore.getState().library]
      .sort((x, y) => y.updatedAt - x.updatedAt)
      .map((b) => b.hash);
    expect(order).toEqual(['reading', 'b', 'a', 'c', 'kept']);
    expect(row('kept').updatedAt).toBe(900);
  }, 60000);
});
