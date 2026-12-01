import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// KLib Reader runs under its own Android package. A Rust function that Kotlin
// calls through JNI is found by a name that spells out the Kotlin class's
// package, so a name left on Readest's package (com.bilingify.readest) makes
// the app crash the moment Kotlin calls it (build 1 crashed on launch this way).

const TAURI = join(__dirname, '../../../src-tauri');
const ACTIVITY = join(
  TAURI,
  'gen/android/app/src/main/java/io/github/codeusbravo/klibreader/MainActivity.kt',
);

const rustFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'target' ? [] : rustFiles(path);
    return name.endsWith('.rs') ? [path] : [];
  });

const jniExports = rustFiles(join(TAURI, 'src')).flatMap((file) =>
  Array.from(readFileSync(file, 'utf8').matchAll(/fn (Java_\w+)\s*\(/g), (m) => ({
    file,
    name: m[1]!,
  })),
);

describe('KLib Android JNI names', () => {
  const pkg = /^package ([\w.]+)/m.exec(readFileSync(ACTIVITY, 'utf8'))?.[1];

  it('MainActivity lives in the KLib package', () => {
    expect(pkg).toBe('io.github.codeusbravo.klibreader');
  });

  it('every native method MainActivity declares has a Rust function under that package', () => {
    const activity = readFileSync(ACTIVITY, 'utf8');
    const natives = Array.from(activity.matchAll(/external fun (\w+)\s*\(/g), (m) => m[1]!);
    expect(natives.length).toBeGreaterThan(0);
    const prefix = `Java_${pkg!.replace(/\./g, '_')}_MainActivity_`;
    const exported = new Set(jniExports.map((e) => e.name));
    for (const name of natives) expect(exported).toContain(`${prefix}${name}`);
  });

  it('no Rust JNI function is left on Readest’s package', () => {
    expect(jniExports.filter((e) => e.name.startsWith('Java_com_bilingify_readest_'))).toEqual([]);
  });
});
