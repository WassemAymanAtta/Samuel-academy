# Client Preview Final Audit

Date: 2026-12-09
Auditor: OpenCode agent (local, read-only cloud access)
Branch: `release/client-preview`
HEAD: `4389e4f` (71 commits ahead of `origin/main`)
Scope: final pre-deployment audit of the existing Vercel + Neon infrastructure. No deploy, no push, no cloud setting change, no database write or migration was performed.

## 1. Verdict

**BLOCKED.** The code and configuration contain the main security remediations, but the project cannot be called ready for Client Preview while:

1. the production API still reports `demoMode: true` (staging-database override in `config.ts`),
2. two regression tests fail at HEAD,
3. `TRUST_PROXY` is not configured in the existing API project,
4. the obsolete `VITE_API_URL` is still configured in both Vercel projects,
5. Neon database/branch isolation is NOT VERIFIED,
6. 5 high npm advisories remain open (Prisma chain, nodemailer),
7. DAST and independent human security review are still outstanding.

After the manual actions in §9 (and the two small test/code follow-ups), the expected status is **READY AFTER MANUAL CONFIGURATION**, subject to a re-run of this audit.

## 2. Current Git state

| Item | Value |
|---|---|
| Branch | `release/client-preview` (expected branch confirmed) |
| HEAD | `4389e4f` `fix(i18n): repair corrupted Arabic nav labels and en placeholders (UTF-8 safe)` |
| Base branch | `origin/main`, 71 commits behind HEAD |
| Staged files | none |
| Modified tracked files | none |
| Untracked files | `_tmp_auth_probe.mjs`, `_tmp_patch.mjs`, `_tmp_patch2.mjs`, `_tmp_q.mjs`, `docs/qa/`, `docs/releases/client-preview/*` (older audit docs + `evidence/`), `mcp-config-patch.jsonc`, `outputs/`, `railway.json` |

The untracked files are leftovers from earlier QA/audit work; they are preserved and not part of any build. `railway.json` is untracked and is not referenced by the active Vercel configuration; no Railway origin exists in `apps/web/vercel.json` anymore.

## 3. Verified remediation table

| Finding | Status | Evidence |
|---|---|---|
| R1 same-origin API proxy | **VERIFIED FIXED** (config + runtime) | `apps/web/vercel.json` (HEAD) rewrites `/api/:path*` to `https://samuel-academy-staging-api.vercel.app/api/:path*` first, SPA fallback `/(.*)` → `/index.html` second. `apps/web/src/lib/api.ts`: `const BASE = '';`, `credentials: 'include'`, `cache: 'no-store'`. Live probe `GET https://samuel-academy-staging.vercel.app/api/health?audit=probe` → 200 JSON, `Set-Cookie: sa_device=…; Path=/; HttpOnly; Secure; SameSite=Lax` preserved, `Cache-Control: no-store`, HSTS. `GET /admin` still returns HTML; `GET /api/definitely-not-a-route` reaches the API (401), so the SPA fallback does not capture `/api/*`. No `/api/api` duplication (test asserts it). |
| R1 method/body preservation | **PARTIALLY VERIFIED** | Vercel rewrites proxy the request; path and query were verified live. An end-to-end POST with body was not executed because no non-mutating POST endpoint exists and real writes are prohibited by the mission. |
| R2 demo credentials on Landing | **VERIFIED FIXED** | `apps/web/src/pages/Landing.tsx` no longer renders any demo credential section. |
| R2 demo credentials on Login | **PARTIALLY FIXED / owner-approved exception** | `apps/web/src/pages/Login.tsx` still renders a quick-fill block, gated by `config.data?.demoMode === true`. This was restored at the owner's explicit request for testing; with `DEMO_MODE=false` it is hidden. It is still a public-display risk if demo mode is ever on. |
| R2 demo credentials in the frontend bundle | **NOT FIXED** | Scan of `apps/web/dist` after a clean build: `student@samuelacademy.com`, `admin@samuelacademy.com`, `Student@12345`, `Admin@12345` each appear once (quick-fill constants). Gated at runtime, but present in the shipped asset. |
| R2 backend rejects demo credentials outside demo mode | **VERIFIED IN CODE** | `apps/api/src/lib/demoCredentials.ts` deny-list; `apps/api/src/routes/auth.ts` rejects with 401 + `demo_credentials_disabled` when `!config.demoMode`. Unit tests in `demo-mode-remediation.test.ts` pass (7/7). |
| R2 production cannot enable demo mode | **NOT FIXED** | `apps/api/src/lib/config.ts:89-93`: `stagingDemoOverride = isStagingDatabase`; `demoMode = isStagingDatabase \\|\\| DEMO_MODE !== 'false'`. With `DATABASE_URL` database name `samuel_academy_staging`, demo mode is forced ON even in production and even with `DEMO_MODE=false`. Live API currently reports `demoMode: true`. |
| R2 `DEMO_MODE=false` required for Client Preview | **BLOCKED BY MANUAL ACTION** | The variable exists in the API project but its value is hidden; the live config proves demo mode is on. Must be set to `false` **and** the staging-database override must not apply. |
| R5 trust proxy parsing/application | **VERIFIED FIXED (code)** | `config.ts:56-66` parses `TRUST_PROXY` (`true`/`false`/non-negative integer, invalid fails closed); `app.ts:30` `app.set('trust proxy', config.trustProxy)`. `trust-proxy-config.test.ts` 4/4 pass. |
| R5 Vercel environment value | **BLOCKED BY MANUAL ACTION** | `TRUST_PROXY` is absent from the API project environment (`vercel env ls`, names only). Recommended exact value: `TRUST_PROXY=1` (trust exactly one proxy hop). `true` is acceptable only if Vercel is confirmed to be the sole header writer; never leave it unset behind the proxy. |
| Batch A–D commits present | **VERIFIED** | `6ebbc3d` (SEC10-01/02/03, FIND-API-001, QA-API-004 test), `77b3afd` (zod 4.6.7, cross-spawn patch), `ee33fc8` (react-router-dom 7.18.7). Implementations inspected in HEAD source, not just commit messages. |
| SEC10-01 | **VERIFIED FIXED (code)** | See R5. |
| SEC10-02 | **PARTIALLY FIXED / REGRESSED BY STAGING EXCEPTION** | Guards exist for production demo mode and device binding, but the staging-database override added later allows both on the staging DB. `session-binding-config.test.ts` currently fails 1/3 for this reason. |
| SEC10-03 | **VERIFIED FIXED (code)** | `apps/api/src/routes/admin.ts` releases the claimed discount slot when a payment is rejected (`usedCount` decrement, guarded at 0). Regression tests in `client-preview-fixes.test.ts` (DB-backed, not run here — see §7). |
| FIND-API-001 | **VERIFIED FIXED (code)** | `admin.ts` question delete: existence check → 404, race-safe P2025 handling. DB-backed regression tests exist but were not run. |
| QA-API-004 | **VERIFIED** | Test correction in `77b3afd` (`qa-audit-extra.test.ts`) to the documented anti-enumeration contract. |
| Dependency updates | **PARTIALLY FIXED** | zod 4.6.7 and react-router-dom 7.18.7 applied. `npm audit`: 5 high (deepmerge-ts, effect, prisma via Prisma 6 chain; nodemailer 6.10.1). Fixes require breaking upgrades (prisma 7.10.1, nodemailer 10.6.5) — deferred, not suppressed. |

## 4. Frontend deployment readiness (`samuel-academy-staging`)

- Build command `npm run build`, output `dist`, framework Vite: verified in `apps/web/vercel.json`.
- Local build: **PASS** (`EXIT:0`, Vite 6.36 s, only the pre-existing chunk-size warning).
- Same-origin rewrite verified live through the frontend origin.
- No backend origin and no `VITE_API_URL` reference in web source or the built bundle.
- `VITE_API_URL` is still configured in the Vercel project (Production + Preview + one branch-scoped Preview entry). It is now obsolete and must be removed by the owner; it is no longer read by the code.
- SPA deep links work (`/admin` returns index.html).
- Upload cap logic now keys on `import.meta.env.PROD` (4 MB in production builds, 20 MB in local dev), so the hosted serverless body limit stays respected.
- **Status: READY AFTER MANUAL CONFIGURATION** (remove `VITE_API_URL`; no code blocker).

## 5. Backend deployment readiness (`samuel-academy-staging-api`)

- Entry point `apps/api/api/index.ts` (Express adapter, `bodyParser: false`), `apps/api/vercel.json` rewrites all paths to `/api/index`, includes `unpdf` files. Node engine `>=22.12.0`; the Vercel projects run a modern Node runtime.
- Local build: **PASS** (`EXIT:0`, `prisma generate` + `tsc`). No migration runs during build; `build` = `db:generate && tsc`.
- `TRUST_PROXY` missing; `DEMO_MODE` on; `VITE_API_URL` present but inert (remove); `DATABASE_URL_POOLED` unused by code (remove or ignore); no `SESSION_BINDING_ENABLED` (defaults to ON except on the staging DB).
- Live API on the production domain currently reports `demoMode: true`, and `X-Powered-By: Express` is still exposed (minor).
- **Status: BLOCKED** until the demo-mode/staging-override decision and the environment configuration are resolved.

## 6. Neon database isolation

**NOT VERIFIED.** No Neon CLI, API key, or dashboard access is available in this environment, and connecting to the database is not authorized by this mission. The API does connect to a persistent PostgreSQL with data (live catalog responses), but its project/branch identity cannot be confirmed from here. Manual checks are listed in the deployment checklist. Do not claim staging/production isolation without evidence.

## 7. Test results (executed)

| Check | Command | Result |
|---|---|---|
| Web build | `npm run build -w apps/web` | **EXIT 0** |
| API build | `npm run build -w apps/api` | **EXIT 0** |
| Targeted non-DB tests | `npx cross-env NODE_ENV=test tsx --test --test-concurrency=1 tests/trust-proxy-config.test.ts tests/session-binding-config.test.ts tests/demo-mode-remediation.test.ts tests/routing-and-exposure.test.ts` | **22 tests, 20 pass, 2 fail, 0 skipped** |
| ├ `trust-proxy-config.test.ts` | | 4/4 pass |
| ├ `session-binding-config.test.ts` | | 2/3 pass — fails: production no longer refuses the staging database |
| ├ `demo-mode-remediation.test.ts` | | 7/7 pass |
| └ `routing-and-exposure.test.ts` | | 7/8 pass — fails: stale assertion expecting a demo section on Landing |
| Dependency audit | `npm audit` | **5 high** (Prisma chain ×3 packages, nodemailer) |
| Frontend bundle scan | scan of `apps/web/dist` | demo credential strings present; no API origin; no `VITE_API_URL` |
| Full DB-backed suite | `npm test -w apps/api` | **NOT RUN** — `tests/setup.ts` executes `prisma migrate deploy` against `TEST_DATABASE_URL`, which this mission forbids. |

## 8. Remaining security risks

1. Demo mode is forced ON when the API uses the `samuel_academy_staging` database, so demo admin credentials remain valid on the live production URL.
2. Demo credential strings ship in the frontend bundle (runtime-gated).
3. `TRUST_PROXY` unset: rate limiting keys on the Vercel proxy address (shared bucket / possible lockout), single-instance limiter anyway.
4. 5 high npm advisories (Prisma chain, nodemailer 6.10.1).
5. `X-Powered-By: Express` header (low).
6. Unknown `/api/*` routes return 401 instead of 404 (info).
7. Neon branch isolation unverified.
8. DAST not performed; independent human security review not performed.
9. Vercel Deployment Protection status not verified; the app is publicly reachable.

## 9. Exact manual actions required from the owner

1. **Neon**: confirm project/branch/database identity and that Client Preview does not point at production data (dashboard checks in the checklist). Provide the verified database name (never the URL) to the deployment decision.
2. **API project env**: set `DEMO_MODE=false`; set `TRUST_PROXY=1`; verify `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `PAYMENT_INSTAPAY`, `PAYMENT_EWALLET`, `WEB_ORIGIN` (exact frontend origin); remove the inert `VITE_API_URL`; remove or ignore `DATABASE_URL_POOLED`.
3. **Decide the staging-database override**: either point the API at a database whose name is not `samuel_academy_staging`, or accept demo mode (then R2 stays open), or approve a code change that removes the override for production.
4. **Web project env**: remove `VITE_API_URL` from Production, Preview, and the branch-scoped entry.
5. **Rotate** the previously exposed demo/admin credentials and confirm no known default credentials remain valid.
6. Enable Vercel Deployment Protection until live verification is complete.
7. Deploy API first, verify `/api/health` and `/api/auth/config` (`demoMode:false`), then deploy/promote the frontend; run the smoke tests.
8. Schedule DAST and an independent human security review; decide on nodemailer/Prisma upgrades.
9. Repair the two stale/failing tests (or the staging override they guard) before calling the suite green.

## 10. Final verdict

**BLOCKED** for Client Preview. Unblock path: §9 items 1–5 and 9, then re-run this audit. No cloud, database, or deployment state was changed during this audit.

## 11. Update 2026-12-09 - Security Regression Remediation

This section supersedes §3–§5, §7–§10 where they differ.

### Root causes and fixes (code only)
- **Staging demo override (R2 / SEC10-02):** `apps/api/src/lib/config.ts` derived `demoMode` from the database name (`isStagingDatabase || DEMO_MODE !== 'false'`) and exported `stagingDemoOverride`. Removed. `DEMO_MODE` is explicit configuration: in production it must be exactly `false` (missing, `true`, or any other value fails closed). The database name can no longer enable or disable demo mode.
- **Device binding (SEC10-02):** `SESSION_BINDING_ENABLED` now defaults to `true` for every database. It may be set to `false` explicitly, but production rejects that. The staging-database bypass is gone. Existing sessions whose user has no bound device (`sessionDeviceId = null`) keep working; binding applies on the next login.
- **Public demo credentials (R2):** removed the hardcoded demo account list and both quick-fill blocks from `apps/web/src/pages/Login.tsx`. No demo email/password literal remains in `apps/web/src` or in the built `apps/web/dist` bundle.
- **X-Powered-By:** `app.disable('x-powered-by')` added in `apps/api/src/app.ts`.
- `apps/api/scripts/bootstrap-admin.ts` no longer uses the removed staging override.

### Status after this update
| Item | Status |
|---|---|
| Database name overriding `DEMO_MODE` | **VERIFIED FIXED** (config regression tests) |
| Production rejects demo mode | **VERIFIED FIXED** (config regression tests) |
| Demo credentials in web source and bundle | **VERIFIED FIXED** (source scan + dist scan test) |
| Device binding default and production guard | **VERIFIED FIXED** (config tests); runtime device-binding tests are DB-backed and were not run |
| `TRUST_PROXY` code | **VERIFIED FIXED**; Vercel value still **BLOCKED BY MANUAL ACTION** |
| `VITE_API_URL` in code | **VERIFIED FIXED** (no references); Vercel entries still **BLOCKED BY MANUAL ACTION** |
| Neon isolation | **NOT VERIFIED** |
| Dependency advisories | **NOT FIXED** - 5 high; only major upgrades available (Prisma 7, nodemailer 10), deferred |
| DAST / independent human review | **OUTSTANDING** |

### Test evidence (executed 2026-12-09)
- `npm run build -w apps/web` -> EXIT 0
- `npm run build -w apps/api` -> EXIT 0
- `npx cross-env NODE_ENV=test tsx --test --test-concurrency=1 tests/trust-proxy-config.test.ts tests/session-binding-config.test.ts tests/demo-mode-remediation.test.ts tests/routing-and-exposure.test.ts tests/admin-config.test.ts` -> 35 tests, 35 pass, 0 fail
- Full DB-backed suite not run: `tests/setup.ts` runs `prisma migrate deploy`.

### Verdict
**READY FOR NEXT REVIEW** - code remediation is complete and locally verified, but Client Preview deployment is still gated on the manual Vercel/Neon actions and live verification. This does not certify deployment readiness.
