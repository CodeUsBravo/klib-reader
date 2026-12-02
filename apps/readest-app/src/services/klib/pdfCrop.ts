/**
 * KLib Reader: crop the white margins of PDF pages.
 *
 * The crop is made where pdf.js reads a page's size, its `view` box (the PDF
 * crop box): the page bitmap, the detail canvas, the text layer, the links and
 * the page size the reader lays out all follow it, so selection, highlights,
 * search and links stay lined up. Nothing in foliate-js changes.
 *
 * Pages are measured from a small rendering. A book's pages usually share one
 * text block, on the left for odd pages and on the right for even ones, so each
 * side (odd/even) gets one typical box from a few sample pages and every page
 * of that side is cut to it. The text keeps one size from page to page, a short
 * last page of a chapter is not blown up, and a page whose own content is wider
 * (a large figure) widens its crop rather than losing anything.
 */

import { getKLibSplitPlan, splitKLibPdf, type KLibSplitPdf } from './pdfSplit';

/** Left, bottom, right, top as fractions of the page's own box (PDF space). */
export type KLibCropBox = [number, number, number, number];

type PdfViewport = {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
};

type PdfPage = {
  view: number[];
  rotate: number;
  userUnit?: number;
  _pageInfo?: { view?: number[] };
  getViewport(options: { scale: number }): PdfViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): {
    promise: Promise<void>;
  };
};

export type KLibPdfDocument = {
  numPages: number;
  fingerprints?: (string | null)[];
  getPage(pageNumber: number): Promise<PdfPage>;
};

type PdfSectionSource = { src?: string; data?: string; onZoom?: unknown } | string | null;

type CropSection = { load?: () => Promise<PdfSectionSource> };

type CropBook = { sections?: CropSection[] };

type Typical = { box: KLibCropBox; width: number; height: number } | null;

/** What was measured in a file, by its fingerprint. */
type Measured = {
  typical: [Typical | undefined, Typical | undefined];
  own: Map<number, KLibCropBox | null>;
};

type CropState = {
  pdf: KLibPdfDocument;
  memo: Measured | null;
  enabled: boolean;
  typical: [Promise<Typical> | null, Promise<Typical> | null];
  own: Map<number, Promise<KLibCropBox | null>>;
};

/** How far a pixel's lightness must be from the paper's to count as ink. */
const INK = 48;
/** Room left around the content, as a share of the page. */
const PAD = 0.02;
/** Longer side of the rendering pages are measured from, in pixels. */
const MEASURE = 240;
/** Sample pages per side (odd or even) for the typical text block. */
const SAMPLES = 5;
/** Below this share of the page in both directions the crop is not worth it. */
const MIN_GAIN = 0.03;

const states = new WeakMap<object, CropState>();
// Kept while the app runs: turning the crop on or off opens the book again,
// and the pages need not be measured twice.
const measured = new Map<string, Measured>();
const MEASURED_FILES = 20;

const memoFor = (pdf: KLibPdfDocument): Measured | null => {
  const fingerprint = pdf.fingerprints?.find((f) => !!f);
  if (!fingerprint) return null;
  // Split spreads number the pages differently.
  const key = getKLibSplitPlan(pdf) ? `${fingerprint}:split` : fingerprint;
  let memo = measured.get(key);
  if (!memo) {
    memo = { typical: [undefined, undefined], own: new Map() };
    measured.set(key, memo);
    while (measured.size > MEASURED_FILES) measured.delete(measured.keys().next().value!);
  }
  return memo;
};

// ---------------------------------------------------------------------------
// Finding the content in a rendered page

/**
 * The box holding the page's content, in pixels of the rendering
 * ([left, top, right, bottom], right and bottom exclusive), or null for an
 * empty page. Scanner shadows along the edges are left out.
 */
export const klibFindContentBox = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number, number] | null => {
  if (!width || !height) return null;
  const light = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0, p = 0; i < light.length; i++, p += 4) {
    const alpha = data[p + 3]! / 255;
    // Transparent pixels are paper.
    const value = Math.round(
      (0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!) * alpha + 255 * (1 - alpha),
    );
    light[i] = value;
    histogram[value]!++;
  }
  // The paper is the most common lightness among the lighter half.
  let paper = 255;
  let best = -1;
  for (let v = 128; v < 256; v++) {
    if (histogram[v]! > best) {
      best = histogram[v]!;
      paper = v;
    }
  }
  if (best <= 0) return null;

  // Inked pixels per row and per column, inside a part of the page.
  const count = (x0: number, y0: number, x1: number, y1: number) => {
    const rows = new Uint32Array(height);
    const cols = new Uint32Array(width);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.abs(light[y * width + x]! - paper) > INK) {
          rows[y]!++;
          cols[x]!++;
        }
      }
    }
    return { rows, cols };
  };
  // A dark band along the very edge (a scanner's shadow) is not content.
  const edge = (counts: Uint32Array, across: number, from: number, step: number) => {
    const band = Math.ceil(counts.length * 0.06);
    let i = from;
    for (let n = 0; n < band && counts[i]! > across * 0.6; n++) i += step;
    return i;
  };
  const whole = count(0, 0, width - 1, height - 1);
  let top = edge(whole.rows, width, 0, 1);
  let bottom = edge(whole.rows, width, height - 1, -1);
  let left = edge(whole.cols, height, 0, 1);
  let right = edge(whole.cols, height, width - 1, -1);
  if (top > bottom || left > right) return null;
  // Counted again without those bands, which would otherwise ink every row
  // (a band down the side) or every column (a band along the top).
  const { rows, cols } = count(left, top, right, bottom);

  // Specks of dust are not content either: a row or column needs a few inked
  // pixels.
  const minRow = Math.max(2, Math.round(width * 0.006));
  const minCol = Math.max(2, Math.round(height * 0.004));
  while (top <= bottom && rows[top]! < minRow) top++;
  while (bottom >= top && rows[bottom]! < minRow) bottom--;
  while (left <= right && cols[left]! < minCol) left++;
  while (right >= left && cols[right]! < minCol) right--;
  if (top > bottom || left > right) return null;
  return [left, top, right + 1, bottom + 1];
};

/** The middle value: the typical edge among the sample pages. */
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** The typical box of a set of pages, side by side. */
export const klibTypicalBox = (boxes: KLibCropBox[]): KLibCropBox | null =>
  boxes.length
    ? [
        median(boxes.map((b) => b[0])),
        median(boxes.map((b) => b[1])),
        median(boxes.map((b) => b[2])),
        median(boxes.map((b) => b[3])),
      ]
    : null;

/** Both boxes together, with room around them, kept on the page. */
export const klibCropUnion = (a: KLibCropBox | null, b: KLibCropBox | null): KLibCropBox | null => {
  const box =
    a && b
      ? ([
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[2], b[2]),
          Math.max(a[3], b[3]),
        ] as KLibCropBox)
      : (a ?? b);
  if (!box) return null;
  const padded: KLibCropBox = [
    Math.max(0, box[0] - PAD),
    Math.max(0, box[1] - PAD),
    Math.min(1, box[2] + PAD),
    Math.min(1, box[3] + PAD),
  ];
  // Not worth a different page size for a sliver.
  if (padded[2] - padded[0] > 1 - MIN_GAIN && padded[3] - padded[1] > 1 - MIN_GAIN) return null;
  return padded;
};

// ---------------------------------------------------------------------------
// Pages

/** The page's own box, as the file has it, whatever crop KLib has set. */
const originalView = (page: PdfPage): number[] => page._pageInfo?.view ?? page.view;

const setView = (page: PdfPage, view: number[] | null) => {
  if (view) Object.defineProperty(page, 'view', { value: view, configurable: true });
  else if (Object.hasOwn(page, 'view')) delete (page as { view?: number[] }).view;
};

/** A viewport over the page's own box, for measuring while a crop is set. */
const originalViewport = (page: PdfPage, scale: number): PdfViewport => {
  const proto = Object.getPrototypeOf(page) as PdfPage;
  return proto.getViewport.call(
    { view: originalView(page), rotate: page.rotate, userUnit: page.userUnit } as PdfPage,
    { scale },
  );
};

/** Where the page's content is, as fractions of its own box. */
const measure = async (page: PdfPage): Promise<KLibCropBox | null> => {
  const [x0, y0, x1, y1] = originalView(page) as [number, number, number, number];
  const unit = originalViewport(page, 1);
  const scale = MEASURE / Math.max(unit.width, unit.height);
  const viewport = originalViewport(page, scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  try {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const found = klibFindContentBox(data, canvas.width, canvas.height);
    if (!found) return null;
    const corners = [
      viewport.convertToPdfPoint(found[0], found[1]),
      viewport.convertToPdfPoint(found[2], found[3]),
    ] as [number, number][];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) return null;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [
      clamp((Math.min(...xs) - x0) / w),
      clamp((Math.min(...ys) - y0) / h),
      clamp((Math.max(...xs) - x0) / w),
      clamp((Math.max(...ys) - y0) / h),
    ];
  } finally {
    canvas.width = canvas.height = 0;
  }
};

const ownBox = (state: CropState, index: number) => {
  let box = state.own.get(index);
  if (!box) {
    const memo = state.memo;
    box = memo?.own.has(index)
      ? Promise.resolve(memo.own.get(index)!)
      : state.pdf
          .getPage(index + 1)
          .then(measure)
          .then((found) => {
            memo?.own.set(index, found);
            return found;
          })
          .catch(() => null);
    state.own.set(index, box);
  }
  return box;
};

/** Spread over the book, away from the covers, on one side (odd or even). */
export const klibSamplePages = (count: number, side: 0 | 1, samples = SAMPLES): number[] => {
  const pages: number[] = [];
  for (let i = side; i < count; i += 2) pages.push(i);
  const inner = pages.filter((i) => i >= 2 && i < count - 1);
  const pool = inner.length >= 3 ? inner : pages;
  if (pool.length <= samples) return pool;
  return Array.from(
    { length: samples },
    (_, k) => pool[Math.round(((k + 0.5) * pool.length) / samples - 0.5)]!,
  ).filter((v, k, all) => all.indexOf(v) === k);
};

const typicalOf = (state: CropState, side: 0 | 1) => {
  let typical = state.typical[side];
  const known = state.memo?.typical[side];
  if (!typical && known !== undefined) typical = state.typical[side] = Promise.resolve(known);
  if (!typical) {
    typical = (async (): Promise<Typical> => {
      const indices = klibSamplePages(state.pdf.numPages, side);
      const found = await Promise.all(
        indices.map(async (i) => {
          const box = await ownBox(state, i);
          if (!box) return null;
          const page = await state.pdf.getPage(i + 1);
          const [x0, y0, x1, y1] = originalView(page) as [number, number, number, number];
          return { box, width: x1 - x0, height: y1 - y0 };
        }),
      );
      const pages = found.filter((p): p is NonNullable<typeof p> => !!p);
      const box = klibTypicalBox(pages.map((p) => p.box));
      // Fewer than two pages with content tell nothing typical.
      const result =
        box && pages.length >= 2
          ? {
              box,
              width: median(pages.map((p) => p.width)),
              height: median(pages.map((p) => p.height)),
            }
          : null;
      if (state.memo) state.memo.typical[side] = result;
      return result;
    })().catch(() => null);
    state.typical[side] = typical;
  }
  return typical;
};

/** Set the page's crop for the reader's current setting. */
const applyCrop = async (state: CropState, index: number) => {
  const page = await state.pdf.getPage(index + 1);
  if (!state.enabled) return setView(page, null);
  const [own, typical] = await Promise.all([
    ownBox(state, index),
    typicalOf(state, (index % 2) as 0 | 1),
  ]);
  const [x0, y0, x1, y1] = originalView(page) as [number, number, number, number];
  const width = x1 - x0;
  const height = y1 - y0;
  // The typical box fits pages of the same size only.
  const sameSize =
    !!typical &&
    Math.abs(width - typical.width) <= typical.width * 0.05 &&
    Math.abs(height - typical.height) <= typical.height * 0.05;
  // An empty page keeps its whole box, unless its side has a typical one.
  const box = klibCropUnion(own, sameSize ? typical!.box : null);
  setView(
    page,
    box
      ? [x0 + box[0] * width, y0 + box[1] * height, x0 + box[2] * width, y0 + box[3] * height]
      : null,
  );
};

const VIEWPORT_META = /<meta name="viewport" content="[^"]*">/;

/**
 * Let KLib crop this PDF's pages. Each page is cut as it loads, while the
 * setting is on; turning it off or on takes a new viewer (the reader lays out
 * a page at its size when it loads).
 */
export const attachKLibPdfCrop = (target: object, pdf: KLibPdfDocument): void => {
  const book = target as CropBook;
  if (states.has(book) || !book.sections) return;
  const state: CropState = {
    pdf,
    memo: memoFor(pdf),
    enabled: false,
    typical: [null, null],
    own: new Map(),
  };
  states.set(book, state);
  book.sections.forEach((section, index) => {
    const load = section.load;
    if (!load) return;
    section.load = async () => {
      await applyCrop(state, index).catch(() => {});
      const source = await load.call(section);
      // foliate-js keeps the first page document it made for a page, with
      // the size the page had then: give it the size it has now.
      if (!source || typeof source === 'string' || !source.data) return source;
      const page = await pdf.getPage(index + 1);
      const { width, height } = page.getViewport({ scale: 1 });
      return {
        ...source,
        data: source.data.replace(
          VIEWPORT_META,
          `<meta name="viewport" content="width=${width}, height=${height}">`,
        ),
      };
    };
  });
};

/** Turn the crop on or off for the pages loaded from now on. */
export const setKLibPdfCrop = (book: object | null | undefined, enabled: boolean): void => {
  const state = book ? states.get(book) : undefined;
  if (state) state.enabled = enabled;
};

export const hasKLibPdfCrop = (book: object | null | undefined): boolean =>
  !!book && states.has(book);

/** The pdf.js document behind a book KLib opened. */
export const getKLibPdfDocument = (book: object | null | undefined): KLibPdfDocument | null =>
  (book && states.get(book)?.pdf) || null;

// ---------------------------------------------------------------------------
// Getting hold of the pdf.js document foliate-js opens

type PdfLoadingTask = { promise: Promise<KLibPdfDocument> };

/** How the reader wants a PDF it is about to open. */
export type KLibPdfOpenOptions = {
  /** Show each half of a wide (two-page) scan as a page of its own. */
  split?: boolean;
  /** The book's writing mode setting: horizontal-rl reads right to left. */
  writingMode?: string;
};

const pendingOptions = new Map<number, KLibPdfOpenOptions>();

/** Say how the next PDF opened with this length in bytes is to be shown. */
export const prepareKLibPdfOpen = (length: number, options: KLibPdfOpenOptions): void => {
  pendingOptions.set(length, options);
};

const readsRightToLeft = async (pdf: KLibPdfDocument, options: KLibPdfOpenOptions) => {
  if (options.writingMode === 'horizontal-rl') return true;
  if (options.writingMode && options.writingMode !== 'auto') return false;
  const preferences = (await (
    pdf as KLibPdfDocument & { getViewerPreferences?: () => Promise<unknown> }
  )
    .getViewerPreferences?.()
    .catch(() => null)) as { get?: (key: string) => unknown; Direction?: unknown } | null;
  return (preferences?.get?.('Direction') ?? preferences?.Direction) === 'R2L';
};
type PdfJsGlobal = {
  getDocument: (...args: unknown[]) => PdfLoadingTask;
  __klibCropWrapped?: boolean;
};

const tasksByLength = new Map<number, PdfLoadingTask>();

/**
 * Watch pdf.js open documents, so the reader can find the one foliate-js opens
 * for a file (by its length in bytes). pdf.js must already be loaded.
 */
export const watchKLibPdfDocuments = (): void => {
  const lib = (globalThis as typeof globalThis & { pdfjsLib?: PdfJsGlobal }).pdfjsLib;
  if (!lib || lib.__klibCropWrapped) return;
  const getDocument = lib.getDocument;
  lib.getDocument = (...args: unknown[]) => {
    const task = getDocument.apply(lib, args);
    const source = args[0] as { range?: { length?: number } } | undefined;
    const length = source?.range?.length;
    if (typeof length !== 'number') return task;
    const options = pendingOptions.get(length);
    pendingOptions.delete(length);
    if (options?.split) {
      // foliate-js waits for the document: it gets it with the spreads split.
      const ready = task.promise.then(async (pdf) => {
        await splitKLibPdf(
          pdf as unknown as KLibSplitPdf,
          await readsRightToLeft(pdf, options),
        ).catch((e) => console.warn('KLib: could not split the spreads', e));
        return pdf;
      });
      Object.defineProperty(task, 'promise', { value: ready, configurable: true });
    }
    tasksByLength.set(length, task);
    return task;
  };
  lib.__klibCropWrapped = true;
};

/** The pdf.js document last opened for a file of this length, if any. */
export const takeKLibPdfDocument = async (length: number): Promise<KLibPdfDocument | null> => {
  const task = tasksByLength.get(length);
  tasksByLength.delete(length);
  return task ? task.promise.catch(() => null) : null;
};
