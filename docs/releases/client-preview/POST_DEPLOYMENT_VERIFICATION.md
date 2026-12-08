# Post-Deployment Verification — Owner Runbook

Run these checks **after** the owner deploys the two existing Vercel projects. Every check must pass before R1/R2/R4 are marked closed. Never print secrets; use curl/iOS/browser only for public responses.

## A. Same-origin API proxy (R1)

```bash
curl -sS -o api.json -w '%{http_code} %{content_type}\n' https://samuel-academy-staging.vercel.app/api/health
# expect: 200 application/json ; api.json = {"ok":true,"service":"samuel-academy-api"}
curl -sS https://samuel-academy-staging.vercel.app/api/auth/config
# expect: JSON with demoMode:false
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://samuel-academy-staging.vercel.app/api/definitely-not-a-route
# expect: API JSON (known contract: 401), NOT text/html
```

- Browser Network tab: all API calls go to `https://samuel-academy-staging.vercel.app/api/...`; no `*-api.vercel.app` request, no `/api/api/...`.
- Query strings preserved: call a paginated endpoint with `?page=1` through the frontend origin.
- Non-GET preserved: submit a login/POST with a body and verify status/body equals the direct API response.
- Response headers: `Cache-Control: no-store` on `/api/*`; `Set-Cookie` reaches the browser with `HttpOnly; Secure; SameSite=Lax`, host-only (no `Domain=`).

## B. Demo-mode closure (R2)

```bash
curl -sS https://samuel-academy-staging-api.vercel.app/api/auth/config | grep demoMode
# expect: "demoMode":false
curl -sS https://samuel-academy-staging.vercel.app/login | grep -E 'Student@|Admin@'
# expect: no matches (also check / and the deployed JS bundles)
```

- Attempt each previously published credential pair via the UI: all must return 401 after rotation.
- Confirm Deployment Protection / access restriction is active if the site must not be publicly reachable.
- Confirm real payment details, not DEMO placeholders, are returned by `/api/auth/config` to an authorized user.

## C. Auth, cookies, device binding, CSRF (R1/R5)

- Login as a normal student: `sa_device` and session cookie are set on the **frontend** host; refresh keeps the session; logout clears them.
- Open a second browser profile with the same account: device-binding challenge appears (binding is enforced).
- Admin route as a student: 403/redirect; admin actions still work for an admin.
- Cross-site POST to a state-changing endpoint without the frontend origin: rejected (SameSite/CORS posture intact).
- Private media/PDF URL opens for an authorized user and 401s when logged out.

## D. Rate limiting behind the proxy (R5)

- Confirm API project env contains `TRUST_PROXY=1` (or documented alternative `true`).
- From two distinct client IPs, trigger the login-failure limit: each IP gets its own bucket; a spoofed `X-Forwarded-For` from one client does not grant an unlimited bucket (Vercel overwrites this header).
- Check API logs for plausible client IPs rather than a single proxy IP.

## E. Existing functionality (regression)

Verify student enrollment/course access, lecture progression, exam start/submit/retake rules, subscription/payment request + admin approval, discount capacity release on rejection, file upload/download, and admin question deletion returns 404 for a missing id.

## F. Neon database isolation (NOT VERIFIED — owner action)

No authorized read-only connection was available to the agent and no `DATABASE_URL` was printed. In the Neon dashboard, record: project name/ID, branch name, database name, role, and whether this branch is production or staging. If given a read-only SQL console, run only:

```sql
SELECT current_database(), current_user, version();
```

Confirm the API's `DATABASE_URL` points to the intended branch and that staging-vs-production separation is real. `DATABASE_URL_POOLED` is currently unused by code (informational). Do not claim isolation verified until this evidence exists.

## G. Closure matrix

| Item | Closed when |
|---|---|
| R2 | `demoMode:false` live, no published credentials anywhere, rotation + access restriction confirmed, 401 on old credentials |
| R1 | frontend-origin `/api/health` returns JSON, cookies first-party, device binding and private media work, no `/api/api` |
| R5 | `TRUST_PROXY` set on existing API project and rate-limit probe passes |
| R4 | both existing projects deployed from the reviewed commit, Batch A–D behavior present |
| Neon | dashboard/SQL evidence recorded; otherwise remains **NOT VERIFIED** |

After all applicable checks pass, update `REMEDIATION_REPORT.md` and the checklist with the evidence and new verdict. Until then: **PARTIALLY COMPLETE — MANUAL ACTIONS REQUIRED**.
