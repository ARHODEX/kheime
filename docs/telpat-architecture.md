# Telpat (تِلپَت) — Architecture, Contracts & Operations

Telpat is Khime's real-time collaborative listening room module (Spotify Jam-style) built on **Socket.IO**, **Express REST**, and a **dual-mode Redis/in-memory store**.

## 1. Key Components

| Layer | File | Responsibility |
| :--- | :--- | :--- |
| Store | `lib/persistence/telpatStore.ts` | Dual-mode persistence (`redis` when `REDIS_URL` is reachable, automatic bounded TTL-aware `memory` fallback). Never exits the process if Redis is unavailable. |
| Socket Config | `lib/realtime/socketConfig.ts` | Socket.IO server options with strict host-allowlist CORS validation and per-socket rate limiter. |
| Realtime Handlers | `lib/realtime/socketHandlers.ts` | Session-verified WebSocket handlers for rooms, playback sync, offset reporting, collaborative queue, room chat, control policies, disconnect grace/host handoff, and admin events. Exposes a `TelpatController` reused by REST routes. |
| REST Routes | `lib/routes/registerTelpatRoutes.ts` | Public discovery/invite preview endpoints and admin moderation/capacity/discovery/audit endpoints. |
| Client Helper | `src/lib/telpatClient.ts` | Lazy Socket.IO client factory (`autoConnect: false`) and acknowledgment timeout wrapper (`emitTelpatAck`). |
| Admin API Client | `src/lib/adminTelpatJamApi.ts` | Typed REST helpers for public room discovery, room preview, and admin management. |
| Room UI | `src/features/khime/components/views/JamView.tsx` | Persian RTL collaborative listening room with inline playback controls, queue management, offset sync bar, and chat drawer. |
| Control Policy UI | `src/features/khime/components/jam/JamControlPolicySwitcher.tsx` | Host modal to restrict playback controls (`everyone`, `host`, `invited`). |
| Lobby Modal | `src/features/khime/components/jam/TelpatLobbyModal.tsx` | Create room (public/private), join by 8-char code, and browse live public rooms. |
| Admin Panel | `src/components/admin/AdminTelpatPanel.tsx` | Admin tab (`/admin/telpat`) for live room monitoring, capacity (`1–500`), public discovery toggle, storage mode readout, notify/closing/force-close actions, and audit log. |

## 2. REST API Contracts

### Public Endpoints
- `GET /api/telpat/public` — Returns `{ ok, discoveryEnabled, rooms, capacity }`. Empty list when `publicTelpatDiscoveryEnabled` is `false`.
- `GET /api/telpat/rooms/:jamId` — Safe room preview for invite links (`/?jam=CODE`). Never returns member lists, socket IDs, or chat messages.

### Admin Endpoints (require verified admin session)
- `GET /api/admin/spotify-jams/rooms` — Active rooms, capacity snapshot, discovery status, and `storageMode` (`redis` | `memory`).
- `GET /api/admin/spotify-jams/audit?limit=100` — Recent Telpat audit log entries (capped at 300).
- `POST /api/admin/spotify-jams/rooms/:jamId/notify` — Body: `{ message }`. Broadcasts notification and stores system chat message.
- `POST /api/admin/spotify-jams/rooms/:jamId/set-closing` — Body: `{ reason?, closingInSeconds? }`. Marks room `closing`, removes from public discovery, blocks new joins/writes, and optionally auto-closes after countdown.
- `POST /api/admin/spotify-jams/rooms/:jamId/close` — Body: `{ reason? }`. Closes room, notifies members, deletes room/chat/report records, logs audit entry.
- `GET /api/admin/telpat/settings` — Returns `{ maxRooms, activeRooms, openSlots, publicTelpatDiscoveryEnabled, storageMode }`.
- `POST /api/admin/telpat-capacity` — Body: `{ maxRooms }` (`1–500`). Persisted in `store.appConfig`.
- `POST /api/admin/telpat-discovery` — Body: `{ enabled }` (boolean). Persisted in `store.appConfig`.

## 3. Socket.IO Event Reference

- Client → Server:
  - `user:online`, `playback:register`, `user:status`
  - `jam:create` (`{ isPublic }`), `jam:join` (`{ jamId }`), `jam:leave`
  - `jam:fetch_public`
  - `jam:control` (`{ jamId, command: 'play'|'pause'|'seek'|'play_track'|'next'|'prev', payload }`)
  - `jam:control_policy:set` (`{ jamId, policy: 'everyone'|'host'|'invited', controllerUsernames? }`)
  - `jam:sync`, `jam:progress_report`, `jam:offsets_poll`, `jam:sync_room` (`mode: 'host'|'slowest'|'fastest'`)
  - `jam:add_to_queue`, `jam:remove_from_queue`, `jam:queue_update`
  - `jam:chat:history`, `jam:chat:send` (`{ jamId, body, clientMessageId?, replyTo? }`)
  - `admin:spotify_jams:subscribe`, `admin:spotify_jams:close`
- Server → Client:
  - `jam:created`, `jam:joined`, `jam:session`, `jam:members_update`, `jam:state_sync`, `jam:queue_sync`, `jam:public_list`, `jam:sync_offsets`, `jam:chat:message`, `jam:chat:meta`, `jam:notification`, `jam:closing`, `jam:closed`, `jam:error`, `admin:spotify_jams:update`

## 4. Security Model

- **Session-derived identity**: Socket.IO mounts Express `sessionMiddleware` and `attachAuthUser` via `io.engine.use(...)`. All mutations derive identity solely from the verified server session; client-supplied `username`/`displayName`/`profilePic` are ignored.
- **Admin checks**: Verified via `session.admin === true`, `user.isAdmin === true`, `role === 'admin'|'owner'`, or username `admin`.
- **Room codes**: Generated with `crypto.randomBytes(4).toString('hex').toUpperCase()` (8-char hex).
- **CORS**: Restricted by `isAllowedSocketOrigin` against `ALLOWED_HOSTS`, `localhost`, `127.0.0.1`, and `APP_URL`/`PUBLIC_URL`.
- **Input & resource caps**: Queue max `100`, history max `50`, controllers max `50`, chat body max `700` chars (configurable via `JAM_CHAT_BODY_MAX_LEN`), track path traversal rejection (`..`, `\0`), per-socket rate limiting, membership checks on chat/queue/sync/control, and rejection of writes on `closing`/`closed` rooms.
- **Guest streaming unaffected**: The frontend connects to Socket.IO only when signed in; unauthenticated visitors browse public rooms over REST and stream normally.

## 5. Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `TELPAT_STORE` | auto | Set to `memory` to force in-memory mode or `redis` to try Redis. |
| `REDIS_URL` | unset | Redis connection URI. If absent or unreachable, falls back to memory. |
| `SOCKET_PING_INTERVAL_MS` | `25000` | Socket.IO ping interval. |
| `SOCKET_PING_TIMEOUT_MS` | `20000` | Socket.IO ping timeout. |
| `SOCKET_RATE_LIMIT_MS` | `250` | Minimum interval between repeated socket events per connection. |
| `JAM_DISCONNECT_GRACE_MS` | `60000` | Grace window before removing a disconnected member or handing off host. |
| `JAM_CHAT_HISTORY_LIMIT` | `200` | Maximum stored chat messages per room. |
| `JAM_CHAT_BODY_MAX_LEN` | `700` | Maximum character length per chat message. |

## 6. Automated Verification

Run the isolated end-to-end Socket.IO + REST test suite without touching any production database or media:

```bash
npx tsx scripts/test-telpat.ts
```

## 7. Rollback Notes

Telpat is isolated in `lib/persistence/telpatStore.ts`, `lib/realtime/*`, `lib/routes/registerTelpatRoutes.ts`, `src/lib/telpatClient.ts`, `src/features/khime/components/jam/*`, `src/features/khime/components/views/JamView.tsx`, and `src/components/admin/AdminTelpatPanel.tsx`. Reverting the mounts in `server.ts`, `KhimeMain.tsx`, and `AdminPanel.tsx` cleanly disables the module with zero impact on existing listener playback, MongoDB records, or media storage.
