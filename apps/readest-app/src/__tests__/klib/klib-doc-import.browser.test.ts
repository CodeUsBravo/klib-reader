import { beforeEach, describe, expect, it } from 'vitest';
import { WebAppService } from '@/services/webAppService';
import type { Book } from '@/types/book';
import { DocumentLoader } from '@/libs/document';

// KLib Reader: old Word (.doc) and RTF documents import through the app as
// EPUBs with their title, author and headings (services/klib/doc.ts, rtf.ts).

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

describe('KLib Word and RTF import', () => {
  let service: WebAppService;

  beforeEach(async () => {
    await clearStore();
    service = new WebAppService();
    await service.init();
    await service.createDir('', 'Books', true);
  });

  for (const [name, as] of [
    ['klib-word97.doc', 'livro.doc'],
    ['klib-libreoffice.rtf', 'livro.rtf'],
  ] as const) {
    it(`imports ${as} as an EPUB with its title, author and contents`, async () => {
      const books: Book[] = [];
      const book = (await service.importBook(await fixture(name, as), books))!;
      expect(book.format).toBe('EPUB');
      expect(book.title).toBe('A Cidade e as Serras');
      expect(book.author).toBe('Eça de Queirós');

      const { file } = await service.loadBookContent(book);
      const { book: doc } = await new DocumentLoader(file).open();
      const labels = (doc.toc ?? []).flatMap(function walk(item): string[] {
        return [item.label.trim(), ...(item.subitems ?? []).flatMap(walk)];
      });
      expect(labels).toEqual(expect.arrayContaining(['Capítulo I', 'Secção 1.1']));
      const text = await doc.sections[0]!.createDocument().then((d) => d.body.textContent);
      expect(text).toContain('Ação, coração');
      expect(text).toContain('Привет, мир.');
    });
  }
});
