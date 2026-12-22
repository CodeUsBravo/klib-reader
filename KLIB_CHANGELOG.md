# KLib Reader change and error record

Every KLib Reader build, newest first: what changed, which errors were found and
how they were fixed, and what is still open. KLib Reader is based on
[Readest](https://github.com/readest/readest) (AGPL-3.0); Readest's own changes
are only listed when KLib pulls them in.

- **Version** is `version` in `apps/readest-app/package.json`. Up to now every
  build was 0.12.26, Readest's version at the time of the fork. KLib's own
  numbering starts at 1.0.0.
- **Build** is the GitHub Actions run number of the workflow that made it:
  "KLib Android" makes the APK, "KLib Desktop" makes the Windows and Linux
  installers. Builds land in
  [Releases](https://github.com/CodeUsBravo/klib-reader/releases).
- **Errors** lists what went wrong in that build or was found while testing it,
  with the fix and the build that carries the fix.
- Dates and times are the PC's time (UTC-1).

## Unreleased (next: 1.0.0)

Quality pass started 2026-12-18. Changes land here first and move under a
version heading when that version is built.

### Checks

| Check | Android build 6 (`14d7318`) | Now |
| --- | --- | --- |
| Unit tests (Node 24, as the builds use) | 216 of 20,049 failing in 58 files | 0 of 20,137 failing (37 skipped by design) |
| Layout tests in a real browser (Chromium) | 40 of 2,153 failing in 11 files | 7 of 2,153 failing in 2 files, the same 7 as in Readest itself here |
| Walk through 16 screens, phone and PC size | not done | no errors in the console |
| Accessibility check (axe, 8 screens, light and dark) | not done | 1 KLib-fixable problem found and fixed |
| Type check (`tsc`) | clean | clean |
| Lint (Biome) | clean (2 warnings in Readest's own code) | same |
| Format (Biome) | 2 errors (vendored libarchive files) | clean |

The 216 failures hid 4 real bugs (below). The rest were tests that still
expected Readest's accounts, paid plans, update checks or names. Those tests
now switch Readest's mode back on (the `@/klib` switches) so they keep checking
Readest's own code paths, or expect KLib's names and defaults. A failing test
now always means something is wrong.

### New: Find Duplicates

- In the main menu. Finds extra copies of the same file, and the same title and
  author in other files or formats.
- Nothing is ticked at first, and the last copy of a book can't be ticked. An
  identical file is compared byte for byte (full MD5) before it is deleted.
  Books that leave the library keep their file unless "Also delete the files"
  is ticked. Matches whose title or author differs or is unknown say "Check
  first", and Tick Extra Copies skips them.
- Checks: 51 new tests; a check of 4,450 made-up books takes 3 to 5 seconds in a
  browser.
- Errors found and fixed: a book the library failed to remove was still counted
  as removed; the "Check first" note was cut off on phones.
- Not yet tried: deleting real files on Android or Windows. Removing hundreds
  of books at once is still slow; that belongs to the large-library work.

### Changed

- The Obsidian notes KLib writes are tagged `klib` instead of `readest`.
- The Audiobooks page has its own message and import button when it is empty.
- On phones up to 405 px wide the library's search field is wider: less empty
  space around it, and the + button makes room while a search is typed.
- The Search Options button of the full-text search blends into the navy bar
  instead of standing out as a light grey block.
- Menu entries that need the app say "App only" in plain small text.
- Biome no longer checks the formatting of the vendored libarchive files.

### Windows installer (for Desktop build 2)

These fix the Known issues of Desktop build 1. On the PC since 2026-12-18.

- Windows shows the publisher as "KLib Reader" (was "github").
- The program file is `klib-reader.exe` (was `readest.exe`). The installer
  removes the old file and moves the shortcuts.
- The window opens titled "KLib Reader".
- Explorer thumbnails and previews come from KLib's own handler
  (`klib_thumbnail.dll`, CLSID `{47A657C0-5D1E-4909-8DC9-28FC2F954CB5}`), "Open
  with" uses `KLibReader.<ext>` entries, and settings live under
  `HKCU\Software\KLib Reader`. Installing build 2 over build 1 removes what
  build 1 registered under Readest's names, but only entries that point into
  KLib's own install folder, so a real Readest install is left alone.
- Checks: the thumbnail DLL type-checks for Windows x64 with its tests; Rust
  formatting clean; both installer registry tests (with a new build 1 upgrade
  case) compile with `makensis -WX`; the Windows, rebrand and Tauri config
  tests pass (26). The installer registry tests can't run in the cloud (Wine
  crashes there), so installing build 2 on the PC is their real test.

### Errors found and fixed

- **Notion sync failed for every book.** Notion only accepts web links, but
  with no KLib web version the sync's markers ("Synced from KLib Reader",
  "Added on …") linked to a bare path or a `klibreader://` link, so Notion
  refused the page. Markers now link to KLib's project page with the marker in
  the link's fragment, and pages synced this way are found again on the next
  sync. Not yet tried against a real Notion account.
- **Sharing a web article to KLib did nothing.** Every web link shared to the
  app went through a check for Readest share links that built a URL from KLib's
  empty web address and threw, so the article clipper never ran.
- **Opening a Readest `.rbooks` pack imported its manifest as a book.** The
  `readest-manifest.json` inside was treated as a book file, and a Readest pack
  nested inside a pack was not skipped.
- **Anki notes made by Readest lost their language and mark.** KLib reads
  `klib::` tags; notes Readest had made carry `readest::lang::…` and
  `readest::learning` tags, which were ignored. Both are read now, and Sync
  swaps the old mark tag for KLib's.
- **The library search was hard to use on a phone.** KLib's main menu button had
  squeezed the search field: at 393 px wide a typed search showed only 2 or 3
  letters (21 px of text, now 129 px), and a tap in the middle of the field
  landed on the buttons over it, so it did not open. The three layout tests that
  time out without the fix pass with it.
- **The empty Audiobooks page was blank**, with only an Import button at the
  top.
- **Counts read "5 file(s)", "1 books" or "1 notes".** 22 texts now have a
  proper singular and plural in English, and a new test fails if a KLib screen
  gets a count without both.
- "Folder Manager" and "Downloads" were cut short in the side menu on the web
  version by their "In the app" badge.
- Quotes showed "From 0 books" when there was nothing to show.
- Number fields in Settings (font size, margins and so on) had no name for
  screen readers.
- 33 of the failing layout tests came from KLib differences. 9 were the search
  field above; the other 24 expected Readest's grid view, upload buttons or
  smaller selection toolbar and now test those or KLib's own.
- Eight test files (PDF positions, EPUB covers, TXT and web-novel imports)
  failed only on Node 22 or without the pdf.js files copied in. On Node 24 with
  `pnpm setup-vendors`, as the builds run, they pass. No app change; tests are
  now run that way.

### Known issues

- 7 layout tests (Word Lens, footnote popup) fail in the cloud test machine for
  Readest's own code as well, so they say nothing about KLib.
- KLib's own menus and messages are only in English; about 110 of its texts have
  no translation in the other languages the app offers.
- Readest's own code has 2 lint warnings (an unneeded `= undefined` in
  `nativePageTurn.ts`, comma operators in two tests). Left alone so Readest
  updates keep merging cleanly.

---

## Desktop build 1 (0.12.26), 2026-12-18

Commit `d14c45a` "KLib: Windows and Linux builds". Run
[50358677122](https://github.com/CodeUsBravo/klib-reader/actions/runs/50358677122):
success on the first try. Release `klib-desktop-0.12.26-1`: Windows x64 setup
`.exe` (67 MB), Linux `.deb` (183 MB), `.rpm` (146 MB) and AppImage (216 MB).
The Windows app was confirmed working on the PC on 2026-12-22.

### Changed

- New workflow "KLib Desktop" (`.github/workflows/klib-desktop.yml`): a Windows
  x64 setup `.exe` (NSIS) and Linux `.deb`, `.rpm` and AppImage, on the same
  CEF runtime as Readest's own releases. Unsigned, so Windows SmartScreen warns
  once on first install.
- Both workflows now publish into one full release "KLib Reader &lt;version&gt;"
  when started from a `klib-v*` tag. Test runs still make prereleases.

### Errors found and fixed

- None in the build. Its log warnings are harmless: yanked crates and unused
  patches inside Readest's Tauri CLI install, Next.js's static-export
  Cache-Control note, a Node DEP0190 notice and AppImage packer output.

### Known issues

- Found by unpacking the installer (fixed for Desktop build 2, see
  Unreleased): Windows shows the publisher as "github"; the window is titled
  "Readest" until the page sets its title; the installer prints "Registering
  Readest Thumbnail Provider" and shares Readest's Explorer thumbnail handler
  and "Open with" entries, so installing or removing KLib would take over or
  remove a real Readest install's.
- The program file is still `readest.exe` (fixed for Desktop build 2).
- The phone to PC Google Drive sync round trip is not tested yet; it needs this
  build.

---

## Android build 6 (0.12.26), 2026-12-18

Commit `14d7318` "KLib Reader: all features, merged with Readest updates", the
single commit of every feature built since test build 3. Run
[50292838714](https://github.com/CodeUsBravo/klib-reader/actions/runs/50292838714):
success. Release `klib-android-0.12.26-6`. Phone tests and the Google Drive sync
test on the phone passed (confirmed 2026-12-18).

### Changed

- **Readest updates merged:** 370 upstream commits, up to Readest `7493ece`
  (2026-12-18). KLib kept its own library design (full-width navy bar and
  sidebar), Sonic speed-up for read-aloud, Google sign-in client and
  all-formats watched folders. Readest's new Dropbox sync and its "sync through
  your Readest account" tips are hidden. X-Ray and Context Dictionary only use
  an AI model you configure yourself.
- **Offline read-aloud voices:** Kitten (English) and Piper "Tugão"
  (European Portuguese) run on the device, with no account and no internet
  after the one-time download. Android uses the native sherpa-onnx engine; the
  web and PC use a WebAssembly engine. Settings, TTS, Offline Voices.
- **Android system voices through the speed-up:** system voices are now
  synthesized at 1x and sped up with Sonic, so they stay clear above 1x.
- **ReadEra dictionary import:** the 621 saved words, your notes on them and
  their example sentences go into KLib's Dictionary, from both the whole-backup
  import and the per-book import. Words now have a Note field (Dictionary page,
  search, CSV and Anki export).
- **No premium locks:** removed the remaining sign-in or paid gates (Azure and
  Yandex voices on the web, Share Book, Readest Voice, "Upgrade to Readest
  Premium").
- **Visible rebrand finished:** window titles, quote cards, Anki deck name, help
  and About links point to KLib. App links use `klibreader://` (desktop
  registers only that; Android still also accepts `readest://` for widgets and
  Android Auto). The sync folder on Drive keeps the name "Readest" so existing
  data stays compatible. About keeps the AGPL credit "a modified version of
  Readest".
- **Own downloads:** Word Lens lists come from KLib's GitHub repository and CJK
  fonts from jsDelivr, not from Readest's servers. The repository must stay
  public for Word Lens downloads to work.
- **File actions** in book details: Rename File, Move File, Copy File, Show
  Location, for books read in place.
- **Speak on Repeat:** loop the selected text in read-aloud.

### Errors found and fixed

- Offline voices on the web and PC failed to start: the espeak-ng WASM glue
  could not find its data file from inside the worker (blob URL base). Fixed by
  giving it `locateFile` before the merge commit.
- The Readest merge raised music-metadata from 12 to 13, which renamed tag
  fields; the audiobook importer was updated to the new names.
- Two database helper scripts lost their executable bit when committed from
  Windows. Harmless for the app.

### Known issues

- Native Kitten and Piper voices and system voices through the speed-up were
  first compiled in this build; listening tests on the phone are still to do.
- Kitten "nano" on the PC app runs on one thread (the app's webview is not
  cross-origin isolated) and may not keep up at 2x; the web version uses
  several threads.

---

## Android build 5 (0.12.26), 2026-12-02, "test build 3"

Commit `51ef9d7` plus fix `bde1ad5` "KLib: fix Android build". Run
[46990041216](https://github.com/CodeUsBravo/klib-reader/actions/runs/46990041216):
success. Release `klib-android-0.12.26-5`.

### Changed

- **Whole-folder import** for books and audiobooks, with subfolders, on every
  platform including the web version.
- **Read in place** by default. When a copy is really needed (web version,
  Android picker links, books inside archives, converted Word/RTF/CBR), KLib
  asks first and lets you choose the copies folder (Settings, Book Files and
  Copies).
- **Audiobook library** as its own view (KLib menu, Audiobooks): M4B, MP3, M4A
  and folders of tracks, covers, search, sort, grouping by author or series,
  player bookmarks.
- **Archives and more formats:** CBR, CB7, ZIP, RAR and 7z (books inside are
  imported); Word 97-2003 `.doc` and RTF converted to EPUB.
- **Downloads and Folders** entries in the KLib menu and a "Folders" grouping
  in the library.
- **Whole-library ReadEra import** (Import, From ReadEra Backup): matches books
  by file name and size, then title and author, then checksum; brings tags,
  status, reviews, series, collections and reading position, then notes.
- **Footnotes at the bottom of the page**, like a printed book.
- **PDF Crop Margins** and **Split Two-Page Scans**.
- **Translate in Another App** (Android): hands selected text to Google
  Translate or any app that accepts it.
- **Folder Manager:** browse device folders, open books, new folder, rename,
  copy, move, delete.
- **Clearer fast read-aloud:** speech is synthesized at 1x and sped up with
  Sonic, instead of asking the voice to talk faster.
- **KLib launcher icon** ("Open Book K") on Android.

### Errors found and fixed

- Run 4 (commit `51ef9d7`) failed to compile for Android: `lib.rs` called
  `allow_file_in_scopes`, which only exists on desktop and iOS. Fixed in
  `bde1ad5` (run 5). Lesson: Android-only Rust can't be compiled in the cloud,
  so every helper called inside an Android block is now checked for its own
  platform gate.
- The Android launcher showed Tauri's logo, because the build regenerates the
  Android project with Tauri's default icons. The workflow now copies KLib's
  icons in after that step; the adaptive icon inset went from 22% to 27% so the
  book matches the other KLib icons.

---

## Android build 3 (0.12.26), 2026-12-01, "test build 2"

Commit `5425617`. Run
[46712122003](https://github.com/CodeUsBravo/klib-reader/actions/runs/46712122003):
success. Release `klib-android-0.12.26-3`. Confirmed working on the phone
2026-12-02.

### Changed

- **Quotes page:** every highlight and note from every book, grouped by book and
  searchable.
- **OpenDyslexic** font built in.
- **Tap the top-right corner** to switch day and night (on by default).
- **Extra Dim** slider (0 to 80%) for reading in the dark.
- **Book reviews:** 1 to 5 stars and a text review in book details, synced, and
  imported from ReadEra.

### Errors found and fixed

- Build 1 crashed on launch: the Android e-ink check (`eink.rs`) was still
  registered under Readest's Java package name, so the app could not find it.
  Renamed to KLib's package; a test now guards the name.
- Online (Edge) voices on the web asked for a Readest account. They now work
  with no login.
- Edge refused about 1 in 3 connections (HTTP 429) from the home network. The
  server now retries 4 times with a short pause, each sentence is retried 3
  times, and error messages show the real reason instead of "Error: {}".
- With the dev server open to the phone (`-H 0.0.0.0`), every voice request was
  refused as "Not authenticated", because the same-site check compared against
  `0.0.0.0`. It now compares the Origin with the Host header.
- A re-run of the Android workflow failed when the release already existed; it
  now stops with a clear message. A run also failed on a services.gradle.org
  timeout; Gradle start-up is now retried.

---

## Android build 1 (0.12.26), 2026-12-01

Commit `226452d` "KLib Reader: rebrand, remove Readest servers, ReadEra import
fixes, Android build". Run
[46678342728](https://github.com/CodeUsBravo/klib-reader/actions/runs/46678342728).
Release `klib-android-0.12.26-1`.

### Changed

- New app id `io.github.codeusbravo.klibreader`, KLib name and icons.
- Readest's servers and accounts removed; Google is the default translator.
- Per-book ReadEra import of highlights, notes and bookmarks, with ReadEra's
  colours (grey, red, yellow, green, blue).
- Signed arm64 APK built by the "KLib Android" workflow.

### Errors found and fixed

- The APK installed but crashed on launch (Readest's package name in the
  Android e-ink check). Fixed in build 3.
- The second attempt of this run failed at "publish the APK as a release"
  because the release already existed. Fixed in build 3.
