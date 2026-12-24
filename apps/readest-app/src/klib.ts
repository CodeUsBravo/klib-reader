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
 * About, "Get help", the web version's "Download" link and support links point here.
 */
export const KLIB_SOURCE_URL = 'https://github.com/CodeUsBravo/klib-reader';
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

/**
 * KLIB_READEST_VOICE_ENABLED: "Readest Voice" is Readest's paid voice service
 * (Plus and Pro voices synthesized on Readest's servers for its subscribers).
 * KLib Reader has no accounts or plans, so those voices could only ever show as
 * locked: they are left out of every voice list.
 */
export const KLIB_READEST_VOICE_ENABLED = false;

/**
 * KLIB_LINK_SCHEME: KLib's own app links (klibreader://book/<hash>, highlight
 * links in Markdown, Anki and Notion exports, Android widgets, Android Auto). The app
 * still opens readest:// links too: widgets placed by builds 8 and older and notes
 * exported by early builds hold them. The native code writes the scheme out itself.
 */
export const KLIB_LINK_SCHEME = 'klibreader';

/**
 * OneDrive and Dropbox: Readest's Microsoft and Dropbox app registrations would
 * show "Readest" on the sign-in pages (and Dropbox would sync into Readest's app
 * folder), so KLib leaves them out and hides both. To offer one, register an app,
 * build with NEXT_PUBLIC_MICROSOFT_CLIENT_ID or NEXT_PUBLIC_DROPBOX_APP_KEY, and
 * add its redirect scheme in tauri.conf.json (deep-link) and the Android manifest.
 */

/** No update checks until KLib publishes its own releases (Readest's would install Readest). */
export const KLIB_UPDATER_ENABLED = false;

/** No usage analytics: Readest's PostHog project is not KLib's, and KLib collects nothing. */
export const KLIB_TELEMETRY_ENABLED = false;

/**
 * KLIB_REPO_FILES_URL: files KLib downloads when a feature first needs them (the
 * Word Lens word lists in apps/readest-app/data/wordlens) come from KLib's own
 * GitHub repository, pinned to a commit so they never change under the app.
 * raw.githubusercontent.com lets the web version read them too.
 */
export const KLIB_REPO_FILES_URL =
  'https://raw.githubusercontent.com/CodeUsBravo/klib-reader/226452d39604bede246eccfa194dcc840fa3db06';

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
