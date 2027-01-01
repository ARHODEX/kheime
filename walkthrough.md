# Security Summary

**Reviewed Files**: 6
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Forged Referer & Unbound Stream Access | `lib/utils/audioStreamGuard.ts` | 169–215 | Any script spoofing a browser `User-Agent` and `Referer: https://web.khime.app/s/...` passed the audio guard without a cookie, token, or sign-in. | High | Fixed | Removed Referer-only bypass; required a signed-in session, IP+UA-bound token, IP+UA-bound playback cookie with context, or modern browser `Sec-Fetch-Site: same-origin` headers. |
| Replayable Signed Stream Tokens | `lib/utils/audioStreamGuard.ts` | 92–115 | Signed `?st=` URLs lasted 30 minutes and were not bound to the caller's IP subnet or browser User-Agent, allowing URLs extracted by one client to be downloaded by another worker or tool. | High | Fixed | Reduced TTL to 10 minutes, bound both stream tokens (`b.<exp>.<bind>.<sig>`) and playback cookies to client IP `/24` prefix + User-Agent hash, and blocked explicit cross-site requests even when carrying a token. |
| Unauthenticated Share API Leakage | `lib/routes/registerShareRoutes.ts` | 229–2760 | Public share JSON resolvers (`/s/:ref?format=json`, `/api/share/:ref`, `/api/share/track/:ref`, `/api/share/resolve`) minted signed stream URLs, issued playback cookies, and leaked raw `.mp3` storage paths to non-browser scrapers without rate limiting. | High | Fixed | Added per-IP resolver rate limiting, gated stream URL and cookie issuance behind `canMintStreamToken`, and stripped raw internal `path` fields from JSON responses returned to untrusted external callers. |
| Bulk Stream URL Harvesting & Path Leak | `server.ts` | 4302, 5389 | `/api/lyrics/synced-tracks` minted signed stream URLs in bulk for any spoofed browser UA, and `/api/track/by-slug/:slug` exposed raw `.mp3` paths with `public` cache headers. | High | Fixed | Gated bulk stream URL minting behind `canMintStreamToken` with client-bound tokens and stripped raw paths on `/api/track/by-slug/:slug` for non-browser callers. |
| Public Cache Header Overwrite on Audio | `lib/routes/registerFileManagerRoutes.ts` | 436 | `serveStorageFileStream` overwrote `applyProtectedAudioHeaders`'s `private, no-store, no-transform` with `Cache-Control: public, max-age=86400` on every audio stream. | Medium | Fixed | Preserved strict `private, no-store, no-transform`, `Content-Disposition: inline`, and `Cross-Origin-Resource-Policy: same-origin` headers on all audio streams. |
| Unprotected Video Streaming Endpoint | `lib/routes/registerNamayehRoutes.ts` | 346 | `/api/namayeh/media/:id` served video files without bot blocking, hotlink protection, rate limiting, protected headers, or range chunk capping. | High | Fixed | Applied `createAudioStreamRateLimiter`, `validateAudioStreamRequest`, `applyProtectedAudioHeaders`, and unauthenticated range chunk capping to Namayeh video streams. |
| Bulk Ripping & One-Shot Download Abuse | `lib/utils/antiScraperGuard.ts`, `lib/utils/audioStreamGuard.ts` | 37, 232, 260 | Scrapers could download entire multi-MB tracks in a single request and iterate across unlimited `/s/...` share links; forged `X-Khime-Client` headers also bypassed unknown-client checks. | Medium | Fixed | Added 1.5 MiB per-chunk `206` cap for unauthenticated streams, 10 distinct tracks / 10 min limit per unauthenticated IP (`429`), expanded headless/CLI UA blocking, stopped `X-Khime-Client` from bypassing UA validation, and wired block events to admin anti-scraper stats. |
| Dependency Advisories (`bun audit`) | `package.json` / `bun.lock` | — | `bun audit` reported advisories in `mongodb` (`6.22.0`) and transitive build tools (`glob`, `minimatch`). | Medium | Needs Follow-Up | Left untouched to avoid breaking `connect-mongo` compatibility in this focused fix; plan a tested upgrade of `mongodb` and `vite-plugin-pwa`/`shadcn` separately. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Social Preview Cards (OG) | `lib/services/seoService.ts` | HTML SSR injects only title, description, and image OpenGraph cards (`og:image`), with zero `og:audio`, `og:video`, `<audio>`, or `<video>` tags for scrapers to parse. |
| Authenticated Downloads | `server.ts` | `/api/music/download` requires user sign-in and validates storage containment before serving files. |
| File Manager Downloads | `lib/routes/registerFileManagerRoutes.ts` | `/api/download` requires an unlocked file manager session and blocks hidden segments and path traversal. |
| Bot Telemetry & Visibility | `lib/utils/antiScraperGuard.ts` | Every blocked scraper/hotlink/rip attempt is recorded into the admin anti-scraper statistics counter and sample feed. |

## PoC Verification

### Scraper Link Resolution & Audio Extraction via `/s/<code>`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing playback verification, replayable stream tokens, and raw media path leakage |
| Impact | High |
| Affected File | `lib/utils/audioStreamGuard.ts`, `lib/routes/registerShareRoutes.ts`, `server.ts`, `lib/routes/registerFileManagerRoutes.ts`, `lib/routes/registerNamayehRoutes.ts` |
| Test Scenario | External scraper requests `/s/AB12CD34?format=json` with spoofed Chrome UA + `Referer`, attempts to replay an extracted `?st=` token from a second IP/UA or cross-site origin, sends a direct download navigation, and attempts to rip 11 distinct unauthenticated tracks. |

#### How It Was Fixed
Share resolver APIs now withhold `streamUrl`, `kh_play_tok` cookies, and raw `.mp3` paths unless the caller is authenticated or a verified same-origin browser session. All newly minted stream tokens and cookies are cryptographically bound to the caller's `/24` IP subnet and User-Agent hash, cross-site requests and direct navigations are rejected, unauthenticated `206` byte ranges are capped at 1.5 MiB per chunk, and unauthenticated bulk extraction beyond 10 distinct tracks per 10 minutes returns `429`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Scraper sends `GET /s/AB12CD34?format=json` with spoofed `User-Agent` and `Referer` (no `Accept-Language` / `Sec-Fetch-*`) | `canMintStreamToken` returns `false`; `streamUrl`, cookie, and `track.path` are omitted |
| 2 | Scraper sends `GET /api/share/stream/trk_1` with spoofed `Referer` only | `validateAudioStreamRequest` rejects at step 4 (`403 playback_context_required`) |
| 3 | Bot replays a captured `?st=b.<exp>.<bind>.<sig>` token from a different IP or User-Agent | `verifyStreamToken` fails client-binding HMAC check (`403`) |
| 4 | Embedded third-party page requests stream with `Sec-Fetch-Site: cross-site` | `validateAudioStreamRequest` rejects at step 3 (`403 cross_site_blocked`) |
| 5 | Bot cycles through 11 distinct track refs from one unauthenticated IP within 10 minutes | `checkDistinctTrackStreamLimit` rejects track 11 (`429 bulk_extraction_blocked`) |
| 6 | Real listener plays a shared link inside Khime web app / browser (`Sec-Fetch-Site: same-origin`, `Sec-Fetch-Dest: audio`, `Range: bytes=0-`) | Stream succeeds seamlessly (`206 Partial Content`, capped at 1.5 MiB chunks for unauthenticated listeners) |

#### Conclusion
**Fix Verified** - Verified via `scripts/test-anti-scrape.ts` (all 9 checks passed), `scripts/test-upgrades.ts`, `compile_applet`, and `lint_applet` (`tsc --noEmit`).
