import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import {
  bufferedTauriFetch,
  SYNC_REQUEST_MIN_UPLOAD_RATE,
  SYNC_REQUEST_STALL_MS,
} from '@/services/sync/providers/bufferedFetch';
import { buildGoogleDriveProvider } from '@/services/sync/providers/gdrive/buildGoogleDriveProvider';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { LocalStore } from '@/services/sync/file/localStore';
import type { Book, BookConfig } from '@/types/book';

/**
 * KLib Reader: on Android, closing the app during a Google Drive sync could
 * leave a request waiting forever (the http plugin's fetch has no time limit).
 * The library sync waiting on it held its lock, so no sync ran again, Sync now
 * included, until Android closed the app. The plugin is emulated over IPC here
 * (as in release-response-bodies.test.ts) so the real plugin `fetch` runs.
 */

vi.mock('@/services/sync/providers/gdrive/driveTokenStore', () => ({
  createDriveTokenPersistence: async () => ({}),
}));
vi.mock('@/services/sync/providers/gdrive/googleDriveAuth', () => ({
  createGoogleDriveAuth: () => ({ getAccessToken: async () => 'token' }),
}));

/** What the "Rust side" does with one request. */
interface Reply {
  status: number;
  /** Body chunks; each is sent `gapMs` after the one before. */
  chunks?: string[];
  gapMs?: number;
  /** Answer only after this long (Infinity: never). */
  delayMs?: number;
  /** After this many chunks, stop sending (the connection went quiet). */
  stallAfter?: number;
}

let route: (method: string, url: string, attempt: number) => Reply;
/** Rejects a request's pending fetch_send, as the plugin does on fetch_cancel. */
const cancels = new Map<number, (error: Error) => void>();
const cancelled: string[] = [];
/** Responses the "Rust side" still holds. */
const open = new Set<number>();

const later = (ms: number) =>
  new Promise<void>((resolve) => {
    if (ms === Infinity) return;
    setTimeout(resolve, ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
  const requests = new Map<number, { method: string; url: string }>();
  const replies = new Map<number, Reply & { sent: number }>();
  const attempts = new Map<string, number>();
  let rid = 0;
  mockIPC(async (cmd, args) => {
    const { rid: id, clientConfig } = args as {
      rid: number;
      clientConfig: { method: string; url: string };
    };
    if (cmd === 'plugin:http|fetch') {
      requests.set(++rid, clientConfig);
      return rid;
    }
    if (cmd === 'plugin:http|fetch_send') {
      const { method, url } = requests.get(id)!;
      const attempt = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, attempt);
      const reply = route(method, url, attempt);
      await Promise.race([
        later(reply.delayMs ?? 0),
        new Promise<never>((_, reject) => cancels.set(id, reject)),
      ]);
      open.add(++rid);
      replies.set(rid, { ...reply, sent: 0 });
      return { status: reply.status, statusText: '', url, headers: [], rid };
    }
    if (cmd === 'plugin:http|fetch_read_body') {
      const reply = replies.get(id)!;
      const chunks = reply.chunks ?? [];
      if (reply.sent === reply.stallAfter) await later(Infinity);
      if (reply.sent < chunks.length) {
        if (reply.sent > 0) await later(reply.gapMs ?? 0);
        const chunk = chunks[reply.sent++]!;
        return [...new TextEncoder().encode(chunk), 0];
      }
      open.delete(id);
      return [1];
    }
    if (cmd === 'plugin:http|fetch_cancel') {
      cancelled.push(requests.get(id)!.url);
      cancels.get(id)?.(new Error('Request cancelled'));
    }
    if (cmd === 'plugin:http|fetch_cancel_body') open.delete(id);
    return null;
  });
});

afterEach(() => {
  clearMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  cancelled.length = 0;
  cancels.clear();
  open.clear();
});

/** Settle `promise` while fake time runs, up to `ms`. */
const settleWithin = async <T>(promise: Promise<T>, ms: number) => {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(ms);
  return Promise.race([outcome, Promise.resolve({ pending: true as const })]);
};

describe('a sync request that hears nothing back fails instead of waiting forever', () => {
  test('no reply: a network-like TypeError after the time limit, and the request is cancelled', async () => {
    route = () => ({ status: 200, delayMs: Infinity });
    const request = bufferedTauriFetch('https://www.googleapis.com/drive/v3/files');

    expect(await settleWithin(request, SYNC_REQUEST_STALL_MS - 1_000)).toEqual({ pending: true });
    const outcome = await settleWithin(request, 1_000);
    expect('error' in outcome && outcome.error).toBeInstanceOf(TypeError);
    expect(String((outcome as { error: Error }).error.message)).toMatch(/timed out/);
    expect(cancelled).toEqual(['https://www.googleapis.com/drive/v3/files']);
  });

  test('a body that stops arriving fails too, and the response is released', async () => {
    route = () => ({ status: 200, chunks: ['{"files":', '[]}'], stallAfter: 1 });
    const request = bufferedTauriFetch('https://www.googleapis.com/drive/v3/files');

    const outcome = await settleWithin(request, SYNC_REQUEST_STALL_MS + 1_000);
    expect('error' in outcome && outcome.error).toBeInstanceOf(TypeError);
    expect(open.size).toBe(0);
  });

  test('a slow reply that keeps arriving is not cut off', async () => {
    const gapMs = SYNC_REQUEST_STALL_MS - 5_000;
    route = () => ({ status: 200, delayMs: gapMs, chunks: ['{"a":', '1', '}'], gapMs });
    const request = bufferedTauriFetch('https://www.googleapis.com/drive/v3/files');

    const outcome = await settleWithin(request, gapMs * 4);
    expect(outcome).toHaveProperty('value');
    await expect((outcome as { value: Response }).value.json()).resolves.toEqual({ a: 1 });
    expect(open.size).toBe(0);
  });

  test('a request with a body gets the time to send it', async () => {
    const body = new Uint8Array(1024 * 1024);
    const sendMs = (body.byteLength / SYNC_REQUEST_MIN_UPLOAD_RATE) * 1000;
    const replyAt = SYNC_REQUEST_STALL_MS + sendMs - 1_000;
    route = () => ({ status: 200, delayMs: replyAt, chunks: ['{}'] });

    const upload = bufferedTauriFetch('https://www.googleapis.com/upload/drive/v3/files', {
      method: 'PATCH',
      body,
    });
    expect(await settleWithin(upload, replyAt + 1)).toHaveProperty('value');

    // The same wait with nothing to send is a stall.
    const read = bufferedTauriFetch('https://www.googleapis.com/drive/v3/files');
    expect(await settleWithin(read, replyAt + 1)).toHaveProperty('error');
  });

  test("a caller's own abort still cancels the request", async () => {
    route = () => ({ status: 200, delayMs: Infinity });
    const controller = new AbortController();
    const request = bufferedTauriFetch('https://www.googleapis.com/drive/v3/files', {
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(10); // the request reaches the Rust side
    controller.abort();
    const outcome = await settleWithin(request, 1_000);
    expect(outcome).toHaveProperty('error');
    expect(cancelled).toHaveLength(1);
  });
});

describe('Google Drive gets past a request cut off by the app going to the background', () => {
  test('the stalled request is retried on a new connection and the read succeeds', async () => {
    route = (_method, _url, attempt) =>
      attempt === 1
        ? { status: 200, delayMs: Infinity }
        : { status: 200, chunks: ['{"files":[]}'] };
    const drive = await buildGoogleDriveProvider();

    const outcome = await settleWithin(drive!.list('/Readest'), SYNC_REQUEST_STALL_MS + 5_000);
    expect(outcome).toEqual({ value: [] });
    expect(cancelled).toHaveLength(1);
  });

  test('a library sync whose requests never answer ends, so the next one can start', async () => {
    route = () => ({ status: 200, delayMs: Infinity });
    const drive = await buildGoogleDriveProvider();
    const store = {
      loadConfig: async (): Promise<BookConfig> => ({ updatedAt: 1, booknotes: [] }),
    } as unknown as LocalStore;
    const book = { hash: 'h1', format: 'EPUB', title: 'T', author: 'A' } as Book;
    const engine = new FileSyncEngine(drive!, store);

    const run = engine.syncLibrary([book], { strategy: 'silent', syncBooks: false, deviceId: 'd' });
    // Every attempt waits out the limit; the provider retries 4 times with backoff.
    const outcome = await settleWithin(run, 10 * 60_000);
    expect(outcome).toHaveProperty('error');
    expect((outcome as { error: { code?: string } }).error.code).toBe('NETWORK');
  });
});
