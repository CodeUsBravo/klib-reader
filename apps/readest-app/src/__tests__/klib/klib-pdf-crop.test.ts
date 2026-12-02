import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachKLibPdfCrop,
  klibCropUnion,
  klibFindContentBox,
  klibSamplePages,
  klibTypicalBox,
  setKLibPdfCrop,
  type KLibCropBox,
} from '@/services/klib/pdfCrop';

/** A page image: paper of one lightness with dark rectangles on it. */
const image = (
  width: number,
  height: number,
  paper: number,
  inks: [number, number, number, number][],
) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inked = inks.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
      const v = inked ? 20 : paper;
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return data;
};

describe('KLib PDF crop: finding the content', () => {
  it('finds the text block on white paper', () => {
    const data = image(100, 150, 255, [
      [20, 10, 80, 12], // running head
      [20, 20, 80, 120], // text
      [48, 135, 52, 138], // page number
    ]);
    expect(klibFindContentBox(data, 100, 150)).toEqual([20, 10, 80, 138]);
  });

  it('ignores specks and an empty page', () => {
    expect(klibFindContentBox(image(100, 150, 255, [[5, 5, 6, 6]]), 100, 150)).toBeNull();
    expect(klibFindContentBox(image(100, 150, 255, []), 100, 150)).toBeNull();
  });

  it('reads grey scanned paper and leaves out the scanner shadow', () => {
    const data = image(100, 150, 228, [
      [0, 0, 4, 150], // shadow down the left edge
      [25, 30, 85, 110], // text
    ]);
    expect(klibFindContentBox(data, 100, 150)).toEqual([25, 30, 85, 110]);
  });
});

describe('KLib PDF crop: one crop for a side of the book', () => {
  it('takes the typical edges, not a short last page', () => {
    const boxes: KLibCropBox[] = [
      [0.1, 0.1, 0.8, 0.9],
      [0.1, 0.12, 0.8, 0.9],
      [0.1, 0.7, 0.6, 0.9], // short page at the end of a chapter
    ];
    expect(klibTypicalBox(boxes)).toEqual([0.1, 0.12, 0.8, 0.9]);
    expect(klibTypicalBox([])).toBeNull();
  });

  it('widens for a page with more on it, and leaves room around', () => {
    const box = klibCropUnion([0.1, 0.1, 0.8, 0.9], [0.05, 0.3, 0.95, 0.5])!;
    expect(box.map((v) => +v.toFixed(3))).toEqual([0.03, 0.08, 0.97, 0.92]);
    // Not worth cropping a sliver.
    expect(klibCropUnion([0.01, 0.01, 0.99, 0.99], null)).toBeNull();
    expect(klibCropUnion(null, null)).toBeNull();
  });

  it('samples pages of one side, away from the covers', () => {
    expect(klibSamplePages(16, 0)).toEqual([2, 6, 8, 10, 14]);
    expect(klibSamplePages(16, 1)).toEqual([3, 5, 9, 11, 13]);
    expect(klibSamplePages(3, 0)).toEqual([0, 2]);
  });
});

describe('KLib PDF crop: the pages the reader loads', () => {
  afterEach(() => vi.restoreAllMocks());

  // A pdf.js page in miniature: its size comes from `view`, as in pdf.js.
  class FakePage {
    _pageInfo: { view: number[] };
    rotate = 0;
    constructor(view: number[]) {
      this._pageInfo = { view };
    }
    get view() {
      return this._pageInfo.view;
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
      return { promise: Promise.resolve() };
    }
  }

  it('cuts each page to its text and gives the reader the new size', async () => {
    // Every page has its text from 20% to 80% across and 10% to 90% down.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const { width, height } = this;
      return {
        fillRect: () => {},
        getImageData: () => ({
          data: image(width, height, 255, [
            [
              Math.round(width * 0.2),
              Math.round(height * 0.1),
              Math.round(width * 0.8),
              Math.round(height * 0.9),
            ],
          ]),
        }),
      } as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const pages = Array.from({ length: 6 }, () => new FakePage([0, 0, 400, 600]));
    const pdf = { numPages: 6, getPage: async (n: number) => pages[n - 1]! as never };
    const meta = '<meta name="viewport" content="width=400, height=600">';
    const book = {
      sections: pages.map(() => ({
        load: async () => ({ src: 'blob:x', data: `<html>${meta}</html>`, onZoom: () => {} }),
      })),
    };
    attachKLibPdfCrop(book, pdf);

    // Off: the page keeps its size.
    let loaded = (await book.sections[3]!.load()) as { data: string };
    expect(loaded.data).toContain('width=400, height=600');
    expect(pages[3]!.view).toEqual([0, 0, 400, 600]);

    setKLibPdfCrop(book, true);
    loaded = (await book.sections[3]!.load()) as { data: string };
    const [x0, y0, x1, y1] = pages[3]!.view as [number, number, number, number];
    // The text with 2% of room around it.
    expect(x0).toBeCloseTo(400 * 0.18, 0);
    expect(x1).toBeCloseTo(400 * 0.82, 0);
    expect(y0).toBeCloseTo(600 * 0.08, 0);
    expect(y1).toBeCloseTo(600 * 0.92, 0);
    expect(loaded.data).toContain(
      `<meta name="viewport" content="width=${x1 - x0}, height=${y1 - y0}">`,
    );

    // Off again: the whole page.
    setKLibPdfCrop(book, false);
    loaded = (await book.sections[3]!.load()) as { data: string };
    expect(pages[3]!.view).toEqual([0, 0, 400, 600]);
    expect(loaded.data).toContain('width=400, height=600');
  });
});
