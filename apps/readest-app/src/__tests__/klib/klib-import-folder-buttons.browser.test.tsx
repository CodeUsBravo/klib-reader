import { cleanup, render, screen } from '@testing-library/react';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

const { default: ImportFromFolderDialog } = await import(
  '@/app/library/components/ImportFromFolderDialog'
);
await import('@/styles/globals.css');

afterEach(cleanup);

// The choices are taller than a phone's screen: on an iPhone 17 the buttons
// were cut off at its bottom edge.
describe('Import Books from a folder: Cancel and OK', () => {
  it.each([
    ['an iPhone 17', 402, 874],
    ['a small phone', 360, 640],
    ['a computer', 1280, 800],
  ])('are in view on %s without scrolling', async (_name, width, height) => {
    await page.viewport(width, height);
    render(
      <ImportFromFolderDialog
        initialDirectory='/s/Books'
        initialReadInPlace
        onPickDirectory={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    for (const name of ['Cancel', 'OK']) {
      const button = screen.getByRole('button', { name });
      const box = button.getBoundingClientRect();
      // Clear of the iPhone's home indicator, 13 px from the edge.
      expect(box.bottom).toBeLessThanOrEqual(height - 16);
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      expect(button.contains(top)).toBe(true);
    }
    // Scrolled to its end, the last choice is not left under the buttons.
    const last = screen.getByText('Recursively add every matching file directly to the library.');
    const scroller = last.closest('.overflow-y-auto')!;
    scroller.scrollTop = scroller.scrollHeight;
    const footer = screen.getByRole('button', { name: 'OK' }).parentElement!;
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      footer.getBoundingClientRect().top,
    );
  });
});
