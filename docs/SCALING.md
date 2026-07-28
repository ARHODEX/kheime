# Khime backend scaling (single node)

Target: **~50k concurrent Socket.IO connections** on **8 GB RAM / 2 CPU** for a music app (mostly idle sockets + occasional playback).

## What we changed

| Area | Before | After |
|------|--------|-------|
| Socket transport | polling only, no upgrade | WebSocket first, polling fallback |
| `users:active` broadcast | full user list to **every** client on connect/disconnect | removed (admin polls `/api/admin/online-users`) |
| Jam host sync | every 2s | every 8s + server rate limit 5s |
| Jam progress report | every 4s per member | every 15s while playing + server limit 12s |
| Splash `/api/system/loading` | poll every 700ms | 3 polls max, 2.5s apart |
| Admin monitoring polls | 5s | 15–20s |

## Environment knobs

```env
SOCKET_PING_INTERVAL_MS=25000
SOCKET_PING_TIMEOUT_MS=20000
SOCKET_RATE_LIMIT_MS=800
JAM_SYNC_MIN_MS=5000
JAM_PROGRESS_MIN_MS=12000
CAPACITY_WARN_RSS_RATIO=0.82
CAPACITY_CRIT_RSS_RATIO=0.92
JAM_DEBUG=1   # verbose jam socket logs (dev only)
```

## Realistic limits on one box

- **50k idle WebSockets** ≈ 2–4 GB RSS depending on Node version and session data — feasible if you avoid global broadcasts and heavy per-tick work.
- **50k users all in Jam rooms with frequent sync** — not feasible on 2 cores; Jam is intentionally throttled and room-scoped.
- **Horizontal scale** (when you outgrow one node): sticky sessions + `@socket.io/redis-adapter`, separate media/stream workers, Mongo for sessions (already supported).

## API docs

- Developers: **`/api/docs`** → curated `openapi/khime.public.yaml` (~20 endpoints with schemas)
- CI / codegen: **`/api/docs/routes.json`** → full route list without fake schemas

Do **not** point mobile teams at auto-scraped 178-path specs with empty response bodies.
