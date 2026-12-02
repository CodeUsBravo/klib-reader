import { beforeEach, describe, expect, it } from 'vitest';
import { WebAppService } from '@/services/webAppService';
import type { Book } from '@/types/book';
import { DocumentLoader } from '@/libs/document';

// KLib Reader: importing an archive through the app (AppService.importBook)
// adds the books inside it, and a comic as a CBZ (services/klib/archives.ts).

const fixture = async (name: string, as = name) => {
  const resp = await fetch(new URL(`../fixtures/data/${name}`, import.meta.url).href);
  return new File([await resp.arrayBuffer()], as);
};

const clearStore = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('AppFileSystem', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('files')) {
        request.result.createObjectStore('files', { keyPath: 'path' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    request.onerror = () => reject(request.error);
  });

describe('KLib archive import', () => {
  let service: WebAppService;

  beforeEach(async () => {
    await clearStore();
    service = new WebAppService();
    await service.init();
    await service.createDir('', 'Books', true);
  });

  it('imports a CB7 comic as a CBZ book', async () => {
    const books: Book[] = [];
    const book = await service.importBook(await fixture('klib-comic.cb7', 'Batman 1.cb7'), books);
    expect(book?.format).toBe('CBZ');
    expect(books).toHaveLength(1);
  });

  it('imports every book inside a 7z archive', async () => {
    const books: Book[] = [];
    const book = await service.importBook(await fixture('klib-books.7z'), books);
    expect(book).not.toBeNull();
    expect(books.map((b) => b.format).sort()).toEqual(['EPUB', 'EPUB']);
  });

  it('opens the imported comic again from the library', async () => {
    const books: Book[] = [];
    const book = (await service.importBook(await fixture('klib-comic.cb7', 'x.cb7'), books))!;
    const { file } = await service.loadBookContent(book);
    const { book: doc, format } = await new DocumentLoader(file).open();
    expect(format).toBe('CBZ');
    expect(doc.sections.length).toBe(3);
  });
});
