import { beforeEach, describe, expect, it } from 'vitest';
import type { Book, BooksGroup } from '@/types/book';
import { LibraryGroupByType } from '@/types/settings';
import { createBookGroups } from '@/app/library/utils/libraryUtils';
import { generateBookshelfItems } from '@/services/bookshelves/presentation';
import { useLibraryStore } from '@/store/libraryStore';
import { md5Fingerprint } from '@/utils/md5';

// Two folders of a 10,000 book library whose names have the same fingerprint.
const FIRST = 'Books/Jorge H. Pereira/Silent broken river 5362 (5362)';
const SECOND = 'Books/Science Fiction/Clara J. Nunes/Secret Saga';

const book = (hash: string, groupName: string): Book => ({
  hash,
  format: 'EPUB',
  title: hash,
  author: '',
  createdAt: 1,
  updatedAt: 1,
  groupId: md5Fingerprint(groupName),
  groupName,
});

describe('ids of groups whose names share a fingerprint', () => {
  beforeEach(() => {
    useLibraryStore.getState().setLibrary([book('a', FIRST), book('b', SECOND)]);
  });

  it('really have the same fingerprint', () => {
    expect(md5Fingerprint(SECOND)).toBe(md5Fingerprint(FIRST));
  });

  it('opens each folder, not the other one', () => {
    const { getGroupId, getGroupName } = useLibraryStore.getState();
    expect(getGroupName(getGroupId(FIRST))).toBe(FIRST);
    expect(getGroupName(getGroupId(SECOND))).toBe(SECOND);
  });

  it('gives the shelf the ids the library knows', () => {
    const { library, getGroupName } = useLibraryStore.getState();
    for (const [parent, name] of [
      ['Books/Jorge H. Pereira', FIRST],
      ['Books/Science Fiction/Clara J. Nunes', SECOND],
    ] as const) {
      const [group] = generateBookshelfItems(library, parent) as BooksGroup[];
      expect(getGroupName(group!.id)).toBe(name);
    }
  });

  it('tells tags apart too', () => {
    const books = [
      { ...book('a', FIRST), tags: ['x1866'] },
      { ...book('b', SECOND), tags: ['x16970'] },
    ];
    const groups = createBookGroups(books, LibraryGroupByType.Tag) as BooksGroup[];
    expect(groups).toHaveLength(2);
    expect(groups[0]!.id).not.toBe(groups[1]!.id);
  });

  it('keeps the fingerprint as the id of every other group', () => {
    expect(useLibraryStore.getState().getGroupId('Fiction')).toBe(md5Fingerprint('Fiction'));
  });
});
