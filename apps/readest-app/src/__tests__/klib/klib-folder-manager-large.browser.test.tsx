import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useKLibFolderManager } from '@/store/klibFolderManagerStore';
import { memoryFs } from './klibMemoryFs';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, v?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(v?.[k] ?? '')),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? (
      <div role='dialog' style={{ height: 600, display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    ) : null,
}));
const { FolderManager } = await import('@/components/klib/FolderManager');
await import('@/styles/globals.css');

afterEach(() => {
  cleanup();
  act(() => useKLibFolderManager.getState().close());
});

const name = (i: number) => `Book ${String(i).padStart(4, '0')}.epub`;

// One folder can hold the whole library.
describe('KLib Folder Manager: a folder of thousands of files', () => {
  it('draws the rows in view, each knowing whether its book is in the library', async () => {
    await page.viewport(412, 800);
    const COUNT = 3000;
    // Every second file is in the library.
    useLibraryStore.getState().setLibrary(
      Array.from(
        { length: COUNT / 2 },
        (_, i) =>
          ({
            hash: `h${i}`,
            title: `Book ${i}`,
            author: '',
            format: 'EPUB',
            filePath: `/s/Books/${name(i * 2)}`,
            createdAt: 1,
            updatedAt: 1,
          }) as Book,
      ),
    );
    useSettingsStore.setState({ settings: { klibFolderPlaces: [] } as unknown as SystemSettings });
    render(
      <FolderManager
        places={[{ path: '/s', label: 'Phone Storage', kind: 'storage' }]}
        ops={memoryFs(Array.from({ length: COUNT }, (_, i) => `/s/Books/${name(i)}`))}
        onOpenFile={vi.fn()}
        onPickFolder={vi.fn()}
        onRemoveBooks={vi.fn()}
      />,
    );
    act(() => useKLibFolderManager.getState().open('/s/Books'));

    const row = async (i: number) => (await screen.findByText(name(i))).closest('li')!;
    expect((await row(0)).textContent).toContain('In library');
    expect((await row(1)).textContent).not.toContain('In library');
    expect(screen.getByRole('dialog').querySelectorAll('li').length).toBeLessThan(80);

    const scroller = screen.getByRole('dialog').querySelector('.overflow-y-auto')!;
    await waitFor(() => {
      scroller.scrollTop = scroller.scrollHeight;
      expect(screen.getByText(name(COUNT - 1))).toBeTruthy();
    });
    expect((await row(COUNT - 2)).textContent).toContain('In library');
    expect(screen.getByRole('dialog').querySelectorAll('li').length).toBeLessThan(80);

    // Reading the folder again after a change keeps the place in the list.
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${name(COUNT - 1)}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), {
      target: { value: 'Book 2999 again.epub' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Book 2999 again.epub')).toBeTruthy();
    expect(scroller.scrollTop).toBeGreaterThan(10_000);
  });
});
