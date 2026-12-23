import { describe, expect, it, vi } from 'vitest';
import type { Book, BookNote } from '@/types/book';
import {
  extraKLibCopies,
  findKLibDuplicates,
  findNewKLibCopies,
  groupKLibSameBooks,
  knownKLibFiles,
  klibPathKey,
  matchesKLibFilter,
  planKLibRemoval,
  removeKLibCopies,
  type KLibDuplicatesReader,
  type KLibRemovalTools,
} from '@/services/klib/duplicates';
import { memoryFs, type MemoryFs } from './klibMemoryFs';

let nextHash = 0;
const book = (title: string, author: string, extra: Partial<Book> = {}): Book =>
  ({
    hash: `h${++nextHash}`,
    title,
    author,
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...extra,
  }) as Book;

const inLanguage = (language: string | string[]): Partial<Book> => ({
  metadata: { title: '', author: '', language } as Book['metadata'],
});
const inSeries = (series: string, seriesIndex: number): Partial<Book> => ({
  metadata: { title: '', author: '', language: 'en', series, seriesIndex } as Book['metadata'],
});

/** The titles found together, each group sorted. */
const titlesOf = (books: Book[]) =>
  groupKLibSameBooks(books).map((group) => group.books.map((b) => b.title).sort());
const areSame = (a: Book, b: Book) => groupKLibSameBooks([a, b]).length === 1;

describe('KLib duplicates: the same title and author', () => {
  it.each([
    [
      'another format',
      book('Dune', 'Frank Herbert'),
      book('Dune', 'Frank Herbert', { format: 'PDF' }),
    ],
    [
      'case, accents and punctuation',
      book('A Fundação!', 'José Régio'),
      book('a fundacao', 'JOSE REGIO'),
    ],
    ['last name first', book('Dune', 'Herbert, Frank'), book('Dune', 'Frank Herbert')],
    ['initials', book('The Hobbit', 'J. R. R. Tolkien'), book('The Hobbit', 'J.R.R. Tolkien')],
    ['a co-author', book('Dune', 'Frank Herbert'), book('Dune', 'Frank Herbert & Brian Herbert')],
    ['an article at the end', book('Hobbit, The', 'Tolkien'), book('The Hobbit', 'Tolkien')],
    [
      'store brackets',
      book('Dune (Portuguese Edition) [Retail]', 'Herbert'),
      book('Dune', 'Herbert'),
    ],
    ['a series bracket', book('Mort (Discworld, #4)', 'Pratchett'), book('Mort', 'Pratchett')],
    ['volume wording', book('Naruto Vol. 03', 'Kishimoto'), book('Naruto, Volume 3', 'Kishimoto')],
    ['a subtitle', book('Sapiens: A Brief History', 'Harari'), book('Sapiens', 'Harari')],
    [
      'regions of a language',
      book('Dune', 'H H', inLanguage('en-US')),
      book('Dune', 'H H', inLanguage('eng')),
    ],
    ['other scripts', book('三体', '刘慈欣'), book('三体', '刘慈欣', { format: 'MOBI' })],
  ])('finds %s', (_name, a, b) => {
    expect(areSame(a, b)).toBe(true);
  });

  it.each([
    ['another author', book('Poems', 'Emily Dickinson'), book('Poems', 'John Keats')],
    ['a shared last name', book('It', 'Stephen King'), book('It', 'Tabitha King')],
    ['another volume', book('Naruto 1', 'Kishimoto'), book('Naruto 2', 'Kishimoto')],
    ['another volume in brackets', book('Naruto (Vol. 1)', 'K K'), book('Naruto (Vol. 2)', 'K K')],
    ['parts in words', book('Emma (Part One)', 'Austen'), book('Emma (Part Two)', 'Austen')],
    [
      'the series name in brackets',
      book('Naruto (Naruto 1)', 'K K'),
      book('Naruto (Naruto 2)', 'K K'),
    ],
    [
      'another place in the series',
      book('Saga', 'Vaughan', inSeries('Saga', 1)),
      book('Saga', 'Vaughan', inSeries('Saga', 2)),
    ],
    [
      'a translation',
      book('Dune', 'Herbert', inLanguage('en')),
      book('Dune', 'Herbert', inLanguage('pt-BR')),
    ],
    ['a numbered subtitle', book('Saga', 'Vaughan'), book('Saga: Volume 2', 'Vaughan')],
    ['the audiobook', book('Dune', 'Herbert'), book('Dune', 'Herbert', { format: 'AUDIO' })],
    ['books with no title', book('Untitled', ''), book('untitled', 'Unknown')],
    ['a deleted book', book('Dune', 'Herbert'), book('Dune', 'Herbert', { deletedAt: 5 })],
    [
      'a stream',
      book('Dune', 'Herbert', { format: 'ABS' }),
      book('Dune', 'Herbert', { format: 'ABS' }),
    ],
  ])('keeps apart %s', (_name, a, b) => {
    expect(areSame(a, b)).toBe(false);
  });

  it('does not take a series for one book because they share the part before the colon', () => {
    expect(
      titlesOf([
        book('Star Wars', 'Zahn'),
        book('Star Wars: Thrawn', 'Zahn'),
        book('Star Wars: Heir to the Empire', 'Zahn'),
      ]),
    ).toEqual([]);
  });

  it('does not join two books through one that names no author', () => {
    const books = [book('Poems', ''), book('Poems', 'Keats'), book('Poems', 'Emily Dickinson')];
    expect(titlesOf(books)).toEqual([]);
    expect(titlesOf(books.slice(0, 2))).toEqual([['Poems', 'Poems']]);
  });

  it('is sure only of equal titles by known authors', () => {
    const sure = (a: Book, b: Book) => groupKLibSameBooks([a, b])[0]!.sure;
    expect(sure(book('Dune', 'Herbert'), book('DUNE', 'Frank Herbert'))).toBe(true);
    expect(sure(book('Dune', 'Herbert'), book('Dune', 'Unknown'))).toBe(false);
    expect(sure(book('Sapiens', 'Harari'), book('Sapiens: A Brief History', 'Harari'))).toBe(false);
  });

  it('groups thousands of books quickly', () => {
    const library = Array.from({ length: 6000 }, (_, i) =>
      book(`The Long Story of Place ${i % 5000}`, `Author Number${i % 5000}`, inLanguage('en')),
    );
    const start = performance.now();
    expect(groupKLibSameBooks(library)).toHaveLength(1000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

// --- Files ------------------------------------------------------------------

/** Where KLib keeps its own file of a book, in these tests. */
const ownFile = (b: Book) => `/klib/${b.hash}/book.epub`;

const readerFor = (
  fs: MemoryFs,
  notes: Record<string, number> = {},
): KLibDuplicatesReader & { opened: string[] } => {
  const opened: string[] = [];
  return {
    opened,
    async openFile(path, own) {
      opened.push(path);
      const content = fs.files.get(own ? `/klib/${path}` : path);
      if (content === undefined) throw new Error(`No ${path}`);
      return new File([content], path);
    },
    openBook: async (b) => new File([fs.files.get(ownFile(b))!], b.title),
    async getBookFileSize(b) {
      return fs.files.get(b.filePath || ownFile(b))?.length ?? null;
    },
    findOwnCopies: async (books) =>
      new Map(
        books.flatMap((b) => (fs.files.has(ownFile(b)) ? [[b.hash, `${b.hash}/book.epub`]] : [])),
      ),
    async loadNotes(b) {
      return Array.from(
        { length: notes[b.hash] ?? 0 },
        (_, i) => ({ id: `${i}`, type: 'annotation', text: 'x' }) as BookNote,
      );
    },
  };
};

describe('KLib duplicates: finding the files', () => {
  it('lists the extra files of a book, telling the same bytes from another version', async () => {
    const fs = memoryFs(['/b/dune.epub', '/b/copy.epub', '/b/old.epub']);
    fs.files.set('/b/copy.epub', fs.files.get('/b/dune.epub')!);
    const dune = book('Dune', 'Herbert', {
      filePath: '/b/dune.epub',
      altFilePaths: ['/b/copy.epub', '/b/old.epub', '/b/renamed-away.epub', '/b/pack.zip'],
    });
    const [group, ...more] = await findKLibDuplicates([dune], readerFor(fs));
    expect(more).toEqual([]);
    expect(group!.copies.map((c) => [c.path, c.extra, c.identical])).toEqual([
      ['/b/dune.epub', false, false],
      ['/b/copy.epub', true, true],
      ['/b/old.epub', true, false],
    ]);
    expect(group!.bestId).toBe(dune.hash);
    expect(matchesKLibFilter(group!, 'identical')).toBe(true);
    // The other version is the same title and author in another file.
    expect(matchesKLibFilter(group!, 'title')).toBe(true);
    const twins = { ...group!, copies: group!.copies.filter((c) => !c.extra || c.identical) };
    expect(matchesKLibFilter(twins, 'title')).toBe(false);
    expect(extraKLibCopies([group!], 'identical')).toEqual([`${dune.hash}|/b/copy.epub`]);
  });

  it("says KLib's own copy is the book's file when the one in the folder is gone", async () => {
    const pdf = book('Dune', 'Herbert', { filePath: '/b/dune.pdf', format: 'PDF' });
    const gone = book('Dune', 'Herbert', { filePath: '/b/dune.epub' });
    const fs = memoryFs(['/b/dune.pdf', ownFile(gone)]);
    const reader = readerFor(fs);
    reader.getBookFileSize = async () => 10;
    const [group] = await findKLibDuplicates([pdf, gone], reader);
    expect(group!.copies.map((c) => [c.path, c.own])).toEqual([
      ['/b/dune.pdf', false],
      [null, true],
    ]);
  });

  it('never takes one file for two: other spellings, tracks, or a file another book reads', async () => {
    const fs = memoryFs([
      '/storage/emulated/0/a.epub',
      '/sdcard/a.epub',
      '/b/1.mp3',
      '/b/2.mp3',
      '/b/x.epub',
      '/b/y.epub',
    ]);
    const library = [
      book('A', 'Aa', { filePath: '/storage/emulated/0/a.epub', altFilePaths: ['/sdcard/a.epub'] }),
      book('B', 'Bb', { format: 'AUDIO', filePath: '/b/1.mp3', altFilePaths: ['/b/2.mp3'] }),
      book('X', 'Xx', { filePath: '/b/x.epub', altFilePaths: ['/b/y.epub'] }),
      book('Y', 'Yy', { filePath: '/b/y.epub' }),
    ];
    expect(await findKLibDuplicates(library, readerFor(fs))).toEqual([]);
    expect(klibPathKey('C:\\Books\\A.epub', true)).toBe(klibPathKey('c:/books/a.EPUB', true));
  });

  it('suggests the copy with notes, then the one read furthest, then EPUB on the device', async () => {
    const fs = memoryFs(['/b/a.pdf', '/b/a.epub', '/b/a.mobi']);
    const pdf = book('A', 'Aa', { format: 'PDF', filePath: '/b/a.pdf' });
    const epub = book('A', 'Aa', { filePath: '/b/a.epub' });
    const mobi = book('A', 'Aa', { format: 'MOBI', filePath: '/b/a.mobi' });
    const best = async (books: Book[], notes = {}) =>
      (await findKLibDuplicates(books, readerFor(fs, notes)))[0]!.bestId;
    expect(await best([pdf, epub, mobi])).toBe(epub.hash);
    expect(await best([pdf, epub, { ...mobi, progress: [40, 100] }])).toBe(mobi.hash);
    expect(await best([pdf, epub, mobi], { [pdf.hash]: 3 })).toBe(pdf.hash);
    expect(await best([{ ...epub, filePath: undefined }, mobi])).toBe(mobi.hash);
  });

  it('opens only the files of books that have a duplicate, and stops when told to', async () => {
    const fs = memoryFs(['/b/1.epub', '/b/2.epub', '/b/3.epub']);
    const library = ['1', '2', '3'].map((n) =>
      book(`Book ${n}`, 'Aa', { filePath: `/b/${n}.epub` }),
    );
    const reader = readerFor(fs);
    await findKLibDuplicates(library, reader);
    expect(reader.opened).toEqual([]);
    const controller = new AbortController();
    controller.abort();
    const twice = [...library, ...library.map((b) => ({ ...b, hash: `${b.hash}b` }))];
    expect(await findKLibDuplicates(twice, reader, { signal: controller.signal })).toEqual([]);
  });

  it('does not tick for removal the groups it is not sure of', async () => {
    const fs = memoryFs(['/b/1.epub', '/b/2.epub']);
    const library = [
      book('Sapiens', 'Harari', { filePath: '/b/1.epub' }),
      book('Sapiens: A Brief History', 'Harari', { filePath: '/b/2.epub' }),
    ];
    const groups = await findKLibDuplicates(library, readerFor(fs));
    expect(groups).toHaveLength(1);
    expect(extraKLibCopies(groups, 'all')).toEqual([]);
  });
});

describe('KLib duplicates: after an import', () => {
  const added = async (before: Book[], after: Book[], paths: string[]) => {
    const reader = readerFor(memoryFs(paths));
    const groups = await findNewKLibCopies(after, knownKLibFiles(before, true), reader, {
      ignoreCase: true,
    });
    return { titles: groups.map((group) => group.copies[0]!.book.title), opened: reader.opened };
  };
  const dune = book('Dune', 'Herbert', { filePath: '/b/dune.epub' });
  const second = '/new/Dune.epub';

  it('finds the second file, whether it took the entry over or got its own', async () => {
    const taken = { ...dune, filePath: second, altFilePaths: ['/b/dune.epub'] };
    const own = book('Dune', 'Herbert', { filePath: second });
    const paths = ['/b/dune.epub', second];
    expect((await added([dune], [taken], paths)).titles).toEqual(['Dune']);
    expect((await added([dune], [dune, own], paths)).titles).toEqual(['Dune']);
  });

  it('finds two files of a book that came in together', async () => {
    const own = book('Dune', 'Herbert', { filePath: second });
    expect((await added([], [dune, own], ['/b/dune.epub', second])).titles).toEqual(['Dune']);
  });

  it('says nothing of a file that only moved', async () => {
    const moved = { ...dune, filePath: second, altFilePaths: ['/b/dune.epub'] };
    expect((await added([dune], [moved], [second])).titles).toEqual([]);
  });

  it('says nothing of another format, or of a match it is not sure of', async () => {
    const pdf = book('Dune', 'Herbert', { format: 'PDF', filePath: '/new/dune.pdf' });
    const sub = book('Dune: The Novel', 'Herbert', { filePath: '/new/novel.epub' });
    expect((await added([dune], [dune, pdf], ['/b/dune.epub', '/new/dune.pdf'])).titles).toEqual(
      [],
    );
    expect((await added([dune], [dune, sub], ['/b/dune.epub', '/new/novel.epub'])).titles).toEqual(
      [],
    );
  });

  it("finds a second file KLib copied itself, and says nothing once it's known", async () => {
    const own = book('Dune', 'Herbert');
    const second = book('Dune', 'Herbert');
    const kept = `${own.hash}/book.epub`;
    const paths = [ownFile(own), ownFile(second), '/b/dune.epub'];
    // The newer copy took the entry over and the older one was kept.
    const taken = { ...second, klibKeptCopies: [kept] };
    expect((await added([own], [taken], paths)).titles).toEqual(['Dune']);
    expect((await added([taken], [taken], paths)).titles).toEqual([]);
    // The older one is read in its folder.
    const inFolder = { ...second, altFilePaths: ['/b/dune.epub'] };
    expect((await added([dune], [inFolder], paths)).titles).toEqual(['Dune']);
    // Two entries, both KLib's own copies.
    expect((await added([own], [own, second], paths)).titles).toEqual(['Dune']);
    // A synced book without a file here is no second file.
    expect((await added([own], [own, second], [ownFile(own)])).titles).toEqual([]);
  });

  it('leaves alone, unread, the copies that were there before', async () => {
    const old = { ...dune, altFilePaths: ['/b/copy.epub'] };
    const other = book('Emma', 'Austen', { filePath: '/new/emma.epub' });
    const paths = ['/b/dune.epub', '/b/copy.epub', '/new/emma.epub'];
    expect(await added([old], [old, other], paths)).toEqual({ titles: [], opened: [] });
  });
});

describe('KLib duplicates: removing', () => {
  const setUp = (library: Book[], fs: MemoryFs, over: Partial<KLibRemovalTools> = {}) => {
    const state = { library };
    const tools: KLibRemovalTools = {
      ops: fs,
      reader: readerFor(fs),
      getLibrary: () => state.library,
      updateBooks: vi.fn(async (books: Book[]) => {
        const byHash = new Map(books.map((b) => [b.hash, b]));
        state.library = state.library.map((b) => byHash.get(b.hash) ?? b);
      }),
      removeBooks: vi.fn(async (books: Book[]) => {
        const hashes = new Set(books.map((b) => b.hash));
        state.library = state.library.map((b) => (hashes.has(b.hash) ? { ...b, deletedAt: 9 } : b));
      }),
      readBookFrom: vi.fn(async () => {}),
      deleteOwnFile: vi.fn(async (path: string) => fs.remove(`/klib/${path}`, false)),
      ...over,
    };
    const run = async (ticked: (ids: string[]) => string[], deleteFiles = false) => {
      const groups = await findKLibDuplicates(state.library, readerFor(fs));
      const ids = groups.flatMap((g) => g.copies.map((c) => c.id));
      return removeKLibCopies(planKLibRemoval(groups, new Set(ticked(ids))), deleteFiles, tools);
    };
    return { state, tools, run };
  };
  const twins = (paths: string[]) => {
    const fs = memoryFs(paths);
    for (const path of paths) fs.files.set(path, 'the same bytes');
    return fs;
  };
  const dune = (over: Partial<Book> = {}) =>
    book('Dune', 'Herbert', { filePath: '/b/dune.epub', altFilePaths: ['/b/copy.epub'], ...over });

  it('deletes an extra file and forgets it; the book stays', async () => {
    const fs = twins(['/b/dune.epub', '/b/copy.epub']);
    const { state, tools, run } = setUp([dune()], fs);
    expect(await run((ids) => ids.slice(1))).toEqual({ removed: 1, failed: 0 });
    expect([...fs.files.keys()]).toEqual(['/b/dune.epub']);
    expect(state.library[0]!.altFilePaths).toBeUndefined();
    expect(tools.removeBooks).not.toHaveBeenCalled();
  });

  it('keeps the other file when that is the choice, and points the book at it first', async () => {
    const fs = twins(['/b/dune.epub', '/b/copy.epub']);
    const { state, run } = setUp([dune()], fs);
    const remove = fs.remove;
    fs.remove = async (...args) => {
      expect(state.library[0]!.filePath).toBe('/b/copy.epub');
      return remove(...args);
    };
    expect(await run((ids) => ids.slice(0, 1))).toEqual({ removed: 1, failed: 0 });
    expect([...fs.files.keys()]).toEqual(['/b/copy.epub']);
    expect(state.library[0]).toMatchObject({ filePath: '/b/copy.epub', altFilePaths: undefined });
  });

  it('does not delete a file that only looked identical', async () => {
    // Same size and same sampled bytes; one byte differs between the samples.
    const fs = memoryFs(['/b/dune.epub', '/b/copy.epub']);
    const bytes = 'a'.repeat(9000);
    fs.files.set('/b/dune.epub', bytes);
    fs.files.set('/b/copy.epub', `${bytes.slice(0, 8000)}b${bytes.slice(8001)}`);
    const { state, run } = setUp([dune()], fs);
    expect(await run((ids) => ids.slice(1))).toEqual({ removed: 0, failed: 1 });
    expect(fs.files.size).toBe(2);
    expect(state.library[0]!.altFilePaths).toEqual(['/b/copy.epub']);
  });

  it('puts the file back when both names turn out to be one file', async () => {
    const fs = twins(['/b/dune.epub', '/b/copy.epub']);
    // "copy" is another name of dune.epub: moving one moves the other.
    const { exists } = fs;
    fs.exists = async (path) => (path === '/b/dune.epub' ? exists('/b/copy.epub') : exists(path));
    const { run } = setUp([dune()], fs);
    expect(await run((ids) => ids.slice(1))).toEqual({ removed: 0, failed: 1 });
    expect([...fs.files.keys()].sort()).toEqual(['/b/copy.epub', '/b/dune.epub']);
  });

  it('takes a book out of the library and leaves its file, unless asked to delete it', async () => {
    const make = () => {
      const fs = memoryFs(['/b/a.epub', '/b/a.pdf']);
      const library = [
        book('A', 'Aa', { filePath: '/b/a.epub' }),
        book('A', 'Aa', { format: 'PDF', filePath: '/b/a.pdf' }),
      ];
      return { fs, ...setUp(library, fs) };
    };
    const kept = make();
    expect(await kept.run((ids) => ids.slice(1))).toEqual({ removed: 1, failed: 0 });
    expect(kept.fs.files.size).toBe(2);
    expect(kept.state.library.map((b) => !!b.deletedAt)).toEqual([false, true]);

    const deleted = make();
    expect(await deleted.run((ids) => ids.slice(1), true)).toEqual({ removed: 1, failed: 0 });
    expect([...deleted.fs.files.keys()]).toEqual(['/b/a.epub']);
  });

  it('keeps the book when its file cannot be deleted', async () => {
    const fs = memoryFs(['/b/a.epub', '/b/a.pdf']);
    fs.crossDevice.add('/b/a.pdf');
    const { state, tools, run } = setUp(
      [
        book('A', 'Aa', { filePath: '/b/a.epub' }),
        book('A', 'Aa', { format: 'PDF', filePath: '/b/a.pdf' }),
      ],
      fs,
    );
    expect(await run((ids) => ids.slice(1), true)).toEqual({ removed: 0, failed: 1 });
    expect(state.library.every((b) => !b.deletedAt)).toBe(true);
    expect(tools.removeBooks).not.toHaveBeenCalled();
  });

  it('counts a book the library could not remove as still there', async () => {
    const fs = memoryFs(['/b/a.epub', '/b/a.pdf']);
    const { state, run } = setUp(
      [
        book('A', 'Aa', { filePath: '/b/a.epub' }),
        book('A', 'Aa', { format: 'PDF', filePath: '/b/a.pdf' }),
      ],
      fs,
      { removeBooks: async () => {} },
    );
    expect(await run((ids) => ids.slice(1))).toEqual({ removed: 0, failed: 1 });
    expect(state.library.every((b) => !b.deletedAt)).toBe(true);
  });

  it('never deletes an archive or a file another book reads', async () => {
    const fs = memoryFs(['/b/a.epub', '/b/a.pdf', '/b/pack.zip', '/b/other.epub']);
    const { run } = setUp(
      [
        book('A', 'Aa', { filePath: '/b/a.epub' }),
        book('A', 'Aa', {
          format: 'PDF',
          filePath: '/b/a.pdf',
          altFilePaths: ['/b/pack.zip', '/b/other.epub'],
        }),
        book('Other', 'Oo', { filePath: '/b/other.epub' }),
      ],
      fs,
    );
    expect(await run((ids) => ids.slice(1), true)).toEqual({ removed: 1, failed: 0 });
    expect([...fs.files.keys()].sort()).toEqual(['/b/a.epub', '/b/other.epub', '/b/pack.zip']);
  });

  it('never lists or deletes the Word document a book was made from', async () => {
    const letter = {
      filePath: '/copies/Letter.epub',
      altFilePaths: ['/b/Letter.docx', '/b/L.rtf'],
    };
    const paths = ['/copies/Letter.epub', '/b/Letter.docx', '/b/L.rtf', '/b/Letter.epub'];
    const fs = memoryFs(paths);
    const made = book('Letter', 'Aa', letter);
    expect(await findKLibDuplicates([made], readerFor(fs))).toEqual([]);
    expect(await findNewKLibCopies([made], new Set(), readerFor(fs), { ignoreCase: true })).toEqual(
      [],
    );
    const { run } = setUp([book('Letter', 'Aa', { filePath: '/b/Letter.epub' }), made], fs);
    expect(await run((ids) => ids.slice(1), true)).toEqual({ removed: 1, failed: 0 });
    expect([...fs.files.keys()].sort()).toEqual(['/b/L.rtf', '/b/Letter.docx', '/b/Letter.epub']);
  });

  it("never lets KLib's own files of a book leave when the kept one is gone", async () => {
    const mine = book('Dune', 'Herbert');
    const fs = memoryFs([ownFile(mine), '/b/dune.epub']);
    const { state, tools, run } = setUp(
      [book('Dune', 'Herbert', { filePath: '/b/dune.epub' }), mine],
      fs,
    );
    const pick = (ids: string[]) => {
      fs.files.delete('/b/dune.epub');
      return ids.slice(1);
    };
    expect(await run(pick)).toEqual({ removed: 0, failed: 1 });
    expect(tools.removeBooks).not.toHaveBeenCalled();
    expect(state.library.every((b) => !b.deletedAt)).toBe(true);
  });

  it('removes nothing when every copy of a book is ticked', async () => {
    const fs = twins(['/b/dune.epub', '/b/copy.epub']);
    const { run } = setUp([dune()], fs);
    expect(await run((ids) => ids)).toEqual({ removed: 0, failed: 0 });
    expect(fs.files.size).toBe(2);
  });

  it('saves the library once however many files go', async () => {
    const paths = Array.from({ length: 50 }, (_, i) => [`/b/${i}.epub`, `/b/${i}-copy.epub`]);
    const fs = twins(paths.flat());
    const library = paths.map(([filePath, copy], i) =>
      book(`Book ${i}`, `Author${i}`, { filePath, altFilePaths: [copy!] }),
    );
    const { tools, run } = setUp(library, fs);
    expect(await run((ids) => ids.filter((id) => id.includes('|')))).toEqual({
      removed: 50,
      failed: 0,
    });
    expect(tools.updateBooks).toHaveBeenCalledTimes(1);
  });
});
