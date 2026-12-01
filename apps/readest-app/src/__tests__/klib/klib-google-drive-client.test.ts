// @vitest-environment node
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, test } from 'vitest';
import { KLIB_GOOGLE_CLIENT_ID } from '@/klib';
import { deriveReverseDnsRedirectScheme } from '@/services/sync/providers/gdrive/auth/reverseDnsRedirect';

/**
 * Google sends the Drive sign-in back to com.googleusercontent.apps.<id>, which
 * the apps only receive if they register that scheme. It must be the scheme of
 * KLib's own client (klib.ts), not Readest's, or sign-in never comes back.
 */
const FILES = [
  'src-tauri/tauri.conf.json',
  'src-tauri/gen/android/app/src/main/AndroidManifest.xml',
];

const googleSchemes = (file: string): string[] => {
  const text = readFileSync(resolve(process.cwd(), file), 'utf-8');
  return [...new Set(text.match(/com\.googleusercontent\.apps\.[\w-]+/g) ?? [])];
};

describe("KLib's Google Drive sign-in", () => {
  test('KLib has its own Google clients, not Readest’s', () => {
    expect(KLIB_GOOGLE_CLIENT_ID).not.toContain('209390247301');
  });

  test.skipIf(!KLIB_GOOGLE_CLIENT_ID).each(FILES)(
    '%s registers the redirect of KLib’s own client and no other',
    (file) => {
      expect(googleSchemes(file)).toEqual([deriveReverseDnsRedirectScheme(KLIB_GOOGLE_CLIENT_ID)]);
    },
  );
});
