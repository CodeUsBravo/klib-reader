import { describe, expect, it } from 'vitest';
import { rtfToHtml } from '@/services/klib/rtf';
import { convertToEpub } from '@/services/send/conversion/convertToEpub';

/** The bytes of an RTF written with only ASCII, as real RTF files are. */
const bytes = (rtf: string) => Uint8Array.from(rtf, (c) => c.charCodeAt(0));

// The header Word writes, cut down: font, colour and style tables, the
// generator and the document's properties.
const WORD_HEADER =
  '{\\rtf1\\adeflang1025\\ansi\\ansicpg1252\\uc1\\adeff31507\\deff0' +
  '{\\fonttbl{\\f0\\fbidi \\froman\\fcharset0\\fprq2{\\*\\panose 02020603050405020304}Times New Roman;}' +
  '{\\f1\\fbidi \\fswiss\\fcharset0\\fprq2 Calibri;}' +
  '{\\f2\\fbidi \\froman\\fcharset204\\fprq2 Times New Roman Cyr;}}' +
  '{\\colortbl;\\red0\\green0\\blue0;\\red255\\green0\\blue0;}' +
  '{\\*\\defchp \\f31506\\fs22 }' +
  '{\\stylesheet{\\ql \\li0\\ri0\\widctlpar\\rtlch\\fcs1 \\af0 \\ltrch\\fcs0 \\f1\\fs22 \\snext0 \\sqformat \\spriority0 Normal;}' +
  '{\\s1\\ql \\keepn\\outlinelevel0\\rtlch\\fcs1 \\ab \\ltrch\\fcs0 \\b\\fs32 \\sbasedon0 \\snext0 \\sqformat heading 1;}' +
  "{\\s2\\ql \\keepn\\rtlch\\fcs1 \\ab \\ltrch\\fcs0 \\b\\fs28 \\sbasedon0 \\snext0 T\\'edtulo 2;}" +
  '{\\*\\cs10 \\additive \\ssemihidden Default Paragraph Font;}}' +
  '{\\*\\generator Microsoft Word 16;}' +
  "{\\info{\\title A Cidade e as Serras}{\\author E\\'e7a de Queir\\'f3s}{\\operator Someone}" +
  '{\\creatim\\yr2024\\mo1\\dy2\\hr3\\min4}{\\*\\company ACME}}' +
  '{\\*\\xmlnstbl {\\xmlns1 http://schemas.microsoft.com/office/word/2003/wordml}}' +
  '\\paperw11906\\paperh16838\\margl1701\\margr1701 ';

describe('KLib RTF reader', () => {
  it('keeps accented letters written as code page bytes', () => {
    const { html } = rtfToHtml(
      bytes("{\\rtf1\\ansi\\ansicpg1252\\deff0 Na\\'e7\\'e3o, cora\\'e7\\'e3o e p\\'e3o.\\par}"),
    );
    expect(html).toBe('<p>Nação, coração e pão.</p>');
  });

  it('reads Unicode characters and skips their fallback text', () => {
    const { html } = rtfToHtml(
      bytes("{\\rtf1\\ansi\\uc1 Fim\\u8212\\'97ou n\\u227?o\\u8230?\\uc0\\u8220 x\\u8221 \\par}"),
    );
    expect(html).toBe('<p>Fim—ou não…“x”</p>');
  });

  it('reads negative \\u values as the characters above 32767', () => {
    const { html } = rtfToHtml(bytes('{\\rtf1\\ansi \\u-3913?\\par}'));
    expect(html).toBe(`<p>${String.fromCharCode(65536 - 3913)}</p>`);
  });

  it('leaves font, colour and style tables, the generator and properties out of the text', () => {
    const { html } = rtfToHtml(
      bytes(`${WORD_HEADER}\\pard\\plain \\f1 Primeiro par\\'e1grafo.\\par}`),
    );
    expect(html).toBe('<p>Primeiro parágrafo.</p>');
  });

  it('takes the title and author from the document properties', () => {
    const { title, author } = rtfToHtml(bytes(`${WORD_HEADER}\\pard Texto.\\par}`));
    expect(title).toBe('A Cidade e as Serras');
    expect(author).toBe('Eça de Queirós');
  });

  it('keeps bold, italic, underline, strikethrough and superscript', () => {
    const { html } = rtfToHtml(
      bytes(
        "{\\rtf1\\ansi Um {\\b negrito} e {\\i it\\'e1lico}, \\ul sublinhado\\ulnone , " +
          '{\\strike riscado} e 1{\\super o}.\\par}',
      ),
    );
    expect(html).toBe(
      '<p>Um <b>negrito</b> e <i>itálico</i>, <u>sublinhado</u>, <s>riscado</s> e 1<sup>o</sup>.</p>',
    );
  });

  it('turns \\b0 and \\plain back to plain text', () => {
    const { html } = rtfToHtml(bytes('{\\rtf1\\ansi \\b Forte\\b0  fraco \\i x\\plain  y\\par}'));
    expect(html).toBe('<p><b>Forte</b> fraco <i>x</i> y</p>');
  });

  it('makes headings from the outline level or the style name', () => {
    const { html } = rtfToHtml(
      bytes(
        `${WORD_HEADER}\\pard\\plain \\s1\\outlinelevel0 Cap\\'edtulo I\\par` +
          '\\pard\\plain \\s2 A serra\\par' +
          '\\pard\\plain Texto corrido.\\par}',
      ),
    );
    expect(html).toBe('<h1>Capítulo I</h1>\n<h2>A serra</h2>\n<p>Texto corrido.</p>');
  });

  it('reads text in a font with its own character set (Cyrillic)', () => {
    // "Привет" in Windows-1251.
    const { html } = rtfToHtml(
      bytes(`${WORD_HEADER}\\pard\\plain {\\f2 \\'cf\\'f0\\'e8\\'e2\\'e5\\'f2} mundo\\par}`),
    );
    expect(html).toBe('<p>Привет mundo</p>');
  });

  it('reads a document in a Cyrillic code page', () => {
    const { html } = rtfToHtml(bytes("{\\rtf1\\ansi\\ansicpg1251 \\'c4\\'e0\\par}"));
    expect(html).toBe('<p>Да</p>');
  });

  it('reads two-byte characters (Japanese)', () => {
    // "日本" in Shift-JIS.
    const { html } = rtfToHtml(bytes("{\\rtf1\\ansi\\ansicpg932 \\'93\\'fa\\'96\\'7b\\par}"));
    expect(html).toBe('<p>日本</p>');
  });

  it('reads raw 8-bit text as the code page says', () => {
    const { html } = rtfToHtml(
      Uint8Array.from([...bytes('{\\rtf1\\ansi '), 0xe7, ...bytes('\\par}')]),
    );
    expect(html).toBe('<p>ç</p>');
  });

  it('turns line breaks, tabs and symbols into text', () => {
    const { html } = rtfToHtml(
      bytes(
        '{\\rtf1\\ansi Linha 1\\line Linha 2\\tab fim \\emdash  \\ldblquote ok\\rdblquote  \\bullet\\par}',
      ),
    );
    expect(html).toBe('<p>Linha 1<br/>Linha 2 fim — “ok” •</p>');
  });

  it('escapes HTML and keeps escaped braces and backslashes', () => {
    const { html } = rtfToHtml(bytes('{\\rtf1\\ansi a < b & \\{c\\} \\\\ d\\par}'));
    expect(html).toBe('<p>a &lt; b &amp; {c} \\ d</p>');
  });

  it('centres centred paragraphs, and a new paragraph resets it', () => {
    const { html } = rtfToHtml(bytes('{\\rtf1\\ansi \\pard\\qc Centro\\par\\pard Normal\\par}'));
    expect(html).toBe('<p class="center">Centro</p>\n<p>Normal</p>');
  });

  it('leaves pictures, headers, footers, footnotes, field codes and hidden text out', () => {
    const { html } = rtfToHtml(
      bytes(
        "{\\rtf1\\ansi {\\header Cabe\\'e7alho}{\\footer Rodap\\'e9}" +
          'Ver{\\super\\chftn{\\footnote \\pard Nota.\\par\\pard\\qc Mais.}} ' +
          '{\\field{\\*\\fldinst HYPERLINK "https://example.com"}{\\fldrslt o site}}' +
          "{\\pict\\pngblip 89504e47}{\\v escondido}{\\xe {\\v \\'edndice}}.\\par}",
      ),
    );
    expect(html).toBe('<p>Ver o site.</p>');
  });

  it('skips the bytes of \\bin data', () => {
    const { html } = rtfToHtml(bytes('{\\rtf1\\ansi {\\*\\blob\\bin4 {}\\x} ok\\par}'));
    expect(html).toBe('<p>ok</p>');
  });

  it('reads RTF from macOS TextEdit', () => {
    const rtf =
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2709\n\\cocoatextscaling0\\cocoaplatform0' +
      '{\\fonttbl\\f0\\fswiss\\fcharset0 Helvetica;\\f1\\fswiss\\fcharset0 Helvetica-Bold;}\n' +
      '{\\colortbl;\\red255\\green255\\blue255;}\n{\\*\\expandedcolortbl;;}\n' +
      '\\paperw11900\\paperh16840\\margl1440\\margr1440\\vieww11520\\viewh8400\\viewkind0\n' +
      "\\pard\\tx566\\pardirnatural\\partightenfactor0\n\n\\f0\\fs24 \\cf0 Ol\\'e1 \n" +
      '\\f1\\b mundo\n\\f0\\b0 !\\\nSegunda linha.}';
    expect(rtfToHtml(bytes(rtf)).html).toBe('<p>Olá <b>mundo</b>!</p>\n<p>Segunda linha.</p>');
  });

  it('gives no text for an empty document', () => {
    expect(rtfToHtml(bytes(`${WORD_HEADER}}`)).html).toBe('');
  });
});

describe('RTF to EPUB', () => {
  it('names the book from the document properties', async () => {
    const book = await convertToEpub({
      kind: 'rtf',
      bytes: bytes(`${WORD_HEADER}\\pard\\s1 In\\'edcio\\par\\pard Texto do livro.\\par}`)
        .buffer as ArrayBuffer,
      fileName: 'livro.rtf',
    });
    expect(book.title).toBe('A Cidade e as Serras');
    expect(book.author).toBe('Eça de Queirós');
    expect(book.file.size).toBeGreaterThan(0);
  });

  it('falls back to the file name, and fails on a document with no text', async () => {
    const book = await convertToEpub({
      kind: 'rtf',
      bytes: bytes("{\\rtf1\\ansi S\\'f3 texto.\\par}").buffer as ArrayBuffer,
      fileName: 'nota.rtf',
    });
    expect(book.title).toBe('nota');
    await expect(
      convertToEpub({ kind: 'rtf', bytes: bytes(`${WORD_HEADER}}`).buffer as ArrayBuffer }),
    ).rejects.toThrow('Could not extract text from .rtf');
  });
});
