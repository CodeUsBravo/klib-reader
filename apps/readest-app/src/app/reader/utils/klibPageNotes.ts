/**
 * KLib Reader: footnotes at the bottom of the page they are referenced on,
 * as in a paper book.
 *
 * Paginated, horizontal text only. For each section document the note
 * references are found and their notes read (from this section or another
 * one), then the pages are laid out one after another: the notes of a page go
 * in a block that sits under the page's last line and fills the page to its
 * bottom, so the text that follows starts on the next page. A note whose
 * reference is too low on the page for it to fit there goes to the next page.
 *
 * The block is a float placed at the start of the first line it pushes on, so
 * the line before it stays a full, justified line. It is `cfi-inert` (text
 * positions, highlights and progress ignore it), its notes live in a shadow
 * root (read-aloud, search and the book's own styles never see them), and it
 * takes no taps: tapping the reference still opens the note popup.
 *
 * The layout is checked on every relocate and done again when the page size,
 * the font or anything above a block has moved.
 */
import { getFootnoteRange, isFootnoteBacklink } from 'foliate-js/footnotes.js';
import { shouldCheckAsFootnote } from './footnoteHeuristics';

const HOST_TAG = 'klib-page-notes';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const OPS_NS = 'http://www.idpf.org/2007/ops';
/** The most of a page the notes may take. */
const MAX_SHARE = 0.45;
/** Longer targets are chapters or sections, not notes. */
const MAX_NOTE_CHARS = 2000;
const SLACK = 2;

type Anchor = (doc: Document) => unknown;

export interface KLibPageNotesSource {
  book: {
    sections: {
      resolveHref?: (href: string) => string;
      createDocument?: () => Promise<Document>;
    }[];
    isExternal?: (href: string) => boolean;
  };
  resolveNavigation: (href: string) => unknown;
  sectionIndex: number;
}

interface PageNote {
  ref: HTMLAnchorElement;
  marker: string;
  body: DocumentFragment;
}

interface PlacedBlock {
  host: HTMLElement;
  page: number;
  top: number;
}

interface DocState {
  source: KLibPageNotesSource;
  enabled: boolean;
  notes: PageNote[] | null;
  ready: Promise<void> | null;
  blocks: PlacedBlock[];
  signature: string;
  layouts: number[];
  timer: ReturnType<typeof setTimeout> | null;
  /** Paragraphs given widows and orphans of 1, with what they had before. */
  patched: Map<HTMLElement, [string, string, string, string]>;
}

const states = new WeakMap<Document, DocState>();
const sectionDocs = new WeakMap<object, Map<number, Promise<Document | null>>>();

// ---------------------------------------------------------------------------
// Which links are note references

const tokens = (value: string | null | undefined) =>
  new Set((value ?? '').split(/\s+/).filter(Boolean));
const typesOf = (el: Element) =>
  new Set([
    ...tokens(el.getAttributeNS?.(OPS_NS, 'type')),
    ...tokens(el.getAttribute('epub:type')),
  ]);
const rolesOf = (el: Element) => tokens(el.getAttribute('role'));

const NOTE_TYPES = [
  'footnote',
  'footnotes',
  'endnote',
  'endnotes',
  'rearnote',
  'rearnotes',
  'note',
];
const NOTE_NAME_RE = /(?:^|[\s_-])(?:foot|end|rear)?notes?(?:$|[\s_\-\d])|footnote|endnote/i;

/** An element that holds notes: an aside, or one typed or named as notes. */
export const isKLibNoteContainer = (el: Element): boolean => {
  if (el.localName === 'aside') return true;
  const types = typesOf(el);
  if (NOTE_TYPES.some((type) => types.has(type))) return true;
  if ([...rolesOf(el)].some((role) => /^doc-(?:foot|end)notes?$/.test(role))) return true;
  return NOTE_NAME_RE.test(`${el.getAttribute('class') ?? ''} ${el.id}`);
};

const SINGLE_NOTE_TYPES = ['footnote', 'endnote', 'rearnote', 'note'];

/** An element that is one note (not a list of them). */
const isSingleNote = (el: Element): boolean => {
  if (el.localName === 'aside') return true;
  const types = typesOf(el);
  if (SINGLE_NOTE_TYPES.some((type) => types.has(type))) return true;
  if ([...rolesOf(el)].some((role) => role === 'doc-footnote' || role === 'doc-endnote'))
    return true;
  return [...tokens(el.getAttribute('class'))].some((name) => /^(?:foot|end)?note$/i.test(name));
};

const closestSingleNote = (el: Element | null): Element | null => {
  for (let node = el; node && node.localName !== 'body'; node = node.parentElement)
    if (isSingleNote(node)) return node;
  return null;
};

const closestNoteContainer = (el: Element | null): Element | null => {
  for (let node = el; node && node.localName !== 'body'; node = node.parentElement)
    if (isKLibNoteContainer(node)) return node;
  return null;
};

const MARKER_RE =
  /^[[(（［【]?\s*(?:[0-9０-９]{1,4}|[*†‡§¶#]{1,3}[0-9]{0,3}|[a-z]{1,2}[0-9]{0,3}|[①-⑳㉑-㊿]|(?:note|n)\.?\s*[0-9]{1,4})\s*[\])）］】]?$/i;

/** The marker a note is shown with: the reference's text without brackets. */
export const klibNoteMarker = (text: string): string =>
  text
    .trim()
    .replace(/^[[(（［【]\s*/, '')
    .replace(/\s*[\])）］】]$/, '');

const isSuper = (el: Element | null): boolean => {
  if (!el) return false;
  if (el.localName === 'sup') return true;
  const align = el.ownerDocument.defaultView?.getComputedStyle(el).verticalAlign ?? '';
  return align === 'super' || align === 'top' || align === 'text-top' || parseFloat(align) > 0;
};

export type KLibNoteRefKind = 'declared' | 'super' | 'plain';

/** Whether a link is a note reference, and how sure that is. */
/** A link from a note back to its reference. */
const isBacklink = (a: Element): boolean =>
  isFootnoteBacklink(a) ||
  /\b(?:footnote-back|footnote-backref|fn-back|backlink|back-?ref)\b/i.test(
    a.getAttribute('class') ?? '',
  ) ||
  /^[\^↩↑←⏎⤴]$/.test((a.textContent ?? '').replace(/[\ufe0e\ufe0f\s]/g, ''));

export const klibNoteRefKind = (a: HTMLAnchorElement): KLibNoteRefKind | null => {
  if (isBacklink(a)) return null;
  if (closestNoteContainer(a.parentElement)) return null;
  const types = typesOf(a);
  if (types.has('noteref') || rolesOf(a).has('doc-noteref')) return 'declared';
  const text = (a.textContent ?? '').trim();
  if (!text || !MARKER_RE.test(text)) return null;
  if (/\b(?:footnote-ref|footnote-link|footnote|noteref|fnref|fn-ref)\b/i.test(a.className))
    return 'declared';
  const parent = a.parentElement;
  if (
    isSuper(a) ||
    (a.children.length === 1 && isSuper(a.children[0]!)) ||
    (parent && isSuper(parent) && (parent.textContent ?? '').trim() === text)
  )
    return 'super';
  return shouldCheckAsFootnote(a) ? 'plain' : null;
};

// ---------------------------------------------------------------------------
// Reading a note

const INLINE = 'a, span, sup, sub, em, strong, i, b, small, big, u, font';

const fragmentOf = (href: string) => {
  const hash = href.indexOf('#');
  return hash >= 0 ? decodeURIComponent(href.slice(hash + 1)) : '';
};

/** The part of `doc` that is the note `el` points to. */
export const klibNoteRange = (doc: Document, el: Element): Range | null => {
  const range = doc.createRange();
  if (el.matches('li, aside')) {
    range.selectNodeContents(el);
    return range;
  }
  if (el.matches('dt')) {
    range.setStartBefore(el);
    let last: Element = el;
    for (let next = el.nextElementSibling; next?.matches('dd'); next = next.nextElementSibling)
      last = next;
    range.setEndAfter(last);
    return range;
  }
  const item = el.closest('li');
  if (item) {
    range.selectNodeContents(item);
    return range;
  }
  const note = closestSingleNote(el);
  if (note) {
    range.selectNodeContents(note);
    return range;
  }
  let block: Element = el;
  while (block.matches(INLINE) && block.parentElement) block = block.parentElement;
  if (block.localName === 'body' || block.localName === 'html') return null;
  if (block.querySelector('a')) return getFootnoteRange(doc, block) as Range;
  range.selectNode(block);
  return range;
};

const hasBackref = (range: Range, ref: HTMLAnchorElement) => {
  const ids = new Set<string>();
  for (let el: Element | null = ref; el && el.localName !== 'body'; el = el.parentElement)
    if (el.id) ids.add(el.id);
  if (!ids.size) return false;
  const holder = range.cloneContents();
  return Array.from(holder.querySelectorAll('a[href]')).some((a) =>
    ids.has(fragmentOf(a.getAttribute('href') ?? '')),
  );
};

/** A copy of the note for the page, made safe to show anywhere. */
export const klibCleanNote = (
  doc: Document,
  range: Range,
  marker: string,
  sameDocument: boolean,
): DocumentFragment => {
  const body = doc.importNode(range.cloneContents(), true) as DocumentFragment;
  body
    .querySelectorAll(`script, style, link, meta, nav, [cfi-inert], ${HOST_TAG}`)
    .forEach((el) => el.remove());
  // Pictures from a section that is not loaded have no address here.
  if (!sameDocument)
    body.querySelectorAll('img, image, svg, video, audio').forEach((el) => el.remove());
  for (const a of Array.from(body.querySelectorAll('a'))) {
    if (isBacklink(a)) a.remove();
    else a.replaceWith(...Array.from(a.childNodes));
  }
  body.normalize();
  for (const el of Array.from(body.querySelectorAll('[id], [name], [hidden]'))) {
    el.removeAttribute('id');
    el.removeAttribute('name');
    el.removeAttribute('hidden');
  }
  const text = (body.textContent ?? '').replace(/\s+/g, ' ').trim();
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const leading = new RegExp(`^(\\s*[[(（［【]?\\s*)${escaped}(\\s*[\\])）］】]?\\.?)(?![0-9])`);
  const numbered = !!marker && leading.test(text);
  if (numbered) {
    // The note's own number, raised like the reference.
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (
      let node = walker.nextNode() as Text | null;
      node;
      node = walker.nextNode() as Text | null
    ) {
      if (!node.data.trim()) continue;
      const match = node.data.match(leading);
      if (match) {
        const mark = doc.createElementNS(XHTML_NS, 'span');
        mark.setAttribute('class', 'mark');
        mark.textContent = marker;
        const rest = node.splitText(match[0].length);
        node.replaceWith(mark);
        rest.data = ` ${rest.data.replace(/^\s+/, '')}`;
      }
      break;
    }
  }
  if (marker && !numbered) {
    const mark = doc.createElementNS(XHTML_NS, 'span');
    mark.setAttribute('class', 'mark');
    mark.textContent = marker;
    const first = body.firstElementChild;
    const target = first && /^(p|div|dd|li|blockquote)$/.test(first.localName) ? first : body;
    target.insertBefore(doc.createTextNode(' '), target.firstChild);
    target.insertBefore(mark, target.firstChild);
  }
  return body;
};

const sectionDocument = (source: KLibPageNotesSource, index: number) => {
  let cache = sectionDocs.get(source.book);
  if (!cache) sectionDocs.set(source.book, (cache = new Map()));
  let doc = cache.get(index);
  if (!doc) {
    const section = source.book.sections[index];
    doc = (section?.createDocument?.() ?? Promise.resolve(null)).catch(() => null);
    cache.set(index, doc);
  }
  return doc;
};

const resolveNotes = async (doc: Document, source: KLibPageNotesSource): Promise<PageNote[]> => {
  // A book still loading (or a stand-in in tests) may have no sections yet.
  const section = source.book.sections?.[source.sectionIndex];
  const notes: PageNote[] = [];
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    try {
      if (a.closest(`[cfi-inert], ${HOST_TAG}`)) continue;
      const kind = klibNoteRefKind(a);
      if (!kind) continue;
      const raw = a.getAttribute('href') ?? '';
      if (!raw || /^(?:javascript|mailto|tel):/i.test(raw)) continue;
      const href = section?.resolveHref?.(raw) ?? raw;
      if (source.book.isExternal?.(href)) continue;
      const target = (await Promise.resolve(source.resolveNavigation(href))) as {
        index: number;
        anchor?: Anchor;
      } | null;
      if (!target?.anchor || typeof target.index !== 'number') continue;
      const sameSection = target.index === source.sectionIndex;
      let noteDoc: Document | null = sameSection
        ? doc
        : await sectionDocument(source, target.index);
      let el = noteDoc ? target.anchor(noteDoc) : null;
      // A section shown in parts may hold its notes in a part not loaded.
      if (sameSection && !el) {
        noteDoc = await sectionDocument(source, target.index);
        el = noteDoc ? target.anchor(noteDoc) : null;
      }
      if (!noteDoc || !el || typeof el !== 'object') continue;
      const range =
        'startContainer' in (el as object)
          ? (el as Range)
          : (el as Node).nodeType === 1
            ? klibNoteRange(noteDoc, el as Element)
            : null;
      if (!range || range.intersectsNode(a)) continue;
      const text = range.toString().replace(/\s+/g, ' ').trim();
      if (!text || text.length > MAX_NOTE_CHARS) continue;
      const probe = range.cloneContents();
      if (probe.querySelector('h1, h2, h3, h4, h5, h6')) continue;
      if (kind === 'plain') {
        const start = range.startContainer;
        const holder = start.nodeType === 1 ? (start as Element) : start.parentElement;
        const noteLike = !!closestNoteContainer(el as Element) || !!holder?.closest('li, dd');
        if (!noteLike && !hasBackref(range, a)) continue;
      }
      const marker = klibNoteMarker(a.textContent ?? '');
      notes.push({ ref: a, marker, body: klibCleanNote(doc, range, marker, noteDoc === doc) });
    } catch {
      // A link that resolves nowhere is not a note.
    }
  }
  return notes;
};

// ---------------------------------------------------------------------------
// Page geometry

interface Geometry {
  root: DOMRect;
  column: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  rtl: boolean;
}

const readGeometry = (doc: Document): Geometry | null => {
  const root = doc.documentElement;
  const win = doc.defaultView;
  if (!root || !doc.body || !win) return null;
  const style = win.getComputedStyle(root);
  if (style.columnWidth === 'auto' || !root.style.width) return null;
  if (!win.getComputedStyle(doc.body).writingMode.startsWith('horizontal')) return null;
  const column = parseFloat(root.style.width);
  if (!(column > 0)) return null;
  const rect = root.getBoundingClientRect();
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const width =
    parseFloat(style.getPropertyValue('--available-width')) || column - padLeft - padRight;
  if (!(width > 0) || rect.height - padTop - padBottom < 80) return null;
  return {
    root: rect,
    column,
    top: rect.top + padTop,
    bottom: rect.top + rect.height - padBottom,
    left: padLeft,
    right: padRight,
    width,
    rtl: style.direction === 'rtl',
  };
};

const pageOf = (g: Geometry, rect: DOMRect | { left: number; right: number }) => {
  const middle = (rect.left + rect.right) / 2;
  const offset = g.rtl ? g.root.right - middle : middle - g.root.left;
  return Math.floor(offset / g.column);
};

/** The left edge of the text on `page`. */
const pageLeft = (g: Geometry, page: number) =>
  g.rtl
    ? g.root.right - g.right - page * g.column - g.width
    : g.root.left + g.left + page * g.column;

const signatureOf = (doc: Document, g: Geometry) => {
  const style = doc.defaultView!.getComputedStyle(doc.body);
  return [
    g.column,
    g.top,
    g.bottom,
    g.width,
    style.fontSize,
    style.lineHeight,
    style.fontFamily,
  ].join('|');
};

const firstRect = (node: Node): DOMRect | null => {
  const rects =
    node.nodeType === 1
      ? (node as Element).getClientRects()
      : (() => {
          const range = node.ownerDocument!.createRange();
          range.selectNodeContents(node);
          return range.getClientRects();
        })();
  for (const rect of Array.from(rects)) if (rect.width > 0 || rect.height > 0) return rect;
  return null;
};

// ---------------------------------------------------------------------------
// The notes block

const SHADOW_CSS = `
.inner{display:flex;flex-direction:column;justify-content:flex-end;box-sizing:border-box;height:100%;overflow:hidden;padding-top:.6em}
.inner.measure{height:auto;justify-content:flex-start}
.inner.clip{justify-content:flex-start;-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 1.6em),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 1.6em),transparent)}
.rule{flex:none;width:30%;height:0;border-top:1px solid currentColor;opacity:.45;margin:0 0 .4em}
.note{flex:none;margin:0 0 .25em;text-align:start;overflow-wrap:break-word;hyphens:auto}
.note *{margin:0!important;padding:0!important;text-indent:0!important;float:none!important;position:static!important;max-width:100%!important;line-height:inherit!important;border:0!important;background:none!important}
.note li{display:block}
.note img,.note svg{height:auto!important;max-height:2.6em!important;width:auto!important;vertical-align:middle}
.note sup,.note sub,.mark{line-height:0!important}
.mark{vertical-align:super;font-size:.72em;margin-inline-end:.15em}
`;

const setImportant = (el: HTMLElement, styles: Record<string, string>) => {
  for (const [name, value] of Object.entries(styles))
    el.style.setProperty(name, value, 'important');
};

interface NoteStyle {
  font: string;
  color: string;
  size: number;
}

const noteStyleOf = (doc: Document): NoteStyle => {
  // The text's own font, as a paragraph has it (the book may set it there).
  const sample = doc.body.querySelector('p') ?? doc.body;
  const style = doc.defaultView!.getComputedStyle(sample);
  const size = (parseFloat(style.fontSize) || 16) * 0.85;
  return { font: style.fontFamily, color: style.color, size };
};

const makeHost = (doc: Document, g: Geometry, style: NoteStyle, measure: boolean) => {
  const host = doc.createElementNS(XHTML_NS, HOST_TAG) as HTMLElement;
  host.setAttribute('cfi-inert', '');
  host.setAttribute('aria-hidden', 'true');
  setImportant(host, {
    display: 'block',
    'box-sizing': 'border-box',
    margin: '0',
    padding: '0',
    border: '0',
    width: `${g.width}px`,
    'min-width': '0',
    'max-width': 'none',
    height: measure ? 'auto' : '0px',
    'min-height': '0',
    'max-height': 'none',
    overflow: 'hidden',
    'break-inside': 'avoid',
    'pointer-events': 'none',
    'user-select': 'none',
    '-webkit-user-select': 'none',
    'text-indent': '0',
    'text-align': 'start',
    'text-transform': 'none',
    'letter-spacing': 'normal',
    'word-spacing': 'normal',
    'white-space': 'normal',
    'font-family': style.font,
    'font-size': `${style.size}px`,
    'font-style': 'normal',
    'font-weight': 'normal',
    'line-height': '1.35',
    color: style.color,
    transform: 'none',
    ...(measure
      ? { position: 'absolute', left: '0', top: '0', visibility: 'hidden', float: 'none' }
      : { position: 'static', float: 'left', clear: 'both', visibility: 'visible' }),
  });
  const shadow = host.attachShadow({ mode: 'open' });
  const css = doc.createElementNS(XHTML_NS, 'style');
  css.textContent = SHADOW_CSS;
  const inner = doc.createElementNS(XHTML_NS, 'div') as HTMLElement;
  inner.className = measure ? 'inner measure' : 'inner';
  const rule = doc.createElementNS(XHTML_NS, 'div');
  rule.setAttribute('class', 'rule');
  inner.append(rule);
  shadow.append(css, inner);
  return { host, inner };
};

const makeNote = (doc: Document, note: PageNote) => {
  const el = doc.createElementNS(XHTML_NS, 'div');
  el.setAttribute('class', 'note');
  el.append(note.body.cloneNode(true));
  return el;
};

// ---------------------------------------------------------------------------
// Where a page's notes go

const ATOMS = 'img, svg, video, canvas, table, math, ruby, iframe, object, embed, hr, picture';
const NO_FLOAT_INSIDE = 'table, svg, math, ruby, button, select, textarea, picture';

const skipsChildren = (el: Element) =>
  el.localName === HOST_TAG || el.hasAttribute('cfi-inert') || el.matches(ATOMS);

const nextInOrder = (node: Node, root: Node, skipChildren: boolean): Node | null => {
  if (!skipChildren && node.firstChild) return node.firstChild;
  for (let at: Node | null = node; at && at !== root; at = at.parentNode)
    if (at.nextSibling) return at.nextSibling;
  return null;
};

interface Cut {
  node: Node;
  offset: number;
  rect: DOMRect;
}

/** The first content after `start` that goes below `limit` on `page`, or past it. */
const findCut = (
  doc: Document,
  g: Geometry,
  page: number,
  limit: number,
  start: Node,
): Cut | null => {
  const after = (rect: DOMRect) => {
    const p = pageOf(g, rect);
    return p > page || (p === page && rect.bottom > limit);
  };
  const range = doc.createRange();
  const charRect = (text: Text, offset: number): DOMRect | null => {
    for (let o = offset; o < Math.min(text.length, offset + 6); o++) {
      range.setStart(text, o);
      range.setEnd(text, o + 1);
      for (const rect of Array.from(range.getClientRects()))
        if (rect.width > 0 || rect.height > 0) return rect;
    }
    return null;
  };
  const body = doc.body;
  let node: Node | null =
    start === body
      ? body.firstChild
      : nextInOrder(start, body, start.nodeType === 1 && skipsChildren(start as Element));
  while (node) {
    if (node.nodeType === 3) {
      const text = node as Text;
      if (/\S/.test(text.data)) {
        range.selectNodeContents(text);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
        const last = rects[rects.length - 1];
        if (last && after(last)) {
          let lo = 0;
          let hi = text.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            const rect = charRect(text, mid);
            if (rect && after(rect)) hi = mid;
            else lo = mid + 1;
          }
          const rect = charRect(text, lo) ?? last;
          return { node: text, offset: lo, rect };
        }
      }
      node = nextInOrder(node, body, true);
      continue;
    }
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.localName === HOST_TAG || el.hasAttribute('cfi-inert')) {
        node = nextInOrder(node, body, true);
        continue;
      }
      if (el.matches(ATOMS)) {
        const rect = firstRect(el);
        if (rect && after(rect))
          return {
            node: el.parentNode!,
            offset: Array.from(el.parentNode!.childNodes).indexOf(el),
            rect,
          };
        node = nextInOrder(node, body, true);
        continue;
      }
    }
    node = nextInOrder(node, body, false);
  }
  return null;
};

const caretAt = (doc: Document, x: number, y: number): { node: Node; offset: number } | null => {
  const d = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  try {
    if (d.caretPositionFromPoint) {
      const pos = d.caretPositionFromPoint(x, y);
      if (pos) return { node: pos.offsetNode, offset: pos.offset };
    }
    if (d.caretRangeFromPoint) {
      const range = d.caretRangeFromPoint(x, y);
      if (range) return { node: range.startContainer, offset: range.startOffset };
    }
  } catch {
    // no caret here
  }
  return null;
};

/** Move the cut back to the start of its line, so that line moves whole. */
const toLineStart = (doc: Document, g: Geometry, cut: Cut, start: Node): Cut => {
  const page = pageOf(g, cut.rect);
  const x = g.rtl ? pageLeft(g, page) + g.width - 2 : pageLeft(g, page) + 2;
  const pos = caretAt(doc, x, (cut.rect.top + cut.rect.bottom) / 2);
  if (!pos || !doc.body.contains(pos.node) || pos.node === doc.body) return cut;
  const holder = pos.node.nodeType === 1 ? (pos.node as Element) : pos.node.parentElement;
  if (!holder || holder.closest(`${HOST_TAG}, [cfi-inert]`)) return cut;
  const probe = doc.createRange();
  try {
    probe.setStart(pos.node, pos.offset);
    // The line start is at or before the cut, and after where the search began.
    if (probe.comparePoint(cut.node, cut.offset) < 0) return cut;
    if (start !== doc.body && probe.comparePoint(start, 0) > 0) return cut;
  } catch {
    return cut;
  }
  return { node: pos.node, offset: pos.offset, rect: cut.rect };
};

const insertAt = (host: HTMLElement, node: Node, offset: number) => {
  let parent: Node;
  let before: Node | null;
  if (node.nodeType === 3) {
    const text = node as Text;
    // Never inside a word: a word broken over two lines (hyphenated) keeps
    // its first part on the line before, and the block goes under that line.
    while (offset > 0 && !/\s/.test(text.data[offset - 1]!)) offset--;
    if (offset <= 0) [parent, before] = [text.parentNode!, text];
    else if (offset >= text.length) [parent, before] = [text.parentNode!, text.nextSibling];
    else {
      const rest = text.splitText(offset);
      [parent, before] = [rest.parentNode!, rest];
    }
  } else {
    [parent, before] = [node, node.childNodes[offset] ?? null];
  }
  // A float can't go inside a table, a ruby or a flex or grid box: put it
  // before the outermost one.
  const win = (parent as Element).ownerDocument?.defaultView;
  for (
    let el: Element | null = parent as Element;
    el && el.localName !== 'body';
    el = el.parentElement
  ) {
    const display = el.nodeType === 1 && win ? win.getComputedStyle(el).display : '';
    if (el.matches?.(NO_FLOAT_INSIDE) || /flex|grid|table/.test(display)) {
      parent = el.parentNode!;
      before = el;
    }
  }
  parent.insertBefore(host, before);
};

const removeHost = (host: HTMLElement) => {
  const parent = host.parentNode;
  host.remove();
  // Join the text the block split, so the document is as it was.
  if (parent && parent.nodeType === 1 && (parent as Element).localName !== 'body')
    (parent as Element).normalize();
};

// ---------------------------------------------------------------------------
// Laying out a section

const clearBlocks = (state: DocState) => {
  for (const { host } of state.blocks) removeHost(host);
  state.blocks = [];
  for (const [el, [widows, widowsPriority, orphans, orphansPriority]] of state.patched) {
    el.style.setProperty('widows', widows, widowsPriority);
    el.style.setProperty('orphans', orphans, orphansPriority);
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }
  state.patched.clear();
};

/**
 * Let the paragraph a block sits in break after any line: kept to two lines
 * (the default), a paragraph would pull the line before the block onto the
 * next page, and the block with it.
 */
const freeLines = (state: DocState, host: HTMLElement) => {
  const win = host.ownerDocument.defaultView;
  let el = host.parentElement;
  while (el && el.localName !== 'body' && win?.getComputedStyle(el).display.startsWith('inline'))
    el = el.parentElement;
  if (!el || el.localName === 'body' || state.patched.has(el)) return;
  const { style } = el;
  state.patched.set(el, [
    style.getPropertyValue('widows'),
    style.getPropertyPriority('widows'),
    style.getPropertyValue('orphans'),
    style.getPropertyPriority('orphans'),
  ]);
  style.setProperty('widows', '1', 'important');
  style.setProperty('orphans', '1', 'important');
};

const layout = (doc: Document, state: DocState) => {
  clearBlocks(state);
  state.signature = '';
  const notes = state.notes;
  if (!state.enabled || !notes?.length || !doc.body) return;
  const g = readGeometry(doc);
  if (!g) return;
  state.signature = signatureOf(doc, g);
  const style = noteStyleOf(doc);
  const cap = (g.bottom - g.top) * MAX_SHARE;

  // Measure every note once, at the page's width.
  const measure = makeHost(doc, g, style, true);
  const items = notes.map((note) => makeNote(doc, note));
  measure.inner.append(...items);
  doc.body.append(measure.host);
  const base =
    measure.inner.getBoundingClientRect().height -
    items.reduce((sum, item) => sum + item.getBoundingClientRect().height, 0);
  const gap = style.size * 0.25;
  const heights = items.map((item) => item.getBoundingClientRect().height + gap);
  const fixed = Math.max(0, base - gap * items.length);
  measure.host.remove();

  let carry: number[] = [];
  let index = 0;
  let page = 0;
  let cursor: Node = doc.body;
  for (let guard = 0; (index < notes.length || carry.length) && guard < 5000; guard++) {
    const onPage: { i: number; bottom: number }[] = [];
    while (index < notes.length) {
      const rect = firstRect(notes[index]!.ref);
      if (!rect) {
        index++;
        continue;
      }
      if (pageOf(g, rect) > page) break;
      onPage.push({ i: index, bottom: rect.bottom });
      index++;
    }
    if (!onPage.length && !carry.length) {
      const rect = index < notes.length ? firstRect(notes[index]!.ref) : null;
      if (!rect) break;
      page = Math.max(page + 1, pageOf(g, rect));
      continue;
    }

    // The notes that fit: those carried over first, then this page's, while
    // each reference stays above the block.
    const chosen: number[] = [];
    const rest: number[] = [];
    let height = fixed;
    for (const i of carry) {
      if (rest.length || (chosen.length && height + heights[i]! > cap)) rest.push(i);
      else {
        chosen.push(i);
        height += heights[i]!;
      }
    }
    for (const { i, bottom } of onPage) {
      const next = height + heights[i]!;
      if (!rest.length && next <= cap && bottom <= g.bottom - next - SLACK) {
        chosen.push(i);
        height = next;
      } else rest.push(i);
    }
    carry = rest;
    if (!chosen.length) {
      page++;
      continue;
    }
    if (onPage.length) cursor = notes[onPage[0]!.i]!.ref;
    height = Math.min(height, cap);

    const limit = g.bottom - height - SLACK;
    let cut = findCut(doc, g, page, limit, cursor);
    const block = makeHost(doc, g, style, false);
    if (cut) {
      cut = toLineStart(doc, g, cut, cursor);
      insertAt(block.host, cut.node, cut.offset);
      freeLines(state, block.host);
    } else doc.body.append(block.host);

    let rect = block.host.getBoundingClientRect();
    const placed = pageOf(g, rect);
    // Line the block up with the page's text, whatever box it sits in.
    const shift = pageLeft(g, placed) - rect.left;
    if (Math.abs(shift) > 0.5)
      block.host.style.setProperty('margin-left', `${shift}px`, 'important');
    const fill = Math.floor(g.bottom - rect.top - 1);
    // Fewer notes when the block starts lower than planned.
    while (fill < height - 1 && chosen.length > 1) {
      const dropped = chosen.pop()!;
      carry.unshift(dropped);
      height -= heights[dropped]!;
    }
    if (fill < Math.min(height, fixed + 8)) {
      removeHost(block.host);
      carry = [...chosen, ...carry];
      page = Math.max(page + 1, placed);
      continue;
    }
    for (const i of chosen) block.inner.append(makeNote(doc, notes[i]!));
    // Fade only a note that goes on: not for the space below the last one, but
    // also for a note longer than the share of the page notes may take.
    const text = chosen.reduce((sum, i) => sum + heights[i]!, fixed) - gap;
    if (text > fill + 1) block.inner.classList.add('clip');
    block.host.style.setProperty('height', `${fill}px`, 'important');
    rect = block.host.getBoundingClientRect();
    state.blocks.push({ host: block.host, page: pageOf(g, rect), top: rect.top });
    cursor = block.host;
    page = pageOf(g, rect) + 1;
  }
};

const isValid = (doc: Document, state: DocState) => {
  const g = readGeometry(doc);
  if (!g) return state.blocks.length === 0;
  if (signatureOf(doc, g) !== state.signature) return false;
  return state.blocks.every(({ host, page, top }) => {
    if (!host.isConnected) return false;
    const rect = host.getBoundingClientRect();
    return (
      pageOf(g, rect) === page && Math.abs(rect.top - top) < 1.5 && rect.bottom <= g.bottom + 1
    );
  });
};

const relayout = (doc: Document, state: DocState) => {
  if (!doc.defaultView) return;
  const now = Date.now();
  state.layouts = state.layouts.filter((at) => now - at < 3000);
  // A layout that never settles (a font still loading, a book script) is not
  // chased forever.
  if (state.layouts.length >= 4) return;
  state.layouts.push(now);
  layout(doc, state);
};

const schedule = (doc: Document, state: DocState, delay = 0) => {
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(async () => {
    state.timer = null;
    await state.ready;
    if (!doc.defaultView || states.get(doc) !== state) return;
    if (!state.enabled) {
      clearBlocks(state);
      return;
    }
    if (!readGeometry(doc)) {
      // Not laid out in pages yet (or scrolled): try again shortly.
      if (state.blocks.length) clearBlocks(state);
      return;
    }
    if (!isValid(doc, state)) relayout(doc, state);
  }, delay);
};

// ---------------------------------------------------------------------------
// The reader's side

/** Start showing a section's notes at the bottom of its pages. */
export const mountKLibPageNotes = (
  doc: Document,
  source: KLibPageNotesSource,
  enabled: boolean,
): void => {
  if (states.has(doc)) return;
  const state: DocState = {
    source,
    enabled,
    notes: null,
    ready: null,
    blocks: [],
    patched: new Map(),
    signature: '',
    layouts: [],
    timer: null,
  };
  states.set(doc, state);
  state.ready = (async () => {
    // Wait for the page layout and the fonts, which decide every line's place.
    for (let tries = 0; tries < 120 && doc.defaultView && !readGeometry(doc); tries++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    await (doc as Document & { fonts?: FontFaceSet }).fonts?.ready?.catch(() => undefined);
    state.notes = enabled ? await resolveNotes(doc, source) : null;
  })();
  // Pictures that load later move the lines.
  doc.addEventListener(
    'load',
    (event) => {
      if ((event.target as Element)?.localName === 'img') schedule(doc, state, 60);
    },
    true,
  );
  schedule(doc, state);
};

/** Check the sections in view and lay out again what moved. */
export const refreshKLibPageNotes = (docs: Document[]): void => {
  for (const doc of docs) {
    const state = states.get(doc);
    if (state) schedule(doc, state, 30);
  }
};

/** Turn the notes on or off for the sections in view. */
export const setKLibPageNotesEnabled = (docs: Document[], enabled: boolean): void => {
  for (const doc of docs) {
    const state = states.get(doc);
    if (!state || state.enabled === enabled) continue;
    state.enabled = enabled;
    state.signature = '';
    if (enabled && !state.notes) {
      state.ready = (async () => {
        state.notes = await resolveNotes(doc, state.source);
      })();
    }
    schedule(doc, state);
  }
};
