# Vercel Blob Private Storage

Durable private file storage for Samuel Academy on Vercel. FileAsset stays the
authorization source of truth: the storage layer only moves bytes, and every
private access still passes `fileAuth` + `authorizeFile`.

## Architecture

```
admin browser ──POST /api/uploads/pdf|media──> Express API ──put()──> private Blob store
admin browser ──POST /api/uploads/blob/intent──> Express API ──client token──> browser
browser ──direct upload (private)──────────────────────────────────────────> Blob store
browser ──POST /api/uploads/blob/complete──> Express API (head + magic bytes + FileAsset)

student browser ──GET /api/files/:id (session or 10-min file token)──> Express API
  Express API ──authorizeFile()──> storage.get() ──> LOCAL disk or private Blob
  response: Content-Type, Content-Disposition inline, Cache-Control private,no-store,
            nosniff, Referrer-Policy no-referrer, Accept-Ranges bytes
```

- `STORAGE_PROVIDER=local` (default) keeps the existing disk behaviour.
- `STORAGE_PROVIDER=vercel_blob` stores NEW uploads in the private Blob store.
- Existing LOCAL rows keep `storageProvider = "local"` and stay readable through
  the LOCAL provider (no local file is ever deleted by this feature).

## SDK and authentication

`@vercel/blob` (^2.9.0) in `apps/api`. Verified against current docs:

- `put(pathname, body, { access: 'private', contentType, addRandomSuffix: false })`
- `get(pathname, { access: 'private' })` → `{ stream, blob }` (not buffered)
- `head(pathname)`, `del(pathname)`, `list({ prefix })`
- `generateClientTokenFromReadWriteToken` (`@vercel/blob/client`) for direct uploads
- `issueSignedToken` + `presignUrl` for short-lived private GET URLs (not wired yet)

Authentication: `BLOB_READ_WRITE_TOKEN` (static read-write token), or OIDC with
`VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID` on Vercel. Never expose any of these to the
browser; only short-lived client tokens are returned by the API.

## Environment variables (API project only)

| Variable | Required | Purpose |
|---|---|---|
| `STORAGE_PROVIDER` | no (default `local`) | `vercel_blob` enables Blob for new uploads |
| `BLOB_READ_WRITE_TOKEN` | when `vercel_blob` without OIDC | Blob authentication |
| `BLOB_STORE_ID` | when using OIDC | Store identifier |
| `UPLOAD_DIR` | no | LOCAL fallback and legacy file root (keep on Vercel only if legacy files exist) |

Do not put any Blob credential in the frontend project.

## Private store setup (dashboard)

1. Vercel → Storage → create a Blob store with **private** access.
2. Connect it to the `samuel-academy-staging-api` project (API only).
3. Confirm `BLOB_READ_WRITE_TOKEN` (or OIDC + `BLOB_STORE_ID`) is present in the
   API project environment; never copy it into the web project.
4. Set `STORAGE_PROVIDER=vercel_blob` when ready.
5. Keep the Blob store private; public access is never used.

## Upload lifecycle

### Through the API (existing UI, small files)
`POST /api/uploads/pdf` / `/media` (admin) validate MIME + magic bytes + size,
write the object with a server-generated UUID key (`files/<uuid><ext>`), then
create the FileAsset. If the database write fails the object is deleted.
On Vercel, request bodies above ~4.5 MB are rejected by the platform before the
app runs, which is why the direct path exists.

### Direct upload (large files)
1. `POST /api/uploads/blob/intent` (admin) `{ mimeType, sizeBytes }` →
   `{ pathname, intent, clientToken, expiresInSeconds, access: 'private' }`.
   The intent is a 10-minute signed JWT bound to the admin, exact pathname,
   MIME type and size ceiling. `clientToken` is a constrained Blob client token
   (`maximumSizeInBytes`, `allowedContentTypes`, `validUntil`, no overwrite,
   no random suffix).
2. The browser uploads the file straight to the private Blob store with that
   token (`access: 'private'`).
3. `POST /api/uploads/blob/complete` (admin) `{ intent, pathname, originalName }`
   re-checks ownership/expiry, `head()` size, first bytes (magic bytes), then
   creates the FileAsset. Finalization is idempotent (`storedName` is unique).
   A failed check deletes the uploaded object.

The admin UI still uses the API upload path; wiring the browser-side `upload()`
call to step 2 is a remaining integration item.

## Download lifecycle

`GET /api/files/:id` keeps the existing authorization. Delivery streams through
the API for both providers. Range requests are validated and served with
`206` + `Content-Range`; for Blob the range is sliced from the SDK stream.

## Cost and bandwidth

Blob is billed per GB stored and per GB transferred; read-through streaming uses
API function bandwidth and execution time. Large media served through the API is
double-billed (Blob egress + function duration). Prefer short-lived presigned
URLs for large media once that delivery option is approved and wired.

## File size and Range limitations

- Vercel request/response limits still apply to anything passing through the
  function: uploads through the API are capped at ~4.5 MB on Vercel even though
  the app allows 20/200 MB; downloads are capped at ~4.5 MB per response.
- Direct uploads avoid the request limit for uploads only.
- Large media **download** is NOT solved by this change: streaming through the
  function is still subject to the response limit. A separate delivery decision
  (short-lived presigned private URL or another mechanism) is required before
  claiming large-media delivery is complete.
- Range slicing works for both providers but does not remove the response-size
  limit for a single range.

## Legacy migration

`npx tsx scripts/blob-migrate.ts` (dry run) and `--apply`:
- copies LOCAL rows to `files/<fileId><ext>` in Blob,
- verifies size after upload and stores SHA-256 in `checksum`,
- updates `storedName` + `storageProvider` only after verification,
- never deletes local files, skips already-migrated objects.

`npx tsx scripts/blob-orphans.ts` reports Blob objects with no FileAsset row
(dry run); `--delete` removes them.

Migrations are additive and are NOT run automatically:
`prisma/migrations/20261209120000_file_storage_metadata/migration.sql`.
Apply with the approved deployment procedure (`npx prisma migrate deploy`).

## Rollback

- Keep `STORAGE_PROVIDER=local`: new uploads return to disk; migrated rows still
  point at Blob pathnames and would need `storageProvider` flipped back plus
  local files (which were never deleted).
- The database migration is additive; old code ignores the new columns.
- Never delete Blob objects while any FileAsset row references them.

## Operational troubleshooting

| Symptom | Check |
|---|---|
| `BLOB_READ_WRITE_TOKEN ... required` at boot | Set the token on the API project or use OIDC + `BLOB_STORE_ID`, or keep `STORAGE_PROVIDER=local` |
| 404 on an old file | The row is LOCAL but the local file was lost (ephemeral `/tmp`); restore from backup or re-upload |
| 400 `Uploaded content does not match` | Magic bytes of the object disagree with the intent MIME type; object was deleted |
| 400 `Invalid or expired upload intent` | Intent older than 10 minutes or requested by another admin |
| 401 on private media | Session/file token expired, device binding mismatch (legacy unbound sessions are rejected for files by design), or no subscription |
| 413 from Vercel | Request/response above the platform limit; use the direct upload path or a presigned URL delivery |


## Update 2026-12-09 - audit remediation

### Direct uploads are fail-closed (M1)

The installed `@vercel/blob` SDK cannot establish private access for direct-to-Blob uploads:

- `generateClientTokenFromReadWriteToken` signs only the options passed to it (pathname, allowed content types, maximum size, `validUntil`, ...). `access` is not part of the signed payload - the browser supplies it on every `put()` call (`ClientCommonCreateBlobOptions.access` in `client.d.ts`), so a tampered client could request `access: 'public'`.
- `head()` returns size, content type, ETag and `uploadedAt`, but not the object's access mode, so the server cannot verify privacy after the upload either.

Because neither the token nor a server-side check can prove the object is private, `POST /api/uploads/blob/intent` and `/blob/complete` now return a clear 400 (`lib/blobAccess.ts`) instead of minting tokens. Server-side uploads (`put(..., { access: 'private' })`) remain available and are the supported path. Re-enable direct uploads only if a future SDK version supports pinning and verifying access.

### OIDC (M2)

Server-side Blob operations (put/get/head/del) keep working with OIDC (`VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID`). Direct uploads are rejected for every credential type; the error text is OIDC-specific when no read-write token exists.

### Orphan cleanup safety (H1)

`scripts/blob-orphans.ts` now deletes only objects older than `--older-than-hours` (default 24), never objects referenced by a FileAsset, and skips objects with a missing/invalid timestamp. Deletions run one object at a time and failures are reported for a retry. This protects uploads that have not been finalized yet, since upload intents cannot be queried.

### Detached FileAsset report

`scripts/blob-detached.ts` is a read-only report of FileAsset rows not referenced by Unit, Course or Lesson, separating assets still owned by a user from unowned leftovers. It prints age, provider and object key and never deletes anything.

### Migration integrity

`blob-migrate.ts` now hashes local files and re-hashes downloaded objects as streams (constant memory) and verifies the remote SHA-256 before updating a row. The FileAsset metadata migration uses `ADD COLUMN IF NOT EXISTS`; it has never been applied. If an environment already applied the original version, do not edit its history - add a follow-up migration instead.
