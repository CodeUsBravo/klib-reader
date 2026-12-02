/**
 * KLib Reader: RTF documents to HTML, for the RTF → EPUB import
 * (services/send/conversion/convertToEpub.ts). Readest's own converter
 * dropped every accented letter (an RTF writes "ação" as a\'e7\'e3o) and
 * let font and colour tables leak into the text. This one keeps:
 * - the text in its code page (\ansicpg, and each font's \fcharset), and
 *   Unicode (\uN);
 * - paragraphs, line breaks, bold, italic, underline, strikethrough,
 *   superscript, subscript and centred paragraphs;
 * - headings, from the paragraph's outline level or its style's name
 *   ("heading 1", "Título 1"…), so the book gets a table of contents;
 * - the document's title and author (\info).
 * Pictures, headers, footers and footnotes are left out.
 */

export interface RtfDocument {
  html: string;
  title?: string;
  author?: string;
}

interface CharState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
  font: number;
  /** Characters of fallback text that follow a \uN. */
  uc: number;
  /** Text in this group is not part of the document. */
  skip: boolean;
  /** Hidden text (\v), such as index entries. */
  hidden: boolean;
  /** The destination this group's text goes to. */
  dest: 'body' | 'fonttbl' | 'stylesheet' | 'info' | 'title' | 'author';
}

interface ParaState {
  style: number;
  outline: number | null;
  center: boolean;
}

interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
}

/** Destinations whose text is never shown. */
const SKIPPED = new Set([
  'colortbl',
  'info',
  'pict',
  'object',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'annotation',
  'fldinst',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'filetbl',
  'revtbl',
  'operator',
  'company',
  'subject',
  'keywords',
  'comment',
  'doccomm',
  'nonshppict',
  'shppict',
  'shp',
  'bkmkstart',
  'bkmkend',
  'template',
  'userprops',
  'mmathPr',
  'pgdsctbl',
  'xe',
  'tc',
  'txe',
  'rxe',
  'atnid',
  'atnauthor',
  'atndate',
  'atnref',
  'atrfstart',
  'atrfend',
]);

/** Windows code page of a font's \fcharset. */
const CHARSET_CODEPAGE: Record<number, number> = {
  77: 10000,
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};

const decoderName = (codepage: number): string => {
  if (codepage === 874 || (codepage >= 1250 && codepage <= 1258)) return `windows-${codepage}`;
  return (
    { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 866: 'ibm866' }[
      codepage
    ] ?? 'windows-1252'
  );
};

const decoders = new Map<number, TextDecoder>();
const decode = (bytes: number[], codepage: number): string => {
  let decoder = decoders.get(codepage);
  if (!decoder) {
    try {
      decoder = new TextDecoder(decoderName(codepage));
    } catch {
      decoder = new TextDecoder('windows-1252');
    }
    decoders.set(codepage, decoder);
  }
  return decoder.decode(Uint8Array.from(bytes));
};

const SYMBOLS: Record<string, string> = {
  emdash: '—',
  endash: '–',
  emspace: ' ',
  enspace: ' ',
  qmspace: ' ',
  bullet: '•',
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  tab: '\t',
  cell: ' ',
};

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Heading level (1-6) a style name stands for, in a few languages. */
const headingLevelOfName = (name: string): number | null => {
  const match =
    /^(?:heading|t[ií]tulo|titre|[uü]berschrift|encabezado|kop|заголовок)\s*([1-6])\b/i.exec(
      name.trim(),
    );
  if (match) return Number(match[1]);
  return /^(?:title|t[ií]tulo|titre)$/i.test(name.trim()) ? 1 : null;
};

export const rtfToHtml = (input: ArrayBuffer | Uint8Array | string): RtfDocument => {
  const bytes =
    typeof input === 'string'
      ? Uint8Array.from(input, (c) => c.charCodeAt(0) & 0xff)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);

  let ansiCodepage = 1252;
  const fontCodepage = new Map<number, number>();
  const styleLevel = new Map<number, number>();
  let defFont = 0;

  let state: CharState = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    sup: false,
    sub: false,
    font: 0,
    uc: 1,
    skip: false,
    hidden: false,
    dest: 'body',
  };
  // Groups save and restore both the character and the paragraph formatting.
  const stack: { state: CharState; para: ParaState }[] = [];
  let para: ParaState = { style: 0, outline: null, center: false };

  // Font and style table entries being read.
  let tableId: number | null = null;
  let tableText = '';
  let tableOutline: number | null = null;

  let title = '';
  let author = '';
  const paragraphs: string[] = [];
  let runs: Run[] = [];
  let pendingBytes: number[] = [];
  let ucSkip = 0;
  // A group just opened: its first control word may name a destination.
  let groupStart = false;
  let starred = false;

  const codepage = () => fontCodepage.get(state.font) ?? ansiCodepage;

  const emit = (text: string) => {
    if (!text || state.skip || state.hidden) return;
    switch (state.dest) {
      case 'body': {
        const last = runs[runs.length - 1];
        const same =
          last &&
          last.bold === state.bold &&
          last.italic === state.italic &&
          last.underline === state.underline &&
          last.strike === state.strike &&
          last.sup === state.sup &&
          last.sub === state.sub;
        if (same) last.text += text;
        else runs.push({ text, ...pick(state) });
        break;
      }
      case 'title':
        title += text;
        break;
      case 'author':
        author += text;
        break;
      case 'fonttbl':
      case 'stylesheet':
        tableText += text;
        break;
      default:
        break;
    }
  };

  const pick = ({ bold, italic, underline, strike, sup, sub }: CharState) => ({
    bold,
    italic,
    underline,
    strike,
    sup,
    sub,
  });

  const flushBytes = () => {
    if (!pendingBytes.length) return;
    const text = decode(pendingBytes, codepage());
    pendingBytes = [];
    emit(text);
  };

  /** Text of one char of fallback, or skipped after a \uN. */
  const addByte = (byte: number) => {
    if (ucSkip > 0) {
      ucSkip--;
      return;
    }
    pendingBytes.push(byte);
  };

  const addText = (text: string) => {
    flushBytes();
    if (ucSkip > 0) {
      const dropped = Math.min(ucSkip, text.length);
      ucSkip -= dropped;
      text = text.slice(dropped);
    }
    emit(text);
  };

  const endTableEntry = () => {
    if (tableId !== null && state.dest === 'stylesheet') {
      const name = tableText.replace(/;\s*$/, '');
      const level = tableOutline !== null ? tableOutline + 1 : headingLevelOfName(name);
      if (level && level <= 6) styleLevel.set(tableId, level);
    }
    // An entry without a number (the Normal style is \s0 by default) ends too.
    tableId = null;
    tableText = '';
    tableOutline = null;
  };

  const endParagraph = () => {
    flushBytes();
    // A paragraph mark inside a footnote or another left-out group is not
    // the end of the paragraph around it.
    if (state.skip || state.dest !== 'body') return;
    runs = runs.filter((run) => run.text);
    if (runs.length) {
      runs[0]!.text = runs[0]!.text.replace(/^[ \t]+/, '');
      runs[runs.length - 1]!.text = runs[runs.length - 1]!.text.replace(/[ \t\n]+$/, '');
    }
    const text = runs.map((run) => run.text).join('');
    if (text.trim()) {
      const inner = runs
        .map((run) => {
          let html = escapeHtml(run.text).replace(/\n/g, '<br/>');
          if (run.sup) html = `<sup>${html}</sup>`;
          if (run.sub) html = `<sub>${html}</sub>`;
          if (run.strike) html = `<s>${html}</s>`;
          if (run.underline) html = `<u>${html}</u>`;
          if (run.italic) html = `<i>${html}</i>`;
          if (run.bold) html = `<b>${html}</b>`;
          return html;
        })
        .join('')
        .replace(/\t/g, ' ');
      const level =
        para.outline !== null && para.outline < 6 ? para.outline + 1 : styleLevel.get(para.style);
      // The EPUB's stylesheet centres class="center" (inline styles are stripped).
      const align = para.center ? ' class="center"' : '';
      paragraphs.push(
        level ? `<h${level}${align}>${inner}</h${level}>` : `<p${align}>${inner}</p>`,
      );
    }
    runs = [];
  };

  const controlWord = (word: string, param: number | null) => {
    if (groupStart) {
      groupStart = false;
      if (word === 'fonttbl' || word === 'stylesheet') {
        state.dest = word;
        return;
      }
      if (word === 'info') {
        // Only its title and author are read.
        state.dest = 'info';
        state.skip = false;
        return;
      }
      if (word === 'title' || word === 'author') {
        state.dest = word;
        state.skip = false;
        return;
      }
      if (SKIPPED.has(word) || starred) {
        state.skip = true;
        return;
      }
    }
    if (state.dest === 'fonttbl' || state.dest === 'stylesheet') {
      switch (word) {
        case 'f':
          if (state.dest === 'fonttbl') {
            endTableEntry();
            tableId = param ?? 0;
          }
          return;
        case 's':
          if (state.dest === 'stylesheet') {
            endTableEntry();
            tableId = param ?? 0;
          }
          return;
        case 'fcharset':
          if (tableId !== null && param !== null && CHARSET_CODEPAGE[param]) {
            fontCodepage.set(tableId, CHARSET_CODEPAGE[param]!);
          }
          return;
        case 'cpg':
          if (tableId !== null && param) fontCodepage.set(tableId, param);
          return;
        case 'outlinelevel':
          tableOutline = param;
          return;
        default:
          return;
      }
    }
    switch (word) {
      case 'ansicpg':
        if (param) ansiCodepage = param;
        return;
      case 'mac':
        ansiCodepage = 10000;
        return;
      case 'pc':
        ansiCodepage = 437;
        return;
      case 'deff':
        defFont = param ?? 0;
        state.font = defFont;
        return;
      case 'f':
        flushBytes();
        state.font = param ?? 0;
        return;
      case 'uc':
        state.uc = param ?? 1;
        return;
      case 'u': {
        flushBytes();
        const code = (param ?? 0) < 0 ? (param ?? 0) + 65536 : (param ?? 0);
        emit(String.fromCharCode(code));
        ucSkip = state.uc;
        return;
      }
      case 'par':
      case 'sect':
      case 'page':
      case 'row':
        endParagraph();
        return;
      case 'line':
        addText('\n');
        return;
      case 'pard':
        para = { style: 0, outline: null, center: false };
        return;
      case 's':
        para.style = param ?? 0;
        return;
      case 'outlinelevel':
        para.outline = param;
        return;
      case 'qc':
        para.center = true;
        return;
      case 'ql':
      case 'qr':
      case 'qj':
        para.center = false;
        return;
      case 'plain':
        flushBytes();
        Object.assign(state, {
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          sup: false,
          sub: false,
          hidden: false,
          font: defFont,
        });
        return;
      case 'v':
        flushBytes();
        state.hidden = param !== 0;
        return;
      case 'b':
        flushBytes();
        state.bold = param !== 0;
        return;
      case 'i':
        flushBytes();
        state.italic = param !== 0;
        return;
      case 'ul':
        flushBytes();
        state.underline = param !== 0;
        return;
      case 'ulnone':
        flushBytes();
        state.underline = false;
        return;
      case 'strike':
        flushBytes();
        state.strike = param !== 0;
        return;
      case 'super':
        flushBytes();
        state.sup = true;
        state.sub = false;
        return;
      case 'sub':
        flushBytes();
        state.sub = true;
        state.sup = false;
        return;
      case 'nosupersub':
        flushBytes();
        state.sup = false;
        state.sub = false;
        return;
      default:
        if (SYMBOLS[word]) addText(SYMBOLS[word]!);
    }
  };

  let i = 0;
  while (i < bytes.length) {
    const c = bytes[i]!;
    if (c === 0x7b) {
      // {
      flushBytes();
      stack.push({ state: { ...state }, para: { ...para } });
      groupStart = true;
      starred = false;
      i++;
      continue;
    }
    if (c === 0x7d) {
      // }
      flushBytes();
      if (state.dest === 'fonttbl' || state.dest === 'stylesheet') endTableEntry();
      const saved = stack.pop();
      if (saved) {
        state = saved.state;
        para = saved.para;
      }
      // Fallback text of a \uN never runs past the end of its group.
      ucSkip = 0;
      groupStart = false;
      starred = false;
      i++;
      continue;
    }
    if (c === 0x5c) {
      // \
      const next = bytes[i + 1];
      if (next === undefined) break;
      if ((next >= 0x61 && next <= 0x7a) || (next >= 0x41 && next <= 0x5a)) {
        let j = i + 1;
        while (
          j < bytes.length &&
          ((bytes[j]! >= 0x61 && bytes[j]! <= 0x7a) || (bytes[j]! >= 0x41 && bytes[j]! <= 0x5a))
        )
          j++;
        const word = String.fromCharCode(...bytes.subarray(i + 1, j));
        let param: number | null = null;
        let k = j;
        if (bytes[k] === 0x2d || (bytes[k]! >= 0x30 && bytes[k]! <= 0x39)) {
          k++;
          while (k < bytes.length && bytes[k]! >= 0x30 && bytes[k]! <= 0x39) k++;
          param = Number(String.fromCharCode(...bytes.subarray(j, k)));
          if (Number.isNaN(param)) param = null;
        }
        if (bytes[k] === 0x20) k++;
        i = k;
        if (word === 'bin') {
          i += Math.max(0, param ?? 0);
          continue;
        }
        if (word !== 'u' && word !== 'f' && !['b', 'i', 'ul', 'strike'].includes(word)) {
          // Most control words end a run of \'hh bytes.
          if (word !== 'uc') flushBytes();
        }
        controlWord(word, param);
        continue;
      }
      // Control symbols.
      i += 2;
      switch (next) {
        case 0x27: {
          // \'hh
          const hex = String.fromCharCode(bytes[i] ?? 0x30, bytes[i + 1] ?? 0x30);
          i += 2;
          const byte = parseInt(hex, 16);
          if (!Number.isNaN(byte)) addByte(byte);
          groupStart = false;
          break;
        }
        case 0x2a: // \*
          starred = true;
          break;
        case 0x7e: // \~
          addText(' ');
          break;
        case 0x5f: // \_
          addText('‑');
          break;
        case 0x2d: // \- optional hyphen
          break;
        case 0x0a:
        case 0x0d:
          // "\" before a line break is a paragraph mark.
          endParagraph();
          break;
        default:
          // \\, \{, \} and other literal symbols.
          addText(String.fromCharCode(next));
          groupStart = false;
      }
      continue;
    }
    if (c === 0x0a || c === 0x0d) {
      i++;
      continue;
    }
    groupStart = false;
    if (c >= 0x80) {
      addByte(c);
      i++;
      continue;
    }
    // A run of plain ASCII text.
    let j = i;
    while (
      j < bytes.length &&
      bytes[j]! < 0x80 &&
      bytes[j] !== 0x5c &&
      bytes[j] !== 0x7b &&
      bytes[j] !== 0x7d &&
      bytes[j] !== 0x0a &&
      bytes[j] !== 0x0d
    ) {
      j++;
    }
    addText(String.fromCharCode(...bytes.subarray(i, j)));
    i = j;
  }
  endParagraph();

  return {
    html: paragraphs.join('\n'),
    title: title.trim() || undefined,
    author: author.trim() || undefined,
  };
};
