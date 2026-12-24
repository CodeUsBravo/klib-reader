import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

/** KLib Reader tests: a small real EPUB. Two with other text are other files of one book. */
export const makeEpub = async (title: string, text: string): Promise<Uint8Array> => {
  const zip = new ZipWriter(new Uint8ArrayWriter());
  const files: Record<string, string> = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>
<rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'content.opf': `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:isbn:9780000000001</dc:identifier>
<dc:title>${title}</dc:title><dc:creator>Author</dc:creator><dc:language>en</dc:language></metadata>
<manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
<spine><itemref idref="c"/></spine></package>`,
    'nav.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="c.xhtml">One</a></li></ol></nav></body></html>`,
    'c.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><p>${text}</p></body></html>`,
  };
  for (const [name, content] of Object.entries(files)) {
    await zip.add(name, new TextReader(content), { level: 0 });
  }
  return zip.close();
};
