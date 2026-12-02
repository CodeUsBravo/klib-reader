/**
 * KLib Reader switches, kept in one file so upstream Readest updates merge cleanly.
 *
 * KLIB_ACCOUNTS_ENABLED: Readest accounts (sign-in, Readest Cloud, subscriptions)
 * run on Readest's own servers. KLib Reader has no account server, so every
 * sign-in entry point is hidden while this is false.
 */
export const KLIB_ACCOUNTS_ENABLED = false;

/**
 * KLIB_ALL_FEATURES_FREE: KLib Reader has no paid tier. Readest's own "self-hosted"
 * mode already unlocks every premium feature for everyone (see isSelfHosted in
 * utils/access.ts), so KLib turns it on permanently.
 */
export const KLIB_ALL_FEATURES_FREE = true;

/**
 * KLIB_SOURCE_URL: KLib Reader's public source code (the AGPL requires offering it).
 * Set this to your GitHub repository once it exists, e.g.
 * 'https://github.com/<your-username>/klib-reader'. While it is empty, KLib's
 * "Download" and community links stay hidden and "Source code" points to Readest.
 */
export const KLIB_SOURCE_URL = '';
export const KLIB_SOURCE_OR_UPSTREAM = KLIB_SOURCE_URL || 'https://github.com/readest/readest';

/** KLib Reader shows no Terms of Service / Privacy Policy links (Readest's don't apply). */
export const KLIB_HIDE_READEST_LEGAL = true;

/**
 * KLIB_WEB_URL: where KLib Reader's web version is hosted, e.g. 'https://klib.example.com'.
 * The phone and desktop apps call its /api routes for the few features that need a
 * server (web translation proxies, Edge voices, book-info lookup). Empty means
 * "same site", which is right for the web version; set it before building the apps.
 * Nothing in KLib talks to Readest's servers.
 */
export const KLIB_WEB_URL = '';

/** No update checks until KLib publishes its own releases (Readest's would install Readest). */
export const KLIB_UPDATER_ENABLED = false;

/** No usage analytics: Readest's PostHog project is not KLib's, and KLib collects nothing. */
export const KLIB_TELEMETRY_ENABLED = false;

/** New installs start with an empty library instead of Readest's sample books from its CDN. */
export const KLIB_DEMO_BOOKS_ENABLED = false;

/**
 * KLIB_GOOGLE_CLIENT_ID / KLIB_GOOGLE_WEB_CLIENT_ID: KLib Reader's own Google
 * sign-in for Google Drive sync, from KLib's Google Cloud project (Personal mode).
 * - KLIB_GOOGLE_CLIENT_ID is an iOS-type client. The Android, Windows and Linux
 *   apps all use it: its redirect, com.googleusercontent.apps.<id>:/oauthredirect,
 *   must also be listed in src-tauri/tauri.conf.json (deep-link) and
 *   src-tauri/gen/android/app/src/main/AndroidManifest.xml. A test checks this.
 * - KLIB_GOOGLE_WEB_CLIENT_ID is a Web-type client for the web version; Google
 *   only sends its sign-in back to the addresses registered on that client.
 * Neither is a secret: they ship inside the app. While one is empty, Google Drive
 * is hidden on that platform. Readest's own clients are never used.
 */
export const KLIB_GOOGLE_CLIENT_ID =
  '830044188656-d6hrnvddruiaco9cjce8u1glqu7su56q.apps.googleusercontent.com';
export const KLIB_GOOGLE_WEB_CLIENT_ID = '';
