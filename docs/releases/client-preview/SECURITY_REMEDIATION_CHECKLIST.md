# Security Remediation Checklist — Samuel Academy

Status key: ✅ code complete · ⏳ owner cloud action required · ❌ not verified / open

| # | Control / issue | Code | Cloud / live | Evidence to close |
|---|---|---|---|---|
| R2-1 | Production refuses `DEMO_MODE=true` (and any value other than exact `false`) | ✅ `apps/api/src/lib/config.ts` guard verified by 3 tests | ⏳ owner must set `DEMO_MODE=false` on existing API project | deployed `/api/auth/config` → `demoMode:false` |
| R2-2 | No demo credentials in public UI | ✅ removed from `Login.tsx`, `Landing.tsx`; 7 tests + static scan | ⏳ deploy required | deployed HTML/JS contain no published pairs |
| R2-3 | Published demo credentials cannot authenticate in production mode | ✅ deny-list guard in `auth.ts` + test | ⏳ deploy + rotation required | 401 for every published pair after deploy |
| R2-4 | Safe local demo workflow preserved | ✅ demo mode unaffected (`config.demoMode` gate) | — | local `DEMO_MODE=true` login still works |
| R2-5 | No admin secrets in frontend bundles | ✅ bundle scan clean; `/api/auth/config` has no admin fields | ⏳ recheck deployed bundle | deployed bundle scan clean |
| R2-6 | Missing production config fails closed | ✅ production requires admin/payment, real DB, device binding | ⏳ owner must supply real values | deploy succeeds only with valid config |
| R2-7 | Public access restricted / credentials rotated | ❌ agent cannot do this | ⏳ owner: Deployment Protection + rotate passwords/JWT | owner confirmation + live protection check |
| R1-1 | Same-origin `/api` rewrite to existing API project | ✅ `apps/web/vercel.json` (API rewrite before SPA fallback) | ⏳ deploy web | `GET frontend/api/health` → 200 JSON |
| R1-2 | No Railway placeholder in active config | ✅ removed from `apps/web/vercel.json`; test asserts | — | static test green |
| R1-3 | Browser uses relative `/api`; no separate backend origin | ✅ `BASE=''`, test + bundle scan | ⏳ remove stale `VITE_API_URL` from web project | bundle has no API origin |
| R1-4 | `/api` appears exactly once (no `/api/api`) | ✅ rewrite destination and tests | ⏳ live check after deploy | no `/api/api` in network log |
| R1-5 | Query strings, methods, bodies preserved | ✅ Vercel external rewrite semantics (Context7 docs) | ⏳ live POST with query+body | recorded response matches API |
| R1-6 | Status/headers/`Set-Cookie` preserved; no caching | ✅ API sets `Cache-Control: no-store`; header pass-through | ⏳ live check | response headers + cookie flags verified |
| R1-7 | SPA fallback does not capture `/api/*` | ✅ rewrite order; test asserts | ⏳ live check | unknown `/api/*` returns API JSON, not HTML |
| R1-8 | Auth cookies first-party, device binding intact | ✅ source preserved (no SameSite/Domain weakening) | ⏳ live two-profile check | device binding challenge observed |
| R1-9 | CSRF posture not weakened | ✅ SameSite=Lax + explicit CORS allowlist unchanged | ⏳ live check | cross-site POST still rejected |
| R5-1 | `TRUST_PROXY` parsed and applied safely | ✅ `config.ts` + `app.ts`, 4 tests + wiring assertion | ⏳ owner sets `TRUST_PROXY=1` on API | deployed rate-limit probe |
| R5-2 | Spoofed forwarding headers cannot bypass limits | ✅ existing `security.test.ts` proxy test; Vercel overwrites XFF per docs | ⏳ live probe | distinct client IPs → distinct buckets |
| R4-1 | Batch A–D fixes actually on branch | ✅ verified `6ebbc3d`, `77b3afd`, `ee33fc8` diffs | ⏳ deploy both existing projects | deployed commit correlates with release HEAD |
| R4-2 | No new Vercel/Railway projects | ✅ no cloud changes by agent | — | project IDs unchanged |
| DB-1 | Neon identity / branch isolation | ❌ not verified | ⏳ owner read-only dashboard/SQL checks | evidence recorded in report |
| TEST-1 | Regression tests for fixes | ✅ 22/22 targeted green | — | command + exit code in report |
| TEST-2 | Full DB-backed suite | ❌ intentionally not run | ⏳ optional owner run against isolated test DB | migration-triggering setup requires approval |
| QA-1 | DAST / deployed UI E2E / human independent review | ❌ standing blockers | ⏳ owner schedule | prior audit documents |

**Overall:** code work is green; **R2 cannot be marked closed until live verification and owner actions are complete.** Final verdict: **PARTIALLY COMPLETE — MANUAL ACTIONS REQUIRED**.
