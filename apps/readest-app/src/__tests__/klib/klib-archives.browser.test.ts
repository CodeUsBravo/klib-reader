import { describe, expect, it } from 'vitest';
import { listArchive, unpackArchive } from '@/services/klib/archives';
import { DocumentLoader } from '@/libs/document';
import { configureZip } from '@/utils/zip';

// KLib Reader: books inside ZIP/RAR/7z archives, and CBR/CB7 comics
// (services/klib/archives.ts). Runs in a real browser: RAR and 7z are read by
// libarchive.js (WebAssembly in a worker) from public/klib/libarchive.
// Fixtures: klib-libarchive-rar4.rar and klib-libarchive-rar5-solid.rar are
// libarchive's own test archives (BSD licence: test_read_format_rar.rar and
// test_read_format_rar5_solid.rar); klib-comic.cb7 (three 1x1 PNG pages and a
// .DS_Store) and klib-books.7z (an EPUB and a TXT in Livros/, plus an .nfo and
// a PNG) were made with py7zr.

const fixture = async (name: string, as = name) => {
  const resp = await fetch(new URL(`../fixtures/data/${name}`, import.meta.url).href);
  return new File([await resp.arrayBuffer()], as);
};

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const makeZip = async (files: { data: Blob; path: string }[], name: string) => {
  await configureZip();
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const { data, path } of files) await writer.add(path, new BlobReader(data));
  return new File([await writer.close()], name);
};

describe('KLib archives', () => {
  it('reads RAR 4 and solid RAR 5 archives', async () => {
    const rar4 = await listArchive(await fixture('klib-libarchive-rar4.rar'));
    expect(rar4.map((e) => e.path)).toEqual(['test.txt', 'testdir/test.txt']);
    const solid = await listArchive(await fixture('klib-libarchive-rar5-solid.rar'));
    expect(solid.length).toBeGreaterThan(0);
    expect((await solid[0]!.read()).size).toBeGreaterThan(0);
  });

  it('turns a CB7 comic into a CBZ the reader opens, pages in order', async () => {
    const [cbz, ...rest] = (await unpackArchive(await fixture('klib-comic.cb7', 'Batman 1.cb7')))!;
    expect(rest).toEqual([]);
    expect(cbz!.name).toBe('Batman 1.cbz');
    const { book, format } = await new DocumentLoader(cbz!).open();
    expect(format).toBe('CBZ');
    expect(book.sections.length).toBe(3);
    await configureZip();
    const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
    const names = (await new ZipReader(new BlobReader(cbz!)).getEntries()).map((e) => e.filename);
    expect(names).toEqual(['Batman/p1.png', 'Batman/p2.png', 'Batman/p10.png']);
  });

  it('turns a CBR comic into a CBZ too', async () => {
    // A RAR can't be made here, so this CBR holds ZIP data: libarchive goes by
    // the content, not the name, and it takes the same path as a real CBR.
    const pages = [1, 2].map((n) => ({ data: new Blob([PNG]), path: `${n}.png` }));
    const cbr = new File([await makeZip(pages, 'x.zip')], 'Saga 1.cbr');
    const [cbz] = (await unpackArchive(cbr))!;
    expect(cbz!.name).toBe('Saga 1.cbz');
    expect((await new DocumentLoader(cbz!).open()).format).toBe('CBZ');
  });

  it('takes every book out of a 7z archive and leaves the rest', async () => {
    const books = (await unpackArchive(await fixture('klib-books.7z')))!;
    expect(books.map((b) => b.name).sort()).toEqual(['Conto curto.epub', 'conto.txt']);
    const epub = books.find((b) => b.name === 'Conto curto.epub')!;
    expect(epub.size).toBe((await fixture('repro-3683.epub')).size);
    expect((await new DocumentLoader(epub).open()).format).toBe('EPUB');
  });

  it('takes the text files out of a RAR', async () => {
    const books = (await unpackArchive(await fixture('klib-libarchive-rar4.rar')))!;
    expect(books.map((b) => b.name)).toEqual(['test.txt', 'test.txt']);
  });

  it('says so when an archive holds no books', async () => {
    const pics = new File(
      [await makeZip([{ data: new Blob(['oi']), path: 'notas.nfo' }], 'x.zip')],
      'nada.rar',
    );
    await expect(unpackArchive(pics)).rejects.toThrow('No books found in the archive');
  });

  it('takes a book out of a ZIP', async () => {
    const epub = await fixture('repro-3683.epub');
    const zip = await makeZip([{ data: epub, path: 'Conto.epub' }], 'Conto.epub.zip');
    const [book] = (await unpackArchive(zip))!;
    expect(book!.name).toBe('Conto.epub');
    expect(book!.size).toBe(epub.size);
  });

  it('leaves alone a ZIP that is already a book: an EPUB, or a comic of images', async () => {
    expect(await unpackArchive(await fixture('repro-3683.epub', 'Conto.zip'))).toBeNull();
    const pages = [1, 2].map((n) => ({ data: new Blob([PNG]), path: `${n}.png` }));
    expect(await unpackArchive(await makeZip(pages, 'comic.zip'))).toBeNull();
  });
});
