/**
 * KLib Reader: the whole-library ReadEra import as a job that keeps running
 * while the reader opens books (services/klib/readEraLibrary.ts does the
 * work). Its progress and result live in a store, so the library page can
 * show them and stop the job, and the job outlives the page.
 */
import { create } from 'zustand';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { EnvConfigType } from '@/services/environment';
import type { ClosableFile } from '@/utils/file';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { fullMD5 } from '@/utils/md5';
import {
  extractReadEraLibrary,
  parseReadEraBackup,
  parseReadEraCollections,
  parseReadEraWords,
} from '@/utils/readera';
import {
  type ReadEraLibraryChanges,
  type ReadEraLibraryMatch,
  type ReadEraMatchKind,
  applyReadEraToBook,
  collectionsByDoc,
  emptyLibraryChanges,
  importReadEraNotesIntoBook,
  matchReadEraLibrary,
  readEraImportOrder,
} from './readEraLibrary';
import {
  type ReadEraWordBook,
  type ReadEraWordsResult,
  importReadEraWords,
  readEraWordPlacesByDoc,
  unplacedReadEraWords,
} from './readEraWords';
import { type PagePair, changedRowDate, samePages } from './readingPlace';

export type ReadEraJobStatus =
  | 'idle'
  | 'reading'
  | 'matching'
  | 'notes'
  | 'done'
  | 'stopped'
  | 'failed';

export interface ReadEraMissingBook {
  title: string;
  author?: string;
  fileName?: string;
  notes: number;
}

export interface ReadEraImportSummary {
  /** Books in the backup. */
  docs: number;
  /** Of those, found in the library. */
  matched: number;
  byKind: Record<ReadEraMatchKind, number>;
  library: ReadEraLibraryChanges;
  /** Books opened to place notes and positions, and how many of them are done. */
  booksToOpen: number;
  booksOpened: number;
  notesAdded: number;
  /** Notes placed no better than the start of their chapter. */
  notesUnplaced: number;
  positions: number;
  /** KLib Reader: ReadEra's dictionary words brought into KLib's Dictionary. */
  dictionary: ReadEraWordsResult;
  /** Dictionary sentences given their place in their book. */
  wordsPlaced: number;
  /** Books that could not be opened. */
  failed: string[];
  /** Backup books not in the library, the ones with most notes first. */
  missing: ReadEraMissingBook[];
}

interface ReadEraJobState {
  status: ReadEraJobStatus;
  /** Progress of the current step. */
  done: number;
  total: number;
  /** The book being opened. */
  current?: string;
  summary?: ReadEraImportSummary;
  error?: 'not-a-backup' | 'failed';
  start: (appService: AppService, envConfig: EnvConfigType, data: ArrayBuffer) => Promise<void>;
  stop: () => void;
  dismiss: () => void;
}

let controller: AbortController | null = null;

const isRunning = (status: ReadEraJobStatus) =>
  status === 'reading' || status === 'matching' || status === 'notes';

/** Whether the reader has the book open now. */
const isOpenInReader = (hash: string): boolean =>
  useReaderStore.getState().bookKeys.some((key) => key.split('-')[0] === hash);

const yieldToUi = () => new Promise((resolve) => setTimeout(resolve, 0));

/** How often the shelf is told of the books done while the others are opened. */
const ROWS_EVERY_MS = 10_000;

const fileMd5 = async (appService: AppService, book: Book): Promise<string | null> => {
  const content = await appService.loadBookContent(book);
  try {
    return await fullMD5(content.file);
  } finally {
    const closable = content.file as ClosableFile;
    if (typeof closable.close === 'function') await closable.close().catch(() => {});
  }
};

export const useReadEraImportJob = create<ReadEraJobState>((set, get) => ({
  status: 'idle',
  done: 0,
  total: 0,

  stop: () => controller?.abort(),

  dismiss: () => {
    if (isRunning(get().status)) return;
    set({ status: 'idle', summary: undefined, error: undefined, current: undefined });
  },

  start: async (appService, envConfig, data) => {
    if (isRunning(get().status)) return;
    controller = new AbortController();
    const { signal } = controller;
    set({ status: 'reading', done: 0, total: 0, current: undefined, summary: undefined });
    let summary: ReadEraImportSummary | undefined;
    try {
      const content = await extractReadEraLibrary(data);
      const docs = content ? parseReadEraBackup(content) : null;
      if (!content || !docs) {
        set({ status: 'failed', error: 'not-a-backup' });
        return;
      }
      const collections = collectionsByDoc(parseReadEraCollections(content));

      set({ status: 'matching', done: 0, total: 1 });
      const { matches, unmatchedDocs } = await matchReadEraLibrary(
        docs,
        useLibraryStore.getState().library,
        {
          getFileSize: (book) => appService.getBookFileSize(book),
          getFileMd5: (book) => fileMd5(appService, book),
          onProgress: (done, total) => set({ done, total }),
          signal,
        },
      );

      // The library rows first: one save for the whole library.
      const library = emptyLibraryChanges();
      const { getGroupId, hashIndex } = useLibraryStore.getState();
      const changed: Book[] = [];
      const byKind: Record<ReadEraMatchKind, number> = { file: 0, title: 0, md5: 0 };
      const startedAt = Date.now();
      const lastReadFirst = [...matches].sort(
        (a, b) => (b.doc.lastReadAt ?? 0) - (a.doc.lastReadAt ?? 0),
      );
      for (const [rank, match] of lastReadFirst.entries()) {
        byKind[match.by] += 1;
        const { library: current } = useLibraryStore.getState();
        const index = hashIndex.get(match.book.hash);
        const book = (index !== undefined ? current[index] : undefined) ?? match.book;
        const result = applyReadEraToBook(book, match.doc, {
          collections: match.doc.uri ? collections.get(match.doc.uri) : undefined,
          getGroupId,
        });
        if (result.book === book) continue;
        const updatedAt = changedRowDate(book, {
          readAt: match.doc.lastReadAt,
          rank,
          now: startedAt,
        });
        changed.push({ ...result.book, updatedAt });
        for (const [key, value] of Object.entries(result.changes)) {
          library[key as keyof ReadEraLibraryChanges] += value ?? 0;
        }
      }
      if (changed.length && !signal.aborted) {
        await useLibraryStore.getState().updateBooks(envConfig, changed);
      }

      // KLib Reader: the dictionary words, with the books found above.
      const words = parseReadEraWords(content);
      const bookByDoc = new Map<string, ReadEraWordBook>();
      for (const doc of docs) {
        if (doc.uri)
          bookByDoc.set(doc.uri, { title: doc.title || doc.fileName, author: doc.author });
      }
      for (const { doc, book } of matches) {
        if (doc.uri) {
          bookByDoc.set(doc.uri, { hash: book.hash, title: book.title, author: book.author });
        }
      }
      let dictionary: ReadEraWordsResult = { words: 0, withNotes: 0, added: 0 };
      if (words.length && !signal.aborted) {
        try {
          dictionary = await importReadEraWords(appService, words, (uri) =>
            uri ? bookByDoc.get(uri) : undefined,
          );
        } catch (error) {
          console.warn('ReadEra import: could not bring the dictionary words', error);
        }
      }
      const wordPlaces = readEraWordPlacesByDoc(words);
      const wordsToPlace = (match: ReadEraLibraryMatch) =>
        match.doc.uri
          ? unplacedReadEraWords(wordPlaces.get(match.doc.uri) ?? [], match.book.hash)
          : [];

      const queue = readEraImportOrder(matches, (match) => wordsToPlace(match).length > 0);
      summary = {
        docs: docs.length,
        matched: matches.length,
        byKind,
        library,
        booksToOpen: queue.length,
        booksOpened: 0,
        notesAdded: 0,
        notesUnplaced: 0,
        positions: 0,
        dictionary,
        wordsPlaced: 0,
        failed: [],
        missing: unmatchedDocs
          .map((doc) => ({
            title: doc.title || doc.fileName || doc.files?.[0]?.name || '',
            author: doc.author,
            fileName: doc.files?.[0]?.name,
            notes: doc.citations.length + doc.bookmarks.length,
          }))
          .filter((item) => item.title)
          .sort((a, b) => b.notes - a.notes || a.title.localeCompare(b.title)),
      };

      // Then each book with notes or a reading position, one at a time.
      set({ status: 'notes', done: 0, total: queue.length, summary: { ...summary } });
      const deferred: typeof queue = [];
      const settings = useSettingsStore.getState().settings;
      // A book given notes or a place has a newer row too: the shelf shows how
      // far it is read, and Google Drive sync only sends the books whose row
      // is newer. Each save writes the whole library, so the rows go together.
      const rows = new Map<string, { from?: PagePair | null; to?: PagePair }>();
      let rowsSavedAt = Date.now();
      const saveRows = async () => {
        const { library: current, hashIndex: index } = useLibraryStore.getState();
        const books = [...rows].flatMap(([hash, { from, to }]) => {
          const at = index.get(hash);
          const book = at === undefined ? undefined : current[at];
          if (!book) return [];
          // Opened and read on since: the reader's own place is the later one.
          const progress = to && samePages(book.progress, from) ? to : book.progress;
          return [{ ...book, progress, updatedAt: book.updatedAt + 1 }];
        });
        rows.clear();
        await useLibraryStore.getState().updateBooks(envConfig, books);
        rowsSavedAt = Date.now();
      };
      const openBook = async (match: (typeof queue)[number]) => {
        const { library: current, hashIndex: index } = useLibraryStore.getState();
        const position = index.get(match.book.hash);
        const book = (position !== undefined ? current[position] : undefined) ?? match.book;
        set({ current: book.title });
        try {
          const result = await importReadEraNotesIntoBook(
            appService,
            settings,
            book,
            match.doc,
            wordsToPlace(match),
          );
          summary!.notesAdded += result.added;
          summary!.wordsPlaced += result.wordsPlaced ?? 0;
          summary!.notesUnplaced += result.unmatched;
          if (result.located) summary!.positions += 1;
          const isBehind = !!result.progress && !samePages(result.progress, book.progress);
          if (result.added || result.located || isBehind) {
            rows.set(book.hash, { from: book.progress, to: result.progress });
          }
        } catch (error) {
          console.warn('ReadEra import: could not open', book.title, error);
          summary!.failed.push(book.title);
        }
        summary!.booksOpened += 1;
        set({ done: summary!.booksOpened, summary: { ...summary! } });
        if (rows.size && Date.now() - rowsSavedAt >= ROWS_EVERY_MS) await saveRows();
        await yieldToUi();
      };
      for (const match of queue) {
        if (signal.aborted) break;
        // A book open in the reader saves its own notes: come back to it last.
        if (isOpenInReader(match.book.hash)) {
          deferred.push(match);
          continue;
        }
        await openBook(match);
      }
      for (const match of deferred) {
        if (signal.aborted) break;
        if (isOpenInReader(match.book.hash)) {
          summary.failed.push(match.book.title);
          summary.booksOpened += 1;
          continue;
        }
        await openBook(match);
      }
      if (rows.size) await saveRows();
      if (summary.wordsPlaced) await useVocabularyStore.getState().flush();
      set({
        status: signal.aborted ? 'stopped' : 'done',
        current: undefined,
        summary: { ...summary },
      });
    } catch (error) {
      console.error('ReadEra library import failed:', error);
      set({ status: 'failed', error: 'failed', current: undefined, summary });
    } finally {
      controller = null;
    }
  },
}));
