# Suggestions, Preferences, and Direct Downloads

This document describes the new Montify backend endpoints that power the
home-page recommendation surfaces and the direct file download flow.

The engine is built around three core ideas:

1. **All recommendations are real playlists** (with an id, name, cover, and a
   list of tracks). The frontend can drop them straight into the playlist view.
2. **Everything is cached per UTC day**, so the hot path is a `Record` lookup
   instead of a recompute. Caches use a `<UTC day key>:<username>` (or just
   `<UTC day key>` for global suggestions) and naturally expire when the date
   rolls over.
3. **Seeded shuffles, not stored playlists.** We use a deterministic PRNG
   (`Mulberry32`) seeded with the day and the user/genre. Two requests on the
   same day return the same playlist without persisting anything per user.

All endpoints are mounted on the existing Montify backend (the same process
that serves `/api/auth/*`). They expect the standard session cookie.

---

## 1. `GET /api/suggestions/daily`

Public, unauthenticated. Returns the global "Picks of the day" feed — a
collection of genre playlists that rotate every UTC day.

**Response**

```json
{
  "date": "2026-05-12",
  "playlists": [
    {
      "id": "daily:2026-05-12:hip-hop",
      "kind": "daily",
      "name": "Hip Hop • Heavy Rotation",
      "genre": "Hip Hop",
      "description": "A fresh shuffle of hip hop tracks, refreshed every day.",
      "coverPath": "Public/Hip Hop/Some Album/01 - intro.mp3",
      "trackCount": 14,
      "tracks": [ { "name": "...", "path": "...", "title": "...", "artist": "...", "album": "...", "duration": 220, "hasCover": true, "genres": ["Hip Hop"] } ]
    }
  ]
}
```

**Server math**

- Tally all genres in the in-memory music index (only those with ≥ 3 tracks).
- Take the top `SUGGEST_PLAYLIST_COUNT * 3` genres by track count.
- Shuffle them with a per-day seed and pick the top `SUGGEST_PLAYLIST_COUNT`.
- For each genre, shuffle its track list with a `(day, genre)` seed and trim
  it to a random length between `SUGGEST_TRACKS_MIN` and `SUGGEST_TRACKS_MAX`.
- Cache the whole response for the day.

**Tunables (constants at the top of the suggestion block)**

| Constant | Default | Meaning |
|----------|---------|---------|
| `SUGGEST_PLAYLIST_COUNT` | `6` | How many genre playlists per day |
| `SUGGEST_TRACKS_MIN` | `10` | Floor for tracks per playlist |
| `SUGGEST_TRACKS_MAX` | `20` | Ceiling for tracks per playlist |

---

## 2. `GET /api/suggestions/my-taste` 🔒

Authenticated. Returns a personalized "Your Taste" playlist of up to 25
tracks, refreshed once per UTC day per user.

**Algorithm**

1. Load the user's `listeningHistory`.
2. Aggregate per-genre and per-artist play weights from history (each entry's
   `playCount`).
3. For every track in the catalog the user has not heard yet, compute a
   score: `Σ (genre_weight × 2) + (artist_weight × 3)`.
4. Sort by score, take the top `TASTE_PLAYLIST_SIZE * 3`, shuffle them with a
   `(taste, day, username)` seed, and keep the first `TASTE_PLAYLIST_SIZE`.
5. Cache the result under `tasteCache[<day>:<username>]`.

The cache is also invalidated inside `POST /api/music/play` so that the next
fetch after a play rebuilds the playlist (still at most once per day).

**Onboarding state**

If the user has heard fewer than `TASTE_MIN_HISTORY` unique tracks, the
endpoint returns:

```json
{
  "date": "2026-05-12",
  "playlist": null,
  "onboarding": {
    "heard": 2,
    "required": 5,
    "message": "Listen to at least 5 different tracks so we can learn your taste."
  }
}
```

Otherwise it returns:

```json
{
  "date": "2026-05-12",
  "playlist": {
    "id": "taste:2026-05-12:amirmahdimon",
    "kind": "taste",
    "name": "Your Taste",
    "description": "A daily mix tuned to your listening history — leaning toward hip hop.",
    "coverPath": "Public/...",
    "trackCount": 25,
    "tracks": [ /* ... */ ],
    "signals": {
      "historySize": 137,
      "topGenre": "Hip Hop",
      "topArtists": ["Travis Scott", "Drake", "Eminem", "Kanye West", "J. Cole"]
    }
  }
}
```

---

## 3. `GET /api/suggestions/by-preferences` 🔒

Authenticated. Returns up to `PREFS_PLAYLIST_SIZE` (25) tracks shuffled from
the genres the user picked manually in their profile.

If the user has not picked any genres yet:

```json
{ "date": "2026-05-12", "playlist": null, "preferredGenres": [] }
```

Otherwise:

```json
{
  "date": "2026-05-12",
  "preferredGenres": ["Hip Hop", "Pop", "R&B"],
  "playlist": {
    "id": "prefs:2026-05-12:amirmahdimon",
    "kind": "preferences",
    "name": "Picked for You",
    "description": "Daily picks from your favorite genres: Hip Hop, Pop, R&B.",
    "coverPath": "Public/...",
    "trackCount": 25,
    "tracks": [ /* ... */ ]
  }
}
```

Cached under `prefsCache[<day>:<username>]`. `PUT /api/user/preferences` clears
this entry for the day so the next request rebuilds with the new genres.

---

## 4. `GET /api/suggestions/genres`

Public. Returns the genre catalog with track counts, for building a genre
picker UI:

```json
{
  "genres": [
    { "name": "Hip Hop", "count": 412 },
    { "name": "Pop", "count": 287 },
    { "name": "R&B", "count": 154 }
  ]
}
```

Only genres with ≥ 3 tracks are returned. The list is sorted by track count.

---

## 5. `GET /api/user/preferences` 🔒 / `PUT /api/user/preferences` 🔒

Read or write the current user's preferences. Only `preferences.genres` is
recognised today (a string array, capped at 12).

```http
GET /api/user/preferences
→ { "preferences": { "genres": ["Hip Hop", "Pop"] } }
```

```http
PUT /api/user/preferences
Content-Type: application/json

{ "genres": ["Hip Hop", "Pop", "R&B"] }
→ { "preferences": { "genres": ["Hip Hop", "Pop", "R&B"] } }
```

The data lives on the user document (Mongo `users` collection, or
`users/<name>/user.json` in filesystem mode) under the `preferences` field.
Saving also invalidates today's `prefsCache` entry for that user.

---

## 6. `GET /api/music/download?file=...`

Streams a music file with `Content-Disposition: attachment` so the browser
downloads it instead of playing it inline. The query is the same `path` value
that `tracks[*].path` returns from the playlist APIs. The file is resolved
relative to the `Playlists` directory and rejected with `400` if it escapes
that directory (`..` traversal).

The frontend uses a transient `<a download>` anchor for the click so that the
correct filename hint is preserved across browsers.

---

## Why this design is cheap

- The catalog is already in memory (`musicIndex`), so the heavy lifting is
  just `O(n)` scans bounded by index size.
- Every endpoint caches by `<day>` or `<day>:<user>`. After the first request,
  the response is a single map lookup.
- We never persist a daily playlist; it's regenerated deterministically from a
  seed. That keeps disk + Mongo writes near-zero even as the user base grows.
- The only persistent write is `PUT /api/user/preferences` (small JSON) and
  the existing `POST /api/music/play` activity logging — both write paths the
  app already had.

## Frontend integration (cheat sheet)

```ts
// Home view
const daily      = await fetch('/api/suggestions/daily').then(r => r.json());           // .playlists
const taste      = await fetch('/api/suggestions/my-taste').then(r => r.json());        // .playlist or .onboarding
const prefs      = await fetch('/api/suggestions/by-preferences').then(r => r.json());  // .playlist
const genres     = await fetch('/api/suggestions/genres').then(r => r.json());          // .genres

// Open a suggestion playlist in the standard playlist view by treating it as
// a synthetic playlist (id + name + tracks).
openPlaylist({ id: pl.id, name: pl.name, tracks: pl.tracks });

// Save the user's genre choices
await fetch('/api/user/preferences', {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ genres: ['Hip Hop', 'Pop'] }),
});

// Download a track directly
const a = document.createElement('a');
a.href = `/api/music/download?file=${encodeURIComponent(track.path)}`;
a.download = track.title || track.name;
a.click();
```
