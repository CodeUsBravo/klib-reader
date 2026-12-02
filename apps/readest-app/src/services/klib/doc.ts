/**
 * KLib Reader: old Word documents (.doc, Word 97 to 2003) to HTML, for the
 * import that turns them into EPUBs (services/send/conversion/convertToEpub.ts),
 * following ReadEra, which opens DOC files.
 *
 * A .doc is a "compound file" (a small FAT file system) holding the
 * WordDocument stream. Its text is stored in pieces, listed in the table
 * stream's piece table, either one byte (Windows-1252) or two (UTF-16) per
 * character. This reads:
 * - the main text, as paragraphs and line breaks, leaving out field codes
 *   (but keeping what a field shows), pictures, footnotes and comments;
 * - headings (the built-in Heading 1 to 9 styles, or an outline level), so
 *   the book gets a table of contents;
 * - the title and author from the document's properties.
 * Bold, italic and pictures are not kept. A .doc that is really an RTF or a
 * web page (Word can save those under .doc) is read as one.
 */
import { rtfToHtml, type RtfDocument } from './rtf';

const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const NO_STREAM = 0xffffffff;

export class DocFormatError extends Error {}

const u16 = (data: Uint8Array, at: number): number => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);
const u32 = (data: Uint8Array, at: number): number =>
  (u16(data, at) | (u16(data, at + 2) << 16)) >>> 0;

/** The streams at the top of a compound file, by name. */
const readCompoundFile = (data: Uint8Array): Map<string, Uint8Array> => {
  if (!CFB_SIGNATURE.every((byte, index) => data[index] === byte)) {
    throw new DocFormatError('Not a Word document');
  }
  const sectorShift = u16(data, 0x1e);
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << u16(data, 0x20);
  const fatSectorCount = u32(data, 0x2c);
  const firstDirSector = u32(data, 0x30);
  const miniCutoff = u32(data, 0x38);
  const firstMiniFatSector = u32(data, 0x3c);
  if (sectorShift < 7 || sectorShift > 16) throw new DocFormatError('Damaged Word document');

  const sector = (index: number) =>
    data.subarray((index + 1) * sectorSize, (index + 2) * sectorSize);

  // The FAT's own sectors: 109 listed in the header, then a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i++) {
    fatSectors.push(u32(data, 0x4c + i * 4));
  }
  let difat = u32(data, 0x44);
  for (let guard = 0; difat < END_OF_CHAIN && fatSectors.length < fatSectorCount; guard++) {
    if (guard > 1 << 16) throw new DocFormatError('Damaged Word document');
    const block = sector(difat);
    const perBlock = sectorSize / 4 - 1;
    for (let i = 0; i < perBlock && fatSectors.length < fatSectorCount; i++) {
      fatSectors.push(u32(block, i * 4));
    }
    difat = u32(block, perBlock * 4);
  }
  const fat: number[] = [];
  for (const index of fatSectors) {
    const block = sector(index);
    for (let i = 0; i < sectorSize; i += 4) fat.push(u32(block, i));
  }

  const chain = (start: number, table: number[]): number[] => {
    const sectors: number[] = [];
    for (let next = start; next < END_OF_CHAIN; next = table[next] ?? END_OF_CHAIN) {
      if (sectors.length > table.length) throw new DocFormatError('Damaged Word document');
      sectors.push(next);
    }
    return sectors;
  };
  const readChain = (start: number, size?: number): Uint8Array => {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((index, i) => out.set(sector(index), i * sectorSize));
    return size === undefined ? out : out.subarray(0, size);
  };

  const directory = readChain(firstDirSector);
  const entry = (id: number) => directory.subarray(id * 128, id * 128 + 128);
  const root = entry(0);
  const miniStream = readChain(u32(root, 0x74), u32(root, 0x78));
  const miniFatBytes =
    firstMiniFatSector < END_OF_CHAIN ? readChain(firstMiniFatSector) : new Uint8Array();
  const miniFat = Array.from({ length: miniFatBytes.length / 4 }, (_unused, i) =>
    u32(miniFatBytes, i * 4),
  );

  const streams = new Map<string, Uint8Array>();
  // The root's children form a tree of siblings; only that level is read,
  // so a Word document embedded in this one is not mistaken for it.
  const pending = [u32(root, 0x4c)];
  const seen = new Set<number>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === NO_STREAM || seen.has(id) || id * 128 >= directory.length) continue;
    seen.add(id);
    const item = entry(id);
    pending.push(u32(item, 0x44), u32(item, 0x48));
    if (item[0x42] !== 2) continue;
    const nameLength = Math.max(0, u16(item, 0x40) - 2);
    const name = String.fromCharCode(
      ...Array.from({ length: nameLength / 2 }, (_unused, i) => u16(item, i * 2)),
    );
    const start = u32(item, 0x74);
    const size = u32(item, 0x78);
    if (size < miniCutoff) {
      const sectors = chain(start, miniFat);
      const out = new Uint8Array(sectors.length * miniSectorSize);
      sectors.forEach((index, i) =>
        out.set(
          miniStream.subarray(index * miniSectorSize, (index + 1) * miniSectorSize),
          i * miniSectorSize,
        ),
      );
      streams.set(name, out.subarray(0, size));
    } else {
      streams.set(name, readChain(start, size));
    }
  }
  return streams;
};

const decoderFor = (codepage: number): TextDecoder => {
  const label =
    codepage === 1200
      ? 'utf-16le'
      : codepage === 65001
        ? 'utf-8'
        : codepage === 874 || (codepage >= 1250 && codepage <= 1258)
          ? `windows-${codepage}`
          : ({ 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh' }[
              codepage
            ] ?? 'windows-1252');
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder('windows-1252');
  }
};

/** Title and author from the "\x05SummaryInformation" property set. */
const readSummary = (stream: Uint8Array | undefined): { title?: string; author?: string } => {
  if (!stream || stream.length < 0x30 || u16(stream, 0) !== 0xfffe) return {};
  const section = u32(stream, 0x2c);
  const count = u32(stream, section + 4);
  const offsets = new Map<number, number>();
  for (let i = 0; i < count && i < 256; i++) {
    offsets.set(u32(stream, section + 8 + i * 8), section + u32(stream, section + 12 + i * 8));
  }
  const codepageAt = offsets.get(1);
  const codepage =
    codepageAt !== undefined && u32(stream, codepageAt) === 2 ? u16(stream, codepageAt + 4) : 1252;
  const text = (id: number): string | undefined => {
    const at = offsets.get(id);
    if (at === undefined || u32(stream, at) !== 0x1e) return undefined;
    const length = u32(stream, at + 4);
    const value = decoderFor(codepage)
      .decode(stream.subarray(at + 8, at + 8 + Math.min(length, 4096)))
      .replace(/\0+$/g, '')
      .trim();
    return value || undefined;
  };
  return { title: text(2), author: text(4) };
};

/** One paragraph's heading level, from the paragraph's file position. */
type HeadingLookup = (fc: number) => number | null;

/**
 * Paragraph styles and outline levels, read from the paragraph property pages
 * (PlcBtePapx) and the style sheet. Built-in styles 1 to 9 are Heading 1 to 9.
 */
const readHeadings = (
  word: Uint8Array,
  table: Uint8Array,
  fibPair: (index: number) => [number, number],
): HeadingLookup => {
  const [fcStsh, lcbStsh] = fibPair(1);
  const [fcBte, lcbBte] = fibPair(13);
  if (!lcbStsh || !lcbBte) return () => null;

  // Style index (istd) -> built-in style id (sti).
  const styleIds: number[] = [];
  const cbStshi = u16(table, fcStsh);
  const stshi = fcStsh + 2;
  const styleCount = u16(table, stshi);
  let at = stshi + cbStshi;
  const end = fcStsh + lcbStsh;
  for (let istd = 0; istd < styleCount && at + 2 <= end; istd++) {
    const cbStd = u16(table, at);
    styleIds.push(cbStd ? u16(table, at + 2) & 0x0fff : 0x0ffe);
    at += 2 + cbStd;
  }

  // Paragraph runs: [fcStart, fcEnd, level].
  const runs: [number, number, number | null][] = [];
  const pieces = (lcbBte - 4) / 8;
  for (let i = 0; i < pieces; i++) {
    const page = (u32(table, fcBte + (pieces + 1) * 4 + i * 4) & 0x3fffff) * 512;
    const fkp = word.subarray(page, page + 512);
    if (fkp.length < 512) continue;
    const crun = fkp[511]!;
    for (let r = 0; r < crun; r++) {
      const start = u32(fkp, r * 4);
      const stop = u32(fkp, (r + 1) * 4);
      const bOffset = fkp[(crun + 1) * 4 + r * 13]! * 2;
      let level: number | null = null;
      if (bOffset) {
        let cb = fkp[bOffset]!;
        let grpprl = bOffset + 1;
        let size: number;
        if (cb) {
          size = cb * 2 - 1;
        } else {
          cb = fkp[bOffset + 1]!;
          grpprl = bOffset + 2;
          size = cb * 2;
        }
        const sti = styleIds[u16(fkp, grpprl)];
        if (sti !== undefined && sti >= 1 && sti <= 9) level = sti;
        // sprmPOutLvl (0x2640) sets the outline level directly.
        for (let s = grpprl + 2; s + 2 < grpprl + size; ) {
          const sprm = u16(fkp, s);
          const spra = sprm >> 13;
          const operandSize =
            spra === 0 || spra === 1
              ? 1
              : spra === 2 || spra === 4 || spra === 5
                ? 2
                : spra === 7
                  ? 3
                  : spra === 3
                    ? 4
                    : -1;
          if (sprm === 0x2640) {
            const outline = fkp[s + 2]!;
            if (outline < 9) level = outline + 1;
            else if (sti === undefined || sti < 1 || sti > 9) level = null;
          }
          if (operandSize < 0) {
            // A variable-length operand: its size is the next byte (sprmPChgTabs
            // aside, which this lookup never needs to step past exactly).
            s += 3 + fkp[s + 2]!;
          } else {
            s += 2 + operandSize;
          }
        }
      }
      runs.push([start, stop, level]);
    }
  }
  runs.sort((a, b) => a[0] - b[0]);
  return (fc) => {
    let lo = 0;
    let hi = runs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [start, stop, level] = runs[mid]!;
      if (fc < start) hi = mid - 1;
      else if (fc >= stop) lo = mid + 1;
      else return level;
    }
    return null;
  };
};

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The text of a Word 97-2003 binary document. */
const readWordDocument = (streams: Map<string, Uint8Array>): RtfDocument => {
  const word = streams.get('WordDocument');
  if (!word || word.length < 0x200) throw new DocFormatError('Not a Word document');
  if (u16(word, 0) !== 0xa5ec) {
    throw new DocFormatError('This Word document is too old (Word 95 or earlier) to open');
  }
  const flags = u16(word, 0x0a);
  if (flags & 0x0100) throw new DocFormatError('The document is password-protected');
  const table = streams.get(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new DocFormatError('Damaged Word document');

  // FIB: fibRgW, then fibRgLw (ccpText is its 4th value), then fibRgFcLcb.
  let at = 0x20;
  at += 2 + u16(word, at) * 2;
  const rgLw = at + 2;
  const ccpText = u32(word, rgLw + 12);
  at = rgLw + u16(word, at) * 4;
  const rgFcLcb = at + 2;
  const pairCount = u16(word, at);
  const fibPair = (index: number): [number, number] =>
    index < pairCount
      ? [u32(word, rgFcLcb + index * 8), u32(word, rgFcLcb + index * 8 + 4)]
      : [0, 0];

  // The piece table (Clx): skip the property modifiers, then read the Pcdt.
  const [fcClx, lcbClx] = fibPair(33);
  let clx = fcClx;
  const clxEnd = fcClx + lcbClx;
  const cps: number[] = [];
  const fcs: number[] = [];
  while (clx < clxEnd) {
    if (table[clx] === 0x01) {
      clx += 3 + u16(table, clx + 1);
    } else if (table[clx] === 0x02) {
      const lcb = u32(table, clx + 1);
      const plc = clx + 5;
      const count = (lcb - 4) / 12;
      for (let i = 0; i <= count; i++) cps.push(u32(table, plc + i * 4));
      for (let i = 0; i < count; i++) fcs.push(u32(table, plc + (count + 1) * 4 + i * 8 + 2));
      break;
    } else {
      break;
    }
  }
  if (!fcs.length) throw new DocFormatError('Damaged Word document');

  let headingAt: HeadingLookup = () => null;
  try {
    headingAt = readHeadings(word, table, fibPair);
  } catch (error) {
    console.warn('KLib: could not read the headings of a Word document', error);
  }

  const cp1252 = new TextDecoder('windows-1252');
  const utf16 = new TextDecoder('utf-16le');
  const paragraphs: string[] = [];
  let current = '';
  // Field nesting: true while inside a field's code, false inside its result.
  const fields: boolean[] = [];

  const endParagraph = (fc: number) => {
    const text = current.replace(/^[ \t]+|[ \t\n]+$/g, '');
    current = '';
    if (!text.trim()) return;
    const html = escapeHtml(text).replace(/\n/g, '<br/>');
    const level = headingAt(fc);
    paragraphs.push(level && level <= 6 ? `<h${level}>${html}</h${level}>` : `<p>${html}</p>`);
  };

  for (let i = 0; i < fcs.length; i++) {
    const cpStart = cps[i]!;
    if (cpStart >= ccpText) break;
    const length = Math.min(cps[i + 1]!, ccpText) - cpStart;
    if (length <= 0) continue;
    const compressed = (fcs[i]! & 0x40000000) !== 0;
    const offset = compressed ? (fcs[i]! & 0x3fffffff) / 2 : fcs[i]!;
    const width = compressed ? 1 : 2;
    const text = (compressed ? cp1252 : utf16).decode(
      word.subarray(offset, offset + length * width),
    );
    for (let c = 0; c < text.length; c++) {
      const ch = text[c]!;
      const code = ch.charCodeAt(0);
      if (code === 0x13) {
        fields.push(true);
        continue;
      }
      if (code === 0x14) {
        if (fields.length) fields[fields.length - 1] = false;
        continue;
      }
      if (code === 0x15) {
        fields.pop();
        continue;
      }
      const inCode = fields.some((isCode) => isCode);
      const fc = offset + c * width;
      if (code === 0x0d || code === 0x07 || code === 0x0c || code === 0x0e) {
        // Paragraph, table cell, page or section, and column ends.
        if (!inCode) endParagraph(fc);
        continue;
      }
      if (inCode) continue;
      if (code === 0x0b) current += '\n';
      else if (code === 0x09) current += ' ';
      else if (code === 0x1e) current += '‑';
      else if (code === 0x1f || code < 0x20) continue;
      else current += ch;
    }
  }
  endParagraph(-1);
  return {
    html: paragraphs.join('\n'),
    ...readSummary(streams.get('\u0005SummaryInformation')),
  };
};

const looksLikeHtml = (head: string): boolean =>
  /<(?:!doctype html|html|head|body|meta)\b/i.test(head);

export interface DocDocument extends RtfDocument {
  /** The .doc was really a web page: its HTML is returned as it is. */
  isHtml?: boolean;
}

export const docToHtml = (input: ArrayBuffer | Uint8Array): DocDocument => {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  const head = String.fromCharCode(...data.subarray(0, 1024));
  if (head.startsWith('{\\rtf')) return rtfToHtml(data);
  if (!CFB_SIGNATURE.every((byte, index) => data[index] === byte) && looksLikeHtml(head)) {
    return { html: new TextDecoder('utf-8').decode(data), isHtml: true };
  }
  return readWordDocument(readCompoundFile(data));
};
