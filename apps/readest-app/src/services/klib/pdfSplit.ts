/**
 * KLib Reader: show each half of a scanned two-page spread as a page of its own.
 *
 * A scan of an open book holds two book pages on one wide PDF page. Before
 * foliate-js builds its pages from the pdf.js document, the document is made to
 * list each wide page twice, once per half, in reading order. A half is the
 * same pdf.js page seen through a box (`view`) over its half, so the page
 * bitmap, the text layer and the links all fall where they belong; the half's
 * text (an OCR layer, say) is only that half's, for read-aloud and search.
 * Nothing in foliate-js changes.
 */

type Box = [number, number, number, number];

type PdfViewport = {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
};

type PdfPageInfo = { view: number[]; rotate?: number; userUnit?: number };

type PdfPage = {
  view: number[];
  rotate: number;
  userUnit?: number;
  _pageInfo?: PdfPageInfo;
  getViewport(options: { scale: number }): PdfViewport;
};

type TextItem = { str?: string; transform?: number[]; width?: number };
type TextContent = { items: TextItem[]; [key: string]: unknown };
type Annotation = { rect?: number[] };

export type KLibSplitPdf = {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  getPageIndex(ref: unknown): Promise<number>;
  getPageLabels(): Promise<(string | null)[] | null>;
  getViewerPreferences?(): Promise<unknown>;
  fingerprints?: (string | null)[];
};

/** One page as the reader sees it: a whole PDF page, or one half of it. */
export type KLibSplitEntry = { page: number; half: 0 | 1 | null };

/** Wider than this (width over height) is a spread. */
const SPREAD_RATIO = 1.15;

/** The page's size as shown, its rotation applied. */
const shownSize = (page: PdfPage) => {
  const viewport = page.getViewport({ scale: 1 });
  return { width: viewport.width, height: viewport.height };
};

/**
 * Which pages to show, in order: each wide page twice (left half then right,
 * or the other way for right-to-left books), the others once.
 */
export const klibSplitPlan = (
  sizes: { width: number; height: number }[],
  rtl: boolean,
): KLibSplitEntry[] =>
  sizes.flatMap(({ width, height }, page): KLibSplitEntry[] =>
    width > height * SPREAD_RATIO
      ? rtl
        ? [
            { page, half: 1 },
            { page, half: 0 },
          ]
        : [
            { page, half: 0 },
            { page, half: 1 },
          ]
      : [{ page, half: null }],
  );

/** Where a page of one plan is in another: the same PDF page, the same half if it has one. */
export const klibSplitMove = (
  from: KLibSplitEntry[] | null,
  to: KLibSplitEntry[] | null,
  index: number,
): number => {
  const entry = from ? from[index] : { page: index, half: null };
  if (!entry) return index;
  if (!to) return entry.page;
  const same = to.findIndex(
    (e) =>
      e.page === entry.page && (e.half === entry.half || entry.half === null || e.half === null),
  );
  return same >= 0 ? same : index;
};

/** The box (PDF space) under the left (0) or right (1) half as shown. */
const halfBox = (page: PdfPage, half: 0 | 1): Box => {
  const viewport = page.getViewport({ scale: 1 });
  const x0 = half === 0 ? 0 : viewport.width / 2;
  const x1 = half === 0 ? viewport.width / 2 : viewport.width;
  const a = viewport.convertToPdfPoint(x0, 0) as [number, number];
  const b = viewport.convertToPdfPoint(x1, viewport.height) as [number, number];
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
};

/** Is the middle of this piece of text in the box? */
export const klibTextInBox = (item: TextItem, box: Box): boolean => {
  const t = item.transform;
  if (!t || t.length < 6) return true;
  const length = Math.hypot(t[0]!, t[1]!) || 1;
  const reach = (item.width ?? 0) / 2;
  const x = t[4]! + (t[0]! / length) * reach;
  const y = t[5]! + (t[1]! / length) * reach;
  return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
};

const overlaps = (rect: number[] | undefined, box: Box) =>
  !rect || (rect[0]! < box[2] && rect[2]! > box[0] && rect[1]! < box[3] && rect[3]! > box[1]);

/**
 * One half of a page: the pdf.js page itself, seen through the half's box.
 * Its methods run on the real page (pdf.js keeps private state there); a box
 * another part of KLib sets on it (Crop Margins) stays with the half.
 */
const makeHalf = (page: PdfPage, half: 0 | 1): PdfPage => {
  const box = halfBox(page, half);
  const own: Record<PropertyKey, unknown> = {};
  const info = (): PdfPageInfo => ({ ...(page._pageInfo as PdfPageInfo), view: box });
  const view = () => (own['view'] as number[] | undefined) ?? box;
  const proto = Object.getPrototypeOf(page) as PdfPage;
  const filterText = (content: TextContent): TextContent => ({
    ...content,
    items: content.items.filter((item) => klibTextInBox(item, box)),
  });
  return new Proxy(page, {
    get(target, prop) {
      if (prop === 'view') return view();
      if (prop === '_pageInfo') return info();
      if (prop === 'getViewport')
        return (options: { scale: number }) =>
          proto.getViewport.call(
            { view: view(), rotate: target.rotate, userUnit: target.userUnit } as PdfPage,
            options,
          );
      if (prop === 'getTextContent')
        return async (...args: unknown[]) =>
          filterText(
            await (
              target as unknown as { getTextContent(...a: unknown[]): Promise<TextContent> }
            ).getTextContent(...args),
          );
      if (prop === 'streamTextContent')
        return (...args: unknown[]) =>
          (target as unknown as { streamTextContent(...a: unknown[]): ReadableStream<TextContent> })
            .streamTextContent(...args)
            .pipeThrough(
              new TransformStream<TextContent, TextContent>({
                transform: (chunk, controller) => controller.enqueue(filterText(chunk)),
              }),
            );
      if (prop === 'getAnnotations')
        return async (...args: unknown[]) =>
          (
            await (
              target as unknown as { getAnnotations(...a: unknown[]): Promise<Annotation[]> }
            ).getAnnotations(...args)
          ).filter((annotation) => overlaps(annotation.rect, box));
      if (Object.hasOwn(own, prop)) return own[prop];
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    defineProperty(_target, prop, descriptor) {
      own[prop] = descriptor.value;
      return true;
    },
    deleteProperty(_target, prop) {
      delete own[prop];
      return true;
    },
    getOwnPropertyDescriptor(target, prop) {
      if (Object.hasOwn(own, prop))
        return { value: own[prop], writable: true, enumerable: true, configurable: true };
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
  });
};

const plans = new WeakMap<object, KLibSplitEntry[]>();

/** The pages shown for this document or book, when its wide pages are split. */
export const getKLibSplitPlan = (target: object | null | undefined): KLibSplitEntry[] | null =>
  (target && plans.get(target)) || null;

export const setKLibSplitPlan = (target: object, plan: KLibSplitEntry[]): void => {
  plans.set(target, plan);
};

/** Read every page's size and make the plan. */
export const makeKLibSplitPlan = async (
  pdf: KLibSplitPdf,
  rtl: boolean,
): Promise<KLibSplitEntry[]> => {
  const count = pdf.numPages;
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => pdf.getPage(i + 1)));
  return klibSplitPlan(pages.map(shownSize), rtl);
};

/**
 * Make the document list each wide page twice. Returns the plan, or null when
 * there is nothing to split (the document is left as it was).
 */
export const splitKLibPdf = async (
  pdf: KLibSplitPdf,
  rtl: boolean,
): Promise<KLibSplitEntry[] | null> => {
  const plan = await makeKLibSplitPlan(pdf, rtl);
  if (!plan.some((entry) => entry.half !== null)) return null;
  const getPage = pdf.getPage.bind(pdf);
  const getPageIndex = pdf.getPageIndex.bind(pdf);
  const halves = new Map<number, Promise<PdfPage>>();
  const first = new Map<number, number>();
  plan.forEach((entry, index) => {
    if (!first.has(entry.page)) first.set(entry.page, index);
  });
  Object.defineProperties(pdf, {
    numPages: { value: plan.length, configurable: true },
    getPage: {
      configurable: true,
      value: (pageNumber: number) => {
        const entry = plan[pageNumber - 1];
        if (!entry) return Promise.reject(new Error('Invalid page request.'));
        if (entry.half === null) return getPage(entry.page + 1);
        let half = halves.get(pageNumber);
        if (!half) {
          half = getPage(entry.page + 1).then((page) => makeHalf(page, entry.half!));
          halves.set(pageNumber, half);
        }
        return half;
      },
    },
    // Links and the contents go to the first half of a split page.
    getPageIndex: {
      configurable: true,
      value: async (ref: unknown) => first.get(await getPageIndex(ref)) ?? 0,
    },
    // The labels name the scans, not the book's pages.
    getPageLabels: { configurable: true, value: async () => null },
  });
  plans.set(pdf, plan);
  return plan;
};
