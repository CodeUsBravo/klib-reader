// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KLIB_REPO_FILES_URL } from '@/klib';
import { WORDLENS_CDN_BASE } from '@/services/wordlens/glossPacks';
import { CJK_SERIF_FONTS } from '@/services/constants';
import { mountAdditionalFonts } from '@/styles/fonts';

// KLib Reader: what KLib downloads on demand comes from KLib's own repository
// or public CDNs, never from Readest's servers.
describe('KLib downloads without Readest servers', () => {
  it('reads Word Lens lists from its own repository, files that are committed there', () => {
    expect(KLIB_REPO_FILES_URL).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/CodeUsBravo\/klib-reader\/[0-9a-f]{40}$/,
    );
    expect(WORDLENS_CDN_BASE).toBe(`${KLIB_REPO_FILES_URL}/apps/readest-app/data/wordlens`);
    // The manifest and every pack it lists are in the repository, as the app checks them.
    const dir = resolve('data/wordlens');
    const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as {
      packs: { pair: string; file: string; sha256: string }[];
    };
    expect(manifest.packs.map((p) => p.pair)).toEqual(
      expect.arrayContaining(['en-en', 'en-pt', 'pt-en']),
    );
    for (const pack of manifest.packs) {
      const sha = createHash('sha256')
        .update(readFileSync(resolve(dir, pack.file)))
        .digest('hex');
      expect(sha, pack.file).toBe(pack.sha256);
    }
  });

  it('loads CJK fonts from public CDNs, under the names the font list uses', async () => {
    document.documentElement.lang = 'zh';
    await mountAdditionalFonts(document, true);
    const hrefs = Array.from(document.head.querySelectorAll('link[rel="stylesheet"]')).map(
      (link) => link.getAttribute('href') ?? '',
    );
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((href) => href.includes('readest.com'))).toEqual([]);
    expect(hrefs.filter((href) => href.includes('@chinese-fonts/'))).toHaveLength(3);
    expect(CJK_SERIF_FONTS).toEqual(
      expect.arrayContaining(['Source Han Serif CN VF', 'Huiwen-mincho', 'KingHwa_OldSong']),
    );
    expect(CJK_SERIF_FONTS.join()).not.toMatch(/GuanKiap|MinchoGBK|Source Han Serif CN,/);
  });
});
