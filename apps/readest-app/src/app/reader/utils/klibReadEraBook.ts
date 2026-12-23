/**
 * KLib Reader: the ReadEra import of one open book (Annotator's "Import from
 * ReadEra") gives the book what the whole-library import does: the lists it is
 * in, the review, the details typed in ReadEra and the reading place
 * (services/klib/readEraLibrary.ts holds the rules).
 */
import type { EnvConfigType } from '@/services/environment';
import type { ReadEraCollection, ReadEraDoc } from '@/utils/readera';
import type { ReadEraLibraryChanges } from '@/services/klib/readEraLibrary';
import { applyReadEraToBook, collectionsByDoc } from '@/services/klib/readEraLibrary';
import { useLibraryStore } from '@/store/libraryStore';

/** What the library row of the book got from ReadEra. */
export const importReadEraBookRow = async (
  envConfig: EnvConfigType,
  bookHash: string,
  doc: ReadEraDoc,
  collections: ReadEraCollection[],
): Promise<Partial<ReadEraLibraryChanges>> => {
  const { library, hashIndex, getGroupId, updateBook } = useLibraryStore.getState();
  const index = hashIndex.get(bookHash);
  const book = index !== undefined ? library[index] : undefined;
  if (!book) return {};
  const { book: next, changes } = applyReadEraToBook(book, doc, {
    collections: doc.uri ? collectionsByDoc(collections).get(doc.uri) : undefined,
    getGroupId,
  });
  if (next !== book) await updateBook(envConfig, next);
  return changes;
};
