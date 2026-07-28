# Khime (خیمه)

**Khime** is a Persian-first music streaming platform for نوحه / نوا (religious recitation and related audio). It combines a Spotify-style player, artist profiles, short-form video (**نمایه‌ها / Namayeh**), curated daily playlists, an admin console, optional file manager (**Filify**), and real-time listening rooms (**تلپات / Telpat**).

The npm package is named `montibox` (internal name, not changed). Production deployments typically run a single Node process that serves the Vite-built SPA and the Express API together.

---

## What the product does

### For listeners

| Area | Description |
|------|-------------|
| **Home & library** | Daily picks, genre browsing, favorites, personal playlists, uploaded tracks |
| **Player** | Queue, shuffle, lyrics panel, playlist context, listening history |
| **Explore** | Featured artists and new releases (admin-curated) |
| **Namayeh** | Vertical short videos linked to catalog tracks; like, save, report |
| **Artist profiles** | Verified artists with stage name, banner, catalog, and Namayeh uploads |
| **Stats** | Personal listening analytics |
| **Auth** | Mobile OTP login, session cookie + Bearer token for API clients |

UI copy and layout are **RTL** and **Persian** by default.

### For artists (verified)

- Upload audio to a system playlist (**موسیقی‌های بارگذاری شده**)
- Publish Namayeh clips tied to existing tracks
- Manage studio profile (banner, bio, display name from profile)

### For administrators

| Panel tab | Purpose |
|-----------|---------|
| Users & artists | Verification, profiles, capacity |
| Music catalog | Genres, metadata overrides, bulk edits |
| Suggestions | Custom daily playlists, covers, home visibility |
| Home explore | Pick featured artists and new releases |
| Namayeh | Moderation, reports, storage stats |
| Analytics & monitoring | Plays, incidents, system health |
| Settings | Lyrics pipeline, referrals, notifications |

### Optional: Filify (file manager)

Password-gated file browser on the same server (`DELETE_PASSWORD`). Not required for music-only deployments.

---

## Architecture (high level)

```
Browser / mobile app
        │
        ▼
┌───────────────────┐     ┌─────────────────────┐
│  Vite SPA (dist/) │     │  Express + Socket.IO │
│  React 19         │────▶│  server.ts           │
└───────────────────┘     └──────────┬──────────┘
                                     │
                    ┌────────────────┼────────────────┐
                    ▼                ▼                ▼
            KhimeDataStore      storage/        users/ (dev)
            MongoDB or JSON     musics, media   flat files
```

- **Frontend:** `src/` — React, React Router, Tailwind v4, Zustand, Socket.IO client
- **Backend:** `server.ts` bootstraps Express; feature routes live in `lib/register*.ts`
- **Persistence:** `lib/persistence/montiboxDataStore.ts` (`KhimeDataStore`) — MongoDB when `MONGO_URI` is set, else per-user JSON under `users/`
- **Media:** `storage/` — audio files, Namayeh videos, curated covers, playlist folders

Detailed developer map: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

---

## Quick start

### Requirements

- Node.js 20+ (18+ with `--import tsx` fallback)
- npm
- Optional: MongoDB Atlas for production
- Optional: `ffmpeg` / bundled `ffmpeg-static` for Namayeh processing

### Install & run (development)

```bash
cp .env.example .env   # if present; otherwise create .env (see below)
npm install
npm run dev              # tsx server.ts — API + Vite middleware on PORT (default 3000)
```

### Production build

```bash
npm run build            # outputs to dist/
NODE_ENV=production KHIME_SERVE_WEB=1 node scripts/run-service.cjs all 3000
```

Or with PM2:

```bash
pm2 start ecosystem.config.cjs
```

### Useful scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Dev server (API + hot reload) |
| `npm run build` | Production frontend bundle |
| `npm run lint` | TypeScript check (`tsc --noEmit`) |
| `npm run openapi` | Regenerate route metadata |
| `npm run migrate:mongo-users` | One-time flat-file → MongoDB user migration |

---

## Environment variables

Minimal `.env` example:

```env
PORT=3000
SESSION_SECRET=change-me-in-production
MONGO_URI=                        # leave empty for local JSON mode
MONGO_DB_NAME=montibox

# Optional
GEMINI_API_KEY=                   # AI-assisted features
DELETE_PASSWORD=                    # Filify file manager gate
NAMAYEH_MAX_BYTES=83886080        # 80 MB upload cap
LYRICS_SOCKS_PROXY=socks5h://127.0.0.1:9050

# Scaling (see docs/SCALING.md)
SOCKET_RATE_LIMIT_MS=800
JAM_SYNC_MIN_MS=5000
JAM_PROGRESS_MIN_MS=12000
```

API documentation (Swagger): `/api/docs` after the server is running.  
CDN / trailing-slash notes: [`docs/CLOUD_CDN_API.md`](docs/CLOUD_CDN_API.md)

---

## Repository layout

```
├── server.ts                 # Main server entry (large monolith)
├── ecosystem.config.cjs      # PM2 process definition
├── scripts/
│   ├── run-service.cjs       # Production/dev process launcher (tsx → server.ts)
│   ├── generate-openapi.mjs
│   ├── migrate-users-to-mongo.mjs
│   └── mongo-backup.sh       # Optional cron backup (requires mongodump)
├── lib/                      # Server modules, routes, persistence
├── openapi/                  # Public OpenAPI spec
├── docs/                     # Architecture, scaling, API guides
├── public/                   # Static assets (playlist.png, etc.)
└── src/
    ├── App.tsx               # Router shell
    ├── components/           # Legacy + admin UI
    └── features/khime/       # Extracted player feature (ongoing migration)
```

---

## Known weaknesses & technical debt

This section is intentional: Khime is usable in production but carries structural risks you should plan around.

### 1. Monolithic core files

| File | Issue |
|------|--------|
| `server.ts` | ~8k+ lines — HTTP, WebSockets, indexing, admin, and legacy inline routes in one file |
| `KhimeMain.tsx` | ~8k+ lines — player, routing, library, explore, and modals in one component |
| `AdminPanel.tsx` | Very large tab shell; hard to review and test in isolation |

**Impact:** Slow onboarding, merge conflicts, difficult unit testing, larger JS bundles until code-splitting improves.

**Direction:** New code belongs in `lib/register*.ts` and `src/features/khime/` (see architecture doc). Do not grow the monoliths further.

### 2. In-memory realtime state

Telpat (Jam) rooms, online-user maps, and some rate-limit counters live in process memory.

**Impact:** Server restart drops all active rooms. Horizontal scaling requires sticky sessions + Redis adapter (not implemented).

### 3. Dual persistence modes

Flat-file mode (`users/*.json`) is simple for dev but:

- Full-document rewrites under load cause I/O spikes
- No native multi-node consistency
- Migration to MongoDB is manual (`migrate:mongo-users`)

**Impact:** Production should use MongoDB; file mode is a dev convenience, not a scale target.

### 4. Lyrics fetch pipeline

`lib/lyricsFetcher.ts` can shell out to `curl` / `proxychains` for censored networks.

**Impact:** Process spawn overhead; any string-concatenation bug could become command injection. Prefer HTTP clients with proxy agents long term.

### 5. CDN / reverse-proxy footguns

Some CDNs (e.g. ArvanCloud) return **307** with cookie challenges before traffic reaches Node. API clients must use correct paths (no trailing slash on `/api/*`) and bypass rules for `/api/*`.

**Impact:** “Empty” API responses in curl without `-v`; mobile apps must not follow redirects that strip auth headers.

### 6. Namayeh & uploads

- Video processing depends on ffmpeg availability and disk space under `storage/Namayeh/`
- Engagement (views, likes, reports) uses app documents — not a dedicated analytics DB
- Report moderation is admin-list based, not automated

### 7. Test & CI gaps

- No automated E2E or integration test suite in-repo
- `npm run lint` is typecheck only
- Regressions are caught manually or in production

### 8. Product / UX debt

- Partial migration from `components/khime/` to `features/khime/` — duplicate paths for Namayeh and views
- Some English strings remain in Jam/Telpat and dev-only UI
- Playlist cover fallbacks and RTL alignment were fixed incrementally; edge cases may remain on uncommon playlist types (curated daily playlists, public albums)

### 9. Security assumptions

- Session + Bearer auth; admin routes rely on server-side role checks — audit new routes carefully
- File manager is powerful; must stay behind `DELETE_PASSWORD` and not exposed on public internet without extra network ACLs
- OTP store is in-memory for Swagger/dev convenience — not durable across restarts

---

## Roadmap (recommended priorities)

1. **Split `server.ts`** — bootstrap only; all routes via `registerAllRoutes()`
2. **Finish `KhimeApp` extraction** — hooks for playback, auth, routing; views under `features/khime/components/views/`
3. **Redis for Socket.IO** — if Telpat or concurrent users grow
4. **Replace lyrics shell calls** with `fetch` + `socks-proxy-agent`
5. **Integration tests** — auth, playlist CRUD, Namayeh feed pagination
6. **CI** — `npm run lint` + `npm run build` on every PR

---

## Documentation index

| Doc | Topic |
|-----|--------|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Where to edit what (Persian) |
| [SCALING.md](docs/SCALING.md) | Socket tuning, capacity |
| [mongodb-production.md](docs/mongodb-production.md) | Mongo deploy & backup |
| [mobile-api-reference.md](docs/mobile-api-reference.md) | Mobile client API |
| [CLOUD_CDN_API.md](docs/CLOUD_CDN_API.md) | CDN / 307 troubleshooting |

---

## License & naming

Private project (`"private": true` in `package.json`).  
**Khime** = product name · `montibox` = npm package name (internal, not changed) · **Filify** = file manager · **Namayeh** = short video feed · **Telpat** = synchronized listening rooms.
