/** KLib Reader tests: a small in-memory file system for the Folder Manager. */
import type { KLibFsEntry, KLibFsOps } from '@/services/klib/fileManager';

export type MemoryFs = KLibFsOps & {
  files: Map<string, string>;
  dirs: Set<string>;
  /** Paths whose rename fails, as between two drives. */
  crossDevice: Set<string>;
};

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

export const memoryFs = (paths: string[]): MemoryFs => {
  const files = new Map<string, string>();
  const dirs = new Set<string>(['/']);
  const addDirs = (path: string) => {
    for (let p = path; p && p !== '/'; p = parentOf(p)) dirs.add(p);
  };
  for (const path of paths) {
    if (path.endsWith('/')) addDirs(path.slice(0, -1));
    else {
      files.set(path, `content of ${path}`);
      addDirs(parentOf(path));
    }
  }
  const has = (path: string) => files.has(path) || dirs.has(path);
  const under = (path: string, p: string) => p === path || p.startsWith(`${path}/`);
  const crossDevice = new Set<string>();

  const fs: MemoryFs = {
    files,
    dirs,
    crossDevice,
    async list(dir) {
      if (!dirs.has(dir)) throw new Error(`No folder ${dir}`);
      const entries: KLibFsEntry[] = [];
      for (const d of dirs) {
        if (d !== dir && parentOf(d) === dir) {
          entries.push({ name: d.slice(dir.length + 1), path: d, isDir: true });
        }
      }
      for (const [f, content] of files) {
        if (parentOf(f) === dir) {
          entries.push({
            name: f.slice(dir.length + 1),
            path: f,
            isDir: false,
            size: content.length,
          });
        }
      }
      return entries;
    },
    async mkdir(path) {
      if (has(path)) throw new Error(`Exists ${path}`);
      if (!dirs.has(parentOf(path))) throw new Error(`No parent for ${path}`);
      dirs.add(path);
    },
    async rename(from, to) {
      if (crossDevice.has(from)) throw new Error('EXDEV: cross-device link');
      if (!has(from)) throw new Error(`No ${from}`);
      for (const d of [...dirs]) {
        if (under(from, d)) {
          dirs.delete(d);
          dirs.add(to + d.slice(from.length));
        }
      }
      for (const [f, c] of [...files]) {
        if (under(from, f)) {
          files.delete(f);
          files.set(to + f.slice(from.length), c);
        }
      }
    },
    async copyFile(from, to) {
      const content = files.get(from);
      if (content === undefined) throw new Error(`No file ${from}`);
      if (!dirs.has(parentOf(to))) throw new Error(`No parent for ${to}`);
      files.set(to, content);
    },
    async remove(path, recursive) {
      if (files.delete(path)) return;
      if (!dirs.has(path)) throw new Error(`No ${path}`);
      const inside = [...files.keys(), ...dirs].filter((p) => p !== path && under(path, p));
      if (inside.length && !recursive) throw new Error('Folder not empty');
      for (const p of inside) {
        files.delete(p);
        dirs.delete(p);
      }
      dirs.delete(path);
    },
    async exists(path) {
      return has(path);
    },
  };
  return fs;
};
