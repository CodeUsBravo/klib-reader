import { cleanup, render, screen } from '@testing-library/react';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book, BooksGroup } from '@/types/book';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { librarySkeuomorphicCovers: false } }),
}));
vi.mock('@/components/BookCover', () => ({
  default: ({ book }: { book: Book }) => <span data-cover={book.hash} />,
}));
const { default: GroupItem } = await import('@/app/library/components/GroupItem');
await import('@/styles/globals.css');
afterEach(cleanup);

const makeGroup = (count: number): BooksGroup => ({
  id: 'g1',
  name: 'Fiction',
  displayName: 'Fiction',
  books: Array.from(
    { length: count },
    (_, i) => ({ hash: `h${i}`, format: 'EPUB', title: `Book ${i}`, updatedAt: 1 }) as Book,
  ),
  updatedAt: 1,
});

const renderRow = async (count: number, dir: 'ltr' | 'rtl' = 'ltr') => {
  await page.viewport(800, 600);
  const { container } = render(
    <div dir={dir} style={{ width: 600 }}>
      <GroupItem mode='list' group={makeGroup(count)} isSelectMode={false} groupSelected={false} />
    </div>,
  );
  const row = container.querySelector<HTMLElement>('.library-list-item')!;
  const covers = () => [...row.querySelectorAll<HTMLElement>('[data-cover]')];
  /** Covers that show in the row, by their place in the group. */
  const shown = () => {
    const box = row.getBoundingClientRect();
    return covers()
      .filter((cover) => {
        const rect = cover.parentElement!.getBoundingClientRect();
        return rect.right > box.left + 1 && rect.left < box.right - 1;
      })
      .map((cover) => Number(cover.dataset['cover']!.slice(1)));
  };
  return { row, covers, shown };
};

// KLib opens as a list grouped by folder, so a row can stand for thousands of
// books. It must not mount a cover for each of them.
describe('GroupItem list row of a large group', () => {
  it('mounts only the covers near the ones in view', async () => {
    const { covers, shown } = await renderRow(2000);
    expect(shown()[0]).toBe(0);
    expect(covers().length).toBeLessThan(40);
  });

  it.each([
    'ltr',
    'rtl',
  ] as const)('keeps every cover in its place while scrolling (%s)', async (dir) => {
    const { row, covers, shown } = await renderRow(2000, dir);
    const small = await renderRow(200, dir);
    const pitch = (row.scrollWidth - small.row.scrollWidth) / 1800;
    // 7rem high covers of 28:41, half a rem apart.
    expect(pitch).toBeCloseTo((112 * 28) / 41 + 8, 1);

    const sign = dir === 'rtl' ? -1 : 1;
    row.scrollLeft = sign * pitch * 1000;
    await expect.poll(() => shown()[0]).toBe(1000);
    expect(shown()).toEqual(shown().map((_, i) => 1000 + i));
    expect(shown().length).toBeGreaterThan(4);
    expect(covers().length).toBeLessThan(40);

    row.scrollLeft = sign * row.scrollWidth;
    await expect.poll(() => shown().at(-1)).toBe(1999);
    row.scrollLeft = 0;
    await expect.poll(() => shown()[0]).toBe(0);
  });

  it('fills the row when it gets wider', async () => {
    const { row, shown } = await renderRow(2000);
    const before = shown().length;
    await page.viewport(3000, 600);
    row.closest<HTMLElement>('[dir]')!.style.width = '2900px';
    await expect.poll(() => shown().length).toBeGreaterThan(before + 20);
  });

  // Asking a row for its size as it mounts lays out the whole page again, once
  // for every row that scrolls into view.
  it('lets the page lay out once before it measures the rows', async () => {
    const measured = vi.spyOn(Element.prototype, 'scrollWidth', 'get');
    render(
      <>
        {['a', 'b', 'c'].map((id) => (
          <GroupItem
            key={id}
            mode='list'
            group={{ ...makeGroup(50), id }}
            isSelectMode={false}
            groupSelected={false}
          />
        ))}
      </>,
    );
    expect(measured).not.toHaveBeenCalled();
    measured.mockRestore();
    await expect.poll(() => screen.queryAllByLabelText('Scroll right').length).toBe(3);
  });
});
