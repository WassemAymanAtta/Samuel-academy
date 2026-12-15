import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteBlobCandidates, planBlobCleanup } from '../src/lib/blobCleanup';

const now = new Date('2026-12-09T12:00:00Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

test('old unreferenced objects are candidates', () => {
  const plan = planBlobCleanup({
    blobs: [{ pathname: 'files/old.pdf', uploadedAt: hoursAgo(25) }],
    knownKeys: [],
    now,
  });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.recent.length, 0);
});

test('recent objects are protected from deletion', () => {
  const plan = planBlobCleanup({
    blobs: [{ pathname: 'files/in-flight.pdf', uploadedAt: hoursAgo(1) }],
    knownKeys: [],
    now,
  });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.recent.length, 1);
});

test('the age threshold is configurable and boundary is exclusive of recent', () => {
  const blobs = [{ pathname: 'files/a.pdf', uploadedAt: hoursAgo(48) }];
  assert.equal(planBlobCleanup({ blobs, knownKeys: [], now, maxAgeHours: 72 }).recent.length, 1);
  assert.equal(planBlobCleanup({ blobs, knownKeys: [], now, maxAgeHours: 24 }).candidates.length, 1);
});

test('objects referenced by a FileAsset are never candidates, whatever their age', () => {
  const plan = planBlobCleanup({
    blobs: [
      { pathname: 'files/referenced.pdf', uploadedAt: hoursAgo(1000) },
      { pathname: 'files/referenced-2.pdf', uploadedAt: hoursAgo(1) },
    ],
    knownKeys: ['files/referenced.pdf', 'files/referenced-2.pdf'],
    now,
  });
  assert.deepEqual(plan.candidates, []);
  assert.deepEqual(plan.recent, []);
  assert.deepEqual(plan.missingTimestamp, []);
});

test('missing or invalid timestamps are skipped', () => {
  const plan = planBlobCleanup({
    blobs: [
      { pathname: 'files/no-date.pdf' },
      { pathname: 'files/null-date.pdf', uploadedAt: null },
      { pathname: 'files/bad-date.pdf', uploadedAt: 'not-a-date' },
    ],
    knownKeys: [],
    now,
  });
  assert.equal(plan.missingTimestamp.length, 3);
  assert.equal(plan.candidates.length, 0);
});

test('deletion runs per object and reports failures without aborting', async () => {
  const calls: string[][] = [];
  const result = await deleteBlobCandidates(
    [{ pathname: 'files/ok-1.pdf' }, { pathname: 'files/fails.pdf' }, { pathname: 'files/ok-2.pdf' }],
    async (pathnames) => {
      calls.push(pathnames);
      if (pathnames[0] === 'files/fails.pdf') throw new Error('network down');
    },
  );
  assert.deepEqual(result.deleted, ['files/ok-1.pdf', 'files/ok-2.pdf']);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].pathname, 'files/fails.pdf');
  assert.match(result.failed[0].error, /network down/);
  assert.equal(calls.length, 3);
});
