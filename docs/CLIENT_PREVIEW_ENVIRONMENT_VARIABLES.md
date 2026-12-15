# Client Preview Environment Variables

Names and safe expected configuration only. **Never store actual secret values in this file.**

Legend: R = required, C = conditionally required, O = optional, X = obsolete/remove.

## API project — `samuel-academy-staging-api`

| Variable | Status | Purpose | Safe configuration |
|---|---|---|---|
| `DATABASE_URL` | R | Prisma datasource | Secret. Verified Neon connection string for the intended branch. Never print it. Must not be the demo DBs `samuel_academy`/`samuel_academy_test` in production. If the database name is `samuel_academy_staging`, demo mode is forced ON and device binding defaults OFF. |
| `JWT_SECRET` | R | Signs session/device tokens | Secret, ≥32 random chars in production, not a placeholder |
| `WEB_ORIGIN` | R | CORS allowlist | `https://samuel-academy-staging.vercel.app` exactly (no `*`) |
| `NODE_ENV` | R | Production guards | `production` on the production deployment |
| `DEMO_MODE` | R | Demo logins/payment placeholders | `false` for Client Preview |
| `TRUST_PROXY` | R | Express client IP behind Vercel | `1` (one trusted proxy hop). `true` only if Vercel is the sole header writer; unset = shared rate-limit bucket |
| `ADMIN_EMAIL` | C | Bootstrap admin | Required when demo mode is off; real address, not a demo student |
| `ADMIN_PASSWORD` | C | Bootstrap admin | Required when demo mode is off; ≥12 chars, not `Admin@12345` |
| `PAYMENT_INSTAPAY` | C | Payment instructions | Required when demo mode is off; real preview alias, not `DEMO…`/`01000000000` |
| `PAYMENT_EWALLET` | C | Payment instructions | Same rule |
| `GOOGLE_CLIENT_ID` | O | Google sign-in | Public client id; button hidden when empty |
| `AI_API_KEY` / `OPENAI_API_KEY` | O | Exam-import answer keys | Secret; only if the feature is needed |
| `AI_PROVIDER` / `AI_MODEL` / `AI_BASE_URL` | O | AI provider routing | Non-secret unless a custom base URL embeds credentials |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` | O | Approval email | `SMTP_PASS` is secret; skip to disable mail safely |
| `APP_URL` | O | Links in emails | Defaults to `WEB_ORIGIN` |
| `UPLOAD_DIR` | O | Upload storage path | On serverless, ephemeral only; document the limitation |
| `MAX_UPLOAD_BYTES` / `MAX_MEDIA_BYTES` | O | Upload limits | Defaults are fine |
| `PORT` | X | Local dev only | Vercel does not need it; harmless |
| `DATABASE_URL_POOLED` | X | Not read by code | Remove or ignore |
| `VITE_API_URL` | X | Inert on the API project | Remove |
| `SESSION_BINDING_ENABLED` | O | Device binding override | Leave unset (ON by default except staging DB). Never `false` on a real production DB |
| `DEMO_PAYMENT_INSTAPAY` / `DEMO_PAYMENT_EWALLET` | O | Demo fallbacks | Only meaningful in demo mode |

## Frontend project — `samuel-academy-staging`

| Variable | Status | Purpose | Safe configuration |
|---|---|---|---|
| `VITE_API_URL` | X | Old cross-origin API base | **Remove from Production, Preview, and the branch-scoped Preview entry.** The browser now uses relative `/api` via the same-origin rewrite. No other variable is required. |

## Rules

- The frontend must contain **no secrets**. `VITE_*` values are embedded in the public bundle.
- Do not add variables the code does not read; do not rename existing ones without a code change.
- After changing variables, redeploy and verify `/api/auth/config` returns `demoMode:false`.

## Update 2026-12-09 - corrections after the security regression remediation

| Variable | Project | Corrected requirement |
|---|---|---|
| `DEMO_MODE` | API | **Required in production, must be `false`.** The code no longer derives demo mode from the database name, and production refuses to start if it is missing, `true`, or any other value. |
| `SESSION_BINDING_ENABLED` | API | Optional; defaults to `true` on every database. `false` is accepted only as explicit config and is **rejected in production**. Do not set it for Client Preview. |
| `TRUST_PROXY` | API | Set to `1` behind the Vercel proxy (the app trusts one hop). Valid values: `true`, `false`, or a non-negative integer. |
| `VITE_API_URL` | Web | **Obsolete - remove** from Production, Preview, and the branch-scoped Preview entry. The browser uses relative `/api` through the same-origin rewrite. |
| `VITE_API_URL` | API | **Obsolete - remove** (it was never read there). |
| `DATABASE_URL_POOLED` | API | Not read by the code; remove or ignore. |

Nothing else changes. `DATABASE_URL` must still point at the intended isolated Neon database (identity `NOT VERIFIED`).
