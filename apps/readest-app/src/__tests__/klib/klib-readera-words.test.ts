import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve as resolvePath } from 'path';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import { DocumentLoader } from '@/libs/document';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { filterEntries } from '@/services/vocabulary/filter';
import { ankiCardOf, toCsv } from '@/services/vocabulary/export';
import { extractReadEraLibrary, parseReadEraWords, type ReadEraDoc } from '@/utils/readera';
import { importReadEraNotesIntoBook } from '@/services/klib/readEraLibrary';
import {
  importReadEraWords,
  importReadEraWordsForBook,
  placeReadEraWords,
  readEraSentence,
  readEraWordLang,
  readEraWordPlacesByDoc,
  unplacedReadEraWords,
} from '@/services/klib/readEraWords';

const ALICE_URI = 'sha-1:alice';
const ALICE_SENTENCE = 'Alice was beginning to get very tired of sitting by her sister on the bank';
const ALICE_XPATH = '/body/DocFragment[4]/body/body/div/div/div/p[1]/text().0';

const ctx = (uri: string, title: string, doc_uri?: string, xPath?: string) => ({
  ctx_uri: uri,
  ctx_title: title,
  ctx_position: JSON.stringify({ ratio: 0.1, page: 2, ...(xPath ? { xPath } : {}) }),
  ...(doc_uri ? { doc_uri } : {}),
});

const rawWord = (
  uri: string,
  title: string,
  data: Record<string, unknown> = {},
  ctxs: unknown[] = [],
) => ({
  uri,
  data: {
    word_uri: uri,
    word_key: title.toLowerCase(),
    word_title: title,
    group_id: 1,
    word_color: 4,
    word_lang: 'en',
    title_case: 0,
    word_insert_time: 1_700_000_000_000,
    word_modified_time: 1_700_000_100_000,
    ...data,
  },
  ctxs,
  forms: [{ form_uri: `${uri}-f`, form_key: title.toLowerCase(), form_title: title }],
});

const words = [
  rawWord(
    'w-tired',
    'tired',
    { doc_uri: ALICE_URI, word_comment: 'cansado\nfeeling worn out', tran_lang: 'en' },
    [ctx('c-tired', ALICE_SENTENCE, ALICE_URI, ALICE_XPATH)],
  ),
  rawWord('w-wander', 'Wander', { word_lang: 'en-US', doc_uri: 'sha-1:other' }, [
    ctx('c-wander-1', 'They wander the hills at dusk.', 'sha-1:other'),
    ctx('c-wander-2', 'Not all those who wander are lost.'),
  ]),
  rawWord('w-eng', 'quay', { word_lang: 'eng', word_comment: '  ' }),
  rawWord('w-gone', 'gone', { word_delete_time: 5 }),
];

const zip = async (files: Record<string, string>): Promise<ArrayBuffer> => {
  const { configureZip } = await import('@/utils/zip');
  await configureZip();
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
  return (await writer.close()).arrayBuffer();
};

const memoryApp = () => {
  const files: Record<string, string> = {};
  return {
    files,
    service: {
      exists: async (path: string) => path in files,
      readFile: async (path: string) => files[path]!,
      writeFile: async (path: string, _base: string, content: string) => {
        files[path] = content;
      },
    } as unknown as AppService,
  };
};

const aliceBuffer = () =>
  readFileSync(resolvePath(__dirname, '../fixtures/data/sample-alice.epub'));

beforeEach(() => {
  useVocabularyStore.setState({ entries: {}, loaded: false, loadedCount: 0, version: 0 });
});

describe('reading the dictionary of a backup', () => {
  it('keeps each word with its note, sentences and books, and skips deleted words', async () => {
    const data = await zip({
      'docs_1.json': JSON.stringify([{ uri: ALICE_URI, data: { doc_title: 'Alice' } }]),
      'words.json': JSON.stringify(words),
    });
    const content = await extractReadEraLibrary(data);
    const parsed = parseReadEraWords(content!);
    expect(parsed.map((w) => w.word)).toEqual(['tired', 'Wander', 'quay']);
    expect(parsed[0]).toMatchObject({
      note: 'cansado\nfeeling worn out',
      docUri: ALICE_URI,
      contexts: [{ text: ALICE_SENTENCE, docUri: ALICE_URI, position: { xPath: ALICE_XPATH } }],
    });
    // A note of only spaces is no note.
    expect(parsed[2]!.note).toBeUndefined();
  });

  it('files every English tag under en, and keeps sentences whole up to the limit', () => {
    expect(['en', 'en-US', 'EN', 'eng'].map(readEraWordLang)).toEqual(['en', 'en', 'en', 'en']);
    expect(readEraWordLang(undefined)).toBe('und');
    const long = `${'word '.repeat(80)}needle ${'word '.repeat(80)}`;
    const cut = readEraSentence(long, 'needle');
    expect(cut.length).toBeLessThanOrEqual(302);
    expect(cut).toContain('needle');
    expect(readEraSentence('  two\n lines ', 'two')).toBe('two lines');
  });
});

describe("bringing the words into KLib's Dictionary", () => {
  const parsed = parseReadEraWords(JSON.stringify({ words }));
  const bookOf = (uri?: string) =>
    uri === ALICE_URI
      ? { hash: 'alice', title: 'Alice in Wonderland', author: 'Lewis Carroll' }
      : uri === 'sha-1:other'
        ? { title: 'Hills' }
        : undefined;

  it('adds the words with notes and sentences, once', async () => {
    const app = memoryApp();
    const first = await importReadEraWords(app.service, parsed, bookOf);
    expect(first).toEqual({ words: 3, withNotes: 1, added: 3 });
    const { entries } = useVocabularyStore.getState();
    expect(entries['en:tired']).toMatchObject({
      word: 'tired',
      note: 'cansado\nfeeling worn out',
      createdAt: 1_700_000_000_000,
      occurrences: [
        { sentence: ALICE_SENTENCE, bookHash: 'alice', bookTitle: 'Alice in Wonderland' },
      ],
    });
    // A sentence that names no book is in the book the word was saved in.
    expect(entries['en:wander']!.occurrences.map((o) => o.bookTitle)).toEqual(['Hills', 'Hills']);
    // Saved to the Dictionary's file.
    expect(app.files['vocabulary.json']).toContain('cansado');

    const again = await importReadEraWords(app.service, parsed, bookOf);
    expect(again.added).toBe(0);
    expect(useVocabularyStore.getState().entries['en:tired']!.occurrences).toHaveLength(1);
  });

  it("keeps the reader's own note and gives a sentence its book on a later import", async () => {
    const app = memoryApp();
    await importReadEraWords(app.service, parsed, () => undefined);
    const store = useVocabularyStore.getState();
    store.setNote('en:tired', 'my own words');
    expect(useVocabularyStore.getState().entries['en:tired']!.occurrences[0]!.bookHash).toBe(
      undefined,
    );
    await importReadEraWords(app.service, parsed, bookOf);
    const tired = useVocabularyStore.getState().entries['en:tired']!;
    expect(tired.note).toBe('my own words');
    expect(tired.occurrences).toHaveLength(1);
    expect(tired.occurrences[0]!.bookHash).toBe('alice');
  });

  it('finds words by their note, and exports the note', async () => {
    await importReadEraWords(memoryApp().service, parsed, bookOf);
    const all = Object.values(useVocabularyStore.getState().entries);
    expect(filterEntries(all, { query: 'cansado' }).map((e) => e.key)).toEqual(['tired']);
    const tired = all.find((e) => e.key === 'tired')!;
    expect(ankiCardOf(tired).back).toContain('cansado<br>feeling worn out');
    expect(toCsv([tired])).toContain('"cansado\nfeeling worn out"');
  });
});

describe('placing the sentences in their book', () => {
  const parsed = parseReadEraWords(JSON.stringify({ words }));
  const bookOf = (uri?: string) =>
    uri === ALICE_URI ? { hash: 'alice', title: 'Alice' } : undefined;

  it('gives a found sentence its place, and none to one it cannot find', async () => {
    await importReadEraWords(memoryApp().service, parsed, bookOf);
    const places = readEraWordPlacesByDoc(parsed).get(ALICE_URI) ?? [];
    const lost = {
      ...places[0]!,
      sentence: 'A sentence that is in no book at all.',
      note: {
        ...places[0]!.note,
        uri: 'c-lost',
        body: 'A sentence that is in no book at all.',
        position: { xPath: '/body/DocFragment[4]/body/body/div/div/div/p[900]/text().0' },
      },
    };
    expect(unplacedReadEraWords(places, 'alice')).toHaveLength(1);
    const { book } = await new DocumentLoader(new File([aliceBuffer()], 'alice.epub')).open();
    const placed = await placeReadEraWords(book, 'alice', [...places, lost]);
    expect(placed).toBe(1);
    const occ = useVocabularyStore.getState().entries['en:tired']!.occurrences[0]!;
    expect(occ.cfi).toMatch(/^epubcfi\(/);
    expect(unplacedReadEraWords(places, 'alice')).toHaveLength(0);
  }, 60000);

  it('opens a book with only dictionary sentences to place', async () => {
    await importReadEraWords(memoryApp().service, parsed, bookOf);
    let config: BookConfig = { updatedAt: 0 };
    let opened = 0;
    const app = {
      loadBookConfig: async () => config,
      saveBookConfig: async (_book: Book, next: BookConfig) => {
        config = next;
      },
      loadBookContent: async (b: Book) => {
        opened += 1;
        return { book: b, file: new File([aliceBuffer()], 'alice.epub') };
      },
      resolveNativeBookFilePath: async () => null,
    };
    const doc: ReadEraDoc = { uri: ALICE_URI, citations: [], bookmarks: [] };
    const places = unplacedReadEraWords(readEraWordPlacesByDoc(parsed).get(ALICE_URI)!, 'alice');
    const result = await importReadEraNotesIntoBook(
      app,
      {} as SystemSettings,
      { hash: 'alice', title: 'Alice', format: 'EPUB' } as Book,
      doc,
      places,
    );
    expect(opened).toBe(1);
    expect(result).toMatchObject({ added: 0, wordsPlaced: 1 });
    expect(config.booknotes).toBeUndefined();
  }, 60000);

  it("brings one book's words in the reader's per-book import", async () => {
    const { book } = await new DocumentLoader(new File([aliceBuffer()], 'alice.epub')).open();
    const count = await importReadEraWordsForBook(
      memoryApp().service,
      book,
      { hash: 'alice', title: 'Alice' },
      { uri: ALICE_URI, citations: [], bookmarks: [] },
      [{ uri: ALICE_URI, title: 'Alice', citations: [], bookmarks: [] }],
      parsed,
    );
    expect(count).toBe(1);
    const { entries } = useVocabularyStore.getState();
    expect(Object.keys(entries)).toEqual(['en:tired']);
    expect(entries['en:tired']!.occurrences[0]!.cfi).toMatch(/^epubcfi\(/);
  }, 60000);
});
