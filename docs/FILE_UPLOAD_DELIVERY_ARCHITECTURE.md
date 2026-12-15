# File Upload & Delivery Architecture Decision

Status: **decision document, nothing implemented**
Date: 2026-12-09
Scope: Samuel Academy client preview on the existing Vercel + Neon infrastructure with Vercel Blob private storage as the preliminary storage choice.

## 0. Current confirmed state

- Server-side private Blob operations are implemented (`apps/api/src/lib/storage.ts`, `access: 'private'` on every Blob operation).
- Browser direct uploads are **fail-closed** (`/blob/intent` and `/blob/complete` return 400) because a client token cannot pin or verify the object's access mode.
- Authorization is intact: `fileAuth` (session or 10-minute file JWT bound to file id, session version and device id) + `authorizeFile` (grants, unpublished-lesson exclusion, admin bypass), plus device binding and session-version checks.
- Vercel Function request/response size limits remain unresolved (~4.5 MB documented).
- Large-media delivery is not approved.
- No real Blob or Neon integration has been tested.

## 1. Architecture comparison

### A. Server-side upload and delivery through Vercel Functions

| Criterion | Assessment |
|---|---|
| Private access | Strong: object is private, only the function streams it after authorization |
| AuthN/AuthZ | Strong: existing session + device binding + subscription checks |
| Upload limit | ~4.5 MB request body (platform limit) → blocks most video and large PDFs |
| Delivery limit | ~4.5 MB response → video delivery impossible; large PDFs truncated/failed |
| Range | Supported (lazy `sliceReadable`), but bounded by the response limit |
| Video playback/seeking | Not viable |
| Token expiry/revocation | Immediate revocation (no bearer URL) |
| Cost | Function invocations + bandwidth |
| Complexity | Lowest (already built) |
| Vercel/Neon compatibility | Native |
| Public-URL risk | None |

### B. Browser direct upload to private object storage with a secure authorization design

| Criterion | Assessment |
|---|---|
| Private access | **Unproven**: the installed SDK lets the browser choose `access` at `put()` time; the signed token does not include it; `head()` does not report it |
| AuthN/AuthZ | Intent JWT bound to admin id, pathname, MIME, size, 10-minute expiry; finalization re-checks magic bytes and size |
| Upload limit | Effectively bounded only by the store plan (no function limit) |
| Delivery limit | N/A for upload; delivery is a separate concern |
| Range | N/A |
| Video playback | N/A |
| Token expiry/revocation | 10-minute intent; replay-safe via idempotent finalization |
| Cost | Storage + transfer |
| Complexity | Medium–high (intent, finalize, orphan handling) |
| Vercel/Neon compatibility | Native |
| Public-URL risk | **Can be created by a tampered client** if the store allows public uploads |

**Condition for approval:** evidence that the store rejects public uploads (private-only store) or that the token can constrain access. Until then this approach stays fail-closed.

### C. Short-lived private download URLs after backend authorization

| Criterion | Assessment |
|---|---|
| Private access | Strong: signed URL scoped to one pathname, one operation, short TTL; object stays private |
| AuthN/AuthZ | Full checks run at URL issuance (session, device, subscription, published state) |
| Upload limit | N/A |
| Delivery limit | **None**: bytes come from the Blob CDN, not the function |
| Range | Depends on the Blob CDN honouring Range (must be verified in staging) |
| Video playback/seeking | Viable if Range works; the CDN serves bytes directly |
| Token expiry/revocation | URL valid until TTL; cannot be revoked early: logout, subscription expiry, admin revocation, unbind or suspension take effect only after expiry |
| Cost | Transfer billed at the storage provider, not function bandwidth |
| Complexity | Low–medium (one issuance endpoint + tests) |
| Vercel/Neon compatibility | Native (`issueSignedToken` + `presignUrl`) |
| Public-URL risk | Low: URL is private-scoped and expires; still shareable within TTL |

### D. Separate file-delivery service or storage provider avoiding Vercel limits

| Criterion | Assessment |
|---|---|
| Private access | Strong with a private bucket (S3/R2 presigned GET; objects private by default) |
| AuthN/AuthZ | Backend issues presigned URLs after the same checks |
| Upload limit | Presigned PUT/POST has provider-level limits only; bucket is private by default, so the client cannot create a public object |
| Delivery limit | None (CDN/edge) |
| Range | Supported by S3/R2 presigned GET and CDNs |
| Video playback/seeking | Viable |
| Token expiry/revocation | Short TTL; same unavoidable delay as C |
| Cost | R2-class egress-free tiers are far cheaper at scale; extra provider to operate |
| Complexity | Highest (new provider, credentials, migration, monitoring) |
| Vercel/Neon compatibility | Compatible via API; not native |
| Public-URL risk | Low if the bucket is private and no public domain is attached |

## 2. Recommended architecture for client preview

**Hybrid C-first, A-fallback, B disabled, D deferred.**

1. **Delivery:** add `GET /api/files/:id/url` (or `?redirect=1`) that runs `fileAuth` + `authorizeFile`, then issues a short-lived private URL via `issueSignedToken` + `presignUrl`.
   - TTL: 120 s for PDFs/attachments, 300 s for media.
   - The endpoint returns JSON `{ url, expiresAt }` (not a redirect) so the frontend can show an error if issuance fails.
   - Small files may keep using `/api/files/:id` until the signed-URL path is verified.
2. **Uploads:** keep server-side uploads for files within the Vercel body limit (4 MB in production builds). Cap configured `MAX_UPLOAD_BYTES` for the preview if needed. Video/large uploads stay unavailable until B is unblocked or D is adopted.
3. **Direct uploads (B):** remain fail-closed. Unblock only after staging evidence that the store is private-only and rejects public uploads.
4. **Fallback:** if `presignUrl`/Range behavior fails in staging, keep A for small PDFs and postpone media.

Why: it keeps all authorization in the backend, removes the function response limit for delivery, requires no new infrastructure, and keeps every object private. Limitations: signed URLs cannot be revoked early; large uploads remain blocked; Range behavior of the CDN is unverified.

## 3. Recommended long-term architecture

**D + presigned uploads with backend finalization.** Move object storage to an S3-compatible private bucket (Cloudflare R2 preferred for zero egress; S3/B2 alternatives) behind a CDN with a private origin:

- Uploads: backend issues a presigned PUT with a server-generated key and size/MIME conditions; the client uploads directly; a `complete` endpoint re-checks `head()` (size, etag, magic bytes) and creates the `FileAsset`. The bucket is private by default, so the M1 access-pinning problem disappears.
- Delivery: backend authorizes, then issues a 2–5 minute presigned GET (Range-capable) for PDFs and video seeking.
- Keep `FileAsset` as the authorization source of truth; keep `/api/files/:id` as the stable public contract with an optional redirect mode.
- Revisit Vercel Blob once it supports verifiable private client uploads.

## 4. Upload sequence (recommended preview)

```
Admin browser            Vercel Function (API)              Vercel Blob (private)
     |                            |                                  |
     | POST /api/uploads/pdf      |                                  |
     |  (multipart, <=4MB)        |                                  |
     |--------------------------->| requireAuth + requireRole(ADMIN)  |
     |                            | magic bytes + size validation    |
     |                            | put(key, buffer, private) ------>|
     |                            |<----------- object info ---------|
     |                            | prisma.fileAsset.create          |
     |<---- 201 { file } ---------|                                  |
     |                            |                                  |
     | POST /api/uploads/blob/intent (disabled in preview)           |
     |--------------------------->| 400 fail-closed (access cannot be pinned)
```

## 5. Download and video playback sequence (recommended preview)

```
Student browser          Vercel Function (API)              Vercel Blob CDN
     |                            |                                  |
     | GET /api/files/:id/url     |                                  |
     |--------------------------->| fileAuth (session + device)      |
     |                            | authorizeFile (grant, published) |
     |                            | issueSignedToken + presignUrl    |
     |<--- 200 {url, expiresAt} --|                                  |
     |                            |                                  |
     | GET <signed private URL>   |                                  |
     |------------------------------------------------------------->|
     |<=========== bytes (Range for seeking) =======================|
```

## 6. Security threat analysis

| Threat | Impact | Mitigation |
|---|---|---|
| URL sharing within TTL | Temporary access by an unauthorized third party | Short TTL (120–300 s); log issuance; bind TTL to content sensitivity |
| URL leakage via referrer/logs | Same | `Referrer-Policy: no-referrer`; URLs not logged; short TTL |
| Unavoidable revocation delay | After logout/expiry/revocation/unbind/suspension the URL still works until TTL | Document explicitly; keep TTL minimal; no long-lived URLs |
| File id enumeration | Access without authorization | cuid ids + full authorization before issuance |
| Tampered client upload making a public object (B) | Content exposure | B stays fail-closed until store privacy is proven |
| Device-binding bypass via signed URL | Access from a second device within TTL | Binding enforced at issuance; short TTL limits the window |
| Forged device header | Bypass binding | Raw `X-Device-Id` ignored; HMAC-signed cookie only |
| Orphan cleanup deleting in-flight uploads | Data loss | 24 h age threshold, referenced objects skipped |
| Admin token theft | Full content access | Existing session version + device binding; short expiry |
| Public bucket misconfiguration (D) | Full content exposure | Private bucket, no public domain, presigned URLs only |
| File JWT over-permission | Access after expiry/unbind | 10-minute file JWT bound to file id, session version, device id |

## 7. Cost estimates

**Price inputs** (clearly separated from the scenario math):
- KNOWN/ASSUMED list prices to **re-verify** at vercel.com/pricing and the provider's pricing page before relying on them: Vercel Blob storage ≈ $0.023/GB-month, Vercel Blob data transfer ≈ $0.15/GB, simple operations ≈ $0.40/million; Cloudflare R2 storage ≈ $0.015/GB-month, Class A $4.50/million, Class B $0.36/million, egress $0.
- ESTIMATES/ASSUMPTIONS (not measured): 200 PDFs × 3 MB + 20 videos × 150 MB baseline ≈ 3.6 GB; monthly new uploads 5/8/10 GB for 100/500/1000 students; each student downloads 10 PDFs/month (30 MB); 20% of students watch 2 h/month at 480p ≈ 0.45 GB/h; storage retained 12 months (average ≈ baseline + 6 months of uploads).

| Scenario | Avg storage (yr 1) | Monthly egress | Vercel Blob est. | R2 est. |
|---|---|---|---|---|
| 100 students | ≈ 34 GB | ≈ 21 GB | ≈ $4/month | ≈ $1/month |
| 500 students | ≈ 52 GB | ≈ 105 GB | ≈ $17/month | ≈ $1/month |
| 1,000 students | ≈ 64 GB | ≈ 210 GB | ≈ $33/month | ≈ $1–2/month |

Function invocations are negligible at these volumes (Pro plan allotment). Approach A adds function bandwidth but cannot serve video at all. These figures are illustrative; real usage (video quality, hours watched) dominates the egress line.

## 8. Migration implications for FileAsset records

- No schema change is required for approach C: `storedName` is already the object key and the signed-URL endpoint reuses it.
- `storageProvider` (already added, default `local`) and `checksum` remain; no migration needs to run for C.
- Existing local files: keep readable through the local provider; the existing `blob-migrate` script (dry-run default, streamed hash, remote re-hash verification, never deletes locals) copies them to Blob when a store exists.
- Detached `FileAsset` rows: reported by `blob-detached`; no deletion.
- If D is adopted later, `storageProvider` gains a new value and the same migrate pattern applies.

## 9. Implementation phases and dependencies

1. **Staging evidence for Blob privacy** (dependency for B): create a private store, attempt a public upload, record the result. No code change.
2. **Signed-URL delivery endpoint** (C): `GET /api/files/:id/url` + tests for authorization, TTL, scoping, and no-URL-without-auth. Depends on step 1 only for media sizing decisions.
3. **Range verification in staging** for signed URLs (video seeking).
4. **Preview upload cap**: align `MAX_UPLOAD_BYTES` with the platform body limit for the preview.
5. **Frontend integration**: fetch the signed URL for media, keep the direct endpoint for small PDFs; keep `/api/files/:id` as fallback.
6. **Optional D**: if media uploads/downloads become a real requirement, adopt R2/S3 presigned uploads + delivery.
7. **DAST and human review** before client exposure.

## 10. Explicit unresolved risks

- Vercel Blob CDN Range behaviour for signed private URLs is **not verified** (video seeking may not work).
- `presignUrl`/`issueSignedToken` availability was verified in the SDK docs, not exercised against a real store.
- Whether a private store rejects public uploads is **unverified**, so B stays fail-closed.
- Vercel Function body/response limits are platform-documented but not measured here.
- Short-lived URLs cannot be revoked before expiry.
- Five high dependency advisories remain (Prisma 6 chain, Nodemailer 6).
- Neon branch/isolation remains unverified.
- No real Blob or Neon integration has been tested.
