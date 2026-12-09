# Offline library API

The account library is a manifest. Audio files are not uploaded, stored, or copied between devices. Each device downloads a catalog track itself through the existing `/api/stream` endpoint.

## Endpoints

Both routes require a user session or a Bearer access token. The user id is taken from that session. A body field named `userId` is ignored because it is not read.

`GET /api/user/offline-library?limit=100&cursor=`

Returns `{ items, nextCursor }`. Each item is `{ trackId, addedAt, updatedAt, removed, title, artist, album, catalogSize, durationSeconds, hasCover }`. `removed` items are tombstones. `limit` is capped at 200.

`POST /api/user/offline-library/sync`

Body: `{ changes: [ item, ... ] }` with at most 200 changes. The same `trackId` is stored once. A later `updatedAt` wins. The same `updatedAt` keeps a removal, so a repeated add does not undo a delete. The response is the first page of that user's merged library.

`trackId` is the catalog-relative path the app already uses for streaming. Values that are absolute, contain `..`, a backslash, or a scheme are rejected. The route never reads a file.

## Persistence

The list is an optional `offlineLibrary` array on the existing user row. MongoDB writes it on the user document. File mode writes `users/<username>/offline_library.json`. Older rows simply have no array until the first sync. No collection migration is required, and this change does not rewrite existing users by itself.

## Stream path check

`/api/stream` and `/api/music/download` resolve the requested file inside the storage directory and refuse a path that escapes it. The response does not include the storage path.

## Local encryption

Files saved by the app are not encrypted in this version. The file is the same audio the account was already allowed to stream, stored in the app's private directory. Encrypting it would block direct playback in ExoPlayer and just_audio, and a key would have to be backed up to survive reinstall, which this sync model does not do. A lost key would make the download unplayable without a network. Device-level storage protection remains the platform sandbox.

## Not deployed

These routes are in the API source. They do nothing on the current production process until that source is deployed. The app treats a 404 as "sync unavailable" and keeps device downloads working.
