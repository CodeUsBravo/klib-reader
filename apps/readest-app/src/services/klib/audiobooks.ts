/**
 * KLib Reader: audiobooks on the device, following ReadEra's audiobook
 * library. They go to Readest's Audiobooks shelf (its own library, with the
 * shelf's search, sorting, groups and lists) and play in the audiobook player
 * (app/player), with its speed, sleep timer and chapters.
 *
 * - An M4B file is one audiobook; its chapters come from the file.
 * - Other audio files (MP3, M4A, OGG, OPUS, FLAC, WAV) in one folder are one
 *   audiobook, a chapter per file, in the files' natural order.
 * - Title, author and cover come from the tags (album, artist, picture), else
 *   from the folder (its name, and a cover.jpg or folder.jpg in it).
 *
 * Files from a folder KLib reads in place stay where they are; anything else
 * is copied into the book's own folder (Books/<hash>/audiobook), like books.
 */
import type { IAudioMetadata, IChapter } from 'music-metadata';
import type { Book, KLibAudioFile } from '@/types/book';
import type { ABSChapter } from '@/types/audiobookshelf';
import type { AppService } from '@/types/system';
import { buildAudiobookChapters } from '@/services/audiobook/metadata';
import { KLIB_AUDIO_EXTS } from '@/services/constants';
import { getCoverFilename } from '@/utils/book';
import { md5 } from '@/utils/md5';
import { makeSafeFilename } from '@/utils/misc';
import { KLIB_FOLDER_COVER_NAMES, klibFolderCoverFile, klibRelativePath } from './folderImport';

/** The book format of an audiobook on the device. */
export const KLIB_AUDIO_FORMAT = 'AUDIO';

const MIME_TYPES: Record<string, string> = {
  m4b: 'audio/mp4',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  wav: 'audio/wav',
};

const COVER_NAMES = KLIB_FOLDER_COVER_NAMES;

const extOf = (name: string): string => {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
/** content://, file:// and other links: their "folders" are not real folders. */
const isLink = (path: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(path);
const withoutExt = (name: string): string => name.replace(/\.[^.]+$/, '');

/** The folder a path is in, with its own separators. */
const parentOf = (path: string): string | null => {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return slash > 0 ? path.slice(0, slash) : null;
};

export const isKLibAudioName = (name: string): boolean => KLIB_AUDIO_EXTS.includes(extOf(name));

/** The audiobook's file types as a format label ("MP3", "M4B"), or the book's format. */
export const klibBookFormatLabel = (book: Pick<Book, 'format' | 'klibAudio'>): string => {
  if (book.format !== KLIB_AUDIO_FORMAT || !book.klibAudio?.files.length) return book.format;
  return [...new Set(book.klibAudio.files.map((file) => extOf(file.name).toUpperCase()))].join('/');
};

/** The MIME type of an audio file, from its name. */
export const klibAudioMimeType = (name: string): string => MIME_TYPES[extOf(name)] ?? 'audio/mpeg';

/** An audio file to import: a path on the device, or a File (web, drag and drop). */
export interface KLibAudioSource {
  name: string;
  path?: string;
  file?: File;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Audio files as audiobooks: each M4B alone, the others one book per folder
 * (files picked without a folder, on the web, make one book together).
 */
export const groupKLibAudioSources = <T extends KLibAudioSource>(sources: T[]): T[][] => {
  const groups = new Map<string, T[]>();
  sources.forEach((source, index) => {
    const relative = klibRelativePath(source.file);
    // Files picked together from a link (Android's picker) make one book.
    const path = source.path && !isLink(source.path) ? source.path : '';
    const folder = (path && parentOf(path)) || (relative && parentOf(relative)) || '';
    const key = extOf(source.name) === 'm4b' ? `m4b:${index}` : `folder:${folder}`;
    const group = groups.get(key);
    if (group) group.push(source);
    else groups.set(key, [source]);
  });
  return [...groups.values()];
};

interface ParsedAudio {
  source: KLibAudioSource;
  file: File;
  metadata: IAudioMetadata;
  duration: number;
}

const parseAudio = async (source: KLibAudioSource, file: File): Promise<ParsedAudio> => {
  const { parseBlob } = await import('music-metadata');
  // The length is read from the header when the file has one; only a file
  // without (some MP3s) is scanned to the end.
  let metadata = await parseBlob(file, { duration: false, includeChapters: true });
  let duration = metadata.format.duration ?? 0;
  if (!(duration > 0)) {
    metadata = {
      ...metadata,
      format: (await parseBlob(file, { duration: true, skipCovers: true })).format,
    };
    duration = metadata.format.duration ?? 0;
  }
  if (!(duration > 0)) throw new Error(`Could not read the length of ${source.name}`);
  return { source, file, metadata, duration };
};

const trackOrder = (a: ParsedAudio, b: ParsedAudio): number => {
  const discA = a.metadata.common.disk?.no ?? 0;
  const discB = b.metadata.common.disk?.no ?? 0;
  if (discA !== discB) return discA - discB;
  const trackA = a.metadata.common.track?.no ?? 0;
  const trackB = b.metadata.common.track?.no ?? 0;
  if (trackA && trackB && trackA !== trackB) return trackA - trackB;
  return collator.compare(a.source.name, b.source.name);
};

/**
 * The same files always give the same book, so importing again finds it
 * before any file is read. The order they come in does not matter.
 */
export const klibAudiobookHash = (files: { name: string; size: number }[]): string =>
  md5(
    `klib-audio:${files
      .map((file) => `${file.name}:${file.size}`)
      .sort()
      .join('|')}`,
  );

const firstText = (...values: (string | undefined)[]): string | undefined =>
  values.map((value) => value?.trim()).find((value) => !!value);

/** A series number from tag text: "3", "2.5", "Book 3", "#3", "3 of 7". */
const parseSeriesNumber = (text: string | undefined): number | undefined => {
  const match = text?.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return undefined;
  const value = Number(match[1]!.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : undefined;
};

/**
 * "Series, Book 3", "Series #3", "Series Book 3", "Series 3": a series name
 * and number written in one tag (often the grouping one).
 */
export const parseKLibSeriesText = (
  text: string | undefined,
): { series: string; seriesIndex?: number } | null => {
  const value = text?.trim();
  if (!value) return null;
  const match = value.match(
    /^(.*?)[\s,;:–-]*(?:\(|\[)?\s*(?:#|book|bk\.?|vol\.?|volume|part|no\.?|nr\.?|tome|band|livro|libro)?\s*(\d+(?:[.,]\d+)?)\s*(?:\)|\])?$/i,
  );
  if (match && match[1]!.trim()) {
    return { series: match[1]!.trim(), seriesIndex: parseSeriesNumber(match[2]) };
  }
  return { series: value };
};

const nativeTagText = (metadata: IAudioMetadata, names: string[]): string | undefined => {
  for (const tags of Object.values(metadata.native ?? {})) {
    for (const tag of tags) {
      // TXXX:SERIES, ----:com.apple.iTunes:SERIES, SERIES (Vorbis), series (tone)
      const id = tag.id.split(':').pop()?.toLowerCase().replace(/[\s_]/g, '-') ?? '';
      if (!names.includes(id)) continue;
      const value = tag.value as unknown;
      const text =
        typeof value === 'string'
          ? value
          : typeof value === 'number'
            ? String(value)
            : Array.isArray(value) && typeof value[0] === 'string'
              ? value[0]
              : value && typeof value === 'object' && 'text' in value
                ? String((value as { text: unknown }).text)
                : undefined;
      if (text?.trim()) return text.trim();
    }
  }
  return undefined;
};

/**
 * The series an audiobook belongs to, from its tags: a SERIES tag (with
 * SERIES-PART), the movement tags audiobook tools write the series in, or the
 * grouping tag ("Series, Book 3").
 */
export const readKLibAudioSeries = (
  metadata: IAudioMetadata,
): { series: string; seriesIndex?: number } | null => {
  const series = nativeTagText(metadata, ['series', 'mvnm', '©mvn']);
  if (series) {
    const part = nativeTagText(metadata, [
      'series-part',
      'seriespart',
      'series-index',
      'series-number',
      'mvin',
      '©mvi',
    ]);
    const parsed = parseKLibSeriesText(series);
    const seriesIndex = parseSeriesNumber(part) ?? (part ? undefined : parsed?.seriesIndex);
    return { series: part ? series : (parsed?.series ?? series), seriesIndex };
  }
  const { movement, movementIndex, grouping } = metadata.common;
  if (movement?.trim()) {
    return {
      series: movement.trim(),
      seriesIndex: movementIndex?.no != null ? movementIndex.no : undefined,
    };
  }
  return parseKLibSeriesText(grouping);
};

/** The book's chapters: each file's own, or one per file, on the whole timeline. */
export const buildKLibAudioChapters = (
  files: { name: string; duration: number; chapters: IChapter[]; title?: string }[],
): ABSChapter[] => {
  const chapters: ABSChapter[] = [];
  let offset = 0;
  files.forEach((file, index) => {
    const own = buildAudiobookChapters(
      `file-${index}`,
      file.name,
      file.duration,
      file.chapters,
      files.length > 1 ? file.title : undefined,
    );
    for (const chapter of own) {
      chapters.push({
        id: chapters.length,
        start: offset + chapter.start,
        end: offset + chapter.end,
        title: chapter.label,
      });
    }
    offset += file.duration;
  });
  return chapters;
};

export type KLibAudioImportService = Pick<
  AppService,
  | 'openFile'
  | 'copyFile'
  | 'writeFile'
  | 'createDir'
  | 'exists'
  | 'readFile'
  | 'generateCoverImageUrl'
  | 'computeCoverHash'
>;

export interface KLibAudioImportOptions {
  /** Read the files where they are (a watched or in-place folder). */
  inPlace?: boolean;
  groupId?: string;
  groupName?: string;
}

const closeQuietly = async (file: File) => {
  const closable = file as File & { close?: () => Promise<void> };
  if (typeof closable.close === 'function') await closable.close().catch(() => undefined);
};

const findFolderCover = async (
  service: KLibAudioImportService,
  folder: string | null,
): Promise<ArrayBuffer | null> => {
  if (!folder) return null;
  const separator = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  for (const name of COVER_NAMES) {
    const path = `${folder}${separator}${name}`;
    try {
      if (await service.exists(path, 'None')) {
        return (await service.readFile(path, 'None', 'binary')) as ArrayBuffer;
      }
    } catch {
      // No such file, or not allowed: try the next name.
    }
  }
  return null;
};

/**
 * Import audio files as one audiobook and add it to `books` (or return the
 * one already there). The caller saves the library.
 */
export const importKLibAudiobook = async (
  service: KLibAudioImportService,
  sources: KLibAudioSource[],
  books: Book[],
  options: KLibAudioImportOptions = {},
): Promise<Book> => {
  if (!sources.length) throw new Error('No audio files');
  const inPlace = !!options.inPlace && sources.every((source) => !!source.path);
  const opened: File[] = [];
  try {
    const files: File[] = [];
    for (const source of sources) {
      const file = source.file ?? (await service.openFile(source.path!, 'None'));
      if (!source.file) opened.push(file);
      files.push(file);
    }
    const hash = klibAudiobookHash(
      sources.map((source, index) => ({ name: source.name, size: files[index]!.size })),
    );
    const existing = books.find((book) => book.hash === hash);
    if (existing && !existing.deletedAt) return existing;

    const parsed: ParsedAudio[] = [];
    for (const [index, source] of sources.entries()) {
      parsed.push(await parseAudio(source, files[index]!));
    }
    parsed.sort(trackOrder);

    const first = parsed[0]!;
    const tags = first.metadata.common;
    const folder =
      first.source.path && !isLink(first.source.path) ? parentOf(first.source.path) : null;
    const single = parsed.length === 1;
    const title =
      firstText(
        tags.album,
        single ? tags.title : undefined,
        folder ? baseName(folder) : undefined,
        // A folder picked or dropped in the web version: its name.
        !single ? baseName(parentOf(klibRelativePath(first.source.file)) ?? '') : undefined,
      ) || withoutExt(first.source.name);
    const author = firstText(tags.albumartist, tags.artist, tags.composer?.[0]) ?? '';
    const series = readKLibAudioSeries(first.metadata);
    const narrator = firstText(tags.composer?.find((name) => name.trim() !== author));

    const sourcePaths = sources
      .map((source) => source.path)
      .filter((path): path is string => !!path && !isLink(path));

    // Where the files are played from.
    const directory = `${hash}/audiobook`;
    const audioFiles: KLibAudioFile[] = [];
    if (!inPlace) await service.createDir(directory, 'Books', true);
    for (const [index, item] of parsed.entries()) {
      const mimeType = klibAudioMimeType(item.source.name);
      let path = item.source.path!;
      if (!inPlace) {
        path = `${directory}/${String(index + 1).padStart(3, '0')}-${makeSafeFilename(item.source.name)}`;
        if (item.source.path) await service.copyFile(item.source.path, 'None', path, 'Books');
        else await service.writeFile(path, 'Books', item.file);
      }
      audioFiles.push({
        name: item.source.name,
        path,
        duration: item.duration,
        mimeType,
        size: item.file.size,
      });
    }
    const chapters = buildKLibAudioChapters(
      parsed.map((item) => ({
        name: item.source.name,
        duration: item.duration,
        chapters: item.metadata.format.chapters ?? [],
        title: item.metadata.common.title,
      })),
    );
    const duration = audioFiles.reduce((sum, file) => sum + file.duration, 0);

    const now = Date.now();
    const book: Book = {
      ...(existing ?? {}),
      hash,
      format: KLIB_AUDIO_FORMAT as Book['format'],
      title: existing?.title || title,
      sourceTitle: title,
      author: existing?.author || author,
      duration,
      // What the details page shows (it reads no document for an audiobook).
      metadata: existing?.metadata ?? {
        title,
        author,
        language: tags.language ?? '',
        ...(tags.year ? { published: String(tags.year) } : {}),
        ...(tags.label?.[0] ? { publisher: tags.label[0] } : {}),
        ...(firstText(tags.description?.[0], tags.comment?.[0]?.text)
          ? { description: firstText(tags.description?.[0], tags.comment?.[0]?.text) }
          : {}),
        ...(tags.genre?.length ? { subject: tags.genre } : {}),
        ...(series ? { series: series.series } : {}),
        ...(series?.seriesIndex !== undefined ? { seriesIndex: series.seriesIndex } : {}),
      },
      klibAudio: {
        files: audioFiles,
        chapters,
        ...(narrator ? { narrator } : {}),
        ...(inPlace ? { inPlace } : {}),
        ...(existing?.klibAudio?.bookmarks?.length
          ? { bookmarks: existing.klibAudio.bookmarks }
          : {}),
      },
      // The source files are known to the watched-folder scan, so it does not
      // import them again (see collectKnownSourcePaths). Only files read in
      // place give the book a file path; copies are found by hash.
      ...(inPlace
        ? {
            filePath: audioFiles[0]!.path,
            altFilePaths: audioFiles.slice(1).map((file) => file.path),
          }
        : { filePath: undefined, altFilePaths: sourcePaths.length ? sourcePaths : undefined }),
      ...(options.groupId !== undefined
        ? { groupId: options.groupId || undefined, groupName: options.groupName || undefined }
        : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      // On this device: the shelf counts it as downloaded, not streaming.
      downloadedAt: now,
      deletedAt: null,
    };

    const picture = parsed.flatMap((item) => item.metadata.common.picture ?? [])[0];
    // A folder picked or dropped in the web version brings its cover picture.
    const webCover = klibFolderCoverFile(first.source.file);
    const cover = picture
      ? (picture.data.buffer.slice(
          picture.data.byteOffset,
          picture.data.byteOffset + picture.data.byteLength,
        ) as ArrayBuffer)
      : ((await findFolderCover(service, folder)) ??
        (webCover ? await webCover.arrayBuffer() : null));
    if (cover) {
      try {
        await service.createDir(hash, 'Books', true);
        await service.writeFile(getCoverFilename(book), 'Books', cover);
        book.coverHash = (await service.computeCoverHash(book)) ?? undefined;
        book.coverImageUrl = await service.generateCoverImageUrl(book);
      } catch (error) {
        console.warn('KLib: could not save the audiobook cover', error);
      }
    }

    const index = books.findIndex((item) => item.hash === hash);
    if (index >= 0) books[index] = book;
    else books.push(book);
    return book;
  } finally {
    for (const file of opened) await closeQuietly(file);
  }
};
