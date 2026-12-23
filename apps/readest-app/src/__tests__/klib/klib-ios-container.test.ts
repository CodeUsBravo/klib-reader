import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  asKLibOwnPath,
  klibContainerId,
  moveKLibBooks,
  moveKLibPath,
  moveKLibSettings,
} from '@/services/klib/iosContainer';
import {
  folderDisplayName,
  folderPathLabel,
  setKLibOwnFolder,
} from '@/app/library/utils/klibFolders';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const documents = (id: string) => `/var/mobile/Containers/Data/Application/${id}/Documents`;
const [WEEK1, WEEK2, WEEK3, OTHER_APP] = ['AAAA-1', 'BBBB-2', 'CCCC-3', 'DDDD-9'];

const settingsWith = (values: Partial<SystemSettings>) => ({ ...values }) as SystemSettings;

describe('KLib Reader folder on iPhone', () => {
  it('follows its folder when iOS moves the app’s storage', () => {
    const settings = settingsWith({
      klibContainers: [WEEK1!],
      externalLibraryFolders: [documents(WEEK1!), documents(OTHER_APP!)],
      autoImportFolders: [documents(WEEK1!)],
      autoImportFlattenFolders: [documents(WEEK1!)],
      autoImportFolderFormats: { [documents(WEEK1!)]: ['epub', 'pdf'] },
      klibCopyFolder: `${documents(WEEK1!)}/Copies`,
      klibFolderPlaces: [`${documents(WEEK1!)}/Comics`],
    });

    expect(moveKLibSettings(settings, WEEK2!)).toBe(true);

    expect(settings.klibContainers).toEqual([WEEK1, WEEK2]);
    // Another app's folder has the same kind of address and is left alone.
    expect(settings.externalLibraryFolders).toEqual([documents(WEEK2!), documents(OTHER_APP!)]);
    expect(settings.autoImportFolders).toEqual([documents(WEEK2!)]);
    expect(settings.autoImportFlattenFolders).toEqual([documents(WEEK2!)]);
    expect(settings.autoImportFolderFormats).toEqual({ [documents(WEEK2!)]: ['epub', 'pdf'] });
    expect(settings.klibCopyFolder).toBe(`${documents(WEEK2!)}/Copies`);
    expect(settings.klibFolderPlaces).toEqual([`${documents(WEEK2!)}/Comics`]);
    expect(moveKLibSettings(settings, WEEK2!)).toBe(false);
  });

  it('only notes the address the first time', () => {
    const settings = settingsWith({});
    expect(moveKLibSettings(settings, WEEK1!)).toBe(true);
    expect(settings).toEqual({ klibContainers: [WEEK1] });
  });

  it('finds books saved under any earlier address, even when a week was skipped', () => {
    const books = [
      { hash: 'a', filePath: `${documents(WEEK1!)}/Sagas/Duna.epub` },
      {
        hash: 'b',
        filePath: `/private${documents(WEEK2!)}/Poemas.pdf`,
        altFilePaths: [`${documents(WEEK1!)}/Poemas (2).pdf`, `${documents(OTHER_APP!)}/P.pdf`],
      },
      { hash: 'c', filePath: `${documents(OTHER_APP!)}/Outro.epub` },
      { hash: 'd' },
      { hash: 'e', filePath: 'abs://server/item' },
    ] as Book[];

    moveKLibBooks(books, [WEEK1!, WEEK2!, WEEK3!]);

    expect(books.map((book) => book.filePath)).toEqual([
      `${documents(WEEK3!)}/Sagas/Duna.epub`,
      `/private${documents(WEEK3!)}/Poemas.pdf`,
      `${documents(OTHER_APP!)}/Outro.epub`,
      undefined,
      'abs://server/item',
    ]);
    expect(books[1]!.altFilePaths).toEqual([
      `${documents(WEEK3!)}/Poemas (2).pdf`,
      `${documents(OTHER_APP!)}/P.pdf`,
    ]);
  });

  it('reads the id only from an app’s own storage', () => {
    expect(klibContainerId(documents(WEEK1!))).toBe(WEEK1);
    expect(klibContainerId('/storage/emulated/0/Download')).toBeNull();
  });

  it('uses one address for its own folder, however Files writes it', () => {
    const own = documents(WEEK1!);
    expect(asKLibOwnPath(`/private${own}`, own)).toBe(own);
    expect(asKLibOwnPath(`/private${own}/Sagas`, own)).toBe(`${own}/Sagas`);
    const other = `/private${documents(OTHER_APP!)}`;
    expect(asKLibOwnPath(other, own)).toBe(other);
  });

  it('follows a folder saved outside the settings, and leaves the rest alone', () => {
    const known = [WEEK1!, WEEK2!];
    expect(moveKLibPath(`${documents(WEEK1!)}/Sagas`, known)).toBe(`${documents(WEEK2!)}/Sagas`);
    expect(moveKLibPath(documents(OTHER_APP!), known)).toBe(documents(OTHER_APP!));
    expect(moveKLibPath('/storage/emulated/0/Download')).toBe('/storage/emulated/0/Download');
    expect(moveKLibPath('', known)).toBe('');
  });

  it('calls that folder by the name Files shows', () => {
    setKLibOwnFolder(documents(WEEK1!));
    expect(folderDisplayName(documents(WEEK1!))).toBe('KLib Reader');
    expect(folderDisplayName(`${documents(WEEK1!)}/Sagas`)).toBe('Sagas');
    expect(folderPathLabel(documents(WEEK1!))).toBe('KLib Reader');
    expect(folderPathLabel(`${documents(WEEK1!)}/Sagas/Edda.epub`)).toBe(
      'KLib Reader/Sagas/Edda.epub',
    );
    expect(folderPathLabel(documents(OTHER_APP!))).toBe(documents(OTHER_APP!));
    setKLibOwnFolder(null);
    expect(folderDisplayName(documents(WEEK1!))).toBe('Documents');
    expect(folderPathLabel('C:\\Books\\Sagas')).toBe('C:\\Books\\Sagas');
  });
});

describe('KLib Reader for iPhone: what the app declares', () => {
  const src = (...path: string[]) =>
    readFileSync(join(__dirname, '..', '..', '..', 'src-tauri', ...path), 'utf8');
  const plist = src('Info-ios.plist');

  it('shows its folder in Files and on a PC, and opens KLib links', () => {
    expect(plist).toMatch(/<key>UIFileSharingEnabled<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
    expect(plist).toContain('<string>klibreader</string>');
  });

  it('names KLib Reader in every question iOS asks', () => {
    const questions = [...plist.matchAll(/<key>NS\w+UsageDescription<\/key>\s*<string>(.*?)</g)];
    expect(questions.length).toBeGreaterThan(2);
    for (const [, text] of questions) expect(text).toMatch(/^KLib Reader /);
  });

  it('asks a free Apple ID to sign nothing it can’t', () => {
    const project = src('gen', 'apple', 'klib-project.yml').replace(/^\s*#.*$/gm, '');
    expect(project).toContain('PRODUCT_BUNDLE_IDENTIFIER: io.github.codeusbravo.klibreader');
    expect(project).toContain('CODE_SIGN_ENTITLEMENTS: ""');
    expect(project).not.toMatch(/ShareExtension|ReadestWidget|Sentry/);
    expect(src('tauri.conf.json')).not.toContain('developmentTeam');
  });
});
