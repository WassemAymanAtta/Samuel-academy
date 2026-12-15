import assert from 'node:assert/strict';
import test from 'node:test';
import { ageDays, classifyFileAssets, type FileAssetReferenceRow } from '../src/lib/blobReconcile';

const base: FileAssetReferenceRow = {
  id: 'f1',
  storedName: 'files/f1.pdf',
  storageProvider: 'vercel_blob',
  sizeBytes: 10,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  uploadedById: 'u1',
};

test('content references are detected across every relation', () => {
  const rows: FileAssetReferenceRow[] = [
    { ...base, id: 'unit', units: [{ id: 'u' }] },
    { ...base, id: 'course', courses: [{ id: 'c' }] },
    { ...base, id: 'pdf', pdfLessons: [{ id: 'l' }] },
    { ...base, id: 'media', mediaLessons: [{ id: 'l' }] },
  ];
  const result = classifyFileAssets(rows);
  assert.equal(result.referenced.length, 4);
  assert.equal(result.detachedOwned.length, 0);
  assert.equal(result.detachedUnowned.length, 0);
});

test('detached assets keep ownership separate from content references', () => {
  const rows: FileAssetReferenceRow[] = [
    { ...base, id: 'owned', uploadedById: 'u1' },
    { ...base, id: 'unowned', uploadedById: null },
  ];
  const result = classifyFileAssets(rows);
  assert.deepEqual(result.detachedOwned.map((row) => row.id), ['owned']);
  assert.deepEqual(result.detachedUnowned.map((row) => row.id), ['unowned']);
  assert.equal(result.referenced.length, 0);
});

test('age is reported in whole days and invalid dates are NaN', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  assert.equal(ageDays('2026-12-07T12:00:00Z', now), 2);
  assert.equal(ageDays('2026-12-09T11:00:00Z', now), 0);
  assert.ok(Number.isNaN(ageDays('not-a-date', now)));
});
