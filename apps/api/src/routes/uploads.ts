import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { asyncHandler, badRequest } from '../lib/errors';
import { requireAdmin, requireAuth } from '../lib/auth';
import { prisma } from '../lib/prisma';
import { config } from '../lib/config';
import { getStorage, readFirstBytes } from '../lib/storage';
import { signUploadIntent, verifyUploadIntent } from '../lib/uploadIntent';
import { directUploadBlockReason } from '../lib/blobAccess';
import { finalizeBlobUpload } from '../services/blobFinalize';

export const uploadRouter = Router();
uploadRouter.use(requireAuth);
uploadRouter.use(requireAdmin);

function publicFile(file: { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt: Date }) {
  return {
    id: file.id,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    createdAt: file.createdAt,
  };
}

function safeFileName(raw: string, fallback: string) {
  const base = raw.split(/[\\/]/).pop() ?? fallback;
  const cleaned = base.replace(/[^\p{L}\p{N}._ -]/gu, '_').trim();
  return (cleaned || fallback).slice(0, 120);
}

function fileNameFrom(req: { header: (name: string) => string | undefined }, fallback: string) {
  try {
    return decodeURIComponent(req.header('x-file-name') ?? fallback);
  } catch {
    throw badRequest('اسم الملف غير صالح');
  }
}

async function store(bytes: Buffer, originalName: string, mimeType: string, extension: string, uploadedById: string) {
  const storage = getStorage();
  const storedName = `files/${randomUUID()}${extension}`;
  await storage.put(storedName, bytes, { contentType: mimeType });

  try {
    const file = await prisma.fileAsset.create({
      data: {
        originalName,
        storedName,
        mimeType,
        sizeBytes: bytes.length,
        uploadedById,
        storageProvider: storage.name,
      },
    });
    return publicFile(file);
  } catch (error) {
    await storage.delete(storedName).catch(() => undefined);
    throw error;
  }
}

uploadRouter.post(
  '/pdf',
  asyncHandler(async (req, res) => {
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw badRequest('اختر ملف PDF من جهازك أولاً');
    }
    if (bytes.length > config.maxUploadBytes) {
      throw badRequest(`حجم الملف يتجاوز الحد المسموح (${Math.round(config.maxUploadBytes / 1024 / 1024)} ميجابايت)`);
    }

    const contentType = (req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/pdf' && contentType !== 'application/octet-stream') {
      throw badRequest('يُسمح برفع ملفات PDF فقط');
    }
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw badRequest('الملف المختار ليس ملف PDF صالحاً');
    }

    const file = await store(
      bytes,
      safeFileName(fileNameFrom(req, 'document.pdf'), 'document.pdf'),
      'application/pdf',
      '.pdf',
      req.user!.id,
    );
    res.status(201).json({ file });
  }),
);

/** Detect MP4 (ISO BMFF `ftyp`) or MP3 (ID3 tag / MPEG frame sync) from magic bytes. */
export function detectMedia(bytes: Buffer): { mimeType: string; extension: string } {
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('latin1') === 'ftyp') {
    return { mimeType: 'video/mp4', extension: '.mp4' };
  }
  if (bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { mimeType: 'audio/mpeg', extension: '.mp3' };
  }
  throw badRequest('الملف يجب أن يكون فيديو MP4 أو صوت MP3 صالحاً');
}

uploadRouter.post(
  '/media',
  asyncHandler(async (req, res) => {
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw badRequest('اختر ملف فيديو أو صوت من جهازك أولاً');
    }
    if (bytes.length > config.maxMediaBytes) {
      throw badRequest(`حجم الملف يتجاوز الحد المسموح (${Math.round(config.maxMediaBytes / 1024 / 1024)} ميجابايت)`);
    }

    const contentType = (req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!['video/mp4', 'audio/mpeg', 'audio/mp3', 'application/octet-stream'].includes(contentType)) {
      throw badRequest('يُسمح برفع ملفات MP4 أو MP3 فقط');
    }

    const { mimeType, extension } = detectMedia(bytes);
    const file = await store(
      bytes,
      safeFileName(fileNameFrom(req, `lesson${extension}`), `lesson${extension}`),
      mimeType,
      extension,
      req.user!.id,
    );
    res.status(201).json({ file });
  }),
);

// ---------------------------------------------------------------------------
// Direct-to-Blob uploads (files above the Vercel request-body limit).
// Currently fail-closed: private access cannot be enforced (see lib/blobAccess.ts).
// Step 1: POST /blob/intent -> signed intent + short-lived client token.
// Step 2: the admin uploads the bytes straight to the private Blob store.
// Step 3: POST /blob/complete -> server re-verifies the object and records it.
// ---------------------------------------------------------------------------

function blobUploadTarget(mimeType: string): { extension: string; limit: number } | null {
  if (mimeType === 'application/pdf') return { extension: '.pdf', limit: config.maxUploadBytes };
  if (mimeType === 'video/mp4') return { extension: '.mp4', limit: config.maxMediaBytes };
  if (mimeType === 'audio/mpeg') return { extension: '.mp3', limit: config.maxMediaBytes };
  return null;
}

uploadRouter.post(
  '/blob/intent',
  asyncHandler(async (req, res) => {
    const mimeType = String(req.body?.mimeType ?? '').trim().toLowerCase();
    const sizeBytes = Number(req.body?.sizeBytes);
    const target = blobUploadTarget(mimeType);
    if (!target) throw badRequest('Unsupported file type for direct upload');
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) throw badRequest('sizeBytes must be a positive integer');
    if (sizeBytes > target.limit) throw badRequest(`File exceeds the configured limit (${target.limit} bytes)`);
    if (config.storageProvider !== 'vercel_blob') throw badRequest('Direct uploads require STORAGE_PROVIDER=vercel_blob');
    const readWriteToken = (process.env.BLOB_READ_WRITE_TOKEN ?? '').trim();
    const hasOidc = Boolean((process.env.VERCEL_OIDC_TOKEN ?? '').trim() && (process.env.BLOB_STORE_ID ?? '').trim());
    const blockReason = directUploadBlockReason({ hasReadWriteToken: Boolean(readWriteToken), hasOidc });
    if (blockReason) throw badRequest(blockReason);

    const pathname = `files/${randomUUID()}${target.extension}`;
    const { intent, expiresInSeconds } = signUploadIntent({
      sub: req.user!.id,
      pathname,
      mimeType,
      maxBytes: sizeBytes,
    });
    const { generateClientTokenFromReadWriteToken } = await import('@vercel/blob/client');
    const clientToken = await generateClientTokenFromReadWriteToken({
      token: readWriteToken,
      pathname,
      maximumSizeInBytes: sizeBytes,
      allowedContentTypes: [mimeType],
      validUntil: Date.now() + expiresInSeconds * 1000,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    res.status(201).json({ pathname, intent, clientToken, expiresInSeconds, access: 'private' });
  }),
);

uploadRouter.post(
  '/blob/complete',
  asyncHandler(async (req, res) => {
    const intent = verifyUploadIntent(String(req.body?.intent ?? ''));
    if (!intent || intent.sub !== req.user!.id) throw badRequest('Invalid or expired upload intent');
    if (req.body?.pathname !== intent.pathname) throw badRequest('Upload intent does not match the object');
    const target = blobUploadTarget(intent.mimeType);
    if (!target) throw badRequest('Unsupported file type');
    const hasOidc = Boolean((process.env.VERCEL_OIDC_TOKEN ?? '').trim() && (process.env.BLOB_STORE_ID ?? '').trim());
    const blockReason = directUploadBlockReason({
      hasReadWriteToken: Boolean((process.env.BLOB_READ_WRITE_TOKEN ?? '').trim()),
      hasOidc,
    });
    if (blockReason) throw badRequest(blockReason);

    const storage = getStorage();
    if (storage.name !== 'vercel_blob') throw badRequest('Object is not in Blob storage');

    const info = await storage.head(intent.pathname);
    if (!info) throw badRequest('Uploaded object was not found');
    if (info.size <= 0 || info.size > intent.maxBytes) {
      await storage.delete(intent.pathname).catch(() => undefined);
      throw badRequest('Uploaded object has an unexpected size');
    }

    const read = await storage.get(intent.pathname);
    if (!read) throw badRequest('Uploaded object is unreadable');
    const firstBytes = await readFirstBytes(read.stream, 12);
    const looksValid =
      intent.mimeType === 'application/pdf'
        ? firstBytes.subarray(0, 5).toString('latin1') === '%PDF-'
        : intent.mimeType === 'video/mp4'
          ? firstBytes.subarray(4, 8).toString('latin1') === 'ftyp'
          : firstBytes.subarray(0, 3).toString('latin1') === 'ID3' ||
            (firstBytes.length >= 2 && firstBytes[0] === 0xff && (firstBytes[1] & 0xe0) === 0xe0);
    if (!looksValid) {
      await storage.delete(intent.pathname).catch(() => undefined);
      throw badRequest('Uploaded content does not match the declared file type');
    }

    // Idempotent: a retried finalization returns the existing asset.
    const existing = await prisma.fileAsset.findUnique({ where: { storedName: intent.pathname } });
    if (existing) {
      res.json({ file: publicFile(existing) });
      return;
    }
    const originalName = safeFileName(String(req.body?.originalName ?? 'upload'), 'upload');
    const { asset, created } = await finalizeBlobUpload(
      {
        findByStoredName: (storedName) => prisma.fileAsset.findUnique({ where: { storedName } }),
        create: (data) => prisma.fileAsset.create({ data: { ...data, storageProvider: 'vercel_blob' } }),
      },
      {
        storedName: intent.pathname,
        mimeType: intent.mimeType,
        sizeBytes: info.size,
        originalName,
        userId: req.user!.id,
      },
    );
    res.status(created ? 201 : 200).json({ file: publicFile(asset) });
  }),
);
