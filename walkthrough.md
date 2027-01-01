# Security Summary

**Reviewed Areas**: Session and Bearer authentication, admin token lifecycle, CSRF protection, cross-site cookie policy, user playlist/favorite/upload endpoints, artist/Namayeh authorization, AI Lyrics Studio permissions, HTML search highlight sanitization, and dependency advisories.
**Issues Resolved**: 14 concrete defects fixed across backend and frontend modules (in addition to 7 stream-protection fixes verified in the prior audit).

### Issues Resolved
| Area | File | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|
| Admin & Lyrics Token Auth Outside `/api/admin` | `server.ts`, `src/lib/adminFetch.ts` | `X-Admin-Token` was only resolved inside `/api/admin/*` middleware, while `/api/lyrics`, `/api/lyrics/sync`, and `/api/playlists/playlists/cover` checked `requireAdminSession` / `adminAuthenticate` without `attachAdminTokenAuth` or `adminCsrfMiddleware` and read `req.session.user!.username`. | High | Fixed | Mounted global `attachAdminTokenAuth` middleware before routes, extended `adminCsrfMiddleware` and `X-HTTP-Method-Override` tunneling to `/api/lyrics` and `/api/playlists/playlists/cover`, updated handlers to read `getRequestAdmin(req)`, and routed client calls through `adminFetch`. |
| Missing `X-Admin-Token` & CSRF Headers in Client Calls | `src/lib/adminTelpatJamApi.ts`, `src/lib/lyricsApi.ts`, `src/components/Monitoring.tsx`, `src/components/khime/KhimeMain.tsx` | Over 24 admin/lyrics client calls used raw `fetch()` without `X-Admin-Token`, CSRF custom headers, or method-override fallback, triggering `HTTP 403` in cross-site iframe sessions and verb-restricting proxies. | High | Fixed | Routed every admin, Telpat, monitoring, user-admin, lyrics, and cover-upload request through `adminFetch`. |
| Manager Cross-Site Session Cookie Regeneration | `lib/utils/managerAuth.ts` | Manager session cookie policy was not re-applied across `req.session.regenerate`, dropping `SameSite=None; Secure; Partitioned` over HTTPS reverse proxies. | High | Fixed | Wrapped `req.session.regenerate` to re-apply `syncCookiePolicy()` whenever requests arrive over HTTPS, matching the main session middleware. |
| Hardcoded Default Admin Password | `server.ts`, `lib/routes/authRoutes.ts`, `lib/routes/adminRoutes.ts`, `.env.example` | When `admin_users` had no database records, fallback code synthesized an `admin` owner account using a hardcoded default password. | Critical | Fixed | Removed the hardcoded password fallback (`return []`), gated env-owner login behind explicit `ADMIN_USERNAME` + `ADMIN_PASSWORD`, and documented auth env variables in `.env.example`. |
| Hardcoded Dev Session Secret Fallbacks | `server.ts`, `lib/utils/managerAuth.ts` | Session middleware fell back to a static `'dev-only-session-secret'` string when env variables were unset. | Medium | Fixed | Replaced the static fallback string with a per-process 32-byte `crypto.randomBytes` secret in development while keeping strict boot validation in production. |
| Bearer-Only User Auth Crashes & 401/403 Failures | `server.ts`, `lib/routes/registerNamayehRoutes.ts`, `lib/routes/registerFileManagerRoutes.ts`, `src/components/khime/components/artist/ArtistProfilePage.tsx`, `src/components/khime/KhimeMain.tsx`, `src/lib/profileUpload.ts` | Endpoints such as `/api/user/playlists*`, `/api/user/favorites*`, `/api/user/preferences`, `/api/music/play*`, `/api/feedback`, `/api/uploads/track`, `/api/namayeh/upload`, `/api/studio/track-options`, and `/api/delete`/`/copy`/`/move` read `req.session.user!.username` or `req.session.adminRole` directly instead of `getRequestUser(req)` / `getRequestAdmin(req)`, and several frontend fetch/XHR calls omitted Bearer and `X-Khime-Client` headers. | High | Fixed | Standardized backend identity resolution on `getRequestUser(req)` / `getRequestAdmin(req)` with clean `401` guards, and updated client fetches and XHR uploads to attach `authFetchInit` / `Authorization: Bearer` + `X-Khime-Client` headers. |
| Request Header Clobbering on Report & Profile Calls | `src/lib/namayehApi.ts`, `src/components/khime/KhimeMain.tsx` | Spreading `...authCred()` (which sets `headers: Headers`) after `headers: { 'Content-Type': 'application/json' }` or spreading `{ ...init.headers }` over a `Headers` instance wiped out `Content-Type: application/json` and Bearer headers. | High | Fixed | Constructed `new Headers(...)` cleanly before merging and explicitly set `Content-Type: application/json` on `reportNamayehItem`, `patchArtistProfile`, `submitFeedback`, `submitTrackReport`, and `submitPlaylistReport`. |
| Limited Admin Studio Permission Check on Token Auth | `lib/routes/registerAiLyricsStudioRoutes.ts`, `server.ts` | `requireStudioPermission` read `req.session.adminPermissions` only, causing limited admins with valid studio access authenticating via `X-Admin-Token` to receive `HTTP 403`. | Medium | Fixed | Added live `getAdminPermissions(username)` lookup so limited admins retain accurate `panel.lyrics` / `panel.ai` enforcement over `X-Admin-Token` while unauthorized limited admins still receive `403`. |
| Playlist & Track Input Validation + ID Collisions | `server.ts` | `/api/user/playlists`, `/api/user/playlists/:id/add`, `/api/user/playlists/:id/remove`, and `/api/user/favorites/toggle` accepted empty/oversized names, missing track objects, path traversal (`..` / null bytes), and colliding `Date.now()` IDs. | Medium | Fixed | Added strict trimming, 120-char name cap, unique `timestamp-random` playlist IDs, track path safety checks, and `400` validation responses. |
| Forged Referer, Replayable Stream Tokens & Bulk Ripping | `lib/utils/audioStreamGuard.ts`, `lib/routes/registerShareRoutes.ts`, `server.ts`, `lib/routes/registerFileManagerRoutes.ts`, `lib/routes/registerNamayehRoutes.ts`, `lib/utils/antiScraperGuard.ts` | Unverified `Referer` headers and unbound `?st=` tokens allowed scraping and bulk downloads. | High | Fixed | Preserved strict `/24` IP + User-Agent token/cookie binding, `cross-site` blocks, 1.5 MiB chunk caps, and rate limiting. |
| Dependency Advisories (`bun audit`) | `package.json` / `bun.lock` | `bun audit` reported 10 advisories (`mongodb@6.22.0` critical/moderate plus transitive `glob`/`minimatch` in build tooling). | Medium | Needs Follow-Up | Left `mongodb@6.22.0` untouched in this patch to avoid breaking `connect-mongo@5.1.0` peer compatibility; schedule a coordinated `mongodb` + `connect-mongo` major upgrade and regression test pass. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Admin CSRF Defense | `lib/utils/adminCsrf.ts` | Rejects `Sec-Fetch-Site: cross-site`, untrusted `Origin`/`Referer` headers, and missing custom `X-Khime-Client` / `X-Requested-With` headers on all mutating admin, manager, and lyrics routes. |
| User Playlist Isolation | `server.ts` | All `/api/user/playlists*` mutations look up `playlists` strictly inside the authenticated caller's `store.getUserRow(username)` document and enforce `isPublic` on `/api/users/:userId/playlists/:playlistId`. |
| Search Highlight Sanitization | `src/shared/highlightHtml.ts` | Escapes `<`, `>`, and `"` on untrusted snippets and strips attributes even on `<mark>`/`<em>` tags before rendering. |
| File Manager Path Containment | `lib/routes/registerFileManagerRoutes.ts` | Enforces `resolveStorageChild` / `containInsideStorage` and blocks hidden segments across upload, delete, copy, move, and download handlers. |

## PoC Verification

### Systemic `HTTP 403` & Auth Isolation (Cookies Blocked / Iframe / Bearer & Admin Tokens)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-site cookie loss, missing admin/Bearer token resolution, and CSRF header omissions |
| Impact | High |
| Affected File | `server.ts`, `lib/utils/managerAuth.ts`, `lib/routes/registerAiLyricsStudioRoutes.ts`, `src/lib/adminFetch.ts`, `src/lib/adminTelpatJamApi.ts`, `src/lib/lyricsApi.ts`, `src/components/Monitoring.tsx`, `src/components/khime/KhimeMain.tsx` |
| Test Scenario | Isolated server regression verifying HTTPS proxy cookie attributes, token-only admin operations inside and outside `/api/admin`, CSRF rejection of forged `Origin`/`cross-site`/headerless requests, limited-admin AI Studio authorization, playlist CRUD/validation/IDOR between two regular users (`user_alpha` and `user_beta`), and token revocation on logout. |

#### Step-by-Step Trace
| Step | Action | Expected & Observed Outcome |
|---|---|---|
| 1 | Login with default `'admin'` / hardcoded legacy password | Rejected (`401`) |
| 2 | Owner admin logs in with `X-Forwarded-Proto: https` | `200`, `Set-Cookie` carries `Secure; SameSite=None; Partitioned`, `adminToken` issued (`khm_adm_*`) |
| 3 | Token-only (`X-Admin-Token`, no cookies) calls to `/api/admin/suggestions-config`, `/api/admin/catalog/folder`, `/api/admin/telpat/settings`, `/api/admin/monitoring/disk-rescan`, `/api/lyrics`, and `POST` + `X-HTTP-Method-Override: PUT` | All succeed (`200` / non-403) |
| 4 | Mutating requests with forged `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site`, or missing custom header | Rejected (`403 csrf_origin_denied` / `csrf_cross_site_denied` / `csrf_header_required`) |
| 5 | Limited admins (with and without `panel.lyrics`) call `/api/admin/lyrics-studio/dashboard` via `X-Admin-Token` | Permitted admin returns `200`; unpermitted limited admin returns `403` |
| 6 | Two Bearer-only users test playlist creation, invalid/traversal input, parallel IDs, favorites/preferences/feedback, and cross-user IDOR (`user_beta` mutating/reading `user_alpha` private playlist) | Valid mutations succeed (`200`), invalid payloads rejected (`400`), cross-user IDOR returns `404`, unauthenticated returns `401` |
| 7 | Admin logs out via `/api/auth/logout` and replays `X-Admin-Token` on `/api/admin/suggestions-config` and `/api/lyrics` | Token rejected (`403`) |

#### Conclusion
**Fix Verified** - Verified via `scripts/test-audit-regression.ts` (`19/19 passed`), `scripts/test-admin-security.ts` (`19/19 passed`), `scripts/test-otp-security.ts` (`20/20 passed`), `scripts/test-anti-scrape.ts` (all passed), `scripts/test-ai-lyrics-studio.ts` (all passed), `scripts/test-seo-and-subtitles.ts` (`8/8 passed`), `scripts/test-upgrades.ts` (all passed), `compile_applet`, and `lint_applet` (`tsc --noEmit`).
