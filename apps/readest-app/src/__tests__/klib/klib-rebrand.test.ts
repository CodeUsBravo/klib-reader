import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandPostProcessor } from '@/i18n/i18n';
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

  it('renames Readest in translations too, with an ending where a language adds one', () => {
    const { process } = brandPostProcessor;
    expect(process('Open Readest to show this')).toBe('Open KLib Reader to show this');
    expect(process('在Readest中打开')).toBe('在KLib Reader中打开');
    expect(process('Ugrás a Readesthez')).toBe('Ugrás a KLib Readerhez');
  });

  it('shows no Readest name from the native code', () => {
    const native = (...path: string[]) => readFileSync(join(appDir, 'src-tauri', ...path), 'utf8');
    const bridge = ['plugins', 'tauri-plugin-native-bridge'];
    const strings = native(...bridge, 'android', 'src', 'main', 'res', 'values', 'strings.xml');
    expect(strings).toContain('Open KLib Reader to show this bookshelf');
    expect(native('plugins', 'tauri-plugin-native-tts', 'src', 'now_playing.rs')).toContain(
      'display_name: "KLib Reader"',
    );
    expect(native('src', 'clip_url.rs')).not.toMatch(/"Sav(?:ing|ed) to (?:your )?Readest/);
    expect(native('src', 'discord_rpc.rs')).not.toContain('Read on Readest');
    // One ID for both apps made KLib hand its launch to a running Readest.
    expect(native('src', 'lib.rs')).toContain(
      'SINGLE_INSTANCE_DBUS_ID: &str = "io.github.codeusbravo.klibreader"',
    );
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
