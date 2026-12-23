import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { AudiobookController } from '@/services/audiobook/AudiobookController';
import { useLibraryStore } from '@/store/libraryStore';

const saveLibraryBooks = vi.fn(async () => {});
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: async () => ({ saveLibraryBooks }) } }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

const { default: AudioBookmarks } = await import('@/components/klib/AudioBookmarks');

const audiobook = (): Book =>
  ({
    hash: 'abc',
    format: 'AUDIO',
    title: 'Test Audiobook',
    author: '',
    createdAt: 1,
    updatedAt: 1,
    klibAudio: { files: [], chapters: [] },
  }) as unknown as Book;

const controller = (position: number, chapter?: string) =>
  ({
    getPlaybackInfo: () => ({ position, duration: 600, measuredFraction: 1 }),
    getCurrentChapter: () => (chapter ? { id: 0, start: 0, end: 600, title: chapter } : null),
    seekToTime: vi.fn(async () => {}),
  }) as unknown as AudiobookController & { seekToTime: ReturnType<typeof vi.fn> };

const bookmarks = () => useLibraryStore.getState().library[0]!.klibAudio!.bookmarks ?? [];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('KLib audiobook bookmarks', () => {
  beforeEach(() => {
    useLibraryStore.setState({ library: [audiobook()] });
  });

  afterEach(() => {
    cleanup();
    saveLibraryBooks.mockClear();
  });

  it('marks the place being played, with its chapter, and saves it', async () => {
    const { rerender } = render(
      <AudioBookmarks bookHash='abc' controller={controller(125.4, 'Capítulo dois')} />,
    );
    expect(screen.getByText('No bookmarks yet')).toBeTruthy();
    fireEvent.click(screen.getByText('Bookmark this place'));
    await flush();
    rerender(<AudioBookmarks bookHash='abc' controller={controller(30)} />);
    fireEvent.click(screen.getByText('Bookmark this place'));
    await flush();

    expect(bookmarks().map(({ position, chapter }) => ({ position, chapter }))).toEqual([
      { position: 30, chapter: undefined },
      { position: 125, chapter: 'Capítulo dois' },
    ]);
    expect(saveLibraryBooks).toHaveBeenCalledTimes(2);
    expect(screen.getByText('2:05')).toBeTruthy();
    expect(screen.getByText('Capítulo dois')).toBeTruthy();
  });

  it('plays from a bookmark, and deletes one', async () => {
    const player = controller(42);
    const onPlay = vi.fn();
    render(<AudioBookmarks bookHash='abc' controller={player} onPlay={onPlay} />);
    fireEvent.click(screen.getByText('Bookmark this place'));
    await flush();

    fireEvent.click(screen.getByText('0:42'));
    expect(player.seekToTime).toHaveBeenCalledWith(42);
    expect(onPlay).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete bookmark' }));
    await flush();
    // Kept, marked as deleted, for the other devices to delete it too.
    expect(bookmarks()).toMatchObject([{ position: 42, deletedAt: expect.any(Number) }]);
    expect(screen.getByText('No bookmarks yet')).toBeTruthy();
  });
});
