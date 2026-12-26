# Khime API Reference

**Swagger UI (curated):** [`/api/docs`](https://web.khime.app/api/docs)

**OpenAPI (mobile/public):** `/api/docs/openapi.yaml`

**Full route index:** `/api/docs/routes.json`

**Auth:** cookie session (`connect.sid`) — no Bearer token. Use `credentials: include`.

Regenerate route index: `npm run openapi`

## Admin

| Method | Path |
|--------|------|
| `DELETE` | `/api/admin/admins/:username` |
| `DELETE` | `/api/admin/feedback/:id` |
| `DELETE` | `/api/admin/security/sessions/:sid` |
| `DELETE` | `/api/admin/uploads/:fileName` |
| `DELETE` | `/api/admin/users/:username` |
| `GET` | `/api/admin/admins` |
| `GET` | `/api/admin/config` |
| `GET` | `/api/admin/feedback` |
| `GET` | `/api/admin/health-timeline` |
| `GET` | `/api/admin/incidents` |
| `GET` | `/api/admin/logs` |
| `GET` | `/api/admin/lyrics-count` |
| `GET` | `/api/admin/lyrics-settings` |
| `GET` | `/api/admin/monitoring` |
| `GET` | `/api/admin/online-users` |
| `GET` | `/api/admin/readiness` |
| `GET` | `/api/admin/request-metrics` |
| `GET` | `/api/admin/security/profile` |
| `GET` | `/api/admin/security/sessions` |
| `GET` | `/api/admin/suggestions-config` |
| `GET` | `/api/admin/system-stats` |
| `GET` | `/api/admin/track-identity` |
| `GET` | `/api/admin/uploads` |
| `GET` | `/api/admin/users/:username/history` |
| `GET` | `/api/admin/users/:username` |
| `GET` | `/api/admin/users/stats` |
| `GET` | `/api/admin/users` |
| `GET` | `/api/admin/visit-log` |
| `GET` | `/api/docs/openapi.json` |
| `GET` | `/api/docs/openapi.yaml` |
| `GET` | `/api/docs/routes.json` |
| `GET` | `/api/docs` |
| `POST` | `/api/admin/admins` |
| `POST` | `/api/admin/broadcast-capacity` |
| `POST` | `/api/admin/feedback/:id/seen` |
| `POST` | `/api/admin/login` |
| `POST` | `/api/admin/lyrics-settings/reset` |
| `POST` | `/api/admin/lyrics-settings/test` |
| `POST` | `/api/admin/lyrics/generate-static` |
| `POST` | `/api/admin/music-reindex` |
| `POST` | `/api/admin/referral-codes` |
| `POST` | `/api/admin/security/2fa/disable` |
| `POST` | `/api/admin/security/2fa/enable` |
| `POST` | `/api/admin/security/2fa/setup` |
| `POST` | `/api/admin/security/change-credentials` |
| `POST` | `/api/admin/security/sessions/revoke-others` |
| `POST` | `/api/admin/suggestions-config/refresh` |
| `POST` | `/api/admin/track-identity/confirm-health` |
| `POST` | `/api/admin/track-identity/rollback` |
| `POST` | `/api/admin/trust-page` |
| `POST` | `/api/admin/update-fm-password` |
| `POST` | `/api/admin/uploads/:fileName/cover` |
| `POST` | `/api/admin/users/:username/password` |
| `POST` | `/api/admin/users/:username/revoke-sessions` |
| `POST` | `/api/admin/users/:username/update` |
| `PUT` | `/api/admin/admins/:username/password` |
| `PUT` | `/api/admin/lyrics-settings` |
| `PUT` | `/api/admin/owner/credentials` |
| `PUT` | `/api/admin/suggestions-config` |

## Auth

| Method | Path |
|--------|------|
| `GET` | `/api/auth/check-referral` |
| `GET` | `/api/auth/me` |
| `GET` | `/api/auth/session` |
| `POST` | `/api/auth/login` |
| `POST` | `/api/auth/logout` |
| `POST` | `/api/auth/refresh` |
| `POST` | `/api/auth/register-otp` |
| `POST` | `/api/auth/register` |
| `POST` | `/api/auth/send-otp` |
| `POST` | `/api/auth/verify-otp` |

## Catalog

| Method | Path |
|--------|------|
| `GET` | `/api/browse/album/:album` |
| `GET` | `/api/browse/artist/:artist` |
| `GET` | `/api/browse/catalog-artists` |
| `GET` | `/api/browse/category/:category` |
| `GET` | `/api/browse/featured-artists` |
| `GET` | `/api/browse/genre/:genre` |
| `GET` | `/api/browse/init` |
| `GET` | `/api/browse/latest-uploads` |
| `GET` | `/api/catalog/version` |
| `GET` | `/api/suggestions/by-preferences` |
| `GET` | `/api/suggestions/daily/tracks` |
| `GET` | `/api/suggestions/daily` |
| `GET` | `/api/suggestions/foryou` |
| `GET` | `/api/suggestions/genres` |
| `GET` | `/api/suggestions/my-taste` |
| `POST` | `/api/browse/artist/:artist/follow` |

## Core

| Method | Path |
|--------|------|
| `GET` | `/api/albums/albums` |
| `GET` | `/api/albums/tracks` |
| `GET` | `/api/health` |
| `GET` | `/api/lyrics/by-path` |
| `GET` | `/api/lyrics` |
| `GET` | `/api/public/config` |
| `GET` | `/api/public/trust` |
| `GET` | `/api/search` |
| `GET` | `/api/storage-info` |
| `GET` | `/api/storage/info` |
| `GET` | `/api/system/loading` |
| `GET` | `/api/track/by-slug/:slug` |
| `GET` | `/api/tracks/exists` |
| `GET` | `/api/uploads/quota` |
| `POST` | `/api/feedback` |
| `POST` | `/api/lyrics/sync` |
| `POST` | `/api/tracks/purge-missing` |
| `POST` | `/api/uploads/track` |
| `PUT` | `/api/lyrics` |

## Playback

| Method | Path |
|--------|------|
| `GET` | `/api/music/download` |
| `POST` | `/api/music/duration` |
| `POST` | `/api/music/play/batch` |
| `POST` | `/api/music/play` |

## Playlists

| Method | Path |
|--------|------|
| `DELETE` | `/api/admin/suggestions-config/playlist-cover/:id` |
| `DELETE` | `/api/admin/suggestions-config/playlist-cover` |
| `GET` | `/api/playlists/playlists` |
| `GET` | `/api/playlists/tracks` |
| `GET` | `/api/user/playlists` |
| `GET` | `/api/users/:userId/playlists/:playlistId` |
| `GET` | `/api/users/:userId/playlists` |
| `PATCH` | `/api/admin/suggestions-config/playlist-reorder` |
| `PATCH` | `/api/admin/suggestions-config/playlist-sort` |
| `PATCH` | `/api/admin/suggestions-config/playlist-track` |
| `POST` | `/api/admin/suggestions-config/playlist-cover/:id` |
| `POST` | `/api/admin/suggestions-config/playlist-cover` |
| `POST` | `/api/playlists/playlists/cover` |
| `POST` | `/api/user/favorites/playlists/toggle` |
| `POST` | `/api/user/playlists/:id/add` |
| `POST` | `/api/user/playlists/:id/remove` |
| `POST` | `/api/user/playlists/:id/visibility` |
| `POST` | `/api/user/playlists` |

## Share

| Method | Path |
|--------|------|
| `GET` | `/api/share/:ref` |
| `GET` | `/api/share/cover/:ref` |
| `GET` | `/api/share/playlist/:ref` |
| `GET` | `/api/share/resolve` |
| `GET` | `/api/share/stream/:ref` |
| `GET` | `/api/share/track/:ref` |
| `POST` | `/api/share/playlist` |
| `POST` | `/api/share` |

## Users

| Method | Path |
|--------|------|
| `GET` | `/api/user/banner/:userId` |
| `GET` | `/api/user/favorites/albums` |
| `GET` | `/api/user/favorites` |
| `GET` | `/api/user/library-playlist` |
| `GET` | `/api/user/photo/:userId/:file` |
| `GET` | `/api/user/preferences` |
| `GET` | `/api/user/recently-played` |
| `GET` | `/api/user/stats` |
| `GET` | `/api/user/username/check` |
| `GET` | `/api/users/:userId` |
| `GET` | `/api/users/list` |
| `PATCH` | `/api/user/username` |
| `POST` | `/api/user/favorites/albums/toggle` |
| `POST` | `/api/user/favorites/toggle` |
| `POST` | `/api/user/listen-duration` |
| `POST` | `/api/user/profile/banner` |
| `POST` | `/api/user/profile` |
| `POST` | `/api/user/recently-played` |
| `PUT` | `/api/user/preferences` |

## Jam (Socket.IO)

Path: `/socket.io`. Prefer WebSocket transport. Same session cookie.
