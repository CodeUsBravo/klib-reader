import {
  FileSyncError,
  type FileEntry,
  type FileSyncProvider,
} from '@/services/sync/file/provider';

/** KLib Reader tests: the reader's cloud storage, shared by several devices. */
export class MemoryStorage implements FileSyncProvider {
  rootPath = '/';
  files = new Map<string, { data: string | ArrayBuffer; modified: number }>();
  /** Paths written or deleted, in order. */
  writes: string[] = [];
  reads: string[] = [];
  private clock = 0;

  async readText(path: string): Promise<string | null> {
    this.reads.push(path);
    const data = this.files.get(path)?.data;
    if (data === undefined) return null;
    return typeof data === 'string' ? data : new TextDecoder().decode(data);
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    this.reads.push(path);
    const data = this.files.get(path)?.data;
    if (data === undefined) return null;
    return typeof data === 'string' ? (new TextEncoder().encode(data).buffer as ArrayBuffer) : data;
  }

  async head(path: string) {
    const data = this.files.get(path)?.data;
    if (data === undefined) return null;
    return { size: typeof data === 'string' ? data.length : data.byteLength };
  }

  async list(path: string): Promise<FileEntry[]> {
    const prefix = `${path}/`;
    const entries = new Map<string, FileEntry>();
    for (const [key, { data, modified }] of this.files) {
      if (!key.startsWith(prefix)) continue;
      const [name = '', ...rest] = key.slice(prefix.length).split('/');
      entries.set(name, {
        name,
        path: `${prefix}${name}`,
        isDirectory: rest.length > 0,
        ...(rest.length
          ? {}
          : {
              size: typeof data === 'string' ? data.length : data.byteLength,
              lastModified: new Date(modified).toISOString(),
            }),
      });
    }
    if (!entries.size) throw new FileSyncError('No such folder', 'NOT_FOUND', 404);
    return [...entries.values()];
  }

  async writeText(path: string, body: string): Promise<void> {
    this.put(path, body);
  }

  async writeBinary(path: string, body: ArrayBuffer): Promise<void> {
    this.put(path, body);
  }

  async ensureDir(): Promise<void> {}

  async deleteDir(path: string): Promise<void> {
    this.writes.push(`delete ${path}`);
    for (const key of [...this.files.keys()]) {
      if (key.startsWith(`${path}/`)) this.files.delete(key);
    }
  }

  /** Everything stored as text, to look for what must never be there. */
  text(): string {
    return [...this.files]
      .map(([path, { data }]) => `${path}\n${typeof data === 'string' ? data : ''}`)
      .join('\n');
  }

  json<T = Record<string, unknown>>(name: string): T {
    return JSON.parse(this.files.get(`/Readest/${name}`)!.data as string) as T;
  }

  private put(path: string, data: string | ArrayBuffer) {
    this.writes.push(path);
    this.files.set(path, { data, modified: ++this.clock * 1000 });
  }
}
