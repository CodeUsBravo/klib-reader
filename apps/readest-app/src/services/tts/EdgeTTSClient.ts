import { EDGE_TTS_PROTOCOL } from '@/libs/edgeTTS';
import { isTauriAppPlatform } from '@/services/environment';
import { AppService } from '@/types/system';
import { BufferedTTSClient } from './BufferedTTSClient';
import { createBookTTSCacheStore } from './providers/bookCacheStore';
import { CachingProvider, type TTSCacheStore } from './providers/cache';
import { EdgeSpeechProvider } from './providers/edge';
import { SpeechProvider } from './providers/types';
import { TTSController } from './TTSController';
import { KLIB_ACCOUNTS_ENABLED } from '@/klib';

// Everything engine-independent (scheduler, playout, word tracking, preload)
// lives in BufferedTTSClient; the Edge specifics live in EdgeSpeechProvider.
// This subclass keeps the persisted 'edge-tts' client name and owns the one
// policy that needs app context: the wss -> https transport fallback, which
// depends on the user's auth state.
export { DEFAULT_SENTENCE_GAP_SEC } from './BufferedTTSClient';

export class EdgeTTSClient extends BufferedTTSClient {
  #edgeProvider: EdgeSpeechProvider;

  // `store` is the controller's shared per-book cache store (null: caching
  // off). Omitted, the client builds its own (standalone use and tests).
  constructor(
    controller?: TTSController,
    appService?: AppService | null,
    store?: TTSCacheStore | null,
  ) {
    const edgeProvider = new EdgeSpeechProvider();
    let provider: SpeechProvider = edgeProvider;
    // Per-book persistent cache on every platform: appService.openDatabase
    // rides tauri-plugin-turso natively and turso WASM over OPFS on the
    // web. The book key lands on the controller in init(), after this
    // constructor, hence the lazy resolver — the hash is the part of the
    // key before the first dash (see TTSSessionManager.getBookHashFromKey;
    // inlined to avoid a module cycle through the session manager).
    const cacheStore =
      store === undefined
        ? createBookTTSCacheStore(appService, () => controller?.bookKey?.split('-')[0] || null)
        : store;
    if (cacheStore) {
      provider = new CachingProvider(edgeProvider, cacheStore);
    }
    super(provider, controller, appService);
    this.#edgeProvider = edgeProvider;
  }

  override async init(_protocol: EDGE_TTS_PROTOCOL = 'wss'): Promise<boolean> {
    this.voices = await this.#edgeProvider.getAllVoices();
    // The free wss transport is intermittently blocked in browsers;
    // authenticated users fall back to the https proxy route. On Tauri the
    // native WebSocket (with full headers) is the only Edge transport — a
    // failure there means offline or Edge itself is down, so never fall back
    // to the proxy, which would fire cross-origin /api/tts/edge requests.
    // KLib: Edge turns away some connections with HTTP 429 (too many
    // requests). On the apps wss is the only Edge path, so a probe refused
    // outright gets two more tries; one that timed out is not retried, so a
    // dead network still gives up after five seconds.
    const wssTries = isTauriAppPlatform() ? 3 : 1;
    for (let tryNo = 1; tryNo <= wssTries; tryNo++) {
      const started = Date.now();
      if (await this.#edgeProvider.init('wss')) {
        this.initialized = true;
        return true;
      }
      if (Date.now() - started >= 4000) break;
    }
    // KLib has no accounts: its own /api/tts/edge route serves KLib's site
    // without a sign-in (utils/klibServer.ts), so the fallback is always open.
    const canUseProxy = this.controller?.isAuthenticated || !KLIB_ACCOUNTS_ENABLED;
    if (!isTauriAppPlatform() && canUseProxy && (await this.#edgeProvider.init('https'))) {
      this.initialized = true;
      return true;
    }
    // Every probe failed: blocked, or offline. With a persistent cache a
    // pre-downloaded book still plays (hits play, misses skip via the
    // provider's permanent error), so init as cache-only rather than fail —
    // and do NOT nag a signed-out user with a warm cache to sign in.
    if (this.provider instanceof CachingProvider) {
      this.initialized = true;
      return true;
    }
    if (!this.controller?.isAuthenticated && KLIB_ACCOUNTS_ENABLED) {
      this.controller?.dispatchEvent(new CustomEvent('tts-need-auth'));
    }
    this.initialized = false;
    return false;
  }
}
