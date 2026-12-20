# Telpat Control Center — Policy, API & Socket.IO Contract

## 1. Server-Enforced Global Controls (`lib/services/telpatPolicy.ts`)
All Telpat access decisions use the authoritative, fail-closed `evaluateTelpatAccess(policy, username, action)` helper on both REST endpoints and Socket.IO handlers:
- `enabled`: master switch for the entire Telpat module.
- `allowCreate` / `allowJoin`: independent switches for room creation and joining.
- `maintenanceMode`: suspends create/join/mutate/chat while returning `unavailableMessage`.
- `shutdownPolicy`: behavior when disabling or entering maintenance (`graceful` 60s countdown, `immediate` force close, `readonly` notice only).
- `accessMode`: `'everyone' | 'allowlist' | 'disabled'`, combined with `allowlist`, `denylist`, and optional `userExpiry` unix timestamps.
- Policy bounds enforced server-side: `maxRoomParticipants` (2–500), `maxQueueSize` (5–500), `roomTtlMinutes` (10–4320), `inactivityTimeoutMinutes` (5–1440), `reconnectGraceSeconds` (10–600), `chatMaxLength` (100–2000), `joinFailMaxPerMinute` (3–60).

## 2. REST API Inventory (`lib/routes/registerTelpatRoutes.ts`)

### Public / Listener Endpoints
- `GET /api/telpat/access-status` — Current user's real eligibility (`enabled`, `maintenanceMode`, `allowCreate`, `allowJoin`, `code`, `reason`).
- `GET /api/telpat/public` — Public discoverable rooms (returns empty list when disabled or ineligible).
- `GET /api/telpat/rooms/:jamId` — Safe invite preview (rate-limited; `403` when listener is denied access).

### Admin & Owner Endpoints
| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /api/admin/spotify-jams/rooms` | `adminAuthenticate` | List open rooms + real metrics + store health |
| `GET /api/admin/telpat/rooms/:jamId` | `adminAuthenticate` | Full room detail (members, queue, playback, audit) |
| `GET /api/admin/telpat/metrics` | `adminAuthenticate` | Real counts (`totalActive`, `activeUsers`, `roomsCreatedToday`, `byStatus`) |
| `GET /api/admin/spotify-jams/audit` | `adminAuthenticate` | Telpat audit log |
| `GET /api/admin/telpat/settings` | `adminAuthenticate` | Capacity, discovery, policy, store health |
| `GET /api/admin/telpat/policy` | `adminAuthenticate` | Current policy snapshot |
| `GET /api/admin/telpat/access` | `adminAuthenticate` | Allowlist, denylist, expiry, access audit |
| `GET /api/admin/telpat/access/check?username=` | `adminAuthenticate` | Explain user's create/join eligibility |
| `GET /api/admin/telpat/users/search?q=` | `adminAuthenticate` | PII-free user search (no phone/password) |
| `POST /api/admin/spotify-jams/rooms/:jamId/notify` | `adminAuthenticate` | Send admin notice to room |
| `POST /api/admin/spotify-jams/rooms/:jamId/set-closing` | `adminAuthenticate` | Start closing countdown |
| `POST /api/admin/spotify-jams/rooms/:jamId/close` | `adminAuthenticate` | Force close room |
| `POST /api/admin/spotify-jams/rooms/:jamId/lock` | `ownerAuthenticate` | Lock/unlock room against new joins |
| `POST /api/admin/spotify-jams/rooms/:jamId/kick` | `ownerAuthenticate` | Kick member & hand off host if needed |
| `POST /api/admin/spotify-jams/rooms/:jamId/transfer-host` | `ownerAuthenticate` | Transfer host role to active member |
| `POST /api/admin/spotify-jams/rooms/:jamId/clear-queue` | `ownerAuthenticate` | Clear playback queue |
| `PUT /api/admin/telpat/policy` | `ownerAuthenticate` | Validate, persist, and apply global policy |
| `POST /api/admin/telpat/access/user` | `ownerAuthenticate` | Add/remove allowlist, denylist, or expiry |
| `POST /api/admin/telpat-capacity` | `ownerAuthenticate` | Update max concurrent open rooms (1–500) |
| `POST /api/admin/telpat-discovery` | `ownerAuthenticate` | Toggle public room discovery |

## 3. Socket.IO Enforcement (`lib/realtime/socketHandlers.ts`)
- Room codes use 48-bit CSPRNG entropy (`crypto.randomBytes(6).toString('hex').toUpperCase()`), preserving backward compatibility with legacy 8-character codes.
- `jam:create`, `jam:join`, `jam:control`, `jam:queue_update`, `jam:add_to_queue`, and `jam:chat:send` all enforce `evaluateTelpatAccess(...)`, `locked`, `maxRoomParticipants`, `maxQueueSize`, `chatMaxLength`, and per-event/brute-force rate limiting.
- Admin live updates emit on `admin:spotify_jams:update` only to verified admin sockets subscribed to `spotify-jam-admin`.
