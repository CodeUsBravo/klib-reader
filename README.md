<div align="center">
  <img src="./apps/readest-app/public/icon.png" alt="KLib Reader icon: an open book with a K" width="128" />
  <h1>KLib Reader</h1>

**A free, open source reader for ebooks, comics, PDFs and audiobooks, with no account and no paid plan.**

Android · Windows · Linux · Web (run it yourself)

[**Download**][releases] · [What changed in each build](./KLIB_CHANGELOG.md) · [AGPL-3.0](./LICENSE)

</div>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#screenshots">Screenshots</a> •
  <a href="#install">Install</a> •
  <a href="#moving-from-readera">Moving from ReadEra</a> •
  <a href="#sync-and-privacy">Sync and privacy</a> •
  <a href="#build-from-source">Build from source</a> •
  <a href="#troubleshooting">Troubleshooting</a> •
  <a href="#credits-and-license">Credits and license</a>
</p>

![KLib Reader's library on a computer and on a phone](./data/screenshots/klib/overview.png)

KLib Reader is made for people who keep their books as files in their own folders. It reads them where they are, keeps books and audiobooks in separate libraries, and can bring your reading positions, quotes and notes over from ReadEra.

KLib Reader is based on [Readest][readest], but it is a separate project. The Readest team doesn't make or support it, and it doesn't use their servers. See [Credits and license](#credits-and-license).

> [!NOTE]
> The builds so far are test builds, marked "Pre-release". The first full release will be 1.0.0. The [change record](./KLIB_CHANGELOG.md) lists what was tested in each build and what is still open.

## Features

### KLib's own features

| Feature | What it does |
| --- | --- |
| **Reads books in place** | Import a whole folder with its subfolders. Books stay where they are, and KLib asks before it makes a copy. |
| **More formats** | Opens Word (DOC, DOCX) and RTF files and CBR and CB7 comics, and imports the books inside ZIP, RAR and 7Z archives. |
| **Audiobook library** | A library of its own for audiobooks, with covers, search, sorting, grouping by author or series, and bookmarks. |
| **ReadEra import** | Brings over reading positions, quotes, notes, lists, collections, series, reviews and dictionary words from a ReadEra backup. |
| **Quotes** | Every highlight, note and bookmark from every book on one page that you can search. |
| **Folder Manager** | Browse your device's folders, open books, and rename, copy, move or delete files. Android, Windows and Linux only. |
| **Find Duplicates** | Finds identical files, and the same book in other files or formats. Nothing is removed until you choose it. |
| **Footnotes on the page** | Shows footnotes at the bottom of the page, as in a printed book. |
| **PDF tools** | Crop Margins cuts empty borders. Split Two-Page Scans shows a scanned spread one page at a time. |
| **Offline read-aloud voices** | Natural voices for English and European Portuguese that need no internet after one download. Speech stays clear when sped up. |
| **Speak on Repeat** | Repeats the text you select, which helps when learning a language. |
| **Night reading** | Tap the top-right corner of the page to switch between day and night. Extra Dim goes darker than the lowest brightness. |
| **Reviews** | Give a book 1 to 5 stars and write down what you thought of it. |
| **Translate in Another App** | Sends the selected text to Google Translate or another translation app. Android only. |
| **OpenDyslexic** | The OpenDyslexic font is built in. |

### More reading features

| Feature | What it does |
| --- | --- |
| **Reading views** | Read in pages or by scrolling, with your own fonts, layout and colors. Open two books side by side with Parallel Read. |
| **Highlights and notes** | Highlight, underline, bookmark, write notes, and draw on the page by hand. |
| **Search** | Search inside one book or across the library. |
| **Dictionaries** | Look words up in Wiktionary, Wikipedia or dictionaries you import. Save words to a list and sync it with Anki. |
| **Translation** | Translate a sentence or a whole book with Google, Azure or Yandex, or with your own DeepL key. |
| **Read aloud** | Listen with the device's own voices, online voices or your own speech service. Also plays EPUBs that come with narration. |
| **Focus aids** | Reading ruler, paragraph mode, speed reading and automatic scrolling. |
| **Reading statistics** | Reading time, speed and a calendar of the days you read. |
| **Online catalogs and web pages** | Browse OPDS and Calibre catalogs, follow feeds, and save web pages and web novels as books. |
| **Other services** | Connects to KOReader sync servers, Audiobookshelf, Readwise, Hardcover, NeoDB, Notion and Obsidian. |
| **Accessibility** | Works with the keyboard and with screen readers, and has a mode for e-ink screens. |

The AI features, such as X-Ray, only work with an AI model that you set up yourself in Settings.

### File formats

| Kind | Formats |
| --- | --- |
| **Books** | EPUB, MOBI, AZW, AZW3 (KF8), FB2, PDF, TXT, Markdown, HTML, MHTML |
| **Converted to EPUB on import** | DOCX, DOC, RTF |
| **Comics** | CBZ, CBR, CB7 |
| **Archives with books inside** | ZIP, RAR, 7Z |
| **Audiobooks** | M4B, M4A, MP3, AAC, OGG, OPUS, FLAC, WAV |

Books and audiobooks with DRM can't be opened.

## Screenshots

![Reading Alice's Adventures in Wonderland, with highlights and notes in the side panel](./data/screenshots/klib/reader-highlights.png)

| Main menu | Footnotes on the page | Night |
| :---: | :---: | :---: |
| <img src="./data/screenshots/klib/phone-menu.png" alt="The main menu on a phone" width="250" /> | <img src="./data/screenshots/klib/phone-footnotes.png" alt="A page of Moby-Dick with its footnote at the bottom" width="250" /> | <img src="./data/screenshots/klib/phone-night.png" alt="A page of Alice's Adventures in Wonderland at night" width="250" /> |

![The Quotes page, with quotes and notes grouped by book](./data/screenshots/klib/quotes.png)

![The audiobook library](./data/screenshots/klib/audiobooks.png)

All pictures here were taken in the web version, which is why Downloads, Folders and Folder Manager say "App only" in the menu.

## Install

Every build is on the [Releases page][releases]. Android builds and computer builds may be listed separately, so take the newest one that has the file for your device.

| Device | File to download | Needs |
| --- | --- | --- |
| **Android** | `…_arm64.apk` | Android 8 or later, 64-bit ARM (most phones) |
| **Windows** | `…_x64-setup.exe` | 64-bit Windows 10 or 11 |
| **Linux: Debian, Ubuntu** | `…_amd64.deb` | 64-bit (x86_64) |
| **Linux: Fedora** | `…_x86_64.rpm` | 64-bit (x86_64) |
| **Linux: others** | `…_x86_64.AppImage` | 64-bit (x86_64) |

- **Android:** open the APK on the phone. Android may ask you to allow installs from your browser or file manager. To read books in place, KLib also asks for access to all files.
- **Windows:** the installer isn't signed, so Windows may warn you the first time. Choose **More info**, then **Run anyway**.
- **Linux:** install the downloaded package, or make the AppImage executable and start it:

  ```sh
  sudo apt install ./KLib-Reader_*_amd64.deb     # Debian, Ubuntu
  sudo dnf install ./KLib-Reader_*_x86_64.rpm    # Fedora
  chmod +x KLib-Reader_*_x86_64.AppImage && ./KLib-Reader_*_x86_64.AppImage
  ```

KLib doesn't check for updates. To update, install a newer build over the old one.

There is no iPhone or Mac app, and no hosted web version. You can [run the web version](#web-version) on your own computer.

## Moving from ReadEra

1. In ReadEra, make a backup and copy the file to the device that has KLib.
2. In KLib, import the folder with your books first, so that they are in the library.
3. Press **+** in the library and choose **From ReadEra Backup**.

KLib matches the backup to your books by file, then by title and author. It lists any book that it couldn't find, so that you can add it and import again.

## Sync and privacy

KLib has no accounts, no analytics and no server of its own. Your library stays on your device unless you turn on sync in **Settings > Integrations**.

| Sync with | Good to know |
| --- | --- |
| **WebDAV** | Works with any WebDAV server, such as Nextcloud. |
| **S3 storage** | Works with S3-compatible storage, such as Cloudflare R2, AWS S3 or MinIO. |
| **Google Drive** | Only the owner of this project can sign in for now. In your own build, put your own Google client ID in [`klib.ts`](./apps/readest-app/src/klib.ts). |

Everything you have in KLib is synced: reading positions, highlights, notes, shelves, settings, saved words and reading statistics. Passwords, sign-ins and folder locations stay on each device. Turn on **Upload Book Files** to sync the books and their paired recordings too.

KLib goes online only for things like sync, translation, online voices, dictionary lookups, catalogs, and downloading fonts or voices.

## Build from source

You need [Node.js][node] 24, [pnpm][pnpm] and Git. On Windows, first run `git config --global core.longpaths true`.

```sh
git clone --recurse-submodules https://github.com/CodeUsBravo/klib-reader.git
cd klib-reader
pnpm install
pnpm --filter @readest/readest-app setup-vendors
```

### Web version

```sh
pnpm dev-web
```

Then open <http://localhost:3000>. A browser can't read your folders later, so the web version keeps its own copy of each book in the browser's storage.

### Windows and Linux

Install [Rust][rust] and the [tools that Tauri needs][tauri-prerequisites]. On Linux, also install the packages that [`klib-desktop.yml`](./.github/workflows/klib-desktop.yml) lists in its `apt-get install` steps. Then:

```sh
pnpm tauri dev      # run the app while you work on it
pnpm tauri build    # make the installers
```

### Builds on GitHub

You can also build in your own fork, with nothing to install. Open **Actions** and choose **Run workflow** on one of these:

| Workflow | Makes |
| --- | --- |
| [KLib Desktop](./.github/workflows/klib-desktop.yml) | The Windows installer and the Linux packages |
| [KLib Android](./.github/workflows/klib-android.yml) | The Android APK. Needs your own signing key in three repository secrets, which are named at the top of the file. |

### Where KLib's code is

KLib keeps its own code apart where it can, so that updates from the original project are easy to merge. Folder and package names inside the repository still say `readest` for the same reason.

| Path | What it holds |
| --- | --- |
| [`apps/readest-app/src/klib.ts`](./apps/readest-app/src/klib.ts) | KLib's switches and addresses |
| [`apps/readest-app/src/services/klib`](./apps/readest-app/src/services/klib) | Import, audiobooks, archives, PDF tools, duplicates, ReadEra |
| [`apps/readest-app/src/components/klib`](./apps/readest-app/src/components/klib) | KLib's own screens |
| [`apps/readest-app/src/__tests__/klib`](./apps/readest-app/src/__tests__/klib) | Tests for the above |
| [`apps/readest-app/docs`](./apps/readest-app/docs) | Developer documentation from the original project, which still applies to most of the code |

Before you commit, run the type check, the linter and the tests:

```sh
pnpm lint
pnpm --filter @readest/readest-app test:pr:web:unit
```

## Troubleshooting

### Nothing happens when I start KLib on Windows

KLib shows its window with Microsoft Edge WebView2, which may be missing or damaged. Install the [WebView2 Runtime][webview2] from Microsoft, then start KLib again. If that doesn't help, restart the PC and install the latest Windows updates.

### KLib doesn't start on Linux with Wayland

The Linux app needs XWayland. Run `printenv DISPLAY` in a terminal. If it prints nothing, XWayland isn't running. On Niri, install `xwayland-satellite` 0.7 or later and restart the session ([Niri's instructions][niri-xwayland]).

### Where can I read more about a feature?

KLib has no guides of its own yet. [Readest's guides][readest-docs] explain the reading features that both apps share. The parts about accounts, plans and Readest Cloud don't apply to KLib.

## Credits and license

KLib Reader is a modified version of [Readest][readest], © Bilingify LLC, which is itself a modern rewrite of [Foliate][foliate]. KLib's changes began on 1 December 2026, and it last took in Readest's updates on 18 December 2026. Most of the reading features, and much of what makes the reader good, are the work of the [Readest contributors][readest-contributors].

KLib Reader is free software. You can redistribute it and change it under the terms of the [GNU Affero General Public License](https://www.gnu.org/licenses/agpl-3.0.html), version 3 or (at your option) any later version. See [LICENSE](./LICENSE). It comes without any warranty.

<details>
<summary><b>Libraries, voices and fonts</b></summary>

**Libraries**

- [foliate-js](https://github.com/johnfactotum/foliate-js), [fflate](https://github.com/101arrowz/fflate), [daisyUI](https://github.com/saadeghi/daisyui), [marked](https://github.com/markedjs/marked), [Next.js](https://github.com/vercel/next.js), [React](https://github.com/facebook/react) and [music-metadata](https://github.com/Borewit/music-metadata): MIT
- [Tauri](https://github.com/tauri-apps/tauri): MIT or Apache-2.0
- [zip.js](https://github.com/gildas-lormeau/zip.js): BSD-3-Clause
- [PDF.js](https://github.com/mozilla/pdf.js): Apache-2.0
- [libarchive.js](https://github.com/nika-begiashvili/libarchivejs): MIT, with [libarchive](https://libarchive.org) under the BSD 2-clause license
- [react-icons](https://github.com/react-icons/react-icons): several open source licenses

**Offline voices**

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), which runs the voices on Android: Apache-2.0
- [ONNX Runtime](https://github.com/microsoft/onnxruntime), which runs them on computers and the web: MIT
- [eSpeak NG](https://github.com/espeak-ng/espeak-ng): GPL-3.0
- [Sonic](https://github.com/waywardgeek/sonic), whose method speeds up speech: Apache-2.0
- Kitten (English): Apache-2.0
- Piper Tugão (European Portuguese): trained on CC0 data from Piper's lessac voice
- Piper Dii (European Portuguese): CC BY-NC-SA 4.0, for personal and non-commercial use only

**Fonts**

[Bitter](https://fonts.google.com/specimen/Bitter), [Fira Code](https://fonts.google.com/specimen/Fira+Code), [Inter](https://fonts.google.com/specimen/Inter), [Literata](https://fonts.google.com/specimen/Literata), [Merriweather](https://fonts.google.com/specimen/Merriweather), [Noto Sans](https://fonts.google.com/specimen/Noto+Sans), [Open Sans](https://fonts.google.com/specimen/Open+Sans), [OpenDyslexic](https://opendyslexic.org), [PT Sans](https://fonts.google.com/specimen/PT+Sans), [PT Serif](https://fonts.google.com/specimen/PT+Serif), [Roboto](https://fonts.google.com/specimen/Roboto), [Vollkorn](https://fonts.google.com/specimen/Vollkorn), [LXGW WenKai](https://github.com/lxgw/LxgwWenKai), [MiSans](https://hyperos.mi.com/font/en/), [Source Han](https://github.com/adobe-fonts/source-han-sans/), and Chinese web fonts from the [Web Chinese Fonts Plan](https://chinese-font.netlify.app)

</details>

[releases]: https://github.com/CodeUsBravo/klib-reader/releases
[readest]: https://github.com/readest/readest
[readest-contributors]: https://github.com/readest/readest/graphs/contributors
[readest-docs]: https://readest.com/docs
[foliate]: https://github.com/johnfactotum/foliate
[node]: https://nodejs.org
[pnpm]: https://pnpm.io/installation
[rust]: https://rustup.rs
[tauri-prerequisites]: https://v2.tauri.app/start/prerequisites/
[webview2]: https://developer.microsoft.com/en-us/microsoft-edge/webview2
[niri-xwayland]: https://niri-wm.github.io/niri/Xwayland.html
