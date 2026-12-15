/**
 * Pure planning helpers for Blob orphan maintenance (no SDK, no database).
 *
 * Safety model:
 * - Objects referenced by any FileAsset are never candidates.
 * - Objects younger than the age threshold are never candidates, which
 *   protects uploads that have not been finalized by /blob/complete yet
 *   (upload intents are stateless JWTs and cannot be queried).
 * - Objects with a missing or invalid creation timestamp are skipped.
 */

export type ListedBlob = {
  pathname: string;
  uploadedAt?: Date | string | null;
};

export type BlobCleanupPlan = {
  candidates: ListedBlob[];
  recent: ListedBlob[];
  missingTimestamp: ListedBlob[];
};

export const DEFAULT_ORPHAN_MAX_AGE_HOURS = 24;

export function planBlobCleanup(options: {
  blobs: ListedBlob[];
  knownKeys: Iterable<string>;
  now: Date;
  maxAgeHours?: number;
}): BlobCleanupPlan {
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_ORPHAN_MAX_AGE_HOURS;
  if (!Number.isFinite(maxAgeHours) || maxAgeHours < 0) throw new Error('maxAgeHours must be a non-negative number');
  const known = new Set(options.knownKeys);
  const cutoff = options.now.getTime() - maxAgeHours * 3_600_000;
  const plan: BlobCleanupPlan = { candidates: [], recent: [], missingTimestamp: [] };

  for (const blob of options.blobs) {
    if (known.has(blob.pathname)) continue;
    const uploadedAt = blob.uploadedAt instanceof Date ? blob.uploadedAt : blob.uploadedAt ? new Date(blob.uploadedAt) : null;
    const time = uploadedAt?.getTime() ?? Number.NaN;
    if (!uploadedAt || !Number.isFinite(time)) {
      plan.missingTimestamp.push(blob);
      continue;
    }
    if (time > cutoff) plan.recent.push(blob);
    else plan.candidates.push(blob);
  }
  return plan;
}

export type BlobDeleter = (pathnames: string[]) => Promise<void>;

/**
 * Deletes candidates one by one so a single failure does not abort the rest.
 * Retry-safe: a failed object is reported and left in place for the next run.
 */
export async function deleteBlobCandidates(
  candidates: ListedBlob[],
  del: BlobDeleter,
): Promise<{ deleted: string[]; failed: Array<{ pathname: string; error: string }> }> {
  const deleted: string[] = [];
  const failed: Array<{ pathname: string; error: string }> = [];
  for (const blob of candidates) {
    try {
      await del([blob.pathname]);
      deleted.push(blob.pathname);
    } catch (error) {
      failed.push({ pathname: blob.pathname, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { deleted, failed };
}
