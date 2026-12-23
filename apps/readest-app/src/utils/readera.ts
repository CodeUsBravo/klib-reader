/**
 * ReadEra backup (`ReadEra-*.bak`) parser.
 *
 * A ReadEra backup is a plain zip whose `library.json` carries the whole
 * library: one entry per document with its metadata, reading position,
 * highlights (`citations`) and `bookmarks`. Newer ReadEra versions split the
 * documents across `docs_1.json`, `docs_2.json`, … instead, each a plain array
 * of the same entries. The book files themselves are not
 * part of the backup, so an import can only attach data to books the user
 * already has in Readest — hence the title/author matching below, and the
 * `doc_md5` fallback for the books it cannot name.
 *
 * Locators come in two shapes:
 * - reflowable formats use CREngine XPointers, the same family KOReader emits
 *   (`/body/DocFragment[6]/body/p[2]/text().467`, see `utils/xcfi.ts`);
 * - PDFs use MuPDF page paths (`/page[402]/block[10]/line[0]/char[1]@x:y`)
 *   where the page index is 0-based.
 */

import { fullMD5, isMd5 } from './md5';

export interface ReadEraPosition {
  ratio?: number;
  page?: number;
  pagesCount?: number;
  xPath?: string;
  xPathEnd?: string;
}

export interface ReadEraNote {
  uri: string;
  /** The highlighted text, or a generated label like "Bookmark 1". */
  body: string;
  /** The user's own note attached to a highlight (`note_extra`). */
  note: string;
  /** Highlight color index, 0-4. */
  mark?: number;
  page?: number;
  position?: ReadEraPosition;
  createdAt: number;
  updatedAt: number;
}

export interface ReadEraDoc {
  /** KLib Reader: ReadEra's id of the document (`sha-1:…`), which collections list. */
  uri?: string;
  format?: string;
  /** Original file name without extension. */
  fileName?: string;
  /** md5 of the whole book file, as ReadEra recorded it. */
  md5?: string;
  title?: string;
  author?: string;
  fileSize?: number;
  position?: ReadEraPosition;
  citations: ReadEraNote[];
  bookmarks: ReadEraNote[];
  /** KLib Reader: the reader's star rating (`doc_rating`) and review text. */
  review?: ReadEraReview;
  /** KLib Reader: the book files ReadEra knew it by (`links`), with extension. */
  files?: ReadEraFile[];
  /** KLib Reader: ReadEra's reading lists and series, for the whole-library import. */
  favorite?: boolean;
  toRead?: boolean;
  haveRead?: boolean;
  /** When the book was marked "Have read". */
  haveReadAt?: number;
  /** `user_series`, e.g. "Mother of Learning #3". */
  series?: string;
  /** KLib Reader: what the reader typed over the file's own details in ReadEra. */
  edited?: ReadEraDetails;
  /** KLib Reader: the details the book file itself carries. */
  own?: ReadEraDetails;
  lastReadAt?: number;
}

export interface ReadEraDetails {
  title?: string;
  author?: string;
  series?: string;
  description?: string;
}

export interface ReadEraFile {
  name: string;
  size?: number;
}

/** KLib Reader: a ReadEra collection and the `uri`s of its documents. */
export interface ReadEraCollection {
  title: string;
  docs: string[];
}

/** KLib Reader: one sentence a ReadEra dictionary word was saved from. */
export interface ReadEraWordContext {
  uri: string;
  /** The sentence (`ctx_title`). */
  text: string;
  position?: ReadEraPosition;
  /** ReadEra's id of the document the sentence is in. */
  docUri?: string;
}

/** KLib Reader: a word in ReadEra's dictionary (`words.json`). */
export interface ReadEraWord {
  uri: string;
  word: string;
  /** As ReadEra tagged it: `en`, `en-US`, `eng`… */
  lang?: string;
  /** The reader's own comment on the word. */
  note?: string;
  createdAt: number;
  updatedAt: number;
  /** ReadEra's id of the document the word was saved in. */
  docUri?: string;
  contexts: ReadEraWordContext[];
}

export interface ReadEraReview {
  /** 1 to 5 stars; unset when not rated. */
  rating?: number;
  text?: string;
  updatedAt: number;
}

export interface ReadEraBookMatch {
  title?: string;
  sourceTitle?: string;
  author?: string;
  format?: string;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export const parseReadEraPosition = (raw: unknown): ReadEraPosition | undefined => {
  const text = asString(raw);
  if (!text) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (!record) return undefined;
  const position: ReadEraPosition = {};
  const ratio = asNumber(record['ratio']);
  const page = asNumber(record['page']);
  const pagesCount = asNumber(record['pagesCount']);
  const xPath = asString(record['xPath']);
  const xPathEnd = asString(record['xPathEnd']);
  if (ratio !== undefined) position.ratio = ratio;
  if (page !== undefined) position.page = page;
  if (pagesCount !== undefined) position.pagesCount = pagesCount;
  if (xPath) position.xPath = xPath;
  if (xPathEnd) position.xPathEnd = xPathEnd;
  return position;
};

const parseNote = (value: unknown): ReadEraNote | null => {
  const record = asRecord(value);
  if (!record) return null;
  const uri = asString(record['note_uri']);
  if (!uri) return null;
  const insertedAt = asNumber(record['note_insert_time']);
  return {
    uri,
    body: asString(record['note_body']) ?? '',
    note: asString(record['note_extra']) ?? '',
    mark: asNumber(record['note_mark']),
    page: asNumber(record['note_page']),
    position: parseReadEraPosition(record['note_data']),
    createdAt: insertedAt ?? Date.now(),
    // Without a date it is no change to a note imported before.
    updatedAt: asNumber(record['note_modified_time']) ?? insertedAt ?? 0,
  };
};

const parseNotes = (value: unknown): ReadEraNote[] => {
  if (!Array.isArray(value)) return [];
  return value.map(parseNote).filter((note): note is ReadEraNote => note !== null);
};

/**
 * KLib Reader: a ReadEra review is a note in the document's `reviews` list
 * (`note_body` the text, `note_mark` the stars), and `doc_rating` repeats the
 * stars. ReadEra keeps `doc_review_time` on books whose review was deleted, so
 * only a rating or a text makes a review.
 */
const parseReview = (
  data: Record<string, unknown>,
  reviews: ReadEraNote[],
): ReadEraReview | undefined => {
  const note = reviews.reduce<ReadEraNote | undefined>(
    (latest, item) => (!latest || item.updatedAt > latest.updatedAt ? item : latest),
    undefined,
  );
  const stars = asNumber(data['doc_rating']) || note?.mark || 0;
  const rating = stars >= 1 && stars <= 5 ? Math.round(stars) : undefined;
  const text = note?.body.trim() || undefined;
  if (!rating && !text) return undefined;
  const updatedAt = note?.updatedAt ?? asNumber(data['doc_review_time']) ?? 0;
  return { rating, text, updatedAt };
};

const parseFiles = (value: unknown): ReadEraFile[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const link = asRecord(item);
    const name = asString(link?.['file_name']);
    return name ? [{ name, size: asNumber(link?.['file_size']) }] : [];
  });
};

/** The details under one prefix: `doc_` for the file's own, `user_` for the reader's. */
const parseDetails = (data: Record<string, unknown>, prefix: 'doc' | 'user'): ReadEraDetails => {
  const read = (name: string) => asString(data[`${prefix}_${name}`])?.trim() || undefined;
  return {
    title: read('title'),
    author: read('authors'),
    series: read('series'),
    description: read('annotation'),
  };
};

/** A ReadEra list membership is the time the book joined it. */
const isSet = (value: unknown): boolean => (asNumber(value) ?? 0) > 0;

const parseDoc = (value: unknown): ReadEraDoc | null => {
  const record = asRecord(value);
  const data = asRecord(record?.['data']);
  if (!data) return null;
  // Documents the user deleted stay in the backup with a delete timestamp.
  if (asNumber(data['doc_delete_time'])) return null;
  return {
    uri: asString(record?.['uri']),
    format: asString(data['doc_format']),
    fileName: asString(data['doc_file_name_title']),
    md5: asString(data['doc_md5']),
    title: asString(data['user_title']) ?? asString(data['doc_title']),
    author: asString(data['user_authors']) ?? asString(data['doc_authors']),
    fileSize: asNumber(data['doc_file_size']),
    position: parseReadEraPosition(data['doc_position']),
    citations: parseNotes(record?.['citations']),
    bookmarks: parseNotes(record?.['bookmarks']),
    review: parseReview(data, parseNotes(record?.['reviews'])),
    files: parseFiles(record?.['links']),
    favorite: isSet(data['doc_favorites_time']),
    toRead: isSet(data['doc_to_read_time']),
    haveRead: isSet(data['doc_have_read_time']),
    haveReadAt: asNumber(data['doc_have_read_time']) || undefined,
    series: asString(data['user_series'])?.trim() || undefined,
    edited: parseDetails(data, 'user'),
    own: parseDetails(data, 'doc'),
    lastReadAt: asNumber(data['doc_last_read_time']) || undefined,
  };
};

/** Parse the `library.json` payload of a ReadEra backup. */
export const parseReadEraBackup = (content: string): ReadEraDoc[] | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  const root = asRecord(parsed);
  if (!root || !Array.isArray(root['docs'])) return null;
  return root['docs'].map(parseDoc).filter((doc): doc is ReadEraDoc => doc !== null);
};

/**
 * KLib Reader: the collections of a backup (`colls` in `library.json`, or
 * `colls.json` in a newer backup, which `extractReadEraLibrary` joins in).
 */
export const parseReadEraCollections = (content: string): ReadEraCollection[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const colls = asRecord(parsed)?.['colls'];
  if (!Array.isArray(colls)) return [];
  return colls.flatMap((value) => {
    const record = asRecord(value);
    const title = asString(asRecord(record?.['data'])?.['coll_title'])?.trim();
    const docs = Array.isArray(record?.['docs'])
      ? record['docs'].filter((uri): uri is string => typeof uri === 'string')
      : [];
    return title && docs.length ? [{ title, docs }] : [];
  });
};

/**
 * KLib Reader: the dictionary words of a backup (`words.json` in a newer
 * backup, which `extractReadEraLibrary` joins in as `words`).
 */
export const parseReadEraWords = (content: string): ReadEraWord[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const words = asRecord(parsed)?.['words'];
  if (!Array.isArray(words)) return [];
  return words.flatMap((value): ReadEraWord[] => {
    const record = asRecord(value);
    const data = asRecord(record?.['data']);
    if (!data || asNumber(data['word_delete_time'])) return [];
    const word = (asString(data['word_title']) ?? asString(data['word_key']))?.trim();
    if (!word) return [];
    const createdAt = asNumber(data['word_insert_time']) ?? Date.now();
    const contexts = (Array.isArray(record?.['ctxs']) ? record['ctxs'] : []).flatMap(
      (item): ReadEraWordContext[] => {
        const ctx = asRecord(item);
        const text = asString(ctx?.['ctx_title'])?.trim();
        if (!ctx || !text) return [];
        return [
          {
            uri: asString(ctx['ctx_uri']) ?? `${asString(record?.['uri']) ?? word}-${text}`,
            text,
            position: parseReadEraPosition(ctx['ctx_position']),
            docUri: asString(ctx['doc_uri']),
          },
        ];
      },
    );
    return [
      {
        uri: asString(record?.['uri']) ?? asString(data['word_uri']) ?? word,
        word,
        lang: asString(data['word_lang']),
        note: asString(data['word_comment'])?.trim() || undefined,
        createdAt,
        updatedAt: asNumber(data['word_modified_time']) ?? createdAt,
        docUri: asString(data['doc_uri']),
        contexts,
      },
    ];
  });
};

/**
 * Read `library.json` out of a ReadEra backup archive, or join the
 * `docs_N.json` files of a newer backup into the same `{ docs }` shape
 * (KLib Reader: with `colls.json` as `colls` and `words.json` as `words`).
 * Returns null when the archive is not a ReadEra backup (or not a zip at all).
 */
export const extractReadEraLibrary = async (data: ArrayBuffer): Promise<string | null> => {
  const { configureZip } = await import('./zip');
  await configureZip();
  const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(new Blob([data])));
  try {
    const entries = await reader.getEntries();
    const entry = entries.find(
      (item) =>
        !item.directory &&
        (item.filename === 'library.json' || item.filename.endsWith('/library.json')),
    );
    if (entry && !entry.directory) return await entry.getData(new TextWriter());
    const docsNumber = (name: string) => Number(/(?:^|\/)docs_(\d+)\.json$/.exec(name)?.[1]);
    const parts = entries
      .filter((item) => docsNumber(item.filename) >= 0)
      .sort((a, b) => docsNumber(a.filename) - docsNumber(b.filename));
    if (!parts.length) return null;
    const docs: unknown[] = [];
    for (const part of parts) {
      if (part.directory) continue;
      const parsed: unknown = JSON.parse(await part.getData(new TextWriter()));
      if (!Array.isArray(parsed)) return null;
      docs.push(...parsed);
    }
    const readJson = async (name: string): Promise<unknown> => {
      const found = entries.find(
        (item) => !item.directory && (item.filename === name || item.filename.endsWith(`/${name}`)),
      );
      if (!found || found.directory) return [];
      try {
        return JSON.parse(await found.getData(new TextWriter()));
      } catch {
        return [];
      }
    };
    const colls = await readJson('colls.json');
    const words = await readJson('words.json');
    return JSON.stringify({ docs, colls, words });
  } catch {
    return null;
  } finally {
    await reader.close();
  }
};

/**
 * Rewrite a ReadEra XPointer into the shape `utils/xcfi.ts` resolves against a
 * real XHTML section document, i.e. `/body/DocFragment[N]/body` followed by a
 * path relative to the section's `<body>`:
 * - ReadEra's CREngine keeps the source document's own `body` (in the sample
 *   backup for issue #5982, either `/body/body/...` or, on older DOM versions,
 *   `/body/html/body/...`) inside the fragment. KOReader's XPointers have no
 *   such level, so it has to go before the rest of the path can be resolved;
 * - `autoBoxing` elements are synthetic boxes CREngine inserts around runs of
 *   inline content and never exist in the source markup.
 */
export const normalizeReadEraXPointer = (xpointer: string): string =>
  xpointer
    .replace(/^(\/body\/DocFragment\[\d+\]\/body)\/(?:html\/)?body/, '$1')
    .replace(/\/autoBoxing(\[\d+\])?/g, '');

export const normalizeText = (value: string | undefined): string =>
  (value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Whether one title contains the other closely enough to be the same book. An
 * edition or subtitle suffix keeps most of the longer string ("The Little
 * Prince" inside "The Little Prince (Illustrated)"); a sequel does not ("Dune"
 * inside "Dune Messiah" or "Dune 2"), and importing its annotations would write
 * another book's highlights into this one. A short title carries too little of
 * either signal, so it has to match exactly. Books this rejects are still found
 * by `findReadEraDocByFileMd5` when the file is the one ReadEra read.
 */
const MIN_CONTAINED_TITLE_LENGTH = 12;

export const containsTitle = (a: string, b: string): boolean => {
  const shorter = Math.min(a.length, b.length);
  if (shorter < MIN_CONTAINED_TITLE_LENGTH) return false;
  if (!a.includes(b) && !b.includes(a)) return false;
  return shorter / Math.max(a.length, b.length) >= 0.5;
};

/** ReadEra formats that map onto a Readest book format of the same name. */
export const matchesFormat = (
  docFormat: string | undefined,
  bookFormat: string | undefined,
): boolean => {
  if (!docFormat || !bookFormat) return true;
  return docFormat.toUpperCase() === bookFormat.toUpperCase();
};

/**
 * Pick the backup entry that belongs to `book` by title, file name and author.
 * ReadEra keys documents by the sha1/md5 of the whole file while Readest uses a
 * partial md5, so the two hashes never line up on their own; when this decides
 * nothing the caller hashes the file itself and uses `findReadEraDocByFileMd5`.
 */
export const findReadEraDocForBook = (
  docs: ReadEraDoc[],
  book: ReadEraBookMatch,
): ReadEraDoc | null => {
  const titles = [book.title, book.sourceTitle].map(normalizeText).filter(Boolean);
  if (!titles.length) return null;
  const author = normalizeText(book.author);

  let best: { doc: ReadEraDoc; score: number; notes: number } | null = null;
  for (const doc of docs) {
    if (!matchesFormat(doc.format, book.format)) continue;
    const candidates = [doc.title, doc.fileName].map(normalizeText).filter(Boolean);
    let score = 0;
    for (const title of titles) {
      for (const candidate of candidates) {
        if (candidate === title) score = Math.max(score, 2);
        else if (containsTitle(candidate, title)) score = Math.max(score, 1);
      }
    }
    if (!score) continue;
    if (author && author === normalizeText(doc.author)) score += 1;
    if (score < 2) continue;

    const notes = doc.citations.length + doc.bookmarks.length;
    if (!best || score > best.score || (score === best.score && notes > best.notes)) {
      best = { doc, score, notes };
    }
  }
  return best?.doc ?? null;
};

const fileMd5Cache = new Map<string, Promise<string>>();

/**
 * The md5 ReadEra keys a document by: of the whole file, not the `partialMD5`
 * Readest keys books by. Reading a whole book is expensive, so the result is
 * kept for the session, keyed by the book's own hash.
 */
export const getReadEraFileMd5 = (bookHash: string, file: File): Promise<string> => {
  let hash = fileMd5Cache.get(bookHash);
  if (!hash) {
    hash = fullMD5(file);
    fileMd5Cache.set(bookHash, hash);
  }
  return hash;
};

/**
 * Pick the backup entry whose file is byte for byte the book being read. This
 * is exact where the title matching above can only guess, but it costs a full
 * read of the book, so the import reaches for it only when the titles decide
 * nothing.
 */
export const findReadEraDocByFileMd5 = (docs: ReadEraDoc[], md5: string): ReadEraDoc | null => {
  const wanted = md5.toLowerCase();
  if (!isMd5(wanted)) return null;
  return docs.find((doc) => doc.md5?.toLowerCase() === wanted) ?? null;
};
