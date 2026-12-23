// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { KLIB_WEB_URL } from '@/klib';
import { parseShareDeepLink } from '@/utils/share';

// KLib Reader has no web version yet (KLIB_WEB_URL is empty). A web link shared
// to the app from a browser must reach the article clipper, so telling it apart
// from a share link must not throw.
describe('share links with no KLib web version', () => {
  it('has no web version configured', () => {
    expect(KLIB_WEB_URL).toBe('');
  });

  it('reads an ordinary article link as no share link, without throwing', () => {
    expect(parseShareDeepLink('https://example.com/2026/12/an-article')).toBeNull();
    expect(parseShareDeepLink('http://example.com/s/aBcDeFgHiJkLmNoPqRsTuV')).toBeNull();
  });

  it.each(['klibreader', 'readest'])('reads %s:// share links', (scheme) => {
    expect(parseShareDeepLink(`${scheme}://share/aBcDeFgHiJkLmNoPqRsTuV`)).toEqual({
      token: 'aBcDeFgHiJkLmNoPqRsTuV',
    });
  });
});
