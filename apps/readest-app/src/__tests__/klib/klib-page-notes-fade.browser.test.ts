import { afterEach, describe, expect, it } from 'vitest';
import { mountKLibPageNotes, type KLibPageNotesSource } from '@/app/reader/utils/klibPageNotes';

const WIDTH = 390;
const HEIGHT = 700;

/** One page of a book, laid out in columns as the reader does, with one note. */
const openPage = async (note: string, before: number) => {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;border:0`;
  frame.srcdoc = `<!DOCTYPE html><html style="width:${WIDTH}px;height:${HEIGHT}px;box-sizing:border-box;
    padding:30px 20px;column-width:${WIDTH - 40}px;column-gap:40px;column-fill:auto;overflow:hidden">
    <body style="margin:0;font:16px/24px serif">
    ${'<p style="margin:0">A line.</p>'.repeat(before)}
    <p style="margin:0">Text<sup style="line-height:0"><a href="#n1" id="r1">1</a></sup></p>
    ${'<p style="margin:0">A line.</p>'.repeat(60)}
    <aside id="n1" role="doc-footnote"><p>${note}</p></aside></body></html>`;
  document.body.append(frame);
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  const doc = frame.contentDocument!;
  const source: KLibPageNotesSource = {
    book: { sections: [{ resolveHref: (href) => href }] },
    resolveNavigation: () => ({
      index: 0,
      anchor: (d: Document) => d.getElementById('n1'),
    }),
    sectionIndex: 0,
  };
  mountKLibPageNotes(doc, source, true);
  await expect.poll(() => doc.querySelector('klib-page-notes'), { timeout: 5000 }).toBeTruthy();
  const inner = doc.querySelector('klib-page-notes')!.shadowRoot!.querySelector('.inner')!;
  const box = inner.getBoundingClientRect();
  const text = inner.querySelector('.note')!.getBoundingClientRect();
  return { inner, hidden: Math.max(text.bottom - box.bottom, box.top - text.top) };
};

describe('KLib page notes: the fade at the bottom', () => {
  afterEach(() => document.querySelectorAll('iframe').forEach((frame) => frame.remove()));

  it('fades a note exactly when some of it is hidden, whatever its length', async () => {
    const seen = new Set<boolean>();
    for (let words = 10; words <= 330; words += 20) {
      for (const before of [2, 7, 12]) {
        const { inner, hidden } = await openPage('word '.repeat(words), before);
        const faded = inner.classList.contains('clip');
        expect(faded, `${words} words, ${before} lines above, ${hidden}px hidden`).toBe(hidden > 1);
        seen.add(faded);
      }
    }
    expect([...seen].sort()).toEqual([false, true]);
  }, 60_000);
});
