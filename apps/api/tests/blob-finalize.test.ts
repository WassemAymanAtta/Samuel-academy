import assert from 'node:assert/strict';
import test from 'node:test';
import { isUniqueConstraintError } from '../src/lib/prismaErrors';
import { finalizeBlobUpload, type FinalizableAsset } from '../src/services/blobFinalize';

const asset: FinalizableAsset = {
  id: 'f1',
  originalName: 'lecture.pdf',
  storedName: 'files/x.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  uploadedById: 'admin-1',
  createdAt: new Date(),
  storageProvider: 'vercel_blob',
};

const params = {
  storedName: 'files/x.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  originalName: 'lecture.pdf',
  userId: 'admin-1',
};

test('unique constraint errors are recognized by code only', () => {
  assert.equal(isUniqueConstraintError({ code: 'P2002' }), true);
  assert.equal(isUniqueConstraintError({ code: 'P2025' }), false);
  assert.equal(isUniqueConstraintError(new Error('P2002')), false);
  assert.equal(isUniqueConstraintError(null), false);
});

test('retry of the same upload returns the existing asset', async () => {
  const result = await finalizeBlobUpload(
    { findByStoredName: async () => asset, create: async () => assert.fail('must not create') },
    params,
  );
  assert.equal(result.created, false);
  assert.equal(result.asset.id, 'f1');
});

test('an existing asset from another owner is never returned', async () => {
  await assert.rejects(
    finalizeBlobUpload(
      { findByStoredName: async () => ({ ...asset, uploadedById: 'someone-else' }), create: async () => assert.fail('must not create') },
      params,
    ),
    /already registered/,
  );
});

test('an existing asset with a different MIME type is never returned', async () => {
  await assert.rejects(
    finalizeBlobUpload(
      { findByStoredName: async () => ({ ...asset, mimeType: 'video/mp4' }), create: async () => assert.fail('must not create') },
      params,
    ),
    /already registered/,
  );
});

test('first finalization creates the asset', async () => {
  const result = await finalizeBlobUpload(
    { findByStoredName: async () => null, create: async (data) => ({ ...asset, ...data }) },
    params,
  );
  assert.equal(result.created, true);
  assert.equal(result.asset.storedName, 'files/x.pdf');
});

test('concurrent finalization: P2002 falls back to the matching existing row', async () => {
  let lookups = 0;
  const result = await finalizeBlobUpload(
    {
      findByStoredName: async () => {
        lookups += 1;
        return lookups === 1 ? null : asset; // second lookup sees the winner
      },
      create: async () => {
        throw { code: 'P2002' };
      },
    },
    params,
  );
  assert.equal(result.created, false);
  assert.equal(result.asset.id, 'f1');
  assert.equal(lookups, 2);
});

test('concurrent finalization: a mismatched winner is a conflict, not a silent success', async () => {
  let lookups = 0;
  await assert.rejects(
    finalizeBlobUpload(
      {
        findByStoredName: async () => {
          lookups += 1;
          return lookups === 1 ? null : { ...asset, uploadedById: 'someone-else' };
        },
        create: async () => {
          throw { code: 'P2002' };
        },
      },
      params,
    ),
    /already registered/,
  );
});

test('non-unique errors are rethrown unchanged', async () => {
  const failure = new Error('connection lost');
  await assert.rejects(
    finalizeBlobUpload(
      {
        findByStoredName: async () => null,
        create: async () => {
          throw failure;
        },
      },
      params,
    ),
    /connection lost/,
  );
});
