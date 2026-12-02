import { describe, expect, it } from 'vitest';
import {
  getKLibSplitPlan,
  klibSplitMove,
  klibSplitPlan,
  klibTextInBox,
  splitKLibPdf,
  type KLibSplitPdf,
} from '@/services/klib/pdfSplit';

describe('KLib split spreads: the plan', () => {
  const sizes = [
    { width: 400, height: 600 }, // cover
    { width: 800, height: 600 }, // spread
    { width: 420, height: 600 }, // single page
    { width: 800, height: 600 }, // spread
  ];

  it('shows each wide page twice, in reading order', () => {
    expect(klibSplitPlan(sizes, false)).toEqual([
      { page: 0, half: null },
      { page: 1, half: 0 },
      { page: 1, half: 1 },
      { page: 2, half: null },
      { page: 3, half: 0 },
      { page: 3, half: 1 },
    ]);
    // Right to left: the right half comes first.
    expect(klibSplitPlan(sizes, true).slice(1, 3)).toEqual([
      { page: 1, half: 1 },
      { page: 1, half: 0 },
    ]);
  });

  it('keeps the place when the pages are split or joined', () => {
    const plan = klibSplitPlan(sizes, false);
    expect(klibSplitMove(null, plan, 3)).toBe(4); // scan 4 starts at its left half
    expect(klibSplitMove(plan, null, 5)).toBe(3); // the right half of scan 4
    expect(klibSplitMove(plan, null, 3)).toBe(2);
    expect(klibSplitMove(plan, plan, 2)).toBe(2);
  });

  it('keeps the text in its half', () => {
    const left: [number, number, number, number] = [0, 0, 400, 600];
    expect(klibTextInBox({ str: 'a', transform: [10, 0, 0, 10, 40, 500], width: 100 }, left)).toBe(
      true,
    );
    expect(klibTextInBox({ str: 'b', transform: [10, 0, 0, 10, 440, 500], width: 100 }, left)).toBe(
      false,
    );
    // Marked content has no position: kept.
    expect(klibTextInBox({}, left)).toBe(true);
  });
});

describe('KLib split spreads: the document foliate-js reads', () => {
  // A pdf.js page in miniature: its size comes from `view`, as in pdf.js, and
  // it keeps a private field, as pdf.js pages do.
  class FakePage {
    #renders = 0;
    _pageInfo: { view: number[] };
    rotate = 0;
    constructor(view: number[]) {
      this._pageInfo = { view };
    }
    get view() {
      return this._pageInfo.view;
    }
    get renders() {
      return this.#renders;
    }
    getViewport({ scale }: { scale: number }) {
      const [x0, y0, x1, y1] = this.view as [number, number, number, number];
      return {
        width: (x1 - x0) * scale,
        height: (y1 - y0) * scale,
        convertToPdfPoint: (x: number, y: number) => [x / scale + x0, y1 - y / scale],
      };
    }
    render() {
      this.#renders++;
      return { promise: Promise.resolve() };
    }
    async getTextContent() {
      return {
        items: [
          { str: 'left', transform: [10, 0, 0, 10, 40, 500], width: 50 },
          { str: 'right', transform: [10, 0, 0, 10, 440, 500], width: 50 },
        ],
      };
    }
    async getAnnotations() {
      return [{ rect: [450, 40, 550, 60] }];
    }
  }

  const makePdf = () => {
    const pages = [new FakePage([0, 0, 400, 600]), new FakePage([0, 0, 800, 600])];
    const pdf: KLibSplitPdf = {
      numPages: 2,
      getPage: async (n: number) => pages[n - 1]! as never,
      getPageIndex: async (ref: unknown) => ref as number,
      getPageLabels: async () => ['i', 'ii'],
    };
    return { pages, pdf };
  };

  it('lists the halves as pages, each with its own box and text', async () => {
    const { pages, pdf } = makePdf();
    const plan = await splitKLibPdf(pdf, false);
    expect(plan).toHaveLength(3);
    expect(getKLibSplitPlan(pdf)).toBe(plan);
    expect(pdf.numPages).toBe(3);

    const left = (await pdf.getPage(2)) as unknown as FakePage;
    const right = (await pdf.getPage(3)) as unknown as FakePage;
    expect(left.view).toEqual([0, 0, 400, 600]);
    expect(right.view).toEqual([400, 0, 800, 600]);
    expect(right.getViewport({ scale: 1 }).width).toBe(400);
    expect((await left.getTextContent()).items.map((i) => i.str)).toEqual(['left']);
    expect((await right.getTextContent()).items.map((i) => i.str)).toEqual(['right']);
    expect(await left.getAnnotations()).toEqual([]);
    expect(await right.getAnnotations()).toHaveLength(1);

    // The methods run on the real page, private state and all.
    await right.render().promise;
    expect(pages[1]!.renders).toBe(1);

    // A box set on one half (Crop Margins) stays with that half.
    Object.defineProperty(right, 'view', { value: [420, 20, 780, 580], configurable: true });
    expect(right.view).toEqual([420, 20, 780, 580]);
    expect(Object.hasOwn(right, 'view')).toBe(true);
    expect(left.view).toEqual([0, 0, 400, 600]);
    expect(pages[1]!.view).toEqual([0, 0, 800, 600]);
    delete (right as { view?: number[] }).view;
    expect(right.view).toEqual([400, 0, 800, 600]);

    // Links land on the first half; scan labels are dropped.
    expect(await pdf.getPageIndex(1)).toBe(1);
    expect(await pdf.getPageLabels()).toBeNull();
  });

  it('leaves a document without wide pages alone', async () => {
    const { pdf } = makePdf();
    pdf.getPage = async () => new FakePage([0, 0, 400, 600]) as never;
    expect(await splitKLibPdf(pdf, false)).toBeNull();
    expect(pdf.numPages).toBe(2);
  });
});
