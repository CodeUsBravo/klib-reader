/**
 * Fonts KLib Reader ships inside the app, so they work offline and need no
 * font service. The files live in public/fonts/<name>/ with their licence.
 *
 * OpenDyslexic (SIL Open Font License 1.1, public/fonts/opendyslexic/OFL.txt):
 * a typeface with heavier letter bottoms, which some readers with dyslexia find
 * easier to read. Offered in Settings > Font for the serif and sans-serif faces.
 */

/** Font family names KLib adds to the font menus. */
export const KLIB_BUNDLED_FONTS = ['OpenDyslexic'];

const OPEN_DYSLEXIC_FACES = [
  { weight: 400, style: 'normal' },
  { weight: 400, style: 'italic' },
  { weight: 700, style: 'normal' },
  { weight: 700, style: 'italic' },
];

/**
 * The @font-face rules for KLib's bundled fonts. `base` is the app's own
 * origin: a book page is a blob: document, where a path such as /fonts/...
 * has nothing to resolve against.
 */
export const getKLibFontFaces = (base: string): string =>
  OPEN_DYSLEXIC_FACES.map(
    ({ weight, style }) => `
  @font-face {
    font-family: "OpenDyslexic";
    font-style: ${style};
    font-weight: ${weight};
    font-display: swap;
    src: url("${base}/fonts/opendyslexic/opendyslexic-latin-${weight}-${style}.woff2") format("woff2");
  }`,
  ).join('');

/** The app's own origin, for {@link getKLibFontFaces}. */
export const appOrigin = (): string =>
  typeof window === 'undefined' ? '' : window.location.origin;

/**
 * Mount KLib's bundled fonts in a document: the app window or a book page.
 * Called from mountAdditionalFonts (styles/fonts.ts). Its own <style>, marked
 * data-klib-fonts, so it is mounted once and never mixed with Readest's fonts.
 */
export const mountKLibFonts = (document: Document): void => {
  if (!document.head || document.head.querySelector('style[data-klib-fonts]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-klib-fonts', '');
  style.textContent = getKLibFontFaces(appOrigin());
  document.head.appendChild(style);
};
