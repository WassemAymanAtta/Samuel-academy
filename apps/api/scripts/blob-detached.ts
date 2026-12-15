/**
 * Read-only reconciliation report for FileAsset rows that no Unit, Course or
 * Lesson references. Nothing is deleted: this script only prints a report.
 *
 * Ownership (uploadedById / uploadedFiles) is reported separately from
 * content references, so a detached asset that still belongs to a user is
 * distinguishable from an unowned leftover.
 *
 * Usage:
 *   npx tsx scripts/blob-detached.ts
 */
import { prisma } from '../src/lib/prisma';
import { ageDays, classifyFileAssets, type FileAssetReferenceRow } from '../src/lib/blobReconcile';

async function main() {
  const rows: FileAssetReferenceRow[] = await prisma.fileAsset.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      storedName: true,
      storageProvider: true,
      sizeBytes: true,
      createdAt: true,
      uploadedById: true,
      units: { select: { id: true } },
      courses: { select: { id: true } },
      pdfLessons: { select: { id: true } },
      mediaLessons: { select: { id: true } },
    },
  });

  const result = classifyFileAssets(rows);
  const now = new Date();
  const print = (label: string, list: FileAssetReferenceRow[]) => {
    console.log(`${label}: ${list.length}`);
    for (const row of list.slice(0, 200)) {
      console.log(
        `  ${row.id} provider=${row.storageProvider} key=${row.storedName} size=${row.sizeBytes}B ` +
          `age=${ageDays(row.createdAt, now)}d owner=${row.uploadedById ?? '-'}`,
      );
    }
  };

  console.log(`total FileAsset rows: ${rows.length}`);
  print('referenced by content', result.referenced);
  print('detached but still owned by a user', result.detachedOwned);
  print('detached and unowned', result.detachedUnowned);
  console.log('Read-only report. No records or Blob objects were deleted.');
}

main()
  .catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
