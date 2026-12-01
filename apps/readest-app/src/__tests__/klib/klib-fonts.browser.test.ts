import { afterEach, describe, expect, it } from 'vitest';
import { mountAdditionalFonts } from '@/styles/fonts';
import { KLIB_BUNDLED_FONTS } from '@/styles/klibFonts';

/**
 * KLib ships OpenDyslexic in public/fonts. A book page is a blob: document
 * (like foliate's section iframes), so the font must load there too.
 */
let frame: HTMLIFrameElement | null = null;
let url = '';

afterEach(() => {
  frame?.remove();
  if (url) URL.revokeObjectURL(url);
  frame = null;
  url = '';
});

const openBlobPage = async (): Promise<Document> => {
  url = URL.createObjectURL(
    new Blob(['<!doctype html><html><head></head><body><p>Hello</p></body></html>'], {
      type: 'text/html',
    }),
  );
  frame = document.createElement('iframe');
  document.body.appendChild(frame);
  await new Promise<void>((resolve) => {
    frame!.onload = () => resolve();
    frame!.src = url;
  });
  return frame.contentDocument!;
};

describe('KLib bundled fonts', () => {
  it('offers OpenDyslexic', () => {
    expect(KLIB_BUNDLED_FONTS).toContain('OpenDyslexic');
  });

  it.each([
    ['normal', 400],
    ['italic', 400],
    ['normal', 700],
    ['italic', 700],
  ])('loads OpenDyslexic %s %i inside a book page', async (style, weight) => {
    const doc = await openBlobPage();
    await mountAdditionalFonts(doc);
    const faces = await doc.fonts.load(`${style} ${weight} 16px "OpenDyslexic"`);
    expect(faces.map((f) => [f.family.replace(/"/g, ''), f.style, f.weight])).toEqual([
      ['OpenDyslexic', style, String(weight)],
    ]);
    expect(faces[0]!.status).toBe('loaded');
  });

  it('loads OpenDyslexic in the app window too (font menu preview)', async () => {
    await import('@/styles/globals.css');
    const faces = await document.fonts.load('16px "OpenDyslexic"');
    expect(faces[0]?.status).toBe('loaded');
  });
});
