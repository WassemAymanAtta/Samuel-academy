# Security Remediation Report — Existing Vercel/Neon Deployment

Branch: `release/client-preview` · Prep HEAD: `ee33fc811843d98369da0b6ffe6ce55b2ab04c5a` · Date: 2026-12-07

This is a **remediation of the existing deployment**, not a rebuild or migration to another platform. No deploys, GitHub pushes, Vercel/Neon setting changes, database writes, migrations, seeds, or secret values were produced by this work.

## 1. R2 — Public demo credential exposure (Critical)

**Original finding (live audit):** `GET https://samuel-academy-staging-api.vercel.app/api/auth/config` reported `demoMode:true`; the deployed `/login` page rendered working student/admin demo credentials. Anyone with the URL could obtain admin access.

**Root cause:** Demo credentials were hardcoded in public React components (`Login.tsx`, `Landing.tsx`), gated only on a public config flag that was `true` in the deployed production API. The API had no server-side refusal for published credentials once demo mode was disabled.

**Exact code changes:**
- `apps/web/src/pages/Login.tsx` — removed the `demoAccounts` array, `usePublicConfig` import, `showDemoAccounts` flag and both desktop/mobile credential cards; only a generic "Pending approval" notice remains.
- `apps/web/src/pages/Landing.tsx` — removed the `showDemoAccounts` flag and the entire demo-credentials section (and unused `ShieldCheck` import).
- `apps/api/src/lib/demoCredentials.ts` (new) — pure `isPublishedDemoCredential(email, password)` deny-list helper, no DB/secret access.
- `apps/api/src/routes/auth.ts` — `/api/auth/config` still exposes only `demoMode`, payment details, size caps and Google client ID; `/login` now refuses published demo credentials when `demoMode` is off (`recordFailedLogin` + `securityEvent` + 401), while local demo mode remains usable.
- Source guard already present in `apps/api/src/lib/config.ts` (verified, preserved): production with `DEMO_MODE` not exactly `false` fails closed; staging/demo databases and `SESSION_BINDING_ENABLED=false` are refused in production.

**Tests added:** `apps/api/tests/demo-mode-remediation.test.ts` (7), `apps/api/tests/routing-and-exposure.test.ts` (R2 config-route and login-guard wiring assertions).

**Test results:** 22/22 targeted tests pass; production frontend bundle contains none of the published credentials (bundle scan: NONE FOUND).

**Remaining risk (must be closed by owner):** The live API still reports `demoMode:true` and the live frontend still serves the old bundle with the credentials. Source changes do not close R2 until deployed and verified.

**Manual cloud action list (owner):**
1. If the exposure is still live, enable Vercel Deployment Protection on both existing projects or otherwise restrict public access immediately.
2. Rotate the exposed admin/student passwords and any related JWT secret in the **existing API project** — do not reuse the published values.
3. Set API project environment variable `DEMO_MODE=false` (Production and any protected Preview used for the preview).
4. Set real `PAYMENT_INSTAPAY` / `PAYMENT_EWALLET` (no DEMO/placeholder values) and `ADMIN_EMAIL` / `ADMIN_PASSWORD` per the source guard.
5. Deploy and verify as in `POST_DEPLOYMENT_VERIFICATION.md`.

**Evidence required to close:** live `GET /api/auth/config` → `"demoMode":false`; deployed login/landing HTML+JS contain no published credentials; an attempted login with any published pair returns 401; protection/rotation confirmed by owner. **R2 IS NOT CLOSED BY CODE ALONE.**

## 2. R1 — Cross-origin cookies / same-origin API (Critical)

**Original finding:** Frontend and API are separate `*.vercel.app` sites. `SameSite=Lax` cookies set on the API origin are not delivered to frontend API calls, defeating device binding, session persistence and protected media/PDF delivery. The deployed frontend `/api/health` returned HTML (SPA fallback), proving there was no API rewrite. An uncommitted `apps/web/vercel.json` pointed at `RAILWAY_ORIGIN_PLACEHOLDER`, a non-existent future host.

**Root cause:** Browser called a separate API origin via a build-time `VITE_API_URL`; no same-origin proxy existed.

**Exact code changes:**
- `apps/web/vercel.json` — first rewrite `/api/:path*` → `https://samuel-academy-staging-api.vercel.app/api/:path*` (the **existing** API project), then the SPA fallback `/(.*)` → `/index.html`. Vercel evaluates rewrites in listed order, so `/api/*` cannot be captured by the SPA fallback. `/api` appears exactly once in the destination; query strings, methods and bodies pass through the rewrite; `Set-Cookie` is preserved by Vercel's external proxy. Railway placeholder removed.
- `apps/web/src/lib/api.ts` — `const BASE = '';` with an explanatory comment; no separate API origin or `VITE_API_URL` in web source. Browser uses relative `/api` URLs; `credentials:'include'` and `cache:'no-store'` retained. Upload cap now keyed on `import.meta.env.PROD` (4 MB in production, 20 MB locally) so the hosted serverless 4.5 MB limit is still respected after removing the backend origin.
- `apps/api/vercel.json` and `apps/api/api/index.ts` — **unchanged**; the existing API project keeps its `/api/index` serverless handler and all routes under `/api`.

**Tests added:** `apps/api/tests/routing-and-exposure.test.ts` — rewrite target, rewrite ordering, `/api` exactly once, no Railway, no API origin or `VITE_API_URL` in any web source, no published credentials in web source, plus static wiring checks.

**Test results:** 22/22 targeted tests pass; built bundle scan shows no API origin, no Railway and no credentials; `credentials:"include"` present once.

**Remaining risk:** Rewrites are not active until the frontend project is deployed with this config. Vercel can honor upstream cache headers on external rewrites; the API already returns `Cache-Control: no-store` for `/api`, which must be re-verified after deployment.

**Manual cloud action:** Remove `VITE_API_URL` from the **existing web project** (it is now unused; a stale value must not contain the separate backend origin). Deploy both existing projects. Verify live same-origin `/api/health`, cookie delivery and protected media.

**Evidence required to close:** `GET https://samuel-academy-staging.vercel.app/api/health` → 200 JSON (not HTML); `GET /api/auth/config` on the frontend origin → JSON; login sets `sa_device`/session cookies on the **frontend** host with `HttpOnly; Secure; SameSite=Lax`, no unnecessary `Domain`; session refresh/logout/device binding/private media work through the proxy; no `/api/api/...` requests.

## 3. R5 — TRUST_PROXY behind Vercel (Medium)

**Original finding:** `TRUST_PROXY` absent from the deployed API environment; Express would key the rate limiter on the proxy address.

**Inspection result:** `apps/api/src/lib/config.ts` parses `TRUST_PROXY` (empty/false → `false`, `true` → `true`, non-negative integer hop count allowed, invalid → fail closed); `apps/api/src/app.ts` applies `app.set('trust proxy', config.trustProxy)`. Vercel documentation confirms Vercel overwrites `X-Forwarded-For` with the public client IP to prevent spoofing. Existing `security.test.ts` already covers spoofed-forwarded-header behavior with an explicitly trusted test app.

**Changes:** No new trust-proxy logic was needed; added static wiring assertion and ran the 4 existing `SEC10-01` config tests.

**Owner env configuration (existing API project only, not applied by agent):**
- `TRUST_PROXY=1` — recommended conservative hop count (one trusted Vercel proxy hop; Express then uses the right-most forwarded address Vercel set).
- Alternative `TRUST_PROXY=true` is acceptable only after confirming Vercel is the sole proxy rewriting the header. Never enable it where arbitrary `X-Forwarded-For` reaches the app.

**Evidence required to close:** deployed rate limiting produces distinct buckets for distinct client IPs and cannot be bypassed by an attacker-supplied forwarding header; `TRUST_PROXY` visible (name/value confirmation only) in the API project's environment.

## 4. R4 — Deployed code predates Batch A–D (High)

**Verification (actual diffs, not report claims):** `278c092..HEAD` contains exactly three commits:
- `6ebbc3d` — `app.ts` + `config.ts` trust proxy and production guards (SEC10-01/02), `admin.ts` discount capacity release (SEC10-03) and missing-question 404 instead of 500 (FIND-API-001), tests `client-preview-fixes.test.ts`, `qa-audit-extra.test.ts`, `session-binding-config.test.ts`, `trust-proxy-config.test.ts`.
- `77b3afd` — zod 4.6.7 + cross-spawn patch (API `package.json`, lockfile, test correction QA-API-004).
- `ee33fc8` — react-router-dom 7.18.7 (web `package.json`, lockfile).

Deployed prod builds are dated Dec 05 (frontend 02:56:05, API 02:29:36); the release commits are Dec 06. **The live build does not contain these fixes.** A deployment plan for the two existing projects was written to `EXISTING_VERCEL_DEPLOYMENT_PLAN.md`; no deployment was performed.

## 5. Neon database isolation — NOT VERIFIED

No authorized read-only Neon connection was available, and no `DATABASE_URL` was printed. Identity, branch, database name, staging-vs-production separation and pooled-vs-direct behavior remain **NOT VERIFIED**. Live API data proves connectivity to a persistent Postgres, not isolation. Exact owner dashboard/SQL checks are in `POST_DEPLOYMENT_VERIFICATION.md`.

## 6. Builds and tests (exact commands and exit codes)

| Command | Result |
|---|---|
| `cd apps/api; npx.cmd cross-env NODE_ENV=test tsx --test --test-concurrency=1 tests/trust-proxy-config.test.ts tests/session-binding-config.test.ts tests/demo-mode-remediation.test.ts tests/routing-and-exposure.test.ts` | 22 tests / 22 pass / 0 fail / exit 0 |
| `npm.cmd run build -w apps/web` | PASS (`tsc -b && vite build`, exit 0) |
| `cmd /c "npm run build -w apps/api > apps\api\build-out.log 2>&1"` | **exit 0** (`prisma generate` + `tsc -p tsconfig.json`); Prisma 6 deprecation notice only |
| Frontend built-bundle scan (`apps/web/dist/assets/*.js`) | no published credentials, no API origin, no Railway, no `VITE_API_URL`; `credentials:"include"` present |
| `apps/web/vercel.json` JSON validation via Node parse | valid (also parsed by the routing test) |

The full DB-backed API suite was **deliberately not run**: `apps/api/tests/setup.ts` executes `prisma migrate deploy` against `TEST_DATABASE_URL`, and migrations are forbidden in this mission. Prior release evidence records 152/152 green for that suite on `release/client-preview` before these changes.

Dependency advisory status unchanged: Prisma 6.19.3 high-severity chain deferred per instruction not to upgrade Prisma 7.

## 7. Final state and verdict

Code-level remediation for R1, R2 and R5 is complete and tested; R4 verification is complete. Live/cloud closure is impossible without the owner's explicit, approved actions. No database, cloud or deployment state was changed.

**Verdict: PARTIALLY COMPLETE — MANUAL ACTIONS REQUIRED**
