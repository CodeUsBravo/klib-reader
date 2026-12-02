import { describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import { importArchiveBooks, isKLibArchiveName } from '@/services/klib/archives';
import { SUPPORTED_BOOK_EXTS } from '@/services/constants';

describe('KLib archive import', () => {
  it('knows which files to unpack', () => {
    for (const name of ['Saga.cbr', 'livros.RAR', 'x.cb7', 'x.7z', 'Duna.epub.zip', 'a.zip']) {
      expect(isKLibArchiveName(name)).toBe(true);
    }
    for (const name of ['Duna.epub', 'comic.cbz', 'livro.fb2.zip', 'livro.fb.zip', 'zip']) {
      expect(isKLibArchiveName(name)).toBe(false);
    }
  });

  it('lets the pickers and folder import offer CBR, RAR, CB7 and 7z', () => {
    expect(SUPPORTED_BOOK_EXTS).toEqual(expect.arrayContaining(['cbr', 'rar', 'cb7', '7z', 'zip']));
  });

  it('imports every book from the archive and returns the first', async () => {
    const files = ['a.epub', 'b.pdf'].map((name) => new File(['x'], name));
    const importOne = vi.fn(async (file: File) => ({ hash: file.name }) as Book);
    expect(await importArchiveBooks(files, importOne)).toEqual({ hash: 'a.epub' });
    expect(importOne).toHaveBeenCalledTimes(2);
  });

  it('keeps going past a book that fails, and fails only when none could be imported', async () => {
    const files = ['bad.epub', 'good.epub'].map((name) => new File(['x'], name));
    const importOne = async (file: File) => {
      if (file.name === 'bad.epub') throw new Error('Unsupported or corrupted book file');
      return { hash: file.name } as Book;
    };
    expect(await importArchiveBooks(files, importOne)).toEqual({ hash: 'good.epub' });
    await expect(importArchiveBooks([files[0]!], importOne)).rejects.toThrow(
      'Unsupported or corrupted book file',
    );
  });
});
