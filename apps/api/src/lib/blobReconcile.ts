/**
 * Pure classification for the read-only FileAsset reconciliation report.
 * Content references are Unit, Course, Lesson (pdf/media); uploadedFiles is
 * ownership, not a content reference, so it is reported separately.
 */

export type FileAssetReferenceRow = {
  id: string;
  storedName: string;
  storageProvider: string;
  sizeBytes: number;
  createdAt: Date | string;
  uploadedById?: string | null;
  units?: Array<{ id: string }>;
  courses?: Array<{ id: string }>;
  pdfLessons?: Array<{ id: string }>;
  mediaLessons?: Array<{ id: string }>;
};

export type FileAssetClassification = {
  referenced: FileAssetReferenceRow[];
  detachedOwned: FileAssetReferenceRow[];
  detachedUnowned: FileAssetReferenceRow[];
};

export function classifyFileAssets(rows: FileAssetReferenceRow[]): FileAssetClassification {
  const result: FileAssetClassification = { referenced: [], detachedOwned: [], detachedUnowned: [] };
  for (const row of rows) {
    const referenced = Boolean(
      row.units?.length || row.courses?.length || row.pdfLessons?.length || row.mediaLessons?.length,
    );
    if (referenced) result.referenced.push(row);
    else if (row.uploadedById) result.detachedOwned.push(row);
    else result.detachedUnowned.push(row);
  }
  return result;
}

export function ageDays(createdAt: Date | string, now: Date): number {
  const time = (createdAt instanceof Date ? createdAt : new Date(createdAt)).getTime();
  if (!Number.isFinite(time)) return Number.NaN;
  return Math.floor((now.getTime() - time) / 86_400_000);
}
