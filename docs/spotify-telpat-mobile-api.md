# Spotify Telpat Mobile API Guide

This document describes the mobile integration contract for Spotify Telpat (formerly Spotify Jam), including REST endpoints and Socket.IO real-time events.

For the full mobile endpoint index (Auth, Montify, Fileify, Admin), see `docs/mobile-api-reference.md`.

## 1) Base and authentication

- Base REST URL: `https://montibox.ir`
- API docs UI: `/api/docs`
- OpenAPI JSON: `/api/docs/openapi.json`
- Authentication model: cookie session (`/api/auth/login`), reused by Socket.IO.

## 2) REST endpoints for Telpat moderation and operations

These routes are primarily for admin tools and operational dashboards:

- `GET /api/admin/spotify-jams/rooms`
  - Returns active Telpat rooms and room metadata.
- `POST /api/admin/spotify-jams/rooms/:jamId/notify`
  - Sends a moderator notification to a room.
  - Body:
    - `message` (string, required)
- `POST /api/admin/spotify-jams/rooms/:jamId/set-closing`
  - Marks room as closing soon.
- `POST /api/admin/spotify-jams/rooms/:jamId/close`
  - Force closes a room.
- `GET /api/admin/spotify-jams/audit`
  - Returns moderation/audit events.

## 3) Socket.IO real-time contract for mobile

Spotify Telpat client features (join, leave, sync, queue, chat) are implemented via Socket.IO events.

### Client -> Server events

- `jam:create`
  - Create a room.
  - Payload: `{ isPublic?: boolean }`
  - Ack: `{ ok, jamId, ... }`
- `jam:join`
  - Join room by id.
  - Payload: `{ jamId: string }`
  - Ack includes room snapshot and membership info.
- `jam:leave`
  - Leave current room.
- `jam:fetch_public`
  - Fetch discoverable public rooms.
- `jam:sync`
  - Push synchronized playback state.
- `jam:control`
  - Push playback controls (play/pause/seek/next/prev).
- `jam:queue_update`
  - Replace room queue order.
- `jam:add_to_queue`
  - Add one track to queue.
- `jam:remove_from_queue`
  - Remove one track from queue.
- `jam:chat:history`
  - Fetch chat history.
  - Ack includes:
    - `messages`
    - `chatCount`
    - `chatBodyMaxLen`
- `jam:chat:send`
  - Send chat message to current room.
  - Payload includes message body.
  - Server enforces max length via `JAM_CHAT_BODY_MAX_LEN`.

### Server -> Client events

- `jam:created`
  - Room was created successfully.
- `jam:joined`
  - User joined room successfully.
- `jam:session`
  - Full room snapshot sync.
- `jam:members_update`
  - Current room members list changed.
- `jam:state_sync`
  - Playback state synchronized from host.
- `jam:queue_sync`
  - Queue synchronized.
- `jam:closed`
  - Room closed by host/admin.
- `jam:error`
  - Action rejected/failed.
- `jam:chat:message`
  - Broadcast of a newly sent room message.
- `jam:chat:meta`
  - Chat metadata refresh:
    - `jamId`
    - `chatCount`
    - `lastMessageAt`

## 4) Mobile flow (recommended)

1. Authenticate via `/api/auth/login`.
2. Connect Socket.IO with session cookie.
3. Join/create room:
   - Create: `jam:create`
   - Join: `jam:join`
4. Load chat history with `jam:chat:history`.
5. Subscribe to `jam:chat:message` and `jam:chat:meta`.
6. Use queue and control events for collaborative playback.
7. Leave with `jam:leave` when screen/app is closed.

## 5) Environment configuration (chat limits)

- `JAM_CHAT_HISTORY_LIMIT`
  - Max number of chat messages kept in room history.
- `JAM_CHAT_BODY_MAX_LEN`
  - Max allowed chat message length.

## 6) Notes

- API and event naming currently use `jam:*` event keys for backward compatibility.
- User-facing label in UI/docs is Spotify Telpat.
