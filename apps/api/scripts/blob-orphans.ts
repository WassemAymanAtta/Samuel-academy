/**
 * Report Blob objects under files/ that no FileAsset row references.
 *
 * Safety:
 * - Dry run by default; pass --delete to remove the unreferenced objects.
 * - Objects younger than --older-than-hours (default 24) are NEVER deleted, so
 *   uploads that have not been finalized by /blob/complete are protected
 *   (upload intents are stateless JWTs and cannot be queried).
 * - Objects with a missing or invalid uploadedAt are skipped.
 * - Objects referenced by any FileAsset are never candidates.
 * - Deletions run one object at a time; failures are reported and left for the
 *   next run (retry-safe).
 *
 * Usage:
 *   npx tsx scripts/blob-orphans.ts
 *   npx tsx scripts/blob-orphans.ts --older-than-hours=48
 *   npx tsx scripts/blob-orphans.ts --delete
 */
import { prisma } from '../src/lib/prisma';
import { config } from '../src/lib/config';
import {
  DEFAULT_ORPHAN_MAX_AGE_HOURS,
  deleteBlobCandidates,
  planBlobCleanup,
  type ListedBlob,
} from '../src/lib/blobCleanup';

const deleteOrphans = process.argv.includes('--delete');
const hoursArg = process.argv.find((arg) => arg.startsWith('--older-than-hours='));
const maxAgeHours = hoursArg ? Number(hoursArg.split('=')[1]) : DEFAULT_ORPHAN_MAX_AGE_HOURS;

async function main() {
  if (!Number.isFinite(maxAgeHours) || maxAgeHours < 0) {
    throw new Error('--older-than-hours must be a non-negative number');
  }
  if (config.storageProvider !== 'vercel_blob') {
    throw new Error('Set STORAGE_PROVIDER=vercel_blob (and Blob credentials) before scanning.');
  }
  const { list, del } = await import('@vercel/blob');
  const known = new Set((await prisma.fileAsset.findMany({ select: { storedName: true } })).map((row) => row.storedName));

  const blobs: ListedBlob[] = [];
  let cursor: string | undefined;
  let hasMore = true;
  while (hasMore) {
    const page = await list({ prefix: 'files/', cursor, limit: 1000 });
    for (const blob of page.blobs) blobs.push({ pathname: blob.pathname, uploadedAt: blob.uploadedAt });
    cursor = page.cursor;
    hasMore = page.hasMore;
  }

  const plan = planBlobCleanup({ blobs, knownKeys: known, now: new Date(), maxAgeHours });
  console.log(`scanned: ${blobs.length}, referenced rows: ${known.size}, older-than: ${maxAgeHours}h`);

  console.log(`deletion candidates: ${plan.candidates.length}`);
  for (const blob of plan.candidates.slice(0, 100)) {
    console.log(`  CANDIDATE ${blob.pathname} (uploaded ${new Date(blob.uploadedAt as Date).toISOString()})`);
  }
  console.log(`skipped recent (< ${maxAgeHours}h): ${plan.recent.length}`);
  for (const blob of plan.recent.slice(0, 100)) console.log(`  RECENT ${blob.pathname}`);
  console.log(`skipped missing/invalid timestamp: ${plan.missingTimestamp.length}`);
  for (const blob of plan.missingTimestamp.slice(0, 100)) console.log(`  NO-TIMESTAMP ${blob.pathname}`);

  if (!plan.candidates.length) {
    console.log('Nothing to delete.');
    return;
  }
  if (!deleteOrphans) {
    console.log('Dry run only. Re-run with --delete to remove the deletion candidates.');
    return;
  }

  const result = await deleteBlobCandidates(plan.candidates, del);
  console.log(`deleted: ${result.deleted.length}`);
  for (const failure of result.failed) console.error(`FAILED ${failure.pathname}: ${failure.error}`);
  if (result.failed.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
