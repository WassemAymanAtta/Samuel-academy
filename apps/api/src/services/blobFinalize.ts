import { conflict } from '../lib/errors';
import { isUniqueConstraintError } from '../lib/prismaErrors';

/**
 * Idempotent finalization of a direct-to-Blob upload.
 *
 * A retried finalization returns the existing asset, but only when it matches
 * the expected object, owner and declared MIME type. When two finalizations
 * race, the unique constraint on storedName makes the loser fall back to the
 * same ownership check instead of an unhandled 500.
 */

export type FinalizableAsset = {
  id: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string | null;
  createdAt: Date;
  storageProvider: string;
};

export type BlobFinalizeDeps = {
  findByStoredName(storedName: string): Promise<FinalizableAsset | null>;
  create(data: {
    originalName: string;
    storedName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedById: string;
  }): Promise<FinalizableAsset>;
};

export type BlobFinalizeParams = {
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  userId: string;
};

export async function finalizeBlobUpload(
  deps: BlobFinalizeDeps,
  params: BlobFinalizeParams,
): Promise<{ asset: FinalizableAsset; created: boolean }> {
  const matches = (asset: FinalizableAsset) =>
    asset.storedName === params.storedName &&
    asset.uploadedById === params.userId &&
    asset.mimeType === params.mimeType;

  const existing = await deps.findByStoredName(params.storedName);
  if (existing) {
    if (!matches(existing)) throw conflict('Upload conflict: this object is already registered to a different file');
    return { asset: existing, created: false };
  }

  try {
    const asset = await deps.create({
      originalName: params.originalName,
      storedName: params.storedName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      uploadedById: params.userId,
    });
    return { asset, created: true };
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const raced = await deps.findByStoredName(params.storedName);
    if (raced && matches(raced)) return { asset: raced, created: false };
    throw conflict('Upload conflict: this object is already registered to a different file');
  }
}
