-- Additive storage metadata for FileAsset. Safe to re-run (IF NOT EXISTS).
-- This migration has never been applied (created locally, never executed).
-- If any environment already applied the original version, do NOT edit its
-- history: restore the original file and ship the change as a new migration.
ALTER TABLE "FileAsset" ADD COLUMN IF NOT EXISTS "storageProvider" TEXT NOT NULL DEFAULT 'local';
ALTER TABLE "FileAsset" ADD COLUMN IF NOT EXISTS "checksum" TEXT;
