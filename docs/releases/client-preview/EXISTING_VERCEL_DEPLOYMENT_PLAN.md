# Existing Vercel Deployment Plan (NO DEPLOYMENT PERFORMED)

Scope: deploy the remediated `release/client-preview` code to the **two existing Vercel projects only**. Create no new Vercel or Railway project, do not move the backend or Neon, do not change database branches, and run no migrations/seeds. All cloud actions below require explicit owner approval and must be executed by the owner.

## Existing projects (from audit, unchanged)

| Project | ID | Production URL | Notes |
|---|---|---|---|
| `samuel-academy-staging` | `prj_14S660gqBENdEXaWCWodFansofdF` | `https://samuel-academy-staging.vercel.app` | Vite static frontend; remediated `apps/web/vercel.json` adds the same-origin `/api` rewrite |
| `samuel-academy-staging-api` | `prj_381kRehce7F0V4iuVFZMzVAniwsh` | `https://samuel-academy-staging-api.vercel.app` | Express 4 via `apps/api/api/index.ts` serverless function; `apps/api/vercel.json` unchanged |

Deployed prod builds currently predate all Batch A–D fixes. The release branch HEAD is `ee33fc8`; local working tree additionally contains the remediation changes in this task (not yet committed or pushed).

## Step 0 — owner preconditions (before any deploy)

1. Commit/review the remediation diff on `release/client-preview` and push only if the owner approves (`git push` is forbidden without approval; agent did not push).
2. In the **API project** environment (Production and any protected Preview), set: `DEMO_MODE=false`, `TRUST_PROXY=1`, real `ADMIN_EMAIL`/`ADMIN_PASSWORD`, real `PAYMENT_INSTAPAY`/`PAYMENT_EWALLET`, correct `WEB_ORIGIN` (explicit frontend origin, no `*`), `DATABASE_URL` pointing at the intended production/verified staging DB. Never print values.
3. Rotate the previously published admin/student passwords and any related `JWT_SECRET`; do not reuse the exposed credentials.
4. In the **web project** environment, remove `VITE_API_URL` (the browser now uses relative `/api`). A stale value must not contain the separate backend origin.
5. Confirm Root Directory / Build Command in both projects match the repo layout (`apps/web`, `apps/api`). The Vercel CLI did not expose these in the audit; verify manually.

## Step 1 — deploy the API project first

- Deploy existing project `samuel-academy-staging-api` from the reviewed commit.
- `apps/api/vercel.json` and `apps/api/api/index.ts` must remain unchanged; expected build artefact is the `index` lambda in `iad1`.
- Smoke check: `GET /api/health` → 200 JSON; `GET /api/auth/config` → `demoMode:false`; `X-Powered-By` may still be present (known low-severity item, not a blocker here).

## Step 2 — deploy the frontend project second

- Deploy existing project `samuel-academy-staging` from the same reviewed commit.
- `apps/web/vercel.json` must contain the API rewrite **before** the SPA fallback.
- Smoke check: `GET https://samuel-academy-staging.vercel.app/api/health` → 200 JSON (not HTML); deep links (`/login`, `/admin`) still serve the SPA.

## Step 3 — verification and rollback

- Run the full checklist in `POST_DEPLOYMENT_VERIFICATION.md` against the deployed commit.
- If `/api` returns HTML, the rewrite was not applied — re-check the deployed `vercel.json`, not DNS.
- If auth breaks, check that `WEB_ORIGIN` still lists the frontend origin and cookies arrive host-only on the frontend domain.
- Rollback = redeploy the previous deployment of the same existing project from the Vercel dashboard; do not create a new project.

## Explicitly not done by this task

- No `vercel deploy`, no `git push`, no Vercel env/setting changes, no Railway files activated, no Neon writes, no branch/DB changes, no dependency upgrades beyond the already committed Batch D changes.
