# Khime Backend API — Mobile Integration Guide

**Audience:** Professional mobile / native client developers  
**Language:** English  
**Last verified against codebase:** 2026-05-30  
**Production base URL:** `https://web.khime.app`  
**Local dev:** `http://localhost:3000`

This document describes **how the Khime client fetches every UI surface** (tracks, playlists, artists, covers, Namayeh, auth, etc.) and lists **exact HTTP routes, request parameters, and response shapes** as implemented in the server.

For machine-readable specs, also use:

| Resource | URL |
|----------|-----|
| Swagger UI | `GET /api/docs` |
| OpenAPI YAML | `GET /api/docs/openapi.yaml` |
| OpenAPI JSON | `GET /api/docs/openapi.json` |
| Full route index (210 routes, incl. admin) | `GET /api/docs/routes.json` |

> **Scope:** This guide covers **client-facing public APIs**. Admin routes (`/api/admin/*`) are omitted unless noted.

---

## Table of contents

1. [Conventions](#1-conventions)
2. [Authentication](#2-authentication)
3. [Shared data models](#3-shared-data-models)
4. [Assets: audio, covers, icons](#4-assets-audio-covers-icons)
5. [UI section → API mapping](#5-ui-section--api-mapping)
6. [Catalog & browse](#6-catalog--browse)
7. [Playlists & albums](#7-playlists--albums)
8. [Suggestions & personalization](#8-suggestions--personalization)
9. [Search](#9-search)
10. [Playback & lyrics](#10-playback--lyrics)
11. [User library & profile](#11-user-library--profile)
12. [Artists & follows](#12-artists--follows)
13. [Namayeh (short video)](#13-namayeh-short-video)
14. [Sharing & deep links](#14-sharing--deep-links)
15. [Notifications & realtime](#15-notifications--realtime)
16. [Miscellaneous public endpoints](#16-miscellaneous-public-endpoints)
17. [Error handling](#17-error-handling)
18. [Implementation notes for mobile](#18-implementation-notes-for-mobile)

---

## 1. Conventions

### 1.1 URLs

- **No trailing slash** on API paths. Use `/api/auth/send-otp`, not `/api/auth/send-otp/`.
- Paths are case-sensitive.
- Query strings must be URL-encoded (especially `file=` and daily playlist ids like `daily:2026-05-30:pl-xxx`).

### 1.2 Headers

| Header | When | Value |
|--------|------|-------|
| `Authorization` | Protected routes | `Bearer khm_…` (access token from OTP login) |
| `Content-Type` | POST/PUT with JSON body | `application/json` |
| `X-Device-Id` | Optional on playback sync | Opaque device id string |
| `X-API-Version` | **Do not send** | Server adds this on responses |

### 1.3 Auth modes

1. **Mobile (recommended):** Bearer token in `Authorization` header.
2. **Web:** Session cookie `connect.sid` (Express session). Mobile should prefer Bearer.

The middleware `createAttachAuthUserMiddleware` resolves Bearer tokens and attaches `req.session.user` for downstream handlers.

### 1.4 Pagination

Many list endpoints accept:

| Query | Type | Default | Max |
|-------|------|---------|-----|
| `limit` | integer | varies (often 24–50) | usually 100 |
| `offset` | integer | 0 | — |
| `page` | integer | 1 | alternative to offset |

Response commonly includes: `total`, `offset`, `limit`, `hasMore`, and sometimes `page`.

Implementation: `lib/apiPagination.ts`.

### 1.5 Catalog paths

Tracks, covers, and streams use **storage-relative paths**, e.g.:

```
Music/Hossein/Track.mp3
Playlists/MyPlaylist/song.mp3
Playlists/Users-Musics/abc_user_track.mp3
Albums/SomeAlbum/01-intro.mp3
CuratedCovers/pl-abc123.jpg
```

These paths are stable identifiers. Always pass them URL-encoded to `/api/stream` and `/api/cover`.

---

## 2. Authentication

Khime primary login is **Iranian mobile OTP**. Username for OTP users is the **normalized mobile number** (e.g. `09123456789`).

Token prefix: `khm_`  
Token TTL: **30 days** (see OpenAPI `bearerToken` scheme).

### 2.1 OTP login flow

```mermaid
sequenceDiagram
  participant App
  participant API
  App->>API: POST /api/auth/send-otp { mobile }
  API-->>App: { success, message, otp? }
  App->>API: POST /api/auth/verify-otp { mobile, code }
  alt existing user
    API-->>App: { success, exists:true, user, accessToken, tokenType, expiresAt }
  else new user
    API-->>App: { success, exists:false }
    App->>API: POST /api/auth/register-otp { mobile, displayName }
    API-->>App: { success, user, accessToken, tokenType, expiresAt }
  end
  App->>API: GET /api/auth/me (Authorization: Bearer …)
```

#### `POST /api/auth/send-otp`

**Auth:** none

**Request body:**
```json
{
  "mobile": "09123456789"
}
```

**Validation:** Iranian mobile, 11 digits, starts with `09`. Normalized via `normalizePhone()`.

**Success `200`:**
```json
{
  "success": true,
  "message": "کد تایید ارسال شد.",
  "otp": "12345"
}
```

> **Dev note:** `otp` is currently returned in the response for sandbox testing. Remove client dependence before production hardening.

**Errors:**
- `400` `{ "error": { "code": "bad_request", "message": "…" } }` — invalid mobile
- `429` `{ "error": { "code": "rate_limited", "message": "…" } }` — resend cooldown (~60s)

---

#### `POST /api/auth/verify-otp`

**Auth:** none (session may store pending OTP)

**Request body:**
```json
{
  "mobile": "09123456789",
  "code": "12345"
}
```

**Success — existing user `200`:**
```json
{
  "success": true,
  "exists": true,
  "user": {
    "username": "09123456789",
    "displayName": "Mahan"
  },
  "signupSource": "app",
  "signupLabel": "…",
  "welcomePreRegistration": null,
  "accessToken": "khm_…",
  "tokenType": "Bearer",
  "expiresAt": 1710000000000
}
```

**Success — new user (not registered yet) `200`:**
```json
{
  "success": true,
  "exists": false
}
```

---

#### `POST /api/auth/register-otp`

**Auth:** none (mobile must be verified in session)

**Request body:**
```json
{
  "mobile": "09123456789",
  "displayName": "Mahan Ahmadi"
}
```

**Success `200`:**
```json
{
  "success": true,
  "user": {
    "username": "09123456789",
    "displayName": "Mahan Ahmadi"
  },
  "accessToken": "khm_…",
  "tokenType": "Bearer",
  "expiresAt": 1710000000000
}
```

**Errors:** `409 conflict` if account already exists.

---

#### `GET /api/auth/me`

**Auth:** Bearer or session

**Success `200`:**
```json
{
  "user": {
    "username": "09123456789",
    "displayName": "Mahan",
    "profilePic": "/api/user/photo/09123456789/profile.jpg",
    "color": "#1DB954",
    "role": "user",
    "isAdmin": false,
    "canUseArtistStudio": false
  }
}
```

Password and phone are stripped by `sanitizePublicProfile()`.

---

#### `GET /api/auth/session`

**Auth:** optional

**Query:** `issueToken=1` — if cookie session exists, also return `accessToken`.

**Success `200` (authenticated):**
```json
{
  "authenticated": true,
  "authMethod": "bearer_token",
  "sessionId": "…",
  "adminRole": null,
  "user": { "username": "…", "displayName": "…", "…": "…" }
}
```

**Success `200` (guest):**
```json
{
  "authenticated": false,
  "authMethod": null,
  "sessionId": "…",
  "user": null,
  "adminRole": null
}
```

---

#### `POST /api/auth/logout`

**Auth:** Bearer or session

**Success `200`:** `{ "success": true }` — revokes Bearer token and destroys session.

---

#### Legacy username/password auth (still available)

| Method | Path | Body |
|--------|------|------|
| POST | `/api/auth/login` | `{ username, password }` |
| POST | `/api/auth/register` | `{ username, password, displayName, phone, referralCode }` |
| GET | `/api/auth/check-referral?code=…` | — |

Both login paths return `accessToken`, `tokenType`, `expiresAt` on success.

---

## 3. Shared data models

### 3.1 Track

Used across browse, playlists, search, favorites, playback.

```typescript
type Track = {
  path: string;           // required — catalog-relative path
  title?: string;
  name?: string;          // often same as title or filename
  artist?: string;
  album?: string;
  duration?: number;      // seconds
  hasCover?: boolean;
  genres?: string[];
  category?: string;
  modified?: number;      // ms timestamp
  createdAt?: number;
  uploadDate?: number | string;
  releaseDate?: number | string;
  cover?: string | null; // pre-built URL, e.g. "/api/cover?file=…" (new releases)
};
```

Minimal ref for playback sync:

```typescript
type TrackRef = {
  path: string;
  title?: string;
  artist?: string;
  name?: string;
};
```

### 3.2 Playlist card (list item)

```typescript
type PlaylistCard = {
  id: string;             // folder id, curator id, or daily id
  name: string;
  path?: string;
  cover?: string | null;
  owner?: string;         // "khime-system", "public", username, etc.
  trackCount?: number;
  isSystemPlaylist?: boolean;
  isNewReleasesSystem?: boolean;
  showOnHome?: boolean;
  visible?: boolean;
};
```

### 3.3 Daily / curated playlist (admin suggestions)

```typescript
type DailyPlaylist = {
  id: string;             // "daily:YYYY-MM-DD:curatorSlug" OR folder id
  curatorId?: string;     // stable admin config id, e.g. "pl-mpr9cq0w"
  kind?: string;          // "daily"
  name: string;
  genre?: string;
  description?: string;
  trackCount: number;
  coverPath?: string | null;
  coverMosaic?: string[]; // up to 4 track paths for mosaic UI
  tracks?: Track[];       // included in list responses
};
```

### 3.4 Artist card (explore)

```typescript
type ArtistCard = {
  name: string;           // stage / catalog name
  displayName: string;
  username: string | null;
  verified: boolean;
  image: string | null;   // profile pic URL or /api/cover?file=…
  count: number;          // track count in catalog
};
```

### 3.5 Genre row

```typescript
type Genre = {
  name: string;
  count: number;
};
```

### 3.6 Paginated wrapper

```typescript
type Paginated<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  page?: number;
  hasMore: boolean;
};
```

---

## 4. Assets: audio, covers, icons

### 4.1 Audio stream

```
GET /api/stream?file={catalogPath}
```

- **Auth:** none
- **Response:** `audio/mpeg` (or appropriate type), supports **Range** requests
- **404:** plain text `File not found`

**Example:**
```
GET /api/stream?file=Music%2FArtist%2FSong.mp3
```

Use `track.path` from any API response.

---

### 4.2 Track / album cover

```
GET /api/cover?file={catalogPath}
```

- **Auth:** none
- **Behavior:**
  1. If `file` is already an image (`.jpg`, `.png`, `.webp`, `.gif`) → serve file
  2. Else parse audio metadata embedded picture
  3. Else look for companion files in same folder: `cover.jpg`, `folder.jpg`, `album.jpg`, etc.
- **Cache:** `Cache-Control: public, max-age=31536000`
- **404:** empty body if no cover

**Example:**
```
GET /api/cover?file=Music%2FArtist%2FSong.mp3
```

When `hasCover === false`, client should show a **default track placeholder** (app uses a generic music tile).

---

### 4.3 Playlist cover resolution

Client logic mirrors `lib/playlistCover.ts`:

| Case | URL |
|------|-----|
| Empty user playlist | `/playlist.png` (static asset on web host) |
| Uploaded-music system playlist | `/playlist.png` |
| Explicit `cover` field | use as-is (may be `/api/stream?file=…` or `/api/cover?file=…`) |
| `coverPath` on playlist | `/api/cover?file={coverPath}` |
| `coverMosaic[0]` | `/api/cover?file={path}` |
| Curated daily (`owner` montify / montify-daily) | `/api/playlist/cover/curated/{curatorId}` |
| Public disk playlist | `/api/playlist/cover/public/{folderName}` |
| Public album | `/api/playlist/cover/public-album/{folderName}` |
| User playlist | `/api/playlist/cover/{username}/{playlistId}` |

Dedicated endpoints (all **GET**, may **302 redirect** to `/api/cover` or `/playlist.png`):

```
GET /api/playlist/cover/curated/:curatorId
GET /api/playlist/cover/:username/:playlistId
```

Special owners in cover handler: `public`, `montify`, `public-album`.

---

### 4.4 User profile photo

Stored path on user object:
```
/api/user/photo/{username}/{filename}
```

**Example:** `/api/user/photo/09123456789/profile.jpg`

If missing, client shows **initials avatar** using `user.color` (hex string from profile).

---

### 4.5 Artist banner

```
GET /api/artist/banner/:username
```

Returns `image/webp` or **404**.

---

### 4.6 User profile banner

```
GET /api/user/banner/:username
```

Returns `image/webp` or **404**.

---

### 4.7 Namayeh video

Feed items include:
```
videoUrl: "/api/namayeh/media/{id}"
```

```
GET /api/namayeh/media/:id
```

- Supports **Range** (`Accept-Ranges: bytes`)
- Content-Type: `video/mp4`, `video/webm`, or `video/quicktime`

---

### 4.8 Static UI icons (not from API)

These are **bundled static files** on the web app host, not API responses:

| Asset | Path | Usage |
|-------|------|-------|
| Default empty playlist | `/playlist.png` | Empty playlists, uploaded music playlist |
| App icons / nav | `/icons/…` or bundled in mobile app | Client-side |

---

## 5. UI section → API mapping

This is the **practical integration map** — what each Khime screen loads.

### 5.1 Explore / Home bootstrap

| UI section | Primary API | Notes |
|------------|-------------|-------|
| Genres grid | `GET /api/browse/init` → `genres` | Or tap → `GET /api/browse/genre/:genre` |
| Categories | `init` → `categories` | Tap → `GET /api/browse/category/:category` |
| Featured artists row | `init` → `featuredArtists` | Or `GET /api/browse/featured-artists` |
| New releases row | `init` → `latestUploads.preview` | Full list → `GET /api/browse/latest-uploads` |
| Curated playlist grid | `GET /api/suggestions/daily?scope=home` | **Not** `/api/playlists/playlists` on explore |
| “See all” playlists | `GET /api/suggestions/daily?scope=all` | Cache-buster query optional |

### 5.2 Home — For You card

| UI | API |
|----|-----|
| Personalized pick | `GET /api/suggestions/foryou` (**auth required**) |

Returns a single `playlist` object with `tracks[]` or onboarding state.

### 5.3 Search

| UI | API |
|----|-----|
| Unified search | `GET /api/search?q={query}&limit=50&offset=0` |

Returns tracks, playlists, artists, users.

### 5.4 Playlist detail

| Playlist type | Load tracks |
|---------------|-------------|
| Daily / curated id `daily:…` | `GET /api/suggestions/daily/tracks?id={id}` **preferred** |
| Same id (alias) | `GET /api/playlists/tracks?playlist={id}` |
| Disk folder `Playlists/Foo` | `GET /api/playlists/tracks?playlist=Foo` |
| System new releases | `GET /api/browse/latest-uploads` |
| User library playlist | From `GET /api/user/playlists` embedded `tracks[]` |
| Saved curated ref | `GET /api/user/library-playlist?catalogRef={ref}` |

### 5.5 Now playing / player

| Action | API |
|--------|-----|
| Play audio | `GET /api/stream?file={track.path}` |
| Show cover | `GET /api/cover?file={track.path}` |
| Log play (background) | `POST /api/music/play` |
| Lyrics | `GET /api/lyrics?path={track.path}` |
| Cross-device sync | `GET/PUT /api/user/playback-session` |
| Track play counts (optional) | `GET /api/tracks/play-counts?paths=a,b,c` |

### 5.6 Artist profile

| UI | API |
|----|-----|
| Profile header | `GET /api/artists/:username` |
| Tracks tab | `GET /api/artists/:username/tracks?limit=50&offset=0` |
| Namayeh tab | `GET /api/artists/:username/namayehs` |
| Follow button | `POST/DELETE /api/artists/:username/follow` |
| Banner image | `GET /api/artist/banner/:username` |

### 5.7 Namayeh (reels)

| UI | API |
|----|-----|
| Feed | `GET /api/namayeh/feed?limit=8&offset=0` |
| Single item | `GET /api/namayeh/items/:id` |
| Like / save / view / report | `POST /api/namayeh/items/:id/{like,save,view,report}` |

### 5.8 Library (logged-in)

| UI | API |
|----|-----|
| My playlists | `GET /api/user/playlists` |
| Favorites (tracks + playlists) | `GET /api/user/favorites` |
| Following artists | `GET /api/user/following` |
| Recently played | `GET /api/user/recently-played` |
| Listening stats | `GET /api/user/stats` |
| Genre preferences | `GET/PUT /api/user/preferences` |

### 5.9 Notifications

| UI | API |
|----|-----|
| Notification list | `GET /api/notifications?limit=50` |

Realtime: Socket event `notification:new` (see §15).

---

## 6. Catalog & browse

### 6.1 `GET /api/browse/init`

**Auth:** none  
**Purpose:** Single bootstrap call for Explore/Home.

**Response `200`:**
```json
{
  "genres": [{ "name": "نوحه", "count": 120 }],
  "categories": [{ "name": "مداحی", "count": 85 }],
  "featuredArtists": [{
    "name": "…",
    "displayName": "…",
    "username": "artistuser",
    "verified": true,
    "image": "/api/user/photo/…/profile.jpg",
    "count": 42
  }],
  "latestUploads": {
    "preview": [ /* Track[], up to 20 desktop / 9 mobile */ ],
    "playlist": {
      "id": "latest-new-uploads",
      "name": "۵۰ نوای اخیراً منتشر شده",
      "owner": "khime-system",
      "trackCount": 50,
      "isNewReleasesSystem": true,
      "isSystemPlaylist": true
    }
  },
  "newReleases": [],
  "artists": [],
  "trendingArtists": []
}
```

Notes:
- `newReleases` is **deprecated** (legacy playlist cards); use `latestUploads`.
- `genres` comes from admin genre registry + index counts.
- `categories` derived from track `category` field.

---

### 6.2 `GET /api/browse/latest-uploads`

**Auth:** none

**Query:** `limit` (1–100, default 50)

**Response `200`:**
```json
{
  "tracks": [ /* Track[] sorted newest first */ ],
  "playlist": {
    "id": "latest-new-uploads",
    "name": "۵۰ نوای اخیراً منتشر شده",
    "owner": "khime-system",
    "description": "…",
    "isNewReleasesSystem": true,
    "isSystemPlaylist": true,
    "sortable": true,
    "deletable": false,
    "trackCount": 50,
    "cover": null
  }
}
```

Sort order: `createdAt` → `uploadDate` → `releaseDate` → `modified` (newest first).

Preview tracks include pre-built `cover` URL when `hasCover`.

---

### 6.3 `GET /api/browse/featured-artists`

**Auth:** none

**Query:** `limit` (optional, 1–100)

**Response `200`:**
```json
{
  "artists": [ /* ArtistCard[] */ ],
  "updatedAt": 1710000000000
}
```

Same data as `featuredArtists` in `/api/browse/init`.

در اپ وب این لیست در تب **همه** صفحه کاوش (بخش «هنرمندان پرطرفدار») نمایش داده می‌شود.

---

### 6.3.1 `GET /api/browse/catalog-artists`

**Auth:** none

**Query:** `q` (optional), `offset` یا `page`, `limit` (1–200، پیش‌فرض 80)

**Response `200`:**
```json
{
  "artists": [ /* ArtistCard[] — همه نام‌های کاتالوگ از ترک‌ها */ ],
  "total": 420,
  "offset": 0,
  "limit": 200,
  "hasMore": true,
  "updatedAt": 1710000000000
}
```

برای تب **هنرمندان** در کاوش و دکمه «همه» کنار هنرمندان پرطرفدار.

---

### 6.4 `GET /api/browse/genre/:genre`

**Auth:** none

**Response `200`:**
```json
{
  "genre": "نوحه",
  "tracks": [ /* Track[] */ ]
}
```

---

### 6.5 `GET /api/browse/category/:category`

**Auth:** none

**Response `200`:**
```json
{
  "category": "مداحی",
  "tracks": [ /* Track[] */ ]
}
```

---

### 6.6 `GET /api/browse/artist/:artist`

**Auth:** none  
**Purpose:** Catalog artist name lookup (not registered user profile).

**Response `200`:**
```json
{
  "artist": "Catalog Artist Name",
  "displayName": "Resolved Display Name",
  "tracks": [ /* Track[] */ ]
}
```

---

### 6.7 `GET /api/browse/album/:album`

**Auth:** none

**Response `200`:**
```json
{
  "album": "Album Name",
  "tracks": [ /* Track[] sorted by trackNo, discNo */ ]
}
```

---

### 6.8 `GET /api/suggestions/genres`

**Auth:** none  
**Purpose:** Genre picker for user preferences.

**Response `200`:**
```json
{
  "genres": [{ "name": "…", "count": 10 }]
}
```

---

## 7. Playlists & albums

### 7.1 `GET /api/playlists/playlists`

**Auth:** none  
**Purpose:** Public disk playlists + system playlists (library sidebar). **Explore page uses `/api/suggestions/daily` instead.**

**Response `200`:**
```json
{
  "playlists": [{
    "id": "Playlists/MyFolder",
    "name": "Display Name",
    "path": "Playlists/MyFolder",
    "cover": "/api/stream?file=Playlists/MyFolder/cover.jpg",
    "visible": true,
    "showOnHome": false
  }, {
    "id": "latest-new-uploads",
    "name": "۵۰ نوای اخیراً منتشر شده",
    "path": "latest-new-uploads",
    "cover": null,
    "isNewReleasesSystem": true,
    "isSystemPlaylist": true,
    "owner": "khime-system"
  }]
}
```

Ordered by admin `customDailyPlaylists` config.

---

### 7.2 `GET /api/albums/albums`

**Auth:** none

**Response `200`:**
```json
{
  "albums": [{
    "name": "Album Folder",
    "path": "Albums/Album Folder",
    "cover": "/api/cover?file=…",
    "id": "Albums/Album Folder"
  }]
}
```

---

### 7.3 `GET /api/playlists/tracks?playlist={id}`

**Auth:** optional (Bearer personalizes daily playlists)

**Query:** `playlist` — **required**

| `playlist` value | Behavior |
|----------------|----------|
| `daily:2026-05-30:pl-abc` | Resolves admin curated daily playlist |
| `Foo` | Disk folder `Playlists/Foo` |
| `latest-new-uploads` | Falls back to daily resolver |

**Success `200` (disk playlist):**
```json
{
  "tracks": [ /* Track[] */ ]
}
```

**Success `200` (daily playlist):**
```json
{
  "playlist": { /* DailyPlaylist metadata */ },
  "tracks": [ /* Track[] */ ]
}
```

**404:**
```json
{
  "error": "Daily playlist not found",
  "id": "daily:…"
}
```

---

### 7.4 `GET /api/albums/tracks?album={name}`

**Auth:** none

**Response `200`:**
```json
{
  "tracks": [ /* Track[] */ ]
}
```

---

### 7.5 Playlist play counts

```
GET  /api/playlists/play-count?owner={owner}&id={playlistId}   (auth)
POST /api/playlists/play-count  { owner, playlistId }          (auth)
```

---

## 8. Suggestions & personalization

### 8.1 `GET /api/suggestions/daily`

**Auth:** optional (personalizes when logged in)  
**Cache:** `Cache-Control: private, no-store` (server also caches in memory per user/period)

**Query:**

| Param | Values | Default |
|-------|--------|---------|
| `scope` | `home`, `all` | `home` |

- `home` — playlists with `showOnHome: true` in admin config
- `all` — every visible curated playlist

**Response `200`:**
```json
{
  "date": "2026-05-30",
  "playlists": [{
    "id": "daily:2026-05-30:pl-mpr9cq0w",
    "curatorId": "pl-mpr9cq0w",
    "kind": "daily",
    "name": "گلچین شبانه",
    "genre": "نوحه",
    "description": "…",
    "trackCount": 24,
    "coverPath": "Music/…/track.mp3",
    "coverMosaic": ["path1", "path2", "path3", "path4"],
    "tracks": [ /* full Track[] */ ]
  }]
}
```

Playlist `id` format: `daily:{UTC-date}:{slug}`.

---

### 8.2 `GET /api/suggestions/daily/tracks`

**Auth:** optional  
**Purpose:** Fetch tracks for one daily playlist by id (**preferred** over `/api/playlists/tracks` for daily ids).

**Query:**

| Param | Required | Description |
|-------|----------|-------------|
| `id` | yes* | Full daily id |
| `playlist` | no | Alias for `id` |

**Response `200`:**
```json
{
  "playlist": { /* DailyPlaylist */ },
  "tracks": [ /* Track[] */ ]
}
```

---

### 8.3 `GET /api/suggestions/foryou`

**Auth:** **required**

Returns one personalized playlist based on (in order):
1. Listening history
2. User genre preferences
3. Onboarding / empty state

**Response `200` (example):**
```json
{
  "playlist": {
    "id": "foryou:prefs:2026-05-30:09123456789",
    "kind": "preferences",
    "name": "گلچین برای شما",
    "description": "…",
    "coverPath": "Music/…/song.mp3",
    "coverMosaic": ["…"],
    "trackCount": 25,
    "tracks": [ /* Track[] */ ]
  }
}
```

May also return onboarding flags when insufficient data (inspect response for `needsPreferences` / empty tracks — exact keys vary by branch in `server.ts`).

---

### 8.4 `GET /api/suggestions/my-taste`

**Auth:** required  
**Purpose:** Daily playlist from listening history only.

---

### 8.5 `GET /api/suggestions/by-preferences`

**Auth:** required  
**Purpose:** Daily playlist from user's selected genres.

---

## 9. Search

### `GET /api/search`

**Auth:** none (Bearer optional — excludes self from user results)

**Query:**

| Param | Required | Default |
|-------|----------|---------|
| `q` | yes | — |
| `limit` | no | 48 |
| `offset` | no | 0 |

**Response `200`:**
```json
{
  "tracks": [ /* Track[] — paginated */ ],
  "playlists": [{
    "id": "Playlists/SomeFolder",
    "name": "Playlist Name",
    "path": "Playlists/SomeFolder",
    "cover": "/api/stream?file=…"
  }],
  "artists": [{
    "username": "artist1",
    "displayName": "Artist Name",
    "profilePic": "/api/user/photo/…/profile.jpg",
    "profileColor": "#1DB954"
  }],
  "users": [{
    "username": "user1",
    "displayName": "User Name",
    "profilePic": null,
    "profileColor": "#509bf5"
  }],
  "total": 120,
  "offset": 0,
  "limit": 48,
  "hasMore": true
}
```

Search matches track title, artist, album, playlist names, artist stage names, and user display names.

> OpenAPI yaml may not list `artists` / `users` yet; they are implemented in `lib/unifiedSearch.ts`.

---

## 10. Playback & lyrics

### 10.1 `POST /api/music/play`

**Auth:** required  
**Purpose:** Record listening history + increment global track play count.

**Body:**
```json
{
  "songId": "Music/Artist/Track.mp3",
  "songName": "Title",
  "artist": "Artist",
  "coverUrl": "/api/cover?file=…"
}
```

**Response `200`:** `{ "success": true }` (async queue processing)

Call fire-and-forget from client; do not block playback.

---

### 10.2 `POST /api/music/duration`

**Auth:** required  
**Purpose:** Accumulate listened seconds for stats.

**Body:**
```json
{
  "songId": "Music/…",
  "seconds": 30
}
```

---

### 10.3 `GET /api/music/download?file={path}`

**Auth:** none  
**Purpose:** Force download with `Content-Disposition: attachment`.

---

### 10.4 `GET /api/lyrics?path={trackPath}`

**Auth:** none

**Response `200` (found):**
```json
{
  "text": "…",
  "kind": "plain",
  "source": "manual",
  "syncedLines": null,
  "updatedBy": "admin",
  "updatedAt": 1710000000000
}
```

**Response `200` (not found):**
```json
{
  "text": "",
  "kind": "plain",
  "source": null,
  "syncedLines": null,
  "updatedBy": null,
  "updatedAt": null
}
```

For synced lyrics: `kind: "synced"` and `syncedLines: [{ "time": 12.5, "text": "…" }]`.

Path matching is case-insensitive with basename fallback (`lib/lyricsPath.ts`).

---

### 10.5 Playback session (cross-device)

#### `GET /api/user/playback-session`

**Auth:** required

**Response `200`:**
```json
{
  "session": {
    "track": { "path": "…", "title": "…", "artist": "…" },
    "progress": 42.5,
    "isPlaying": true,
    "updatedAt": 1710000000000,
    "deviceId": "device-uuid",
    "deviceLabel": "iPhone"
  }
}
```

`session` may be `null`.

#### `PUT /api/user/playback-session`

**Auth:** required

**Headers:** `X-Device-Id` (optional)

**Body:**
```json
{
  "track": { "path": "Music/…", "title": "…", "artist": "…" },
  "progress": 42.5,
  "isPlaying": true,
  "deviceId": "device-uuid",
  "deviceLabel": "iPhone",
  "forceClaim": false
}
```

**Success `200`:** `{ "ok": true, "session": { … } }`

**409 — another device playing:**
```json
{
  "error": "playback_on_other_device",
  "deviceLabel": "دستگاه دیگر",
  "deviceId": "…"
}
```

Set `forceClaim: true` to take over.

#### `DELETE /api/user/playback-session`

Clears session. **Auth:** required.

---

### 10.6 `GET /api/tracks/play-counts?paths=a,b,c`

**Auth:** none  
**Max:** 100 paths (comma-separated)

**Response `200`:**
```json
{
  "counts": {
    "Music/Artist/Song.mp3": 1523
  },
  "fetchedAt": 1710000000000,
  "ttlMs": 14400000
}
```

---

## 11. User library & profile

All endpoints in this section require **Bearer auth** unless noted.

### 11.1 Playlists

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/user/playlists` | List user playlists (includes system uploaded-music playlist for artists) |
| POST | `/api/user/playlists` | Create `{ name, isPublic }` |
| POST | `/api/user/playlists/:id/add` | `{ track }` |
| POST | `/api/user/playlists/:id/remove` | `{ trackPath }` |
| POST | `/api/user/playlists/:id/visibility` | `{ isPublic }` |
| POST | `/api/user/playlists/:id/cover` | multipart `cover` |
| DELETE | `/api/user/playlists/:id/cover` | Remove cover |

**GET response:**
```json
{
  "playlists": [{
    "id": "1710000000000",
    "name": "My List",
    "cover": null,
    "tracks": [ /* Track[] */ ],
    "owner": "09123456789",
    "isPublic": false
  }]
}
```

---

### 11.2 Favorites

#### `GET /api/user/favorites`

```json
{
  "favorites": [ /* Track[] */ ],
  "favoritePlaylists": [ /* saved playlist snapshots */ ]
}
```

#### `POST /api/user/favorites/toggle`

**Body:** `{ "track": { "path": "…", … } }`  
**Response:** `{ "success": true, "isFavorite": true }`

#### `POST /api/user/favorites/playlists/toggle`

**Body:** `{ "playlist": { …playlist card fields… } }`

---

### 11.3 `GET /api/user/library-playlist?catalogRef={ref}`

Resolves saved curated/public playlist to full track list.

**Response `200`:** `{ "playlist": { …, "tracks": […] } }`

---

### 11.4 Recently played

| Method | Path |
|--------|------|
| GET | `/api/user/recently-played` |
| POST | `/api/user/recently-played` — body `{ track }` |

---

### 11.5 Preferences

#### `GET /api/user/preferences`

```json
{
  "preferences": {
    "genres": ["نوحه", "مداحی"],
    "theme": "dark",
    "language": "fa"
  }
}
```

#### `PUT /api/user/preferences`

**Body:** partial update; `genres` max 12 strings.

---

### 11.6 Profile

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/user/profile` | multipart: `photo`, fields `displayName`, `bio`, `publicProfileEnabled` |
| POST | `/api/user/profile/banner` | multipart `banner` |
| GET | `/api/user/banner/:username` | Public banner image |

---

### 11.7 `GET /api/user/stats`

```json
{
  "history": [{
    "songId": "Music/…",
    "songName": "Title",
    "artist": "Artist",
    "playCount": 5,
    "totalDuration": 1200
  }],
  "stats": {
    "daily": { "2026-05-30": 3600 }
  }
}
```

---

### 11.8 Public user profile

#### `GET /api/users/:username`

Returns public profile (respects `publicProfileEnabled`).

#### `GET /api/users/:username/playlists`

Public playlists only.

#### `GET /api/users/:username/following`

Artists followed by user (403 if profile private).

---

### 11.9 Artist uploads (artist role)

| Method | Path |
|--------|------|
| GET | `/api/uploads/quota` |
| POST | `/api/uploads/track` | multipart `file` |
| GET | `/api/studio/track-options` | Tracks linkable to Namayeh |

---

## 12. Artists & follows

### 12.1 `GET /api/artists/:username`

**Auth:** none (follow state uses session if present)

**Response `200`:**
```json
{
  "username": "artist1",
  "displayName": "Display",
  "profilePic": "/api/user/photo/artist1/profile.jpg",
  "role": "artist",
  "artistProfile": {
    "stageName": "Stage Name",
    "headline": "…",
    "bio": "…",
    "bannerUrl": "/api/artist/banner/artist1"
  },
  "isArtist": true,
  "verified": true,
  "trackCount": 35,
  "namayehCount": 8,
  "followerCount": 1200,
  "isFollowing": false
}
```

---

### 12.2 `GET /api/artists/:username/tracks`

Paginated catalog + uploaded tracks.

**Response:** `Paginated<Track>` with `items` key.

---

### 12.3 `GET /api/artists/:username/namayehs`

Paginated Namayeh feed items (same enrichment as main feed).

---

### 12.4 Follow API

| Method | Path | Auth | Response |
|--------|------|------|----------|
| GET | `/api/artists/:username/follow` | optional | `{ followerCount, isFollowing }` |
| POST | `/api/artists/:username/follow` | required | updated state |
| DELETE | `/api/artists/:username/follow` | required | updated state |

#### `GET /api/user/following`

```json
{
  "artists": [{
    "username": "…",
    "displayName": "…",
    "stageName": "…",
    "profilePic": "…"
  }],
  "total": 3
}
```

---

### 12.5 Artist discovery helpers

| Path | Purpose |
|------|---------|
| `GET /api/artists/search?q=&limit=&offset=` | Search registered artists |
| `GET /api/artists/lookup?q=` | Quick lookup |
| `GET /api/artists/resolve?name=` | Resolve catalog name → username |

---

## 13. Namayeh (short video)

### 13.1 `GET /api/namayeh/feed`

**Auth:** optional (adds `likedByMe`, `savedByMe` when logged in)

**Query:** `limit` (default 8, max 20), `offset`, optional `q`

**Response `200`:**
```json
{
  "items": [{
    "id": "a1b2c3d4e5f6g7h8",
    "artistUsername": "artist1",
    "artistDisplayName": "Stage Name",
    "title": "Video title",
    "description": "…",
    "videoRelPath": "Namayeh/artist1/a1b2….mp4",
    "videoUrl": "/api/namayeh/media/a1b2c3d4e5f6g7h8",
    "linkedTrackPath": "Music/…/song.mp3",
    "linkedTrackTitle": "Song",
    "linkedTrackArtist": "Artist",
    "durationSec": 45.2,
    "aspectMode": "story",
    "createdAt": 1710000000000,
    "likeCount": 10,
    "viewCount": 500,
    "likedByMe": false,
    "savedByMe": false,
    "artistVerified": true
  }],
  "total": 100,
  "page": 1,
  "limit": 8,
  "offset": 0,
  "hasMore": true
}
```

`aspectMode`: `"story"` (vertical full-screen) or `"landscape"` (16:9).

---

### 13.2 `GET /api/namayeh/items/:id`

**Response `200`:** `{ "item": { … } }` (base fields, without full enrichment unless from feed)

---

### 13.3 Engagement (auth required)

| Method | Path | Response |
|--------|------|----------|
| POST | `/api/namayeh/items/:id/like` | `{ liked, likeCount }` |
| POST | `/api/namayeh/items/:id/save` | `{ saved, … }` |
| POST | `/api/namayeh/items/:id/view` | `{ viewCount }` |
| POST | `/api/namayeh/items/:id/report` | `{ success: true }` body `{ reason? }` |

---

### 13.4 Artist upload

`POST /api/namayeh/upload` — multipart, artist role required.

Fields: `video`, `title`, `description`, `linkedTrackPath`, optional `trimStartSec`, `trimEndSec`, `aspectMode`.

---

## 14. Sharing & deep links

### 14.1 `GET /api/share/resolve`

**Query:** `kind`, `ref`

| kind | ref format | Returns |
|------|------------|---------|
| `track` | base64url-encoded catalog path | `{ kind, track }` |
| `playlist` | `public:FolderName` or `album:Name` | `{ kind, scope, name }` |
| `playlist-code` | share code | `{ kind, code, scope, name, path, owner, playlistId }` |

---

### 14.2 `POST` / `GET /api/share/playlist` & `/api/playlist/short-link`

**Auth:** Open (no login required) for public/curated/album playlists (`owner`: `"public"`, `"montify"`, `"public-album"`, `"khime-daily"`, `"curated"`, or `id` starting with `Playlists/`, `Albums/`, `daily:`, `cur_`). Authentication required only for private personal playlists.

**Body (POST) or Query (GET):**
```json
{
  "owner": "public",
  "id": "FolderName",
  "name": "Playlist Name",
  "path": "Playlists/FolderName",
  "scope": "public"
}
```

**Response:** `{ "code": "ABC123", "scope": "public", "name": "…" }`

### 14.3 Server-Side Story Cards & Branded Khime QR (`POST/GET /api/share`, `POST/GET /api/share/story`, `GET /api/share/story/:ref`, `GET /api/share/qr/:ref`, `GET /api/share/story/options`)

Mobile apps should **not** render story cards or QR codes locally — request them directly from the server so cards, Khime-themed QR codes with the center Khime logo, and short links remain consistent and fast even on older devices.

1. **`GET /api/share/story/options`** (Mobile Studio Schema & Dynamic Couplets):
   - Returns format dimensions (`story` 1080×1920 9:16, `square` 1080×1080 1:1, `landscape` 1920×1080 16:9), theme presets (`emerald`, `obsidian`, `gold` with hex colors), and default states.
   - Pass `?ref=<shareCode|trackId|path>` to receive `hasLyrics`, `coupletCount`, and an array of 2-line `couplets` with indices for cycling.
2. **`POST /api/share` & `GET /api/share`** (returns all links in one call, `Cache-Control: no-store`):
   - Includes `storyCardUrl` (9:16 default), `storyCardSquareUrl` (1:1), `storyCardLandscapeUrl` (16:9), `qrCodeUrl`, and `ogImageUrl` inside both top-level links and `preview`.
   - `GET /api/share?kind=track&trackId=<id>` behaves identically to `POST /api/share` for CDN compatibility.
3. **`POST /api/share/story` & `GET /api/share/story`** (one-shot mobile Share button endpoint):
   - Accepts `{ kind, trackId | ref | slug | id | username | album | namayehId, format: "story" | "square" | "landscape", theme: "emerald" | "obsidian" | "gold", includeQr: true, includeLyric: false, coupletIndex: 0..N, responseType: "json" | "image" }` via JSON body (`POST`) or query parameters (`GET`).
   - Returns full share metadata + customized `storyCardUrl` & `qrCodeUrl` + full `studio` object with formats, themes, and couplet list.
4. **`GET /api/share/story/:ref`** (alias `/api/share/card/:ref`):
   - Public cached PNG (`image/png`). Supports `?format=story|square|landscape`, `?theme=emerald|obsidian|gold`, `?qr=1|0`, `?lyric=1|0`, `?couplet=0..N`, `?download=1`, and `?v=2`.
   - Add `?meta=1` or `?responseType=json` to receive JSON metadata + `studio` payload over a simple `GET` without `POST`.
   - Renders the Khime-branded QR code (Error Correction `H`, centered Khime logo medallion) in the exact dock placement.
   - Text is rendered using server-embedded Vazir font with bidi control character normalization. Unresolved tracks return `404 not_found` instead of an empty placeholder.
5. **`GET /api/share/qr/:ref`**:
   - Returns the Khime-branded QR code with the center Khime logo (`image/png` default, or `?format=svg` / `.svg`), supporting `?theme=emerald|obsidian|gold` and `?size=160..1024`.
6. **`GET /api/share/og/:ref`**:
   - 1920×1080 horizontal (16:9) Story Card PNG powering social link previews and SEO tags for tracks, artists (`artist:<handle>`), playlists (`playlist:<owner>:<id>`), albums (`album:<name>`), and lyrics (`og:image`, `twitter:image`, Schema.org `ImageObject`, and Google Image sitemaps).

#### Anti-Scraper & Bot Protection Requirement
Public catalog/metadata endpoints (`/api/share/resolve`, `/api/share/track/:ref`, `/api/share/playlist/:ref`, `/api/share/:ref`, `/api/artists/:username`, `/api/artists/:username/tracks`, `/api/playlists/playlists`, `/api/albums/albums`, etc.) and SSR HTML pages are protected against downloader bots and automated rippers (python-httpx, aiohttp, curl, yt-dlp).
- Official mobile apps MUST include the header:
  `X-Khime-Client: android` (or `X-Khime-Client: ios`)
  on all API requests.
- Web browsers automatically pass protection via same-origin fetch headers (`Sec-Fetch-Site: same-origin` / matching `Origin` or `Referer`).
- Social preview bots (`TelegramBot`, `WhatsApp`, etc.) and search crawlers (`Googlebot`) are allowed on SSR HTML pages and `/api/share/og|story|qr|cover` image routes so link previews work out of the box.

#### Production / WCDN Edge Requirement (`web.khime.app`)
If a CDN edge (such as WCDN) sits in front of production and returns `400` with `wcdn-nfc-reason: Http_Method`, ensure edge routing rules:
- Allow `POST`, `PUT`, `PATCH`, and `DELETE` methods on `/api/*`.
- Bypass edge caching (`Cache-Control: no-store` / no static rule) for `/api/*`.
- Mobile clients can immediately use `GET /api/share/story?kind=track&trackId=<id>` or `GET /api/share/story/<trackIdOrCode>.png?format=story&v=2` (and `?meta=1`) as CDN-safe `GET` endpoints once the updated backend is deployed.

---

## 15. Notifications & realtime

### 15.1 `GET /api/notifications`

**Auth:** required

**Response `200`:**
```json
{
  "notifications": [{
    "id": "1710000000000",
    "title": "…",
    "message": "…",
    "type": "info",
    "timestamp": 1710000000000
  }],
  "total": 1,
  "limit": 50,
  "offset": 0,
  "hasMore": false
}
```

Types: `info`, `success`, `warning`, `error`.

---

### 15.2 Socket.IO

| Setting | Value |
|---------|-------|
| Path | `/socket.io` |
| Transport | WebSocket preferred |
| Auth | Session cookie on handshake (mobile: establish session or use cookie from web view) |

**Server → client events:**

| Event | Payload |
|-------|---------|
| `notification:new` | notification object |
| `notifications:sync` | `{ notifications: [] }` |
| `playback:revoked` | `{ deviceId, deviceLabel, trackPath }` |
| `catalog:updated` | catalog version bump |
| `system:loading` | indexing progress |
| `jam:session` | live jam state |
| `jam:state_sync` | jam sync |

**Client → server events:**

| Event | Purpose |
|-------|---------|
| `playback:register` | Join `user-playback:{username}` room |
| `jam:create`, `jam:join`, `jam:control`, `jam:sync` | Live group listen |

See OpenAPI extension `x-realtime` in `openapi/khime.public.yaml`.

---

## 16. Miscellaneous public endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | `{ status: "ok" }` |
| GET | `/api/system/loading` | Music index loading progress |
| GET | `/api/public/config` | `{ fileManagerRequiresUnlock: true }` |
| GET | `/api/public/trust` | Trust page content |
| GET | `/api/catalog/version` | `{ version: number }` (auth) |
| POST | `/api/feedback` | User feedback (auth) |

---

## 17. Error handling

### 17.1 Structured errors (preferred)

```json
{
  "error": {
    "code": "unauthorized",
    "message": "نشست ورود یافت نشد — ابتدا با OTP وارد شوید."
  }
}
```

**Codes:** `unauthorized`, `forbidden`, `not_found`, `bad_request`, `conflict`, `rate_limited`, `internal`

Used by: OTP auth, `sendApiError()`, many newer routes.

### 17.2 Legacy flat errors

```json
{ "error": "Playlist not found" }
```

or

```json
{ "code": "user_not_found", "error": "No account exists…" }
```

Always check HTTP status code first.

### 17.3 Common status codes

| Code | Meaning |
|------|---------|
| 400 | Missing/invalid parameters |
| 401 | Not logged in |
| 403 | Forbidden (artist role, private profile) |
| 404 | Entity not found |
| 409 | Conflict (playback on other device, duplicate register) |
| 429 | Rate limit (OTP resend, upload quota) |
| 500 | Server error |

---

## 18. Implementation notes for mobile

### 18.1 Recommended startup sequence

1. `GET /api/system/loading` — wait until index ready (optional)
2. `GET /api/browse/init` — cache genres, featured artists, new releases preview
3. `GET /api/suggestions/daily?scope=home` — explore playlist grid
4. If token stored: `GET /api/auth/me` + `GET /api/user/favorites` + `GET /api/suggestions/foryou`

### 18.2 Playing a track

```
1. User taps track
2. Immediately update UI (optimistic)
3. audio.src = BASE_URL + "/api/stream?file=" + encodeURIComponent(track.path)
4. cover   = BASE_URL + "/api/cover?file="  + encodeURIComponent(track.path)  (if hasCover)
5. Background: POST /api/music/play
6. Background: PUT /api/user/playback-session (if sync enabled)
```

### 18.3 Opening a curated playlist

```
1. User taps card from /api/suggestions/daily
2. id = playlist.id   // e.g. "daily:2026-05-30:pl-mpr9cq0w"
3. GET /api/suggestions/daily/tracks?id={encodeURIComponent(id)}
4. Render playlist.tracks
```

Do **not** pass only the slug `pl-mpr9cq0w` unless using resolver that accepts curatorId — prefer full `id`.

### 18.4 Cover fallbacks (client-side)

```
if playlist empty and no cover → /playlist.png
if track !hasCover            → default music tile component
if profilePic null            → initials from displayName + profileColor
```

### 18.5 RTL / Persian

UI is Persian RTL. API field **values** (titles, names) are often Persian strings. URLs and `path` identifiers remain UTF-8 encoded.

### 18.6 Caching

| Endpoint | Cache-Control |
|----------|---------------|
| `/api/cover`, `/api/stream` (covers) | public, long-lived |
| `/api/browse/init` | re-fetch on app foreground |
| `/api/suggestions/daily` | private, no-store — refresh daily or on pull-to-refresh |
| `/api/user/*` | private, no-store |

### 18.7 Testing with curl

```bash
# Send OTP
curl -s -X POST 'https://web.khime.app/api/auth/send-otp' \
  -H 'Content-Type: application/json' \
  -d '{"mobile":"09123456789"}'

# Browse init (no auth)
curl -s 'https://web.khime.app/api/browse/init'

# Daily playlists
curl -s 'https://web.khime.app/api/suggestions/daily?scope=home' \
  -H 'Authorization: Bearer khm_YOUR_TOKEN'

# Daily playlist tracks
curl -s 'https://web.khime.app/api/suggestions/daily/tracks?id=daily%3A2026-05-30%3Apl-mpr9cq0w' \
  -H 'Authorization: Bearer khm_YOUR_TOKEN'

# Search
curl -s 'https://web.khime.app/api/search?q=%D8%AD%D8%B3%DB%8C%D9%86&limit=20'
```

---

## Appendix A — Quick route index (client-facing)

| Tag | Routes |
|-----|--------|
| **Auth** | `POST /api/auth/send-otp`, `verify-otp`, `register-otp`, `logout`, `GET /api/auth/me`, `session` |
| **Browse** | `GET /api/browse/init`, `latest-uploads`, `featured-artists`, `catalog-artists`, `genre/:g`, `category/:c`, `artist/:a`, `album/:a` |
| **Suggestions** | `GET /api/suggestions/daily`, `daily/tracks`, `foryou`, `my-taste`, `by-preferences`, `genres` |
| **Playlists** | `GET /api/playlists/playlists`, `tracks`, `play-count`; `GET /api/albums/albums`, `tracks` |
| **Search** | `GET /api/search` |
| **Playback** | `GET /api/stream`, `cover`, `lyrics`; `POST /api/music/play`, `duration` |
| **User** | `GET/POST /api/user/playlists`, `favorites`, `preferences`, `stats`, `playback-session`, `following`, `recently-played` |
| **Artists** | `GET /api/artists/:username`, `tracks`, `namayehs`, `follow`; `GET /api/artist/banner/:u` |
| **Namayeh** | `GET /api/namayeh/feed`, `items/:id`, `media/:id`; engagement POSTs |
| **Share** | `GET /api/share/resolve`, `POST /api/share/playlist` |
| **Realtime** | Socket.IO `/socket.io`, `GET/POST /api/mahfel/rooms`, `GET /api/telpat/public` |

Full list including admin: `GET /api/docs/routes.json` (**530 routes** across `server.ts` + `lib/routes/*`).

---

## 19. Categorized Reporting, Promo Sliders, Bilingual Payloads & Telemetry Contract

### 19.1 Categorized Reporting (`track`, `playlist`, `technical`, `namayeh`)

**Step 1 — Fetch clickable reason presets:**
`GET /api/reports/reasons` (public, cached 300s)

Response `200 OK`:
```json
{
  "ok": true,
  "categories": {
    "track": [
      { "code": "track_broken", "label": "این نوا پخش نمی‌شود یا فایل خراب است", "labelEn": "Audio fails to play or file is broken" },
      { "code": "lyrics_missing", "label": "متن نوا ثبت نشده یا ناقص است", "labelEn": "Lyrics are missing or incomplete", "allowsSuggestedLyrics": true },
      { "code": "lyrics_wrong", "label": "متن شعر اشتباه یا نامرتبط با این نواست", "labelEn": "Lyrics are incorrect or unrelated", "allowsSuggestedLyrics": true },
      { "code": "lyrics_suggestion", "label": "پیشنهاد یا اصلاح متن شعر (من متن را می‌نویسم)", "labelEn": "Suggest or correct lyrics text", "allowsSuggestedLyrics": true, "requiresDetails": true },
      { "code": "metadata_wrong", "label": "نام نوا یا نام مداح / هنرمند نادرست است", "labelEn": "Track title or artist name is incorrect" },
      { "code": "low_audio_quality", "label": "کیفیت صدا پایین یا دارای نویز است", "labelEn": "Low audio quality or distortion" },
      { "code": "copyright_issue", "label": "مشکل کپی‌رایت یا مالکیت اثر", "labelEn": "Copyright or ownership issue" },
      { "code": "inappropriate_content", "label": "محتوای نامناسب یا مغایر با قوانین", "labelEn": "Inappropriate content" },
      { "code": "other", "label": "سایر موارد", "labelEn": "Other issue", "requiresDetails": true }
    ],
    "playlist": [
      { "code": "playlist_playback_error", "label": "لیست پخش باز یا پخش نمی‌شود", "labelEn": "Playlist fails to load or play" },
      { "code": "playlist_unrelated_tracks", "label": "نواهای نامرتبط یا تکراری در لیست پخش وجود دارد", "labelEn": "Unrelated or duplicate tracks in playlist" },
      { "code": "playlist_metadata_wrong", "label": "عنوان یا تصویر کاور لیست پخش نادرست است", "labelEn": "Playlist title or cover image is incorrect" },
      { "code": "playlist_missing_tracks", "label": "برخی قطعات یا نوحه‌های این مجموعه ناقص است", "labelEn": "Missing tracks in playlist" },
      { "code": "other", "label": "سایر موارد", "labelEn": "Other issue", "requiresDetails": true }
    ],
    "technical": [
      { "code": "tech_bug", "label": "گزارش باگ یا خطای فنی برنامه", "labelEn": "Technical bug or crash", "requiresDetails": true },
      { "code": "tech_playback_ui", "label": "مشکل در پخش‌کننده، صف پخش یا دانلود آفلاین", "labelEn": "Player, queue, or offline playback issue", "requiresDetails": true },
      { "code": "tech_feature_suggestion", "label": "پیشنهاد قابلیت جدید یا بهبود برنامه", "labelEn": "Feature suggestion", "requiresDetails": true },
      { "code": "tech_criticism", "label": "انتقاد یا نظر درباره تجربه کاربری", "labelEn": "Criticism or UX feedback", "requiresDetails": true },
      { "code": "other", "label": "سایر موارد", "labelEn": "Other", "requiresDetails": true }
    ],
    "namayeh": [...]
  }
}
```

**Step 2 — Submit any report (Auth required: Cookie OR `Authorization: Bearer khm_...`):**

- `POST /api/reports` (unified)
- `POST /api/music/report` (track convenience alias)
- `POST /api/playlists/report` (playlist convenience alias)
- `POST /api/feedback` (app feedback / technical / suggestion / criticism — synced into both Feedback inbox and Technical Reports)

Request body examples:

1. **Track Report (`kind: "track"` or `POST /api/music/report`)**:
```json
{
  "kind": "track",
  "path": "Albums/Example/nohe.mp3",
  "title": "عنوان نوا",
  "artist": "نام مداح",
  "reasonCode": "lyrics_suggestion",
  "details": "بیت دوم اصلاح شود",
  "suggestedLyrics": "متن کامل یا اصلاح‌شده شعر...",
  "language": "fa-IR",
  "platform": "android",
  "appVersion": "2.4.0",
  "sourceView": "player"
}
```

2. **Playlist Report (`kind: "playlist"` or `POST /api/playlists/report`)**:
```json
{
  "kind": "playlist",
  "playlistId": "daily:2026-12-29:pl-mpr9cq0w",
  "name": "نام لیست پخش",
  "owner": "khime-system",
  "reasonCode": "playlist_unrelated_tracks",
  "details": "قطعه سوم مربوط به این موضوع نیست",
  "language": "fa",
  "platform": "ios",
  "appVersion": "2.4.0"
}
```

3. **Technical / Suggestion / Criticism (`kind: "technical"` or `POST /api/feedback`)**:
```json
{
  "kind": "technical",
  "reasonCode": "tech_feature_suggestion",
  "message": "پیشنهاد می‌کنم تایمر خواب در پخش‌کننده سریع‌تر در دسترس باشد",
  "language": "fa",
  "platform": "android",
  "appVersion": "2.4.0"
}
```

Response `200 OK`:
```json
{
  "success": true,
  "ok": true,
  "id": "trk_mk1abc_9f8e7d",
  "kind": "track",
  "reasonCode": "lyrics_suggestion",
  "reasonLabel": "پیشنهاد یا اصلاح متن شعر (من متن را می‌نویسم)"
}
```

Error responses:
- `400 { "error": "path_required" }` / `{ "error": "playlist_id_required" }` / `{ "error": "details_required" }`
- `401 { "error": "login_required" }`

### 19.2 Promo Sliders (`GET /api/home/promo-slides`)

- Honors `promoSlotCount = 0` strictly (returns `"slides": []` when `0`, clamped `0..6`).
- Validates `redirectUrl` (only `https://`, `http://`, or relative `/...`).
- Emits deterministic sorting (`order`), bilingual `title` + `titleEn`, `redirectType` (`"internal" | "external" | "none"`), and `activeCount`.

```json
{
  "autoplayEnabled": true,
  "autoplayIntervalMs": 6000,
  "promoSlotCount": 2,
  "activeCount": 1,
  "updatedAt": 1766990000000,
  "slides": [
    {
      "id": "promo-1",
      "title": "ویژه محرم",
      "titleEn": "Muharram Special",
      "imageUrl": "/api/cover?file=PromoSlides%2Fpromo-1.jpg&v=1766990000000",
      "redirectUrl": "/artist/example",
      "redirectType": "internal",
      "order": 0,
      "startAt": null,
      "endAt": null
    }
  ]
}
```

### 19.3 Bilingual Metadata & No `"Mixed"` Genre

- Track objects across `/api/browse/*`, `/api/search`, `/api/suggestions/*`, `/api/playlists/tracks`, `/api/albums/tracks` expose consistent Persian & optional English fields: `title`, `titleEn`, `artist`, `artistEn`, `album`, `albumEn`.
- Playlist / album objects expose `name` and optional `nameEn`.
- `"Mixed"` genre fallback is removed in favor of `"منتخب"`.

### 19.4 Client Language Telemetry (`POST /api/analytics/event`)

- Every event object in `POST /api/analytics/event` accepts `"language": "fa-IR"` (or `en`, `ar`, `tr`, `az`), with automatic fallback to the HTTP `Accept-Language` header.
- Admin product analytics (`GET /api/admin/analytics/product`) exposes `audience.byLanguage`.

### 19.5 Client Endpoints Beyond Initial Appendix A

| Area | Endpoints |
|------|-----------|
| **Offline Sync** | `GET /api/user/offline-library`, `POST /api/user/offline-library/sync` |
| **Resume Progress** | `GET /api/user/playback-progress`, `PUT /api/user/playback-progress`, `DELETE /api/user/playback-progress/:key` |
| **Library Folders & Artists** | `GET/PUT /api/user/library/folders`, `GET /api/user/library/following-artists` |
| **Discovery & Radio** | `GET /api/suggestions/radio`, `GET /api/home/active-calendar-playlist`, `GET /api/track/by-slug/:slug` |
| **Promo & Layout** | `GET /api/home/promo-slides`, `GET /api/public/layout-config`, `GET /api/app/version`, `GET /api/app/donate-link` |
| **Push Devices** | `GET/POST /api/user/push/devices`, `POST /api/user/push/devices/rotate`, `DELETE /api/user/push/devices/:deviceId` |
| **Reports** | `GET /api/reports/reasons`, `POST /api/reports`, `POST /api/music/report`, `POST /api/playlists/report`, `POST /api/feedback` |

---

## Appendix B — Document maintenance

When the API changes:

1. Update route handlers in `server.ts` and `lib/routes/register*.ts`.
2. Regenerate OpenAPI index: `npm run openapi`
3. Update this file and `openapi/khime.public.yaml`

