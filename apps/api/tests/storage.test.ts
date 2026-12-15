import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test, { after, before } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/samuel_cp_test?schema=public';
process.env.JWT_SECRET = 'a-long-random-storage-test-secret-not-a-placeholder';
process.env.WEB_ORIGIN = 'http://localhost:5173';
process.env.DEMO_MODE = 'false';
process.env.ADMIN_EMAIL = 'owner@example.com';
process.env.ADMIN_PASSWORD = 'Str0ng-Test-Pass!';
process.env.PAYMENT_INSTAPAY = 'TEST-INSTAPAY-1234567890';
process.env.PAYMENT_EWALLET = 'TEST-EWALLET-1234567890';
process.env.SESSION_BINDING_ENABLED = 'true';
process.env.STORAGE_PROVIDER = 'local';

let storage: typeof import('../src/lib/storage');
let intents: typeof import('../src/lib/uploadIntent');
let uploadRoot: string;

before(async () => {
  uploadRoot = await mkdtemp(path.join(os.tmpdir(), 'sa-storage-'));
  process.env.UPLOAD_DIR = uploadRoot;
  storage = await import('../src/lib/storage');
  intents = await import('../src/lib/uploadIntent');
});

after(async () => {
  await rm(uploadRoot, { recursive: true, force: true });
});

function fakeBlobSdk() {
  const calls: Array<[string, unknown, unknown?]> = [];
  const sdk: storage.BlobSdk = {
    put: (async (pathname: string, body: unknown, options: unknown) => {
      calls.push(['put', pathname, options]);
      return {
        pathname,
        url: `https://fake.blob/${pathname}`,
        downloadUrl: '',
        contentType: 'application/pdf',
        contentDisposition: '',
        etag: 'etag',
      };
    }) as unknown as storage.BlobSdk['put'],
    head: (async (pathname: string) => {
      calls.push(['head', pathname]);
      return {
        size: 3,
        uploadedAt: new Date(),
        pathname,
        contentType: 'application/pdf',
        contentDisposition: '',
        url: '',
        downloadUrl: '',
        cacheControl: '',
        etag: 'etag',
      };
    }) as unknown as storage.BlobSdk['head'],
    get: (async (pathname: string, options: unknown) => {
      calls.push(['get', pathname, options]);
      return {
        statusCode: 200,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('abc'));
            controller.close();
          },
        }),
        headers: new Headers(),
        blob: {
          size: 3,
          contentType: 'application/pdf',
          url: '',
          downloadUrl: '',
          pathname,
          contentDisposition: '',
          cacheControl: '',
          uploadedAt: new Date(),
          etag: 'etag',
        },
      };
    }) as unknown as storage.BlobSdk['get'],
    del: (async (pathname: string | string[]) => {
      calls.push(['del', pathname]);
    }) as unknown as storage.BlobSdk['del'],
  };
  return { sdk, calls };
}

test('rejects traversal, absolute and empty pathnames', () => {
  assert.equal(storage.assertSafePathname('files/abc.pdf'), 'files/abc.pdf');
  for (const bad of ['../secret', '/etc/passwd', 'a/../../b', '', 'a//b', 'a\\..\\b']) {
    assert.throws(() => storage.assertSafePathname(bad), /Invalid storage pathname/, bad);
  }
});

test('local provider stores, reads, exists and deletes', async () => {
  const provider = new storage.LocalStorageProvider(uploadRoot);
  const bytes = Buffer.from('%PDF-1.4 test');
  await provider.put('files/local-1.pdf', bytes, { contentType: 'application/pdf' });

  const info = await provider.head('files/local-1.pdf');
  assert.equal(info?.size, bytes.length);
  assert.equal(await provider.exists('files/local-1.pdf'), true);

  const read = await provider.get('files/local-1.pdf');
  assert.ok(read);
  const chunks: Buffer[] = [];
  for await (const chunk of read.stream) chunks.push(chunk as Buffer);
  assert.deepEqual(Buffer.concat(chunks), bytes);

  await provider.delete('files/local-1.pdf');
  assert.equal(await provider.exists('files/local-1.pdf'), false);
  assert.equal(await provider.get('files/local-1.pdf'), null);
});

test('local provider refuses to overwrite by default', async () => {
  const provider = new storage.LocalStorageProvider(uploadRoot);
  await provider.put('files/local-2.pdf', Buffer.from('a'), { contentType: 'application/pdf' });
  await assert.rejects(provider.put('files/local-2.pdf', Buffer.from('b'), { contentType: 'application/pdf' }));
  await provider.put('files/local-2.pdf', Buffer.from('b'), { contentType: 'application/pdf', allowOverwrite: true });
  await provider.delete('files/local-2.pdf');
});

test('blob provider sends private access and the declared content type', async () => {
  const { sdk, calls } = fakeBlobSdk();
  const provider = new storage.VercelBlobStorageProvider(async () => sdk);
  await provider.put('files/blob-1.pdf', Buffer.from('%PDF-'), { contentType: 'application/pdf' });
  assert.deepEqual(calls[0][0], 'put');
  assert.equal((calls[0][2] as { access: string }).access, 'private');
  assert.equal((calls[0][2] as { contentType: string }).contentType, 'application/pdf');
});

test('blob provider reads metadata and streams content', async () => {
  const { sdk } = fakeBlobSdk();
  const provider = new storage.VercelBlobStorageProvider(async () => sdk);
  assert.deepEqual(await provider.head('files/blob-1.pdf'), {
    pathname: 'files/blob-1.pdf',
    size: 3,
    contentType: 'application/pdf',
  });
  const read = await provider.get('files/blob-1.pdf');
  assert.ok(read);
  assert.equal(read.size, 3);
  const chunks: Buffer[] = [];
  for await (const chunk of read.stream) chunks.push(chunk as Buffer);
  assert.equal(Buffer.concat(chunks).toString(), 'abc');
});

test('blob provider deletes by pathname', async () => {
  const { sdk, calls } = fakeBlobSdk();
  const provider = new storage.VercelBlobStorageProvider(async () => sdk);
  await provider.delete('files/blob-1.pdf');
  assert.deepEqual(calls.at(-1), ['del', 'files/blob-1.pdf']);
});

test('sliceReadable returns exactly the requested inclusive byte range', async () => {
  const source = Readable.from([Buffer.from('0123456789'), Buffer.from('abcdefghij')]);
  const sliced = storage.sliceReadable(source, 3, 12);
  const chunks: Buffer[] = [];
  for await (const chunk of sliced) chunks.push(chunk as Buffer);
  assert.equal(Buffer.concat(chunks).toString(), '3456789abc');
});

test('readFirstBytes stops at the requested length', async () => {
  const source = Readable.from([Buffer.from('0123456789abcdef')]);
  assert.equal((await storage.readFirstBytes(source, 5)).toString(), '01234');
});

test('upload intents round-trip and are bound to their payload', () => {
  const { intent } = intents.signUploadIntent({
    sub: 'admin-1',
    pathname: 'files/intent-1.pdf',
    mimeType: 'application/pdf',
    maxBytes: 1024,
  });
  const payload = intents.verifyUploadIntent(intent);
  assert.equal(payload?.sub, 'admin-1');
  assert.equal(payload?.pathname, 'files/intent-1.pdf');
  assert.equal(payload?.mimeType, 'application/pdf');
  assert.equal(payload?.maxBytes, 1024);
});

test('upload intents reject tampered tokens', () => {
  const { intent } = intents.signUploadIntent({
    sub: 'admin-1',
    pathname: 'files/intent-1.pdf',
    mimeType: 'application/pdf',
    maxBytes: 1024,
  });
  const [header, payload, signature] = intent.split('.');
  const tampered = `${header}.${payload}.${signature.slice(0, -2)}xx`;
  assert.equal(intents.verifyUploadIntent(tampered), null);
  assert.equal(intents.verifyUploadIntent('not-a-token'), null);
});
