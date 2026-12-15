# Client Preview Deployment Checklist

Manual procedure for the **two existing** Vercel projects. Do not create a new project, do not move the backend, do not change the Neon branch without approval. Every cloud action is performed by the owner; the agent does not deploy or change settings.

- Frontend project: `samuel-academy-staging` → `https://samuel-academy-staging.vercel.app`
- API project: `samuel-academy-staging-api` → `https://samuel-academy-staging-api.vercel.app`
- Database: existing Neon PostgreSQL (identity to be verified)
- Branch: `release/client-preview`

## Step 0 — Pre-flight (repository)

- [ ] `git status` shows the intended HEAD (`4389e4f` or later reviewed commit) and no unexpected modified tracked files.
- [ ] `apps/web/vercel.json` contains the `/api/:path*` rewrite to `https://samuel-academy-staging-api.vercel.app/api/:path*` **before** the `/(.*)` SPA fallback, and no Railway origin.
- [ ] `apps/web/src/lib/api.ts` has `const BASE = '';` and no `VITE_API_URL` reference.
- [ ] No `RAILWAY_ORIGIN_PLACEHOLDER` in any tracked file.
- [ ] Builds pass locally: `npm run build -w apps/web` and `npm run build -w apps/api`.
- [ ] Fix the two failing tests (staging-database guard test, stale Landing demo test) or record an explicit accepted decision.

## Step 1 — Temporary access protection

- [ ] Enable Vercel Deployment Protection (or a password) on the frontend project until live verification is complete. Do not rely on hidden UI elements as a security control.
- [ ] Rotate every credential that was exposed on a public deployment (demo student, demo admin, any shared password).
- [ ] Confirm the old credentials no longer authenticate.

## Step 2 — Backend environment (`samuel-academy-staging-api`)

Set/verify (values are entered only in the Vercel dashboard; never paste them into docs or chat):

- [ ] `DEMO_MODE=false`
- [ ] `TRUST_PROXY=1` (exactly one trusted Vercel proxy hop; alternative `true` only if Vercel is confirmed as the sole header writer)
- [ ] `NODE_ENV=production`
- [ ] `DATABASE_URL` → intended verified Neon database (must not be `samuel_academy_staging` if demo mode must be off; the code forces demo mode ON for that database name)
- [ ] `JWT_SECRET` → long random value (≥32 chars in production)
- [ ] `ADMIN_EMAIL` / `ADMIN_PASSWORD` → real, non-demo, strong values (≥12 chars, not `Admin@12345`)
- [ ] `PAYMENT_INSTAPAY` / `PAYMENT_EWALLET` → real preview instructions, not `DEMO…`/`01000000000`
- [ ] `WEB_ORIGIN=https://samuel-academy-staging.vercel.app` (exact origin, no `*`)
- [ ] `GOOGLE_CLIENT_ID` (only if Google sign-in is required)
- [ ] Optional: SMTP/`MAIL_FROM`/`APP_URL` for approval emails; `AI_*` only if exam import AI is required
- [ ] **Remove** `VITE_API_URL` (inert on the API project)
- [ ] **Remove or ignore** `DATABASE_URL_POOLED` (unused by code)
- [ ] Do **not** set `SESSION_BINDING_ENABLED=false` unless the staging-database exception is intentionally accepted.

## Step 3 — Backend deployment

- [ ] Confirm the project is `samuel-academy-staging-api` and the source is `release/client-preview`.
- [ ] Deploy the reviewed commit (preview first, then promote) only after owner approval.
- [ ] Do not run migrations automatically; `npm run build` is `prisma generate && tsc` only.
- [ ] Verify `GET /api/health` → 200 `{"ok":true,"service":"samuel-academy-api"}`.
- [ ] Verify `GET /api/auth/config` → `demoMode:false`.
- [ ] Verify logs show no configuration-guard crash.

## Step 4 — Frontend environment (`samuel-academy-staging`)

- [ ] Remove `VITE_API_URL` from Production, Preview, and the branch-scoped Preview entry.
- [ ] Confirm no frontend secret exists (the web project needs no secrets).
- [ ] Confirm build command `npm run build`, output `dist`, framework Vite, root directory `apps/web` (as configured).
- [ ] Confirm the same-origin rewrite is committed on the branch being deployed.

## Step 5 — Frontend deployment

- [ ] Deploy only after the backend is verified.
- [ ] Confirm the deployed bundle is the new one (asset hash changes).
- [ ] Do not create another project.

## Step 6 — Live verification

Run the smoke tests in `docs/CLIENT_PREVIEW_SMOKE_TESTS.md` (same-origin API routing, login/logout, cookies, `/api/auth/me`, permissions, course/PDF access, exam flow, payment review). No destructive tests, no real payments.

## Rollback guidance

1. Keep the previous production deployment reference before promoting. In Vercel: project → Deployments → previous Ready production deployment → **Promote to Production** (or `vercel rollback` for the project).
2. Roll the API back first if it is unhealthy, then the frontend, so the frontend never points at a broken upstream.
3. Environment changes are not part of a rollback of code; restore previous variable values manually if a config change caused the failure.
4. Database changes: none are performed by this procedure. If a migration was run outside it, follow the Neon PITR/branch restore process with the owner.
5. Re-run `/api/health` and the smoke checklist after any rollback.

## Update 2026-12-09 - required changes after the security regression remediation

Apply these before the next deployment; the API now fails closed if they are wrong.

1. **API project (`samuel-academy-staging-api`) - set `DEMO_MODE=false` BEFORE deploying.** The new code refuses to start in production when `DEMO_MODE` is missing or `true`. Do not deploy with `DEMO_MODE=true`.
2. **Do not set `SESSION_BINDING_ENABLED=false`** in the API project. Device binding now defaults to on for every database, and production rejects an explicit off switch.
3. **Set `TRUST_PROXY=1`** in the API project (one Vercel proxy hop). Use `true` only if Vercel is the only writer of forwarded headers.
4. **Web project: remove `VITE_API_URL`** from Production, Preview, and the branch-scoped Preview entry. The app calls relative `/api` through the same-origin rewrite.
5. **API project: remove the inert `VITE_API_URL`.** `DATABASE_URL_POOLED` is unused by code (remove or ignore).
6. After deploying both projects, confirm `/api/auth/config` returns `demoMode:false` and the login page shows no demo account cards.
7. Neon identity/isolation still requires the dashboard checks in the audit; do not claim it is verified without evidence.
