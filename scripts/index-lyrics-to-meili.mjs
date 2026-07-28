/**
 * One-shot indexer: loads all tracks + lyrics + artists from MongoDB (or flat-file fallback)
 * and uploads them to Meilisearch for full-text search.
 *
 * Usage:
 *   node scripts/index-lyrics-to-meili.mjs
 *   npm run index:lyrics
 */

import 'dotenv/config';
import { Meilisearch } from 'meilisearch';
import { MongoClient } from 'mongodb';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const MEILI_HOST = process.env.MEILI_HOST || 'http://localhost:7700';
const MEILI_KEY = process.env.MEILI_MASTER_KEY;
const MONGO_URI = process.env.MONGO_URI;
const MONGO_DB = process.env.MONGO_DB_NAME || 'montibox';
const TRACKS_INDEX = 'lyrics';
const ARTISTS_INDEX = 'artists';
const BATCH_SIZE = 100;

function slugId(s) {
  return Buffer.from(s).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
}

function normalizeKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// music_index_cache stores { version, updatedAt, tracks: { [path]: { size, modified, track } } }
function extractTracksFromCache(cachePayload) {
  const tracksByPath = cachePayload?.tracks || {};
  return Object.values(tracksByPath)
    .map((e) => e?.track)
    .filter(Boolean);
}

async function loadFromMongo() {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db(MONGO_DB);
  const col = db.collection('app_documents');

  const [lyricsDoc, cacheDoc, artistIndexDoc] = await Promise.all([
    col.findOne({ _id: 'lyrics' }),
    col.findOne({ _id: 'music_index_cache' }),
    col.findOne({ _id: 'artist_index' }),
  ]);

  // Load registered users for artist profile data
  const artistIndex = artistIndexDoc?.payload || artistIndexDoc || {};
  const byName = artistIndex?.byName || {};
  const registeredUsernames = [...new Set(Object.values(byName))];

  const userRows = await Promise.all(
    registeredUsernames.map((u) =>
      db.collection('users').findOne({ username: u }).then((r) => [u, r]).catch(() => [u, null]),
    ),
  );
  const userMap = new Map(userRows);

  await client.close();

  const entries = lyricsDoc?.payload?.entries || lyricsDoc?.entries || {};
  const tracks = extractTracksFromCache(cacheDoc?.payload);
  return { entries, tracks, byName, userMap };
}

function loadFromFiles() {
  const usersDir = path.join(root, 'users');

  let entries = {};
  let tracks = [];
  let byName = {};
  const userMap = new Map();

  // Lyrics
  const lyricsPath = path.join(usersDir, 'lyrics.json');
  if (fs.existsSync(lyricsPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(lyricsPath, 'utf8'));
      entries = raw?.entries || raw || {};
    } catch { /* ignore */ }
  }

  // Music index cache
  const cachePath = path.join(usersDir, 'music_index_cache.json');
  if (fs.existsSync(cachePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      tracks = extractTracksFromCache(raw);
    } catch { /* ignore */ }
  }

  // Artist index
  const artistIndexPath = path.join(usersDir, 'artist_index.json');
  if (fs.existsSync(artistIndexPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(artistIndexPath, 'utf8'));
      byName = raw?.byName || {};
    } catch { /* ignore */ }
  }

  // Load user profile files for registered artists
  const registeredUsernames = [...new Set(Object.values(byName))];
  for (const u of registeredUsernames) {
    const userPath = path.join(usersDir, u, 'profile.json');
    if (fs.existsSync(userPath)) {
      try {
        const row = JSON.parse(fs.readFileSync(userPath, 'utf8'));
        userMap.set(u, row);
      } catch { /* ignore */ }
    }
  }

  return { entries, tracks, byName, userMap };
}

async function indexTracks(meili, tracks, entries) {
  const trackMap = new Map(tracks.map((t) => [String(t.path || ''), t]));

  // Build docs for ALL tracks (empty lyrics string if none)
  const docs = tracks.map((track) => {
    const p = String(track.path || '');
    const entry = entries[p];
    const text = entry?.text || entry?.lyrics || '';
    return {
      id: slugId(p),
      path: p,
      title: String(track.title || track.name || ''),
      artist: String(track.artist || ''),
      lyrics: text,
      coverUrl: String(track.coverUrl || ''),
      createdDate: Number(track.createdDate || track.created_date || 0),
    };
  }).filter((d) => d.path);

  if (!docs.length) {
    console.log('[meili] No tracks found — nothing to index.');
    return 0;
  }

  console.log(`[meili] Indexing ${docs.length} tracks (${docs.filter(d => d.lyrics).length} with lyrics)…`);
  const index = meili.index(TRACKS_INDEX);

  await index.updateSettings({
    searchableAttributes: ['title', 'artist', 'lyrics'],
    displayedAttributes: ['path', 'title', 'artist', 'lyrics', 'coverUrl', 'createdDate'],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
  });

  let indexed = 0;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = docs.slice(i, i + BATCH_SIZE);
    await index.addDocuments(batch);
    indexed += batch.length;
    console.log(`[meili] Tracks ${indexed}/${docs.length}`);
  }

  return docs.length;
}

async function indexArtists(meili, tracks, byName, userMap) {
  // Build catalog artist map: normalizedName → { displayName, count }
  const catalogMap = new Map();
  for (const track of tracks) {
    const raw = String(track.artist || '').trim();
    if (!raw) continue;
    for (const name of raw.split(/[،,\/|]/).map((s) => s.trim()).filter(Boolean)) {
      const key = normalizeKey(name);
      if (!key) continue;
      if (!catalogMap.has(key)) catalogMap.set(key, { displayName: name, count: 0 });
      catalogMap.get(key).count++;
    }
  }

  // Build artist docs: registered users first, then catalog-only
  const seen = new Set();
  const docs = [];

  // Registered artists from artistIndex
  for (const [, username] of Object.entries(byName)) {
    if (seen.has(username)) continue;
    seen.add(username);
    const row = userMap.get(username);
    const profile = row?.profile || {};
    const ap = profile?.artistProfile || {};
    const stageName = String(ap.stageName || profile.displayName || username).trim() || username;
    const displayName = String(profile.displayName || stageName);
    const verified = Boolean(profile.artistVerification || profile.isArtist);
    const profilePic = profile.profilePic || null;
    const stageKey = normalizeKey(stageName);
    const trackCount = catalogMap.get(stageKey)?.count
      ?? catalogMap.get(normalizeKey(displayName))?.count
      ?? 0;

    docs.push({
      id: slugId(username),
      username,
      displayName: stageName,
      trackCount,
      verified,
      profilePic,
    });

    // Mark catalog entries as covered
    seen.add(stageKey);
    seen.add(normalizeKey(displayName));
  }

  // Catalog-only artists
  for (const [key, { displayName, count }] of catalogMap) {
    if (seen.has(key)) continue;
    seen.add(key);
    docs.push({
      id: slugId(displayName),
      username: '',
      displayName,
      trackCount: count,
      verified: false,
      profilePic: null,
    });
  }

  if (!docs.length) {
    console.log('[meili] No artists found.');
    return 0;
  }

  console.log(`[meili] Indexing ${docs.length} artists…`);
  const index = meili.index(ARTISTS_INDEX);

  await index.updateSettings({
    searchableAttributes: ['displayName', 'username'],
    displayedAttributes: ['username', 'displayName', 'trackCount', 'verified', 'profilePic'],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
    sortableAttributes: ['trackCount'],
  });

  let indexed = 0;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = docs.slice(i, i + BATCH_SIZE);
    await index.addDocuments(batch);
    indexed += batch.length;
    console.log(`[meili] Artists ${indexed}/${docs.length}`);
  }

  return docs.length;
}

async function main() {
  const meili = new Meilisearch({ host: MEILI_HOST, apiKey: MEILI_KEY });

  console.log(`[meili] Connecting to ${MEILI_HOST}…`);
  await meili.health().catch((e) => {
    console.error('[meili] Cannot reach Meilisearch:', e.message);
    process.exit(1);
  });

  console.log('[meili] Loading data…');
  let entries, tracks, byName, userMap;
  if (MONGO_URI) {
    ({ entries, tracks, byName, userMap } = await loadFromMongo());
    console.log('[meili] Loaded from MongoDB');
  } else {
    ({ entries, tracks, byName, userMap } = loadFromFiles());
    console.log('[meili] Loaded from flat files');
  }

  const totalTracks = await indexTracks(meili, tracks, entries);
  const totalArtists = await indexArtists(meili, tracks, byName, userMap);

  console.log(`\n[meili] Done — ${totalTracks} tracks, ${totalArtists} artists indexed.`);
}

main().catch((err) => {
  console.error('[meili] Fatal error:', err);
  process.exit(1);
});
