import { DEFAULT_FIXED_LAYOUT_VIEW_SETTINGS } from '@/services/constants';
import { type Book, FIXED_LAYOUT_FORMATS, type ViewSettings } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

/** The view settings a book has where it has none of its own. */
export const getSharedViewSettings = (
  book: Pick<Book, 'format'>,
  settings: SystemSettings,
): ViewSettings => ({
  ...settings.globalViewSettings,
  ...(FIXED_LAYOUT_FORMATS.has(book.format) ? DEFAULT_FIXED_LAYOUT_VIEW_SETTINGS : {}),
});
