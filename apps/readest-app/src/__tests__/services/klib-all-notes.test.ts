import { describe, expect, test } from 'vitest';
import type { Book, BookNote } from '@/types/book';
import {
  countNotes,
  filterGroups,
  findMatches,
  foldText,
  groupForBook,
  loadAllNotes,
  getCachedGroups,
} from '@/services/klib/allNotes';

const book = (hash: string, title: string, author = 'Author'): Book =>
  ({ hash, title, author, format: 'EPUB', createdAt: 0, updatedAt: 0 }) as Book;

let nextId = 0;
const note = (over: Partial<BookNote>): BookNote => ({
  id: `n${nextId++}`,
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2/1:0)',
  note: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('foldText and findMatches', () => {
  test('ignores case and accents', () => {
    expect(foldText('Ação Rápida')).toBe('acao rapida');
  });

  test('marks matches in the original text, accents included', () => {
    const text = 'A ação começou. Outra AÇÃO.';
    const ranges = findMatches(text, 'acao');
    expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(['ação', 'AÇÃO']);
  });

  test('marks every search word and merges overlaps', () => {
    const text = 'Mana Weaver rank';
    expect(findMatches(text, 'mana weaver').map(([s, e]) => text.slice(s, e))).toEqual([
      'Mana',
      'Weaver',
    ]);
    expect(findMatches(text, 'man mana')).toEqual([[0, 4]]);
  });

  test('handles characters outside the basic plane', () => {
    const text = '📚 livro';
    expect(findMatches(text, 'livro').map(([s, e]) => text.slice(s, e))).toEqual(['livro']);
  });
});

describe('groupForBook', () => {
  test('drops deleted notes, handwriting and empty entries, and sorts by position', () => {
    const later = note({ cfi: 'epubcfi(/6/8!/4/2/1:0)', text: 'second', updatedAt: 5 });
    const earlier = note({ cfi: 'epubcfi(/6/4!/4/2/1:0)', text: 'first', updatedAt: 9 });
    const group = groupForBook(book('a', 'A'), [
      later,
      earlier,
      note({ text: 'gone', deletedAt: 3 }),
      note({ type: 'ink', text: '' }),
      note({ type: 'annotation', text: '  ' }),
      note({ type: 'bookmark', text: '', cfi: 'epubcfi(/6/10!/4/2/1:0)' }),
    ]);
    expect(group?.notes.map((n) => n.text || 'bookmark')).toEqual(['first', 'second', 'bookmark']);
    expect(group?.lastUpdated).toBe(9);
  });

  test('a book without notes has no group', () => {
    expect(groupForBook(book('a', 'A'), [])).toBeNull();
    expect(groupForBook(book('a', 'A'), undefined)).toBeNull();
  });
});

describe('filterGroups', () => {
  const dune = groupForBook(book('d', 'Duna', 'Frank Herbert'), [
    note({ text: 'O medo mata a mente.', note: 'Litania' }),
    note({ text: 'Especiaria' }),
    note({ type: 'bookmark', text: 'Capítulo 2' }),
  ])!;
  const other = groupForBook(book('o', 'Outro livro'), [
    note({ text: 'A especiaria deve fluir' }),
  ])!;
  const groups = [dune, other];

  test('the kind filter keeps quotes, notes or bookmarks', () => {
    expect(filterGroups(groups, '', 'quotes').map((g) => g.notes.length)).toEqual([2, 1]);
    expect(filterGroups(groups, '', 'notes').map((g) => g.book.hash)).toEqual(['d']);
    expect(filterGroups(groups, '', 'bookmarks')[0]!.notes[0]!.text).toBe('Capítulo 2');
  });

  test('search looks in quotes and notes, across books', () => {
    const found = filterGroups(groups, 'ESPECIARIA', 'all');
    expect(found.map((g) => [g.book.hash, g.notes.length])).toEqual([
      ['d', 1],
      ['o', 1],
    ]);
    expect(filterGroups(groups, 'litania', 'all')[0]!.notes[0]!.text).toBe('O medo mata a mente.');
  });

  test('every word must match', () => {
    expect(filterGroups(groups, 'medo especiaria', 'all')).toEqual([]);
  });

  test('a title or author match keeps all of that book’s notes', () => {
    const found = filterGroups(groups, 'herbert', 'all');
    expect(found).toHaveLength(1);
    expect(found[0]!.bookMatched).toBe(true);
    expect(found[0]!.notes).toHaveLength(3);
  });

  test('counts quotes, notes and bookmarks', () => {
    expect(countNotes(dune.notes)).toEqual({ quotes: 2, notes: 1, bookmarks: 1 });
  });
});

describe('loadAllNotes', () => {
  test('reads every book, skips deleted and unreadable ones, newest first', async () => {
    const books = [
      book('old', 'Old'),
      book('new', 'New'),
      book('broken', 'Broken'),
      { ...book('deleted', 'Deleted'), deletedAt: 1 },
      book('empty', 'Empty'),
    ];
    const notesOf: Record<string, BookNote[]> = {
      old: [note({ text: 'x', updatedAt: 10 })],
      new: [note({ text: 'y', updatedAt: 20 })],
      deleted: [note({ text: 'z' })],
      empty: [],
    };
    const progress: number[] = [];
    const groups = await loadAllNotes(
      books,
      async (b) => {
        if (b.hash === 'broken') throw new Error('unreadable');
        return { booknotes: notesOf[b.hash] ?? [] };
      },
      { onProgress: (done) => progress.push(done), concurrency: 2 },
    );
    expect(groups.map((g) => g.book.hash)).toEqual(['new', 'old']);
    expect(progress).toEqual([1, 2, 3, 4]);
    expect(getCachedGroups()).toEqual(groups);
  });
});
