# Phase Zero — Remediation Baseline

**Mission:** Samuel Academy — Security Remediation & Existing Deployment Stabilization
**Date:** 2026-12-07
**Mode:** Remediation (not rebuild). No cloud changes, no deployment, no database writes.

---

## 1. Repository state at baseline

| Item | Value |
|---|---|
| Repository | `D:\samuel-academy` |
| Branch | `release/client-preview` |
| HEAD | `ee33fc811843d98369da0b6ffe6ce55b2ab04c5a` |
| HEAD subject | `fix(deps): upgrade react-router-dom 6.30.6 -> 7.18.7 (Batch D)` |
| Baseline commit (pre-fix) | `278c092612c9fe47686e51439bc7a163330a91ed` |
| Staged changes | none |

### Tracked modifications present before remediation
| File | State | Owner |
|---|---|---|
| `.env.example` | modified (uncommitted) | earlier Railway/env prep — intended, preserved |
| `apps/web/vercel.json` | modified (uncommitted) | earlier Railway prep with `RAILWAY_ORIGIN_PLACEHOLDER` — **must be replaced by this mission** |

### Untracked files present before remediation
`_tmp_auth_probe.mjs`, `_tmp_q.mjs`, `docs/qa/`, `docs/releases/`, `mcp-config-patch.jsonc`, `outputs/`, `railway.json` — all pre-existing, all preserved. None were created by this mission's code changes.

**No unexpected modifications or conflicting branch were detected.** No reset or clean was performed.

---

## 2. Railway preparation files (rejected architecture)

| File | Status | Action |
|---|---|---|
| `apps/web/vercel.json:9` | `"destination": "https://RAILWAY_ORIGIN_PLACEHOLDER/api/:path*"` | Replace with same-origin rewrite to the existing API project; remove placeholder |
| `railway.json` | untracked, leftover from prep task | Leave untouched (not part of active architecture) |

Confirmed: `RAILWAY_ORIGIN_PLACEHOLDER` still exists and is **not deployed** (the live frontend has no API rewrite; see §4).

---

## 3. Deployment configuration at baseline

- `apps/web/vercel.json` (modified): Vite framework, `npm run build`, `dist`, rewrite `/api/:path*` → Railway placeholder (first), `/(.*)` → `/index.html` (SPA fallback).
- `apps/api/vercel.json` (tracked, unmodified): rewrite `/(.*)` → `/api/index`; function `api/index.ts` with `includeFiles` for `unpdf`.
- `apps/api/api/index.ts` (tracked, unmodified): Express app served as a Vercel serverless function; all routes under `/api`.
- Vite dev server proxies `/api` → `http://localhost:4000` (`apps/web/vite.config.ts`), so relative `/api` already works locally.

---

## 4. Live architecture re-verified (safe GETs only)

| Check | Result |
|---|---|
| `GET https://samuel-academy-staging.vercel.app/api/health` | `200 text/html` → deployed frontend has **no** API rewrite (original SPA catch-all only) |
| `GET https://samuel-academy-staging-api.vercel.app/api/health` | `200`, HSTS `max-age=31536000; includeSubDomains`, `X-Powered-By: Express` |
| `GET …/api/auth/config` | `200`, `demoMode: true` → public demo mode still live |
| CORS allowed origin | `ACAO` echoes frontend origin, `ACAC: true` |
| CORS `https://evil.example` | no `ACAO` |
| `GET https://samuel-academy-staging.vercel.app/login` | `200`, RTL HTML |

Architecture is unchanged from the audit. Nothing in the cloud was modified by this mission.

---

## 5. Remediation targets confirmed against source

| ID | Finding | Where it lives | Planned fix |
|---|---|---|---|
| R2 | Public demo credentials + demo mode exposed | `apps/web/src/pages/Login.tsx`, `apps/web/src/pages/Landing.tsx`, `apps/api/src/lib/config.ts`, `apps/api/src/routes/auth.ts` | Remove credential UI, keep local-dev workflow, add non-demo login guard + tests |
| R1 | Cross-origin cookie delivery | `apps/web/vercel.json`, `apps/web/src/lib/api.ts` | Same-origin `/api` rewrite to existing API host; browser uses relative URLs only |
| R5 | `TRUST_PROXY` unset behind Vercel | `apps/api/src/lib/config.ts`, `apps/api/src/app.ts` | Already implemented; verify + document exact env value; tests exist |
| R4 | Deployed build predates fixes | git/tags | Verify branch contents; write deployment plan; **do not deploy** |

---

## 6. Safety attestation for Phase Zero

- No deployment performed.
- No GitHub push performed.
- No Vercel or Neon setting changed.
- No database migration, seed, or record modification performed.
- No secret or credential value printed.
- No existing preview server killed.
- Working tree preserved (no reset/clean).

**Verdict of Phase Zero:** Safe to proceed to approved remediation. No blocking surprises.
