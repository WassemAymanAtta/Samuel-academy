/**
 * Copy existing LOCAL FileAsset objects into the configured Blob store.
 *
 * Safety rules:
 * - Dry run by default; pass --apply to actually copy.
 * - Never deletes local files, even after a successful copy.
 * - Verifies size and re-hashes the stored object (streamed) before updating the row.
 * - Idempotent: objects already in Blob (same deterministic key) are skipped.
 *
 * Usage:
 *   npx tsx scripts/blob-migrate.ts            # dry run
 *   npx tsx scripts/blob-migrate.ts --apply    # copy + update DB rows
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/lib/prisma';
import { config } from '../src/lib/config';
import { getStorage } from '../src/lib/storage';

const apply = process.argv.includes('--apply');

/** Hash a local file without loading it into memory. */
async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
const extensionFor = (mimeType: string) =>
  mimeType === 'application/pdf' ? '.pdf' : mimeType === 'video/mp4' ? '.mp4' : mimeType === 'audio/mpeg' ? '.mp3' : '';

async function main() {
  if (config.storageProvider !== 'vercel_blob') {
    throw new Error('Set STORAGE_PROVIDER=vercel_blob (and Blob credentials) before migrating.');
  }
  const storage = getStorage();
  const files = await prisma.fileAsset.findMany({ where: { storageProvider: 'local' }, orderBy: { createdAt: 'asc' } });
  const missing: string[] = [];
  const planned: Array<{ id: string; from: string; to: string; size: number }> = [];

  for (const file of files) {
    const localPath = path.resolve(config.uploadDir, file.storedName);
    if (!localPath.startsWith(`${config.uploadDir}${path.sep}`)) continue;
    let stat;
    try {
      stat = await fs.stat(localPath);
    } catch {
      missing.push(file.id);
      continue;
    }
    planned.push({ id: file.id, from: file.storedName, to: `files/${file.id}${extensionFor(file.mimeType)}`, size: stat.size });
  }

  console.log(`local rows: ${files.length}, planned: ${planned.length}, missing local files: ${missing.length}${missing.length ? ` (${missing.slice(0, 10).join(', ')})` : ''}`);
  for (const item of planned.slice(0, 50)) console.log(`  ${item.id} ${item.from} -> ${item.to} (${item.size} B)`);
  if (!apply) {
    console.log('Dry run only. Re-run with --apply to copy.');
    return;
  }

  let copied = 0;
  for (const item of planned) {
    const localPath = path.resolve(config.uploadDir, item.from);
    const checksum = await sha256File(localPath);
    const file = files.find((candidate) => candidate.id === item.id)!;

    // Stream the file into the store; never buffer it fully in memory.
    await storage.put(item.to, createReadStream(localPath), { contentType: file.mimeType });
    const head = await storage.head(item.to);
    if (!head || head.size !== item.size) {
      throw new Error(`Verification failed for ${item.id}: expected ${item.size} bytes, got ${head?.size ?? 'missing'}`);
    }
    // Re-download the stored object as a stream and compare its SHA-256 with
    // the local file. Costs one full download per file, keeps memory flat.
    const remote = await storage.get(item.to);
    if (!remote) throw new Error(`Verification failed for ${item.id}: remote object is missing`);
    const remoteHash = createHash('sha256');
    for await (const chunk of remote.stream) remoteHash.update(chunk as Buffer);
    if (remoteHash.digest('hex') !== checksum) {
      throw new Error(`Verification failed for ${item.id}: remote checksum mismatch`);
    }
    await prisma.fileAsset.update({ where: { id: item.id }, data: { storedName: item.to, storageProvider: 'vercel_blob', checksum } });
    copied += 1;
  }
  console.log(`copied and verified: ${copied}. Local files were NOT deleted.`);
}

main()
  .catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
