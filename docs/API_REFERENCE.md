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
| `DELETE` | `/api/admin/catalog/category` |
| `DELETE` | `/api/admin/catalog/genre` |
| `DELETE` | `/api/admin/feedback/:id` |
| `DELETE` | `/api/admin/namayeh/:id` |
| `DELETE` | `/api/admin/notifications/:id` |
| `DELETE` | `/api/admin/uploads/:fileName` |
| `DELETE` | `/api/admin/users/:username` |
| `GET` | `/api/admin/admins` |
| `GET` | `/api/admin/analytics` |
| `GET` | `/api/admin/artists/find` |
| `GET` | `/api/admin/artists` |
| `GET` | `/api/admin/catalog/browse` |
| `GET` | `/api/admin/catalog/categories` |
| `GET` | `/api/admin/catalog/genres` |
| `GET` | `/api/admin/catalog/summary` |
| `GET` | `/api/admin/catalog/track` |
| `GET` | `/api/admin/catalog/tracks` |
| `GET` | `/api/admin/catalog/version` |
| `GET` | `/api/admin/config` |
| `GET` | `/api/admin/feedback` |
| `GET` | `/api/admin/health-timeline` |
| `GET` | `/api/admin/home-explore/catalog-artists` |
| `GET` | `/api/admin/home-explore/curation` |
| `GET` | `/api/admin/home-explore/pickables` |
| `GET` | `/api/admin/home-explore/search-artists` |
| `GET` | `/api/admin/incidents` |
| `GET` | `/api/admin/logs` |
| `GET` | `/api/admin/lyrics-count` |
| `GET` | `/api/admin/lyrics-settings` |
| `GET` | `/api/admin/lyrics/export` |
| `GET` | `/api/admin/monitoring` |
| `GET` | `/api/admin/namayeh/reports` |
| `GET` | `/api/admin/namayeh/stats` |
| `GET` | `/api/admin/namayeh` |
| `GET` | `/api/admin/notifications` |
| `GET` | `/api/admin/online-users` |
| `GET` | `/api/admin/readiness` |
| `GET` | `/api/admin/request-metrics` |
| `GET` | `/api/admin/suggestions-config` |
| `GET` | `/api/admin/system-stats` |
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
| `PATCH` | `/api/admin/artists/:username` |
| `PATCH` | `/api/admin/catalog/category` |
| `PATCH` | `/api/admin/catalog/genre` |
| `PATCH` | `/api/admin/catalog/track` |
| `PATCH` | `/api/admin/namayeh/:id` |
| `POST` | `/api/admin/admins` |
| `POST` | `/api/admin/artists/:username/revoke` |
| `POST` | `/api/admin/artists/:username/verify` |
| `POST` | `/api/admin/artists/verify` |
| `POST` | `/api/admin/broadcast-capacity` |
| `POST` | `/api/admin/catalog-artists/delete` |
| `POST` | `/api/admin/catalog-artists/rename` |
| `POST` | `/api/admin/catalog/batch-category` |
| `POST` | `/api/admin/catalog/batch-genres` |
| `POST` | `/api/admin/catalog/batch-metadata` |
| `POST` | `/api/admin/catalog/category` |
| `POST` | `/api/admin/catalog/cover` |
| `POST` | `/api/admin/catalog/folder` |
| `POST` | `/api/admin/catalog/genre` |
| `POST` | `/api/admin/catalog/publish` |
| `POST` | `/api/admin/catalog/upload` |
| `POST` | `/api/admin/feedback/:id/seen` |
| `POST` | `/api/admin/login` |
| `POST` | `/api/admin/lyrics-settings/reset` |
| `POST` | `/api/admin/lyrics-settings/test` |
| `POST` | `/api/admin/lyrics/import` |
| `POST` | `/api/admin/music-reindex` |
| `POST` | `/api/admin/notifications/:id/resend` |
| `POST` | `/api/admin/notifications` |
| `POST` | `/api/admin/referral-codes` |
| `POST` | `/api/admin/suggestions-config/refresh` |
| `POST` | `/api/admin/trust-page` |
| `POST` | `/api/admin/update-fm-password` |
| `POST` | `/api/admin/uploads/:fileName/cover` |
| `POST` | `/api/admin/users/:username/password` |
| `POST` | `/api/admin/users/:username/update` |
| `PUT` | `/api/admin/admins/:username/password` |
| `PUT` | `/api/admin/home-explore/curation` |
| `PUT` | `/api/admin/lyrics-settings` |
| `PUT` | `/api/admin/notifications/:id` |
| `PUT` | `/api/admin/owner/credentials` |
| `PUT` | `/api/admin/suggestions-config` |

## Artists

| Method | Path |
|--------|------|
| `DELETE` | `/api/artists/:username/follow` |
| `GET` | `/api/artist/banner/:username` |
| `GET` | `/api/artists/:username/follow` |
| `GET` | `/api/artists/:username/namayehs` |
| `GET` | `/api/artists/:username/tracks` |
| `GET` | `/api/artists/:username` |
| `GET` | `/api/artists/lookup` |
| `GET` | `/api/artists/resolve` |
| `GET` | `/api/artists/search` |
| `PATCH` | `/api/artist/profile` |
| `POST` | `/api/artist/profile/banner` |
| `POST` | `/api/artist/uploads/track` |
| `POST` | `/api/artists/:username/follow` |

## Auth

| Method | Path |
|--------|------|
| `GET` | `/api/auth/check-referral` |
| `GET` | `/api/auth/me` |
| `GET` | `/api/auth/session` |
| `POST` | `/api/auth/login` |
| `POST` | `/api/auth/logout` |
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

## Core

| Method | Path |
|--------|------|
| `GET` | `/api/albums/albums` |
| `GET` | `/api/albums/tracks` |
| `GET` | `/api/download` |
| `GET` | `/api/file-manager/status` |
| `GET` | `/api/health` |
| `GET` | `/api/list` |
| `GET` | `/api/lyrics` |
| `GET` | `/api/notifications` |
| `GET` | `/api/public/config` |
| `GET` | `/api/public/trust` |
| `GET` | `/api/search` |
| `GET` | `/api/share/resolve` |
| `GET` | `/api/sidebar` |
| `GET` | `/api/storage-info` |
| `GET` | `/api/storage/info` |
| `GET` | `/api/studio/track-options` |
| `GET` | `/api/system/loading` |
| `GET` | `/api/thumbnail` |
| `GET` | `/api/tracks/exists` |
| `GET` | `/api/tracks/play-counts` |
| `GET` | `/api/uploads/quota` |
| `POST` | `/api/copy` |
| `POST` | `/api/create_folder` |
| `POST` | `/api/delete` |
| `POST` | `/api/feedback` |
| `POST` | `/api/file-manager/lock` |
| `POST` | `/api/file-manager/unlock` |
| `POST` | `/api/lyrics/sync` |
| `POST` | `/api/move` |
| `POST` | `/api/rename` |
| `POST` | `/api/tracks/purge-missing` |
| `POST` | `/api/upload` |
| `POST` | `/api/uploads/track` |
| `PUT` | `/api/lyrics` |

## Namayeh

| Method | Path |
|--------|------|
| `GET` | `/api/namayeh/feed` |
| `GET` | `/api/namayeh/items/:id` |
| `GET` | `/api/namayeh/media/:id` |
| `POST` | `/api/namayeh/items/:id/like` |
| `POST` | `/api/namayeh/items/:id/report` |
| `POST` | `/api/namayeh/items/:id/save` |
| `POST` | `/api/namayeh/items/:id/view` |
| `POST` | `/api/namayeh/upload` |

## Playback

| Method | Path |
|--------|------|
| `GET` | `/api/cover` |
| `GET` | `/api/music/download` |
| `GET` | `/api/stream` |
| `POST` | `/api/music/duration` |
| `POST` | `/api/music/play` |

## Playlists

| Method | Path |
|--------|------|
| `DELETE` | `/api/admin/suggestions-config/playlist-cover/:id` |
| `GET` | `/api/playlist/cover/:username/:playlistId` |
| `GET` | `/api/playlist/cover/curated/:curatorId` |
| `GET` | `/api/playlists/play-count` |
| `GET` | `/api/playlists/playlists` |
| `GET` | `/api/playlists/tracks` |
| `GET` | `/api/user/playlists` |
| `GET` | `/api/users/:username/playlists/:playlistId` |
| `GET` | `/api/users/:username/playlists` |
| `POST` | `/api/admin/suggestions-config/playlist-cover/:id` |
| `POST` | `/api/playlists/play-count` |
| `POST` | `/api/playlists/playlists/cover` |
| `POST` | `/api/share/playlist` |
| `POST` | `/api/user/favorites/playlists/toggle` |
| `POST` | `/api/user/playlists/:id/add` |
| `POST` | `/api/user/playlists/:id/remove` |
| `POST` | `/api/user/playlists/:id/visibility` |
| `POST` | `/api/user/playlists` |

## Users

| Method | Path |
|--------|------|
| `DELETE` | `/api/user/playback-session` |
| `GET` | `/api/user/banner/:username` |
| `GET` | `/api/user/favorites` |
| `GET` | `/api/user/following` |
| `GET` | `/api/user/library-playlist` |
| `GET` | `/api/user/photo/:username/:file` |
| `GET` | `/api/user/playback-session` |
| `GET` | `/api/user/preferences` |
| `GET` | `/api/user/recently-played` |
| `GET` | `/api/user/stats` |
| `GET` | `/api/users/:username/following` |
| `GET` | `/api/users/:username` |
| `GET` | `/api/users/list` |
| `POST` | `/api/user/favorites/toggle` |
| `POST` | `/api/user/listen-duration` |
| `POST` | `/api/user/profile/banner` |
| `POST` | `/api/user/profile` |
| `POST` | `/api/user/recently-played` |
| `PUT` | `/api/user/playback-session` |
| `PUT` | `/api/user/preferences` |

## Jam (Socket.IO)

Path: `/socket.io`. Prefer WebSocket transport. Same session cookie.
