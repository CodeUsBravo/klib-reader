/**
 * KLib Reader: play an audiobook on the device (format AUDIO, see
 * audiobooks.ts) in the audiobook player, with the same controller, chapters,
 * speed, sleep timer and lock-screen controls as Readest's streamed
 * audiobooks. The listening position is kept on the book (progress in
 * seconds), like an OPDS audiobook.
 *
 * Each platform plays local files its own way, as Readest's downloaded
 * Audiobookshelf books do (services/audiobook/openAudiobook.ts):
 * - Android: the native player, straight from the file path.
 * - Linux and the web version: the file read into memory, a track at a time.
 * - Windows and macOS: the WebView's audio element through an asset URL.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { AudiobookController } from '@/services/audiobook/AudiobookController';
import type { AudiobookSource } from '@/services/audiobook/AudiobookController';
import { BlobAudioClock, HtmlAudioClock } from '@/services/audiobook/AudiobookClock';
import { NativeAudiobookClock } from '@/services/audiobook/NativeAudiobookClock';
import {
  makeProgressSaver,
  readLocalPosition,
  recordDuration,
} from '@/services/opds/openOpdsAudiobook';
import { isTauriAppPlatform } from '@/services/environment';
import { ttsSessionManager } from '@/services/tts/TTSSessionManager';
import type { TTSMediaBridgeMeta } from '@/services/tts/ttsMediaBridge';
import type { ABSTrack } from '@/types/audiobookshelf';
import type { BaseDir } from '@/types/system';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { uniqueId } from '@/utils/misc';

export interface KLibAudiobookSession {
  bookKey: string;
  controller: AudiobookController;
}

/** The book's files are gone (moved or deleted outside KLib). */
export class KLibAudioMissingError extends Error {
  constructor(public readonly fileName: string) {
    super('klib-audio-missing');
    this.name = 'KLibAudioMissingError';
  }
}

type PlaybackMode = 'native' | 'blob' | 'element';

const playbackMode = (appService: AppService): PlaybackMode => {
  if (appService.isAndroidApp || appService.isIOSApp) return 'native';
  if (!isTauriAppPlatform() || appService.isLinuxApp) return 'blob';
  return 'element';
};

export const openKLibAudiobookSession = async (input: {
  appService: AppService;
  book: Book;
}): Promise<KLibAudiobookSession | null> => {
  const { appService, book } = input;
  const audio = book.klibAudio;
  if (!audio?.files.length) return null;

  // Only a live controller is worth reusing (see openOpdsAudiobookSession).
  const existing = ttsSessionManager.getSessionByHash(book.hash);
  if (existing && existing.controller.kind === 'audiobook' && !existing.controller.terminated) {
    return { bookKey: existing.bookKey, controller: existing.controller as AudiobookController };
  }

  // Files read in place keep their own paths; copies live in Books/<hash>/.
  const base: BaseDir = audio.inPlace ? 'None' : 'Books';
  const first = audio.files[0]!;
  if (!(await appService.exists(first.path, base).catch(() => false))) {
    throw new KLibAudioMissingError(first.name);
  }

  const mode = playbackMode(appService);
  // The native player and the element need the file's full path; the
  // in-memory clock reads it through the app's file layer.
  const paths =
    mode === 'blob'
      ? audio.files.map((file) => file.path)
      : await Promise.all(
          audio.files.map((file) =>
            audio.inPlace ? file.path : appService.resolveFilePath(file.path, 'Books'),
          ),
        );

  let startOffset = 0;
  const tracks: ABSTrack[] = audio.files.map((file, index) => {
    const track: ABSTrack = {
      index,
      startOffset,
      duration: file.duration,
      contentUrl: paths[index]!,
      mimeType: file.mimeType,
      title: file.name,
      metadata: { filename: file.name, size: file.size },
    };
    startOffset += file.duration;
    return track;
  });
  const totalDuration = startOffset;
  const mimeByPath = new Map(tracks.map((track) => [track.contentUrl, track.mimeType]));

  const source: AudiobookSource = {
    itemId: book.hash,
    title: book.title,
    author: book.author,
    tracks,
    chapters: audio.chapters,
    resolveUrl: (path: string) => (mode === 'element' ? convertFileSrc(path) : path),
    startAt: readLocalPosition(book, totalDuration),
  };

  recordDuration(appService, book.hash, totalDuration);
  const saveProgress = makeProgressSaver(appService, book.hash, totalDuration);

  const clock =
    mode === 'native'
      ? new NativeAudiobookClock()
      : mode === 'blob'
        ? new BlobAudioClock(async (path) => {
            const bytes = await appService.readFile(path, base, 'binary');
            return new Blob([bytes], { type: mimeByPath.get(path) ?? 'audio/mpeg' });
          })
        : new HtmlAudioClock();

  const controller = new AudiobookController(source, clock, {
    onTick: (position) => saveProgress(position, false),
    onSeek: (position) => saveProgress(position, false),
    onPause: (position) => saveProgress(position, true),
    onEnd: (position) => {
      // Null when no track ever loaded: keep the saved position as it was.
      if (position !== null) saveProgress(position, true);
    },
  });

  const bookKey = `${book.hash}-${uniqueId()}`;
  const meta: TTSMediaBridgeMeta = {
    bookKey,
    title: source.title,
    author: source.author,
    coverImageUrl: book.coverImageUrl ?? null,
    metadataMode: 'chapter',
    // The native player takes Android audio focus itself; a WebView element
    // has Chromium take it (see openAudiobook.ts).
    ownsAudioFocus: mode === 'native',
    getSectionLabel: () => controller.getCurrentChapter()?.title,
  };
  ttsSessionManager.claim(bookKey, controller, meta);

  return { bookKey, controller };
};
