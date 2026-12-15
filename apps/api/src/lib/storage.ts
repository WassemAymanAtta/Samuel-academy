import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { config } from './config';

export type StorageProviderName = 'local' | 'vercel_blob';

export type PutOptions = {
  contentType: string;
  allowOverwrite?: boolean;
};

export type ObjectInfo = {
  pathname: string;
  size: number;
  contentType: string | null;
};

export type ReadResult = {
  stream: Readable;
  size: number;
  contentType: string | null;
};

/**
 * Minimal storage contract used by uploads and private file delivery.
 * FileAsset keeps authorization in the database; this layer only moves bytes.
 */
export interface StorageProvider {
  readonly name: StorageProviderName;
  put(pathname: string, data: Buffer | Readable, options: PutOptions): Promise<ObjectInfo>;
  head(pathname: string): Promise<ObjectInfo | null>;
  get(pathname: string): Promise<ReadResult | null>;
  exists(pathname: string): Promise<boolean>;
  delete(pathname: string): Promise<void>;
}

/** Reject absolute paths, traversal and NUL bytes before touching any backend. */
export function assertSafePathname(pathname: string): string {
  const normalized = pathname.replace(/\\/g, '/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('\0') ||
    normalized.split('/').some((part) => part === '..' || part === '')
  ) {
    throw new Error('Invalid storage pathname');
  }
  return normalized;
}

export class LocalStorageProvider implements StorageProvider {
  readonly name = 'local' as const;

  constructor(private readonly root: string) {}

  private fullPath(pathname: string): string {
    const safe = assertSafePathname(pathname);
    const full = path.resolve(this.root, safe);
    if (!full.startsWith(`${this.root}${path.sep}`)) throw new Error('Invalid storage pathname');
    return full;
  }

  async put(pathname: string, data: Buffer | Readable, options: PutOptions): Promise<ObjectInfo> {
    const full = this.fullPath(pathname);
    await fs.mkdir(path.dirname(full), { recursive: true });
    if (Buffer.isBuffer(data)) {
      await fs.writeFile(full, data, { flag: options.allowOverwrite ? 'w' : 'wx' });
      return { pathname, size: data.length, contentType: options.contentType };
    }
    await pipeline(data, createWriteStream(full, { flags: options.allowOverwrite ? 'w' : 'wx' }));
    const stat = await fs.stat(full);
    return { pathname, size: stat.size, contentType: options.contentType };
  }

  async head(pathname: string): Promise<ObjectInfo | null> {
    try {
      const stat = await fs.stat(this.fullPath(pathname));
      return { pathname, size: stat.size, contentType: null };
    } catch {
      return null;
    }
  }

  async get(pathname: string): Promise<ReadResult | null> {
    const info = await this.head(pathname);
    if (!info) return null;
    return { stream: createReadStream(this.fullPath(pathname)), size: info.size, contentType: null };
  }

  async exists(pathname: string): Promise<boolean> {
    return (await this.head(pathname)) !== null;
  }

  async delete(pathname: string): Promise<void> {
    await fs.unlink(this.fullPath(pathname));
  }
}

/** The subset of the @vercel/blob SDK this provider needs; injectable for tests. */
export type BlobSdk = {
  put: typeof import('@vercel/blob').put;
  head: typeof import('@vercel/blob').head;
  get: typeof import('@vercel/blob').get;
  del: typeof import('@vercel/blob').del;
};

async function loadBlobSdk(): Promise<BlobSdk> {
  return (await import('@vercel/blob')) as unknown as BlobSdk;
}

export class VercelBlobStorageProvider implements StorageProvider {
  readonly name = 'vercel_blob' as const;

  constructor(private readonly loadSdk: () => Promise<BlobSdk> = loadBlobSdk) {}

  async put(pathname: string, data: Buffer | Readable, options: PutOptions): Promise<ObjectInfo> {
    const sdk = await this.loadSdk();
    const body = Buffer.isBuffer(data) ? data : (Readable.toWeb(data) as unknown as ReadableStream);
    const result = await sdk.put(pathname, body as never, {
      access: 'private',
      contentType: options.contentType,
      addRandomSuffix: false,
      allowOverwrite: options.allowOverwrite ?? false,
    });
    const size = Buffer.isBuffer(data) ? data.length : ((await this.head(pathname))?.size ?? 0);
    return { pathname: result.pathname, size, contentType: result.contentType ?? options.contentType };
  }

  async head(pathname: string): Promise<ObjectInfo | null> {
    const sdk = await this.loadSdk();
    try {
      const result = await sdk.head(pathname);
      return { pathname, size: result.size, contentType: result.contentType ?? null };
    } catch {
      return null;
    }
  }

  async get(pathname: string): Promise<ReadResult | null> {
    const sdk = await this.loadSdk();
    const result = await sdk.get(pathname, { access: 'private' });
    if (!result || result.statusCode !== 200) return null;
    return {
      stream: Readable.fromWeb(result.stream as unknown as import('node:stream/web').ReadableStream),
      size: result.blob.size,
      contentType: result.blob.contentType,
    };
  }

  async exists(pathname: string): Promise<boolean> {
    return (await this.head(pathname)) !== null;
  }

  async delete(pathname: string): Promise<void> {
    const sdk = await this.loadSdk();
    await sdk.del(pathname);
  }
}

let provider: StorageProvider | null = null;

export function getStorage(): StorageProvider {
  if (!provider) {
    provider =
      config.storageProvider === 'vercel_blob'
        ? new VercelBlobStorageProvider()
        : new LocalStorageProvider(config.uploadDir);
  }
  return provider;
}

/** Test hook: replace the process-wide provider (pass null to reset). */
export function setStorageForTests(next: StorageProvider | null): void {
  provider = next;
}

/**
 * Range support for providers whose SDK does not expose native ranges.
 * `end` is inclusive; the stream is consumed lazily and never fully buffered.
 */
export function sliceReadable(source: NodeJS.ReadableStream, start: number, end: number): Readable {
  const iterator = (source as AsyncIterable<Buffer | string>)[Symbol.asyncIterator]();
  let position = 0;
  return new Readable({
    async read() {
      try {
        for (;;) {
          const { value, done } = await iterator.next();
          if (done) {
            this.push(null);
            return;
          }
          const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value as string);
          const chunkStart = position;
          const chunkEnd = position + chunk.length - 1;
          position += chunk.length;
          if (chunkEnd < start) continue;
          if (chunkStart > end) {
            this.push(null);
            return;
          }
          const from = Math.max(0, start - chunkStart);
          const to = Math.min(chunk.length, end - chunkStart + 1);
          this.push(chunk.subarray(from, to));
          if (chunkEnd >= end) {
            this.push(null);
            return;
          }
        }
      } catch (error) {
        this.destroy(error as Error);
      }
    },
  });
}

/** Read at most `count` bytes from a stream, then destroy it. */
export async function readFirstBytes(stream: Readable, count: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    chunks.push(buf);
    total += buf.length;
    if (total >= count) break;
  }
  stream.destroy();
  return Buffer.concat(chunks).subarray(0, count);
}
