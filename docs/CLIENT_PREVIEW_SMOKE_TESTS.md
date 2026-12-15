# Client Preview Smoke Tests

Safe, read-only-first verification after deployment. Do not run destructive tests, do not make real payments, do not delete data.

## A. Frontend origin

| # | Check | Command / action | Expected |
|---|---|---|---|
| A1 | Homepage loads | Open `https://samuel-academy-staging.vercel.app/` | 200, Arabic/English UI, no console errors (except expected 401 on `/api/auth/me` when logged out) |
| A2 | Login page | Open `/login` | 200; demo quick-fill is hidden when `demoMode:false` |
| A3 | SPA deep link | Open `/admin` while logged out | index.html served, app redirects to login (not a 404) |
| A4 | Language toggle | Switch AR/EN | Text changes, no `???`/mojibake anywhere |

## B. Same-origin API routing

| # | Check | Command | Expected |
|---|---|---|---|
| B1 | Health through frontend | `GET https://samuel-academy-staging.vercel.app/api/health` | 200 JSON `{"ok":true,...}`, `Cache-Control: no-store` |
| B2 | Config through frontend | `GET .../api/auth/config` | 200 JSON; **`demoMode:false`** for Client Preview |
| B3 | No duplicate prefix | Inspect network tab | Requests are `/api/...`, never `/api/api/...` |
| B4 | SPA fallback does not capture API | `GET .../api/definitely-not-a-route` | API JSON error (401/404), never `text/html` |
| B5 | Query string | `GET .../api/health?probe=1` | 200 JSON (query reaches upstream) |
| B6 | Set-Cookie through proxy | DevTools → Application → Cookies after first API call | `sa_device` on the frontend host, `HttpOnly; Secure; SameSite=Lax`, `Path=/` |
| B7 | No caching | Response headers | `Cache-Control: no-store` on API responses |

## C. Authentication and session

| # | Check | Expected |
|---|---|---|
| C1 | Register a test student | Pending state shown; no duplicate-email disclosure |
| C2 | Login (real test account) | Redirect to `/app`; token in sessionStorage; `sa_device` cookie present |
| C3 | Refresh page | Session persists |
| C4 | `GET /api/auth/me` | 200 with the user |
| C5 | Logout | Token cleared; cookies cleared; redirect to login |
| C6 | Second browser/profile login with the same account | Device binding enforced (or explicitly off only on the accepted staging DB) |
| C7 | Wrong password × several times | Rate limit responds with 429 after the configured limit |

## D. Authorization

| # | Check | Expected |
|---|---|---|
| D1 | Student opens `/admin` directly | Blocked |
| D2 | Student calls an admin API endpoint | 403 |
| D3 | Anonymous calls a protected endpoint | 401 |
| D4 | Object-level check: student requests another student's record/file id | 403/404, never the data |

## E. Learning features

| # | Check | Expected |
|---|---|---|
| E1 | Catalog lists subjects/courses | Data loads |
| E2 | Course page shows units, lessons, exams organized | Numbered structure, exams visible |
| E3 | Open a lesson, mark complete | Progress updates once |
| E4 | Open a locked exam | Unlock message / purchase link, not a generic error |
| E5 | Take an exam, submit | Attempt recorded, result shown |
| E6 | Results page | Grade and answers shown |

## F. Files and media

| # | Check | Expected |
|---|---|---|
| F1 | Open a lesson PDF while logged in | PDF renders/downloads |
| F2 | Open a protected media URL without login | 401/403 |
| F3 | Upload an oversized file | Friendly 413 message (4 MB cap in production build) |
| F4 | Upload a valid small file (admin) | Stored and served |

## G. Payment workflow (no real money)

| # | Check | Expected |
|---|---|---|
| G1 | Submit a payment request with fake reference | Created as PENDING |
| G2 | Admin reviews → approve | Subscription activates, student notified |
| G3 | Admin reviews → reject | Discount slot released, student notified |
| G4 | Payment instructions | Real preview values (not `DEMO - …` when `demoMode:false`) |

## H. Failure interpretation

| Symptom | Likely cause |
|---|---|
| `/api/health` returns HTML | Rewrite missing or ordered after the SPA fallback |
| 502/504 from frontend origin | Upstream API deployment unhealthy |
| `demoMode:true` after deploy | `DEMO_MODE` is not `false` (the database name no longer forces demo mode; the API now fails closed at boot if `DEMO_MODE` is missing or `true` in production) |
| Everyone gets 429 | `TRUST_PROXY` not set behind the Vercel proxy |
| Cookies missing | Check Set-Cookie through the proxy; host-only cookie on the frontend host is expected |
| API crashes at boot | Configuration guard; read the Vercel function logs (never paste secrets) |

## I. Security regression checks (added 2026-12-09)

| # | Check | Expected |
|---|---|---|
| I1 | Open `/login` | No demo account cards, no demo email addresses, no demo passwords |
| I2 | `GET /api/auth/config` through the frontend origin | 200 JSON with `demoMode:false` |
| I3 | Inspect any API response header | No `X-Powered-By` |
| I4 | Log in, then open a protected page | Session persists; `sa_token`/`sa_device` cookies are first-party on the frontend origin |
| I5 | Log in from a second browser/device | The previous session is invalidated or the new device is bound on login; no silent takeover |
| I6 | Send 11 bad login attempts from one client | Rate limiting responds (429) based on the real client IP when `TRUST_PROXY=1` |
| I7 | Forged `X-Forwarded-For` with `TRUST_PROXY=1` | Cannot bypass the per-client rate limit |
| I8 | Visit `/admin` as a student | Blocked by role authorization |
| I9 | Open a private PDF/media link unauthenticated | 401; authenticated owner gets the file |

## J. Device binding and session lifecycle (added 2026-12-09)

Expected results for the authentication/private-file scenarios reviewed in `apps/api/src/lib/auth.ts`, `apps/api/src/routes/files.ts` and `apps/api/tests/auth-mocked.test.ts`.

| # | Scenario | Expected result |
|---|---|---|
| J1 | Existing legacy unbound session (`sessionDeviceId = null`) | JSON API requests keep working until the 7-day JWT expiry; the next login, logout, password change or admin unbind revokes it. It is not indefinite. |
| J2 | Newly bound session (login with a valid signed device cookie) | Login succeeds; `sessionVersion` increments; the token carries the new `sv`/`did`; every older token is rejected with 401. |
| J3 | Second-device login while the account is bound elsewhere | 403 until the first device logs out or an admin unbinds the device. No silent takeover. |
| J4 | Invalid or missing device cookie | Login refused (401); requests on a bound account refused (401). A forged `X-Device-Id` header is ignored. |
| J5 | Private media/file access | Unauthenticated 401; bound owner with the matching device cookie gets the file; a legacy unbound session is rejected (fail-closed) until re-login. |
| J6 | Logout and session invalidation | `sa_token` cleared, `sessionVersion` incremented, device binding released; the old token is rejected on the next request. The `sa_device` browser cookie is kept so another account can bind to the same browser. |
