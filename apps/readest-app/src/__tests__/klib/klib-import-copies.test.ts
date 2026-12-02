import { describe, expect, it } from 'vitest';
import {
  countKLibCopyReasons,
  klibContentUriToPath,
  klibConvertedCopyName,
  klibCopyReason,
  klibSafeCopyName,
  klibUniqueCopyPath,
  totalKLibCopies,
} from '@/services/klib/importCopies';
import {
  filterKLibFolderFiles,
  klibAudiobookFolderGroupName,
  klibFolderCoverFile,
  klibFolderGroupName,
  klibPickedFolderName,
  klibRelativePath,
  rememberKLibFolderCovers,
  setKLibRelativePath,
} from '@/services/klib/folderImport';
import { shouldImportInPlace } from '@/services/ingestService';

const fileIn = (path: string, size = 100 * 1024) => {
  const name = path.split('/').pop()!;
  const file = new File([new Uint8Array(size)], name);
  setKLibRelativePath(file, path);
  return file;
};

describe('KLib copies: which files need one', () => {
  it('reads a real path in place', () => {
    expect(klibCopyReason({ path: '/storage/emulated/0/Books/a.epub' }, false)).toBeNull();
    expect(klibCopyReason({ path: 'C:\\Books\\a.pdf' }, false)).toBeNull();
    expect(klibCopyReason({ path: '/books/novel.txt' }, false)).toBeNull();
  });

  it('copies converted documents and archives', () => {
    expect(klibCopyReason({ path: '/books/a.docx' }, false)).toBe('converted');
    expect(klibCopyReason({ path: '/books/a.DOC' }, false)).toBe('converted');
    expect(klibCopyReason({ path: '/books/a.rtf' }, false)).toBe('converted');
    expect(klibCopyReason({ path: '/books/comics.cbr' }, false)).toBe('archive');
    expect(klibCopyReason({ path: '/books/pack.zip' }, false)).toBe('archive');
    expect(klibCopyReason({ path: '/books/pack.7z' }, false)).toBe('archive');
    // An FB2 in a zip is a book KLib reads as it is.
    expect(klibCopyReason({ path: '/books/novel.fb2.zip' }, false)).toBeNull();
  });

  it('copies what the Android picker only lends', () => {
    const uri = 'content://com.android.providers.media.documents/document/document%3A42';
    expect(klibCopyReason({ path: uri, name: 'a.epub' }, false)).toBe('picker');
    expect(klibCopyReason({ path: uri, name: 'a.docx' }, false)).toBe('converted');
  });

  it('copies everything in the web version, but not catalog downloads', () => {
    const file = new File(['x'], 'a.epub');
    expect(klibCopyReason({ file }, true)).toBe('web');
    expect(klibCopyReason({ file }, false)).toBeNull();
    expect(klibCopyReason({ path: 'https://example.com/a.epub' }, false)).toBeNull();
  });

  it('counts the reasons', () => {
    const counts = countKLibCopyReasons(
      [{ path: '/b/a.epub' }, { path: '/b/a.docx' }, { path: '/b/b.rtf' }, { path: '/b/c.rar' }],
      false,
    );
    expect(counts).toEqual({ converted: 2, archive: 1 });
    expect(totalKLibCopies(counts)).toBe(3);
    expect(totalKLibCopies({})).toBe(0);
  });
});

describe('KLib copies: Android picker links', () => {
  it('turns storage links into paths', () => {
    expect(
      klibContentUriToPath(
        'content://com.android.externalstorage.documents/document/primary%3ADownload%2FBooks%2Fa%20b.epub',
      ),
    ).toBe('/storage/emulated/0/Download/Books/a b.epub');
    expect(
      klibContentUriToPath(
        'content://com.android.externalstorage.documents/document/1A2B-3C4D%3ABooks%2Fx.pdf',
      ),
    ).toBe('/storage/1A2B-3C4D/Books/x.pdf');
    expect(
      klibContentUriToPath(
        'content://com.android.externalstorage.documents/tree/primary%3ABooks/document/primary%3ABooks%2Fy.epub',
      ),
    ).toBe('/storage/emulated/0/Books/y.epub');
    expect(
      klibContentUriToPath(
        'content://com.android.providers.downloads.documents/document/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2Fz.epub',
      ),
    ).toBe('/storage/emulated/0/Download/z.epub');
  });

  it('leaves other links alone', () => {
    expect(
      klibContentUriToPath(
        'content://com.android.providers.downloads.documents/document/msf%3A123',
      ),
    ).toBeNull();
    expect(klibContentUriToPath('content://media/external/file/1322')).toBeNull();
    expect(
      klibContentUriToPath('content://com.android.externalstorage.documents/document/primary%3A'),
    ).toBeNull();
    expect(klibContentUriToPath('/storage/emulated/0/a.epub')).toBeNull();
  });
});

describe('KLib copies: names in the copies folder', () => {
  it('keeps a free name and numbers a taken one', async () => {
    const taken = new Set(['/copies/a.epub', '/copies/a (2).epub']);
    const exists = async (path: string) => taken.has(path);
    expect(await klibUniqueCopyPath('/copies', 'b.epub', exists)).toBe('/copies/b.epub');
    expect(await klibUniqueCopyPath('/copies/', 'a.epub', exists)).toBe('/copies/a (3).epub');
    expect(await klibUniqueCopyPath('C:\\Copies', 'c.pdf', exists)).toBe('C:\\Copies\\c.pdf');
  });

  it('makes names safe and names converted documents', () => {
    expect(klibSafeCopyName('a/b:c?.epub')).toBe('a_b_c_.epub');
    expect(klibSafeCopyName('...')).toBe('book');
    expect(klibConvertedCopyName('Report 2024.docx')).toBe('Report 2024.epub');
  });
});

describe('KLib folder import in the web version', () => {
  it('keeps each file under its folder', () => {
    const file = fileIn('Library/Author/Series/book.epub');
    expect(klibRelativePath(file)).toBe('Library/Author/Series/book.epub');
    expect(klibFolderGroupName(file)).toBe('Library/Author/Series');
    expect(klibFolderGroupName(new File(['x'], 'loose.epub'))).toBe('');
  });

  it('puts a folder of tracks in the folder above it, an M4B in its own', () => {
    expect(klibAudiobookFolderGroupName(fileIn('Audio/Author/Book One/01.mp3'))).toBe(
      'Audio/Author',
    );
    expect(klibAudiobookFolderGroupName(fileIn('Audio/Author/Book.m4b'))).toBe('Audio/Author');
  });

  it('names the chosen folder and filters its files', () => {
    const files = [
      fileIn('Library/a.epub'),
      fileIn('Library/sub/b.mp3'),
      fileIn('Library/sub/cover.jpg'),
      fileIn('Library/.hidden/c.epub'),
      fileIn('Library/__MACOSX/d.epub'),
      fileIn('Library/tiny.txt', 10),
      fileIn('Library/Deep/er/still/e.PDF'),
    ];
    expect(klibPickedFolderName(files)).toBe('Library');
    const kept = filterKLibFolderFiles(files, {
      extensions: ['epub', 'pdf', 'mp3', 'txt'],
      minSizeBytes: 20 * 1024,
    });
    expect(kept.map((file) => file.name)).toEqual(['a.epub', 'b.mp3', 'e.PDF']);
  });
});

describe('KLib: books are read where they are', () => {
  const prefix = '/data/app/Books';
  it('reads any real path in place when asked to', () => {
    expect(shouldImportInPlace('/sdcard/x.epub', {}, [], 'android', prefix, true)).toBe(true);
    expect(shouldImportInPlace('C:\\Books\\x.epub', {}, [], 'windows', prefix, true)).toBe(true);
    // Without it only a registered folder is read in place, as before.
    expect(shouldImportInPlace('/sdcard/x.epub', {}, [], 'android', prefix)).toBe(false);
  });

  it("never reads KLib's own copies, links or files in place", () => {
    expect(shouldImportInPlace(`${prefix}/abc/x.epub`, {}, [], 'android', prefix, true)).toBe(
      false,
    );
    expect(
      shouldImportInPlace('content://media/external/file/1', {}, [], 'android', prefix, true),
    ).toBe(false);
    expect(shouldImportInPlace('https://example.com/x.epub', {}, [], 'android', prefix, true)).toBe(
      false,
    );
    expect(shouldImportInPlace(new File(['x'], 'x.epub'), {}, [], 'unknown', prefix, true)).toBe(
      false,
    );
    expect(
      shouldImportInPlace('/sdcard/x.epub', { transient: true }, [], 'android', prefix, true),
    ).toBe(false);
  });
});

describe('KLib folder import: audiobook covers in the web version', () => {
  it("finds the cover picture of a track's folder", () => {
    const track = fileIn('Audio/Author/Book One/01.mp3');
    const loose = fileIn('Audio/Author/Book Two/01.mp3');
    rememberKLibFolderCovers([
      track,
      fileIn('Audio/Author/Book One/folder.jpg'),
      fileIn('Audio/Author/Book One/Cover.JPG'),
      fileIn('Audio/Author/Book One/back.jpg'),
      loose,
    ]);
    expect(klibFolderCoverFile(track)?.name).toBe('Cover.JPG');
    expect(klibFolderCoverFile(loose)).toBeNull();
    expect(klibFolderCoverFile(new File(['x'], 'a.mp3'))).toBeNull();
  });
});
