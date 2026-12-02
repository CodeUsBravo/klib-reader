import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { docToHtml } from '@/services/klib/doc';
import { convertToEpub } from '@/services/send/conversion/convertToEpub';
import { SUPPORTED_BOOK_EXTS } from '@/services/constants';

// A Word 97-2003 document (saved by LibreOffice) with a title, an author,
// headings, Portuguese, Russian and Japanese text, a list, a table and a footnote.
const fixture = () =>
  new Uint8Array(readFileSync(resolve(__dirname, '../fixtures/data/klib-word97.doc')));

const bytes = (text: string) => new TextEncoder().encode(text);

/** The fixture with the WordDocument stream's FIB flags changed. */
const withFibFlags = (set: number) => {
  const data = fixture();
  const fib = data.findIndex(
    (_byte, index) => index % 512 === 0 && data[index] === 0xec && data[index + 1] === 0xa5,
  );
  data[fib + 0x0a] = (data[fib + 0x0a] ?? 0) | (set & 0xff);
  data[fib + 0x0b] = (data[fib + 0x0b] ?? 0) | (set >> 8);
  return data;
};

describe('KLib .doc reader', () => {
  it('reads the text, with headings from the Heading styles', () => {
    const { html } = docToHtml(fixture());
    expect(html).toContain('<h1>Capítulo I</h1>');
    expect(html).toContain('<h2>Secção 1.1</h2>');
    expect(html).toContain(
      '<p>O meu amigo Jacinto nasceu num palácio, com cento e nove contos de renda.</p>',
    );
    expect(html).toContain(
      '<p>Ação, coração — “aspas” e ‘simples’. Привет, мир. 日本語のテキスト.</p>',
    );
    expect(html).toContain('<p>Primeiro item</p>');
  });

  it('leaves the footnote out of the text', () => {
    expect(docToHtml(fixture()).html).not.toContain('nota de rodapé');
  });

  it('reads the title and author from the document properties', () => {
    const { title, author } = docToHtml(fixture());
    expect(title).toBe('A Cidade e as Serras');
    expect(author).toBe('Eça de Queirós');
  });

  it('reads an RTF saved as .doc', () => {
    const doc = docToHtml(bytes("{\\rtf1\\ansi Ol\\'e1\\par}"));
    expect(doc.html).toBe('<p>Olá</p>');
  });

  it('passes on a web page saved as .doc', () => {
    const doc = docToHtml(bytes('<html><body><p>Página</p></body></html>'));
    expect(doc.isHtml).toBe(true);
    expect(doc.html).toContain('<p>Página</p>');
  });

  it('says why it cannot read a file', () => {
    expect(() => docToHtml(bytes('not a document'))).toThrow('Not a Word document');
    expect(() => docToHtml(withFibFlags(0x0100))).toThrow('The document is password-protected');
  });

  it('is offered by the file pickers', () => {
    expect(SUPPORTED_BOOK_EXTS).toContain('doc');
  });
});

describe('.doc to EPUB', () => {
  it('names the book from the document properties', async () => {
    const data = fixture();
    const book = await convertToEpub({
      kind: 'doc',
      bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      fileName: 'livro.doc',
    });
    expect(book.title).toBe('A Cidade e as Serras');
    expect(book.author).toBe('Eça de Queirós');
    expect(book.file.size).toBeGreaterThan(0);
  });

  it('fails with the reason when the document cannot be read', async () => {
    const data = withFibFlags(0x0100);
    await expect(
      convertToEpub({ kind: 'doc', bytes: data.buffer as ArrayBuffer, fileName: 'x.doc' }),
    ).rejects.toThrow('The document is password-protected');
  });
});
