import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KLIB_LINK_SCHEME, KLIB_SOURCE_URL } from '@/klib';
import {
  buildAnnotationAppUrl,
  buildAnnotationUrl,
  buildAnnotationWebUrl,
  buildBookAppLink,
  parseAnnotationDeepLink,
  parseBookDeepLink,
} from '@/utils/deeplink';
import { ANKI_DECK, ANKI_NOTE_TYPE } from '@/services/vocabulary/anki';
import { toAnkiText } from '@/services/vocabulary/export';
import { getMicrosoftClientId } from '@/services/sync/providers/onedrive/buildOneDriveProvider';

const appDir = join(__dirname, '..', '..', '..');
const link = { bookHash: 'abc123', noteId: 'n1', cfi: 'epubcfi(/6/4!/4/2)' };

describe('KLib Reader links and names', () => {
  it('points at KLib’s own source code', () => {
    expect(KLIB_SOURCE_URL).toBe('https://github.com/CodeUsBravo/klib-reader');
  });

  it('builds klibreader:// links for books and highlights', () => {
    expect(KLIB_LINK_SCHEME).toBe('klibreader');
    expect(buildBookAppLink('abc123')).toBe('klibreader://book/abc123');
    expect(buildAnnotationAppUrl(link)).toBe(
      'klibreader://book/abc123/annotation/n1?cfi=epubcfi(%2F6%2F4!%2F4%2F2)',
    );
  });

  it('gives exports the app link while KLib has no web address', () => {
    expect(buildAnnotationWebUrl(link)).toBe(buildAnnotationAppUrl(link));
    expect(buildAnnotationUrl(link, 'web')).toMatch(/^klibreader:\/\//);
  });

  it('opens its own links and the readest:// ones widgets and Android Auto send', () => {
    expect(parseBookDeepLink('klibreader://book/abc123')).toEqual({ bookHash: 'abc123' });
    expect(parseBookDeepLink('readest://book/abc123')).toEqual({ bookHash: 'abc123' });
    expect(parseAnnotationDeepLink(buildAnnotationAppUrl(link))).toEqual(link);
    expect(parseBookDeepLink('other://book/abc123')).toBeNull();
  });

  it('names the Anki deck and note type after KLib', () => {
    expect(ANKI_DECK).toBe('KLib Reader Vocabulary');
    expect(ANKI_NOTE_TYPE).toBe('KLib Reader Vocabulary');
    expect(toAnkiText([])).toContain('#deck:KLib Reader Vocabulary');
  });

  it('hides OneDrive until KLib has a Microsoft app of its own', () => {
    expect(getMicrosoftClientId()).toBeUndefined();
  });

  it('registers klibreader:// and no Readest web or OneDrive links', () => {
    const conf = JSON.parse(readFileSync(join(appDir, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    const mobile = conf.plugins['deep-link'].mobile as { scheme: string[]; host?: string }[];
    const schemes = mobile.flatMap((entry) => entry.scheme);
    expect(schemes).toContain('klibreader');
    expect(schemes).not.toContain('readest-onedrive');
    expect(mobile.some((entry) => entry.host === 'web.readest.com')).toBe(false);
    expect(conf.plugins['deep-link'].desktop.schemes).toContain('klibreader');
    expect(conf.plugins['deep-link'].desktop.schemes).not.toContain('readest');

    const manifest = readFileSync(
      join(appDir, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('<data android:scheme="klibreader" />');
    expect(manifest).not.toContain('web.readest.com');
    expect(manifest).not.toContain('readest-onedrive');
  });
});
