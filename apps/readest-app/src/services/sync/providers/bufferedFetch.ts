import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

/**
 * KLib Reader: how long a sync request may go without receiving anything (no
 * reply, or no more of the reply's body) before it fails as a network error.
 * The plugin's fetch has no time limit of its own. On Android a request cut
 * off when the app went to the background could wait forever, and the library
 * sync waiting on it kept its lock, so no sync ran again until Android closed
 * the app. A failed request is retried by the provider on a new connection.
 */
export const SYNC_REQUEST_STALL_MS = 30_000;

/**
 * The slowest upload still given time to finish, in bytes a second: a request
 * with a body waits that much longer for its reply (a 5 MB library index on a
 * slow phone connection takes minutes to send, with nothing coming back yet).
 */
export const SYNC_REQUEST_MIN_UPLOAD_RATE = 16 * 1024;

/** An upper bound of a request body's size in bytes (0 when unknown). */
const bodySize = (body: unknown): number => {
  // One UTF-16 unit is at most 3 bytes of UTF-8.
  if (typeof body === 'string') return body.length * 3;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  return 0;
};

/** Watches a request for silence; see {@link SYNC_REQUEST_STALL_MS}. */
interface StallWatch {
  /** Rejects with a network-like TypeError once the request goes silent. */
  stalled: Promise<never>;
  /** Something arrived: restart the countdown. */
  heard: () => void;
}

/**
 * Tauri's http plugin keeps each response, and the connection under it, until
 * its body is read to the end or cancelled. A sync request whose body nobody
 * reads (a PUT's reply, a 404, a 503 dropped before a retry) would hold a
 * socket, and a library-sized sync runs out of file descriptors (#8740).
 *
 * So the body is read here, whatever the status, and the caller gets a
 * response backed by the bytes in memory. Sync requests carry metadata,
 * covers and configs only: book files go through `tauriUpload`/`tauriDownload`.
 */
export const bufferBody = async (res: Response, watch?: StallWatch): Promise<Response> => {
  if (!res.body) return res;
  let body: ArrayBuffer;
  if (!watch) {
    body = await res.arrayBuffer();
  } else {
    // Chunk by chunk, so a body that stops arriving fails instead of waiting forever.
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), watch.stalled]);
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
        watch.heard();
      }
    } catch (e) {
      // Release the plugin's response (its stream's cancel drops the body).
      void reader.cancel().catch(() => {});
      throw e;
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    body = bytes.buffer;
  }
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
};

/**
 * The plugin's `fetch`, with every response read in full by {@link bufferBody},
 * and failing with a TypeError (the web fetch's network error) when nothing
 * arrives for {@link SYNC_REQUEST_STALL_MS}. The request is then cancelled on
 * the Rust side too, so its connection is not reused.
 */
export const bufferedTauriFetch: typeof tauriFetch = async (input, init) => {
  const controller = new AbortController();
  let fail: (error: unknown) => void = () => {};
  const stalled = new Promise<never>((_, reject) => {
    fail = reject;
  });
  // Only ever awaited inside a race; a request that finishes never sees it.
  stalled.catch(() => {});

  // The caller's own abort ends the wait at once too, whatever the Rust side does.
  const callerSignal = init?.signal ?? undefined;
  const onCallerAbort = () => {
    fail(callerSignal?.reason ?? new DOMException('The request was aborted', 'AbortError'));
    controller.abort(callerSignal?.reason);
  };
  if (callerSignal?.aborted) onCallerAbort();
  else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const listen = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fail(
        new TypeError(`Sync request timed out: nothing received for ${Math.round(ms / 1000)} s`),
      );
      controller.abort();
    }, ms);
  };

  try {
    const sendMs = (bodySize(init?.body) / SYNC_REQUEST_MIN_UPLOAD_RATE) * 1000;
    listen(SYNC_REQUEST_STALL_MS + sendMs);
    const pending = tauriFetch(input, { ...init, signal: controller.signal });
    // Once the race is lost to a stall, this rejects too (cancelled): ignore it.
    pending.catch(() => {});
    const res = await Promise.race([pending, stalled]);
    listen(SYNC_REQUEST_STALL_MS);
    return await bufferBody(res, { stalled, heard: () => listen(SYNC_REQUEST_STALL_MS) });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
};
