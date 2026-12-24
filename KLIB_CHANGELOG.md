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
  installers, "KLib iPhone" makes the iPhone app. Builds land in
  [Releases](https://github.com/CodeUsBravo/klib-reader/releases).
- **Errors** lists what went wrong in that build or was found while testing it,
  with the fix and the build that carries the fix.
- Dates and times are the PC's time (UTC-1).

## Unreleased (next: 1.0.0)

Nothing yet.

---

## Android build 9 and Desktop build 5 (0.12.26), 2026-12-24

Both built without errors from `91d1250`:
[Android run 51587793619](https://github.com/CodeUsBravo/klib-reader/actions/runs/51587793619)
(11:45 to 12:14) and
[desktop run 51587883048](https://github.com/CodeUsBravo/klib-reader/actions/runs/51587883048)
(11:45 to 12:24). Downloads: `klib-android-0.12.26-9` (APK) and
`klib-desktop-0.12.26-5` (Windows setup, .deb, .rpm, AppImage). There is no
Android build 10: the workflow was started twice, and the second run was cancelled.

Commits `f815752` "KLib: Drive sync no longer gets stuck, ReadEra reading progress,
KLib Reader names on Android, duplicate fixes" and `91d1250`, the merge of
[pull request 4](https://github.com/CodeUsBravo/klib-reader/pull/4) (iPhone).

### Added

- **KLib Reader on iPhone.** The workflow "KLib iPhone" builds an app file (.ipa)
  that you install from a PC with a free Apple ID. "KLib Reader Folder" in the
  menu reads the books in KLib's own folder on the iPhone in place, and their
  addresses are corrected when iOS moves that folder at a reinstall. Not in this
  first version: share to KLib, the widget, CarPlay and iCloud.
- **KLib in Portuguese.** The 249 entries of KLib's own texts (menus, Find
  Duplicates, Quotes, Folder Manager, ReadEra import, offline voices, messages)
  that showed in English are translated, for Portugal and for Brazil. A new test
  fails when a KLib text has no Portuguese.
- **Find Duplicates lists hidden copies.** When a book was first copied into KLib
  and later read from a folder, the copy stayed unseen, took up space, and KLib
  went on opening it instead of the file in the folder. The window now shows both
  files with their locations, says which one KLib opens, and can delete either
  one. It also opens by itself when an import brings this about.

### Faster

- Find Duplicates reads each file once instead of twice: 5.8 s instead of 7.4 s
  for 11,125 made-up books in the web version, and 16 s with 2,500 hidden copies
  on top.

### Changed

- The Portuguese of Portugal was partly Brazilian in Readest. It now says
  "ficheiro", "ecrã", "transferir", "guardar", "eliminar" and "definições"
  throughout (about 340 texts).
- The list of words you look up is called Dictionary everywhere. Buttons and
  messages still said "Vocabulary" in English, and its page did in Portuguese.
- **No Readest links left.** Android widgets, Android Auto and the web pages that
  open the app send klibreader:// links. Widgets already on the home screen and
  links saved from early builds (readest://) still open.
- **KLib's icon in the last two places that had Readest's.** The read-aloud
  notification on Android shows the Open Book K, and so does Discord when a book
  has no cover online.
- The remaining names that others can see say KLib Reader: the web pages for
  shared books and highlights, the name KLib gives websites when it fetches an
  article, temporary folders, and the names in Android's and Windows' own lists
  of running parts. The help link for Linux opens KLib's README.
- The keyboard shortcuts window no longer links to Readest's guide. The window
  lists every shortcut itself, your own changes included.

- Import Books keeps its Cancel and OK buttons in view on a phone.
- The iCloud setting shows only on devices where iCloud can work.

### Fixed

- **ReadEra import left the reading place behind** (reported by the person). A
  book finished in ReadEra but half read in KLib became Finished while its
  progress and place stayed in the middle. The import now keeps whichever place
  is further in the book, moves the percentage and the place together, and shows
  finished books as fully read on the shelf.
- The ReadEra import also skipped other things for a book KLib already had:
  a title, author, description or series typed in ReadEra, a newer review,
  notes changed since an earlier import, and further collections. "To read" is
  taken off once a book is finished. Importing the same backup twice changes
  nothing, and an old place is not brought back after reading on in KLib.
- What the ReadEra import changed was not sent to Google Drive until the book was
  opened. It now goes with the next sync.
- **Restoring a KLib backup** could give a book the backup's row and the device's
  place, or the other way round. Each kind of information is now joined on its
  own, notes from both sides are kept, and the further place wins. One unreadable
  file in a backup no longer stops the whole restore.
- **Google Drive sync** could show one device's progress on the shelf and open the
  book at another place. The shelf and the place now always change together, a
  place that failed to download is tried again at the next sync, and Full Sync
  repairs books that already differ.
- Deleted audiobook bookmarks came back after a sync.
- **Google Drive sync on Android could stop until the app was force-closed**
  (reported on Android build 7). Sync requests had no time limit, so one cut off
  when the app went to the background could wait forever and block every later
  sync, "Sync now" included. A request that receives nothing for 30 seconds now
  fails and is tried again on a new connection.
- Turning a sync service off did not stop a sync that was running, so turning it
  back on seemed to do nothing. It now stops at the next request, shows no error,
  and syncs again when turned back on.
- Portuguese menus called favorite books "Favoritas" (the word meant for voices)
  and used the singular "Série" for the list of series.
- "Select all" in the library was cut off in languages where it is longer.
- The read-aloud notification icon was a full-colour picture. Android only uses
  an icon's shape there, so it showed as a white blob.
- On Windows and Linux, showing a book in Discord could fail when it had a very long
  title or author with accents. Found while changing the picture.

### Errors in the iPhone builds, all fixed

- Run 51394002364: the iPhone code did not compile with Xcode 26.6. One file was too
  slow to type-check and one part needs the iOS 27 tools.
- Run 51403860125: no Xcode was selected after a disk clean-up.
- Runs 51399243486, 51408370264, 51413732972 and 51424342189: GitHub had no Mac free.
  The workflow now lines up again by itself.
- Runs 51438464802 and 51456762675 built the app, but the checks in the iPhone
  simulator had faulty steps (one tapped the cover picture, one looked for a
  hidden voice name).

### Safety

- Before one of two "identical" files is deleted they are compared in full, and
  KLib's own copy only goes once the book opens the file that stays.

### Checks (2026-12-23)

- Sync: 9 new tests that all fail on the old code; 2,438 sync, library and settings
  tests pass. Not yet on a phone.
- Find Duplicates: 11 new tests, most with the real import code; 20,249 unit tests
  pass, 0 fail (37 skipped); both choices tried in the web version at phone and PC size with a
  stand-in for device files. Not yet on a phone or in the Windows app.
- Portuguese and names: 20,190 of 20,191 unit tests pass (37 skipped). The other
  one, in the reading statistics, failed in the full run and passed twice alone;
  those files did not change. The 135 library layout tests, type check and format are clean.
- The library, settings and reader were walked through in Portuguese at phone and
  PC size in the web version: no English text left on those screens. Not yet on a
  phone or in the Windows app.
- ReadEra, backup and place in the book:
  - 6 new sync tests that all fail on the old code; new tests for the import and the
    restore. All 20,279 unit tests on everything then on the PC: 20,241 passed, 37 skipped, 1 (BookStatsPage) timed out in the full run and passed alone.
  - In the web version, with the person's own ReadEra backup and test books: a book
    at 40% in KLib became Finished with a full bar and opened at its last page. The
    same after a KLib backup and restore into an empty profile where the book was at 40%.
  - Not yet on a phone, in the Windows app, or between two devices on the real Drive.
- Readest names, links and icons: every picture in the app was looked at. New tests
  check that old and new links both open, that the Android code makes no readest://
  link and that the notification icon has no colour. 20,197 unit tests pass, 0 fail
  (37 skipped). The Android and Windows-only code was compiled for the first time
  in these builds, without errors. Widgets, Android Auto and the notification
  still need a phone.
- Build logs read: no new warnings in either. The APK opens both klibreader:// and
  readest:// links, and the Windows program and Linux package carry the KLib
  Reader name.
- iPhone: run
  [51473991873](https://github.com/CodeUsBravo/klib-reader/actions/runs/51473991873)
  (iPhone build 10, commit `0ad2a02`) passes its five checks in the simulator, and
  20,258 unit tests pass. Not tried: a real iPhone, and completing the Google
  sign-in there.

---

## Android build 8 and Desktop build 4 (0.12.26), 2026-12-23

Commits `fb17bda` "KLib: faster with 10,000 books, KLib Reader names throughout,
Drive folder rename, duplicate and quality fixes" and `6080c78` "KLib: Clear Cache
keeps the older copies of a book". Runs
[51386556766](https://github.com/CodeUsBravo/klib-reader/actions/runs/51386556766)
(Android) and
[51386525472](https://github.com/CodeUsBravo/klib-reader/actions/runs/51386525472)
(desktop): both built without errors (Android 15:50 to 16:08, desktop 15:50 to
16:15). Downloads: `klib-android-0.12.26-8` (APK) and `klib-desktop-0.12.26-4`
(Windows setup, .deb, .rpm, AppImage).

### Added

- **Find Duplicates** shows the full name and folder of each file, says which one
  KLib opens, and also lists KLib's own older copy of a book. It opens by itself
  after an import that brings in a second file of a book you have.
- Deleting one of two files keeps your reading place and notes with the one that
  stays.

### Faster with 10,000 books in thousands of folders

Measured on 10,000 made-up books in 13,050 folders at phone size with the
processor slowed 4 times (web version in Chromium; not yet on a phone or in the
Windows app). "Before" is commit `f94b88c`, run the same day.

| Step | Before | Now |
| --- | --- | --- |
| Opening the "Books" folder | 2.7 s | 1.7 to 1.8 s |
| Opening an author's folder | 1.4 to 1.5 s | 1.1 s |
| Importing 12 books | 15 s | 13 to 14 s |
| Longest freeze while turning 60 pages | 1.1 s | 0.13 s |
| First books shown in Quotes | 98 s | 2 to 3 s |
| Deleting a folder of 941 books | over 2 min (stopped before it ended) | 20 s |

- Reading saves the library less often when it is large, and always when the app
  goes to the background. Each save used to stop the page for a second.
- Quotes shows the books read so far while it reads the rest. Reading all 10,000
  still takes over 100 seconds in the web version.
- Folder rows are measured after they are drawn, the shelf is sorted again only
  when the sort settings change, and the side menu is built only on wide screens.
- Not faster: start of the app, search, going back to "Books" and very fast
  scrolling. Fine already: Folder Manager and planning a Drive sync. A first
  Drive sync makes about 4 requests per book, so it will be long at this size;
  not timed.

### Changed

- **Two files of the same book are one entry in the library**, always, and Find
  Duplicates lists both files until you choose which one to delete. An import no
  longer deletes KLib's own copy of the older file.
- **The sync folder in Google Drive is called "KLib Reader"**, not "Readest". The
  first sync renames the old folder with everything in it, so reading places,
  highlights and notes stay and nothing is uploaded again. A phone or PC still on
  an older build starts a new "Readest" folder: KLib syncs with that one too, in
  both directions. When no older build has written to it for two weeks and
  everything in it is also in "KLib Reader", KLib moves it to Drive's trash, where
  Google keeps it for 30 days.
- **Last Readest names replaced** by KLib Reader: the media controls on the PC,
  the page that saves a web article, the bookshelf widget's message, the note type
  for new Anki cards on the phone, the Discord button, the password store entry on
  Windows and Linux (moved over at the first start, so you stay signed in), and
  Hungarian, Slovenian, Swedish and Uzbek texts that add an ending to the name.
- The Linux package describes itself as "Read and organize your books, comics
  and audiobooks", maintained by KLib Reader. It still carried Readest's text.
- The README describes KLib Reader, with its own screenshots.

### Errors found and fixed

- Clear Cache could delete the older file of a book that KLib keeps so you can
  choose in Find Duplicates, because it took the file for a leftover. Found after
  `fb17bda`, fixed in `6080c78`, so no build has this error.
- Two different files of the same book showed as one entry or two after a
  restart, by chance (4 of 8 tries). Now one entry in 8 of 8 tries, with both
  files kept. In every build so far.
- Importing a second file by copying it deleted KLib's own copy of the older one
  without asking. In every build so far.
- Importing the older of two files again made KLib forget where the newer one is.
  In every build so far.
- With thousands of folders, opening one folder could show another folder's books:
  the two had the same internal id. It happened with two of the 13,050 test
  folders. A folder whose id is already taken now gets a longer one; all others
  keep theirs. In every build so far.
- Find Duplicates could list a Word or RTF original as another version of its book
  and delete it. In Android build 7 and Desktop build 3.
- On Linux, KLib could not start while Readest was running: both used the same ID,
  so KLib handed its launch to Readest. Found in the code. In every Desktop build
  so far.
- On Windows and Linux, KLib and Readest shared one entry in the password store
  and could overwrite each other's sign-ins. In every Desktop build so far.
- Opening a klibreader:// link, such as one in an exported note, also tried to
  open the link as a book file. Since Android build 6 and Desktop build 1.
- Footnotes at the bottom of the page: a note too long for its space could lose
  its first lines, and a note that just fitted was faded as if it went on. In
  every build with footnotes on the page.

### Still named Readest, on purpose

- The credit to Readest in About, the README and the source code: the AGPL-3.0
  licence asks for it.
- The folder "Readest" inside KLib's own data folder on each device, or in the
  place you chose with Change Data Location. It holds the whole library; renaming
  it needs a try on a real phone first.
- An Anki note type "Readest Vocabulary" that is already in AnkiDroid: apps can't
  rename one. You can, in AnkiDroid under Manage note types; KLib then finds it if
  you call it "KLib Reader Vocabulary".
- "Readest" as the app's name in Discord's own status, if you turn on "Show on
  Discord": that name belongs to Readest's Discord registration. KLib needs one of
  its own.
- Readest's name for its own files when you import them, old readest:// links, and
  names inside the code that nobody sees and that Readest's updates rely on.

### Known issues

- Google Drive sync on Android (reported 2026-12-23 on build 7): after closing the
  app during a sync, the next one sometimes does nothing, and turning Drive off
  and on again can stop it completely. Force-closing the app helps. Fixed in
  Android build 9.

### Checks

- All 20,220 automated tests that ran pass on the complete set of changes (37 are
  skipped by design). Types and lint are clean.
- Layout tests in a real browser: 2,153 of 2,161 pass and 1 is skipped, on the
  complete set. The other 7 (Word Lens, footnote popup) are the ones that fail on
  this test machine with Readest's own code too.
- The Drive folder rename was tested with Readest's and KLib's sync code against a
  simulated Google Drive, with an updated phone and a PC on the old build, and in
  the app against a test server. It has not yet run against the real Google Drive.
- The Windows/Linux program compiles on Linux and its own tests for the changed
  parts pass (50 of 50). The Android code and the Windows-only code were compiled
  for the first time in these builds, without errors.
- Build logs read: Android has the same compiler warnings as build 7, the desktop
  log only the notices known from earlier builds. Nothing new in either. The
  Windows program and the Linux package carry the KLib Reader name.
- Not tried yet: deleting real files with Find Duplicates on a phone or in the
  Windows app, and the speed work on a phone, in the Windows app or with a real
  library of 10,000 books.

---

## Android build 7 and Desktop build 3 (0.12.26), 2026-12-22

Commit `f94b88c` "KLib: faster with thousands of books, Find Duplicates,
quality fixes". Runs
[51144585687](https://github.com/CodeUsBravo/klib-reader/actions/runs/51144585687)
(Android) and
[51144552976](https://github.com/CodeUsBravo/klib-reader/actions/runs/51144552976)
(Desktop). Both succeeded with no errors.

- Android: `klib-android-0.12.26-7`, one APK (arm64). Warnings are the same as in
  build 6, all in Readest's or Tauri's code, none in KLib's.
- Desktop: `klib-desktop-0.12.26-3`, the Windows setup and the Linux .deb, .rpm
  and AppImage. Only harmless notices from Next.js and Node in the log.
- Not yet reported tested on the phone or the PC.

This commit holds an older copy of this record, without the speed work below;
the copy here is the full one.

### Checks (quality pass, started 2026-12-18)

| Check | Android build 6 (`14d7318`) | Android build 7 (`f94b88c`) |
| --- | --- | --- |
| Unit tests (Node 24, as the builds use) | 216 of 20,049 failing in 58 files | 0 of 20,154 failing (37 skipped by design) |
| Layout tests in a real browser (Chromium) | 40 of 2,153 failing in 11 files | 7 of 2,159 failing in 2 files, the same 7 as in Readest itself here |
| Walk through 18 screens, phone and PC size, with the speed work and Find Duplicates | not done | no errors in the console |
| Accessibility check (axe, 8 screens, light and dark) | not done | 1 KLib-fixable problem found and fixed |
| Type check (`tsc`) | clean | clean |
| Lint (Biome) | clean (2 warnings in Readest's own code) | same |
| Format (Biome) | 2 errors (vendored libarchive files) | clean |

The 216 failures hid 4 real bugs (below). The rest were tests that still
expected Readest's accounts, paid plans, update checks or names. Those tests
now switch Readest's mode back on (the `@/klib` switches) so they keep checking
Readest's own code paths, or expect KLib's names and defaults. A failing test
now always means something is wrong.

### Faster with thousands of books

Measured on 5,000 made-up books at phone size with the processor slowed 4 times
(web version in Chromium; not yet on a phone or in the Windows app).

| Step | Before | Now |
| --- | --- | --- |
| Opening the library | 11 to 15 s | about 3 s |
| Longest freeze while scrolling | 1.4 s | 0.13 s |
| Opening a folder / going back | 3.0 s / 4.4 s | about 0.9 s each |
| Importing 12 books | 37 s | 5 to 6 s |
| Deleting 213 selected books | over 1 min (stopped before it ended) | 19 s |

- List rows load only the covers near the view. Each folder row used to load the
  cover of every book in it (35,000 page elements on opening, now 2,000).
- The library no longer redraws for each cover picture, sync step or import.
- Imports show new books every 2 seconds and save the library every 15 seconds,
  rather than redrawing for each book.
- Deleting, syncing or changing many books saves the library once for changes
  made together, not once per book.
- The Folder Manager and Quotes draw only the rows near the view. The Folder
  Manager keeps its place in the list after a rename, move or delete.
- Errors found and fixed: two library saves at the same moment could overlap, so
  an older one could finish last; saves now run one after the other. Books that
  changed while a sync added new ones could lose that change on the shelf.
- Checks on the merged copy (Node 24): unit tests 20,154 with 4 failing at first,
  because two test files expected the old way of saving and drawing; both updated
  and re-run, 0 failing. Layout tests 2,159, only the 7 known failures. Type
  check, lint and format clean. 4 new test files, 9 changed ones.
- Not yet tried: a real phone, the Windows app, a real library of this size.

### New: Find Duplicates

- In the main menu. Finds extra copies of the same file, and the same title and
  author in other files or formats.
- Nothing is ticked at first, and the last copy of a book can't be ticked. An
  identical file is compared byte for byte (full MD5) before it is deleted.
  Books that leave the library keep their file unless "Also delete the files"
  is ticked. Matches whose title or author differs or is unknown say "Check
  first", and Tick Extra Copies skips them.
- Checks: 51 new tests. In the web version, checking 4,450 made-up books takes
  3 to 5 s and removing 350 of them 2.4 s (it hadn't finished after 100 s
  before the speed work); with 11,125 books in 10,001 folders, checking takes 5
  to 7 s and removing 875 takes 5 to 6 s, and the library is right after a
  reload.
- Errors found and fixed: a book the library failed to remove was still counted
  as removed; the "Check first" note was cut off on phones.
- Not yet tried: deleting real files on Android or Windows.

### Changed

- The Obsidian notes KLib writes are tagged `klib` instead of `readest`.
- The Audiobooks page has its own message and import button when it is empty.
- On phones up to 405 px wide the library's search field is wider: less empty
  space around it, and the + button makes room while a search is typed.
- The Search Options button of the full-text search blends into the navy bar
  instead of standing out as a light grey block.
- Menu entries that need the app say "App only" in plain small text.
- Biome no longer checks the formatting of the vendored libarchive files.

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

- Importing a second copy of a book (same title and author, other bytes) shows
  one book until the app restarts; after a restart there are one or two,
  differently from run to run. Readest merges such copies by their metadata,
  and the merge and the save race. Same before and after the speed work (8
  tries each). Find Duplicates lists both when there are two. Fixed in
  Android build 8 and Desktop build 4.
- 7 layout tests (Word Lens, footnote popup) fail in the cloud test machine for
  Readest's own code as well, so they say nothing about KLib.
- KLib's own menus and messages are only in English; about 110 of its texts have
  no translation in the other languages the app offers.
- Readest's own code has 2 lint warnings (an unneeded `= undefined` in
  `nativePageTurn.ts`, comma operators in two tests). Left alone so Readest
  updates keep merging cleanly.

---

## Desktop build 2 (0.12.26), 2026-12-22

Commit `7dab24e` "KLib: Windows app and installer named KLib Reader
throughout". Run
[51105135248](https://github.com/CodeUsBravo/klib-reader/actions/runs/51105135248):
success. Release `klib-desktop-0.12.26-2`: Windows setup `.exe` (67 MB), Linux
`.deb`, `.rpm` and AppImage. Installed and working on the PC (confirmed
2026-12-22).

### Changed

These fix the Known issues of Desktop build 1.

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

- Checked by unpacking: the installer holds `klib-reader.exe` and
  `klib_thumbnail.dll`; the exe's company, description and product name are
  all "KLib Reader"; the Linux `.deb` installs `/usr/bin/klib-reader` with
  "KLib Reader.desktop".

### Errors found and fixed

- None in the build. Log notices only: Next.js's Cache-Control note, Node
  DEP0190 on Windows and DEP0005 in the publish step.

### Known issues

- Linux packages only: the `.deb` maintainer is "Bilingify LLC" (Readest's
  company) and the menu comment and package description say "Your online
  library"; the package is named `k-lib-reader`. To be fixed in the 1.0 commit.
- The phone to PC Google Drive sync round trip is not tested yet.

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

- Found by unpacking the installer (fixed in Desktop build 2): Windows shows
  the publisher as "github"; the window is titled "Readest" until the page sets
  its title; the installer prints "Registering
  Readest Thumbnail Provider" and shares Readest's Explorer thumbnail handler
  and "Open with" entries, so installing or removing KLib would take over or
  remove a real Readest install's.
- The program file is still `readest.exe` (fixed in Desktop build 2).
- The phone to PC Google Drive sync round trip is not tested yet.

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
