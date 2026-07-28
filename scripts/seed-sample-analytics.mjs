#!/usr/bin/env node
/**
 * Seeds local filesystem store (users/) with sample campaign analytics,
 * presence, activity, tracks, namayeh, and a few demo users.
 *
 * Usage: node scripts/seed-sample-analytics.mjs
 * Then restart: PORT=3010 npm run dev
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const usersDir = path.join(root, 'users');
const storageDir = path.join(root, 'storage');

function writeJson(id, payload) {
  const p = path.join(usersDir, `${id}.json`);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(payload, null, 2));
  console.log('wrote', path.relative(root, p));
}

function emptyDevice() {
  return { web: 0, ios: 0, android: 0, unknown: 0 };
}

function tehranDayKey(d = new Date()) {
  const local = new Date(d.getTime() + (3 * 60 + 30) * 60 * 1000);
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`;
}

function dayOffset(daysAgo) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return tehranDayKey(d);
}

const SAMPLE_USERS = [
  { username: 'sara_web', displayName: 'سارا', device: 'web', role: 'user' },
  { username: 'reza_ios', displayName: 'رضا', device: 'ios', role: 'user' },
  { username: 'mina_android', displayName: 'مینا', device: 'android', role: 'user' },
  { username: 'ali_listener', displayName: 'علی', device: 'web', role: 'user' },
  { username: 'narges_fan', displayName: 'نرگس', device: 'android', role: 'user' },
  { username: 'madyah_artist', displayName: 'مداح نمونه', device: 'web', role: 'artist' },
];

const SAMPLE_TRACKS = [
  {
    rel: 'Sample/ya-hossein.mp3',
    title: 'یا حسین',
    artist: 'مداح نمونه',
    plays: { web: 420, ios: 310, android: 580, unknown: 12 },
  },
  {
    rel: 'Sample/ashura-night.mp3',
    title: 'شب عاشورا',
    artist: 'مداح نمونه',
    plays: { web: 210, ios: 180, android: 340, unknown: 5 },
  },
  {
    rel: 'Sample/monajat.mp3',
    title: 'مناجات سحر',
    artist: 'مداح نمونه',
    plays: { web: 95, ios: 140, android: 220, unknown: 2 },
  },
  {
    rel: 'Sample/shab-gham.mp3',
    title: 'شب غم',
    artist: 'مداح نمونه',
    plays: { web: 60, ios: 90, android: 150, unknown: 1 },
  },
  {
    rel: 'Sample/zolfaghar.mp3',
    title: 'ذوالفقار',
    artist: 'مداح نمونه',
    plays: { web: 40, ios: 55, android: 110, unknown: 0 },
  },
];

const NAMAYEH = [
  { id: 'ny_sample_1', title: 'کلیپ یا حسین', views: 820, likes: 140, saves: 55 },
  { id: 'ny_sample_2', title: 'مناجات نمایه', views: 510, likes: 88, saves: 30 },
  { id: 'ny_sample_3', title: 'شب عاشورا — کوتاه', views: 390, likes: 62, saves: 18 },
];

// --- sample audio placeholders ---
const sampleDir = path.join(storageDir, 'Sample');
fs.mkdirSync(sampleDir, { recursive: true });
const tinyMp3 = Buffer.from([
  0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
const musicCacheTracks = {};
for (const t of SAMPLE_TRACKS) {
  const full = path.join(storageDir, t.rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, tinyMp3);
  const st = fs.statSync(full);
  musicCacheTracks[t.rel] = {
    size: st.size,
    modified: st.mtime.getTime(),
    track: {
      name: path.basename(t.rel),
      path: t.rel,
      size: st.size,
      modified: st.mtime.getTime(),
      artist: t.artist,
      artists: [t.artist],
      album: 'نمونه کمپین',
      title: t.title,
      duration: 240 + Math.floor(Math.random() * 120),
      hasCover: false,
      trackNo: null,
      discNo: null,
      year: 2026,
      genres: ['نوحه'],
      category: 'Sample',
    },
  };
}
writeJson('music_index_cache', {
  version: 1,
  updatedAt: Date.now(),
  tracks: musicCacheTracks,
});
// also write via store path used by saveMusicIndexCache (same file)
fs.writeFileSync(
  path.join(usersDir, 'music_index_cache.json'),
  JSON.stringify({ version: 1, updatedAt: Date.now(), tracks: musicCacheTracks }, null, 2),
);

// --- demo users ---
const now = Date.now();
for (let i = 0; i < SAMPLE_USERS.length; i++) {
  const u = SAMPLE_USERS[i];
  const dir = path.join(usersDir, u.username);
  fs.mkdirSync(dir, { recursive: true });
  const createdAt = now - (i + 2) * 86400_000 - Math.floor(Math.random() * 3600_000);
  const profile = {
    username: u.username,
    displayName: u.displayName,
    createdAt,
    role: u.role,
    isArtist: u.role === 'artist',
    publicProfileEnabled: true,
  };
  if (u.role === 'artist') {
    profile.artistProfile = {
      stageName: u.displayName,
      headline: 'مداح نمونه برای دمو آنالیز',
      bio: 'حساب سمپل — فقط برای نمایش آمار',
    };
    profile.artistVerification = {
      verifiedAt: createdAt + 1000,
      verifiedBy: 'admin',
    };
  }
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(profile, null, 2));
  fs.writeFileSync(path.join(dir, 'favorites.json'), JSON.stringify([SAMPLE_TRACKS[0].rel, SAMPLE_TRACKS[1].rel], null, 2));
  fs.writeFileSync(path.join(dir, 'playlists.json'), JSON.stringify([], null, 2));
  const playMul = [3, 2.5, 4, 1.2, 2, 0.6][i] || 1;
  const history = SAMPLE_TRACKS.slice(0, 3).map((t, idx) => ({
    songId: t.rel,
    songName: t.title,
    artist: t.artist,
    playCount: Math.round((8 + idx * 5) * playMul),
    totalDuration: Math.round((15 + idx * 8) * 60 * playMul),
  }));
  fs.writeFileSync(path.join(dir, 'listening_history.json'), JSON.stringify(history, null, 2));
  const daily = {};
  const totalDur = history.reduce((s, h) => s + h.totalDuration, 0);
  for (let ago = 0; ago < 14; ago++) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - ago);
    const key = tehranDayKey(d);
    daily[key] = Math.round((totalDur / 14) * (0.6 + (ago % 5) * 0.15));
  }
  fs.writeFileSync(path.join(dir, 'listening_stats.json'), JSON.stringify({ daily }, null, 2));
  console.log('user', u.username);
}

// --- track play stats ---
const trackStats = { version: 1, updatedAt: now, tracks: {} };
for (const t of SAMPLE_TRACKS) {
  const playCount = t.plays.web + t.plays.ios + t.plays.android + t.plays.unknown;
  trackStats.tracks[t.rel] = {
    playCount,
    updatedAt: now,
    userLastCountedAt: Object.fromEntries(SAMPLE_USERS.map((u) => [u.username, now - 86_400_000])),
    playsByDevice: { ...t.plays },
  };
}
writeJson('track_play_stats', trackStats);

// --- campaign daily series (30 days) ---
const days = {};
const userNames = SAMPLE_USERS.map((u) => u.username);
for (let ago = 29; ago >= 0; ago--) {
  const date = dayOffset(ago);
  const wave = 0.55 + 0.45 * Math.sin((29 - ago) / 4.5);
  const weekendBoost = [5, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay()) ? 1.25 : 1;
  const base = Math.round(90 * wave * weekendBoost);
  const web = Math.round(base * 0.28);
  const ios = Math.round(base * 0.32);
  const android = Math.round(base * 0.38);
  const unknown = Math.max(0, base - web - ios - android);
  const likes = Math.round(base * 0.12);
  const regs = ago % 5 === 0 ? 1 + (ago % 3) : ago % 7 === 0 ? 1 : 0;
  const dauKeys = userNames.filter((_, i) => (ago + i) % 3 !== 0).slice(0, 4 + (ago % 3));
  const playUserKeys = dauKeys.slice(0, Math.max(2, dauKeys.length - 1));
  days[date] = {
    registrations: regs,
    logins: Math.round(base * 0.35),
    dau: dauKeys.length,
    dauKeys,
    plays: web + ios + android + unknown,
    playUsers: playUserKeys.length,
    playUserKeys,
    listenSeconds: Math.round(base * 95),
    likesAdded: likes,
    playlistsCreated: ago % 9 === 0 ? 1 : 0,
    namayehViews: Math.round(base * 0.45),
    namayehLikes: Math.round(likes * 0.6),
    namayehSaves: Math.round(likes * 0.25),
    follows: ago % 6 === 0 ? 1 : 0,
    pageViews: Math.round(base * 1.4),
    playsByDevice: { web, ios, android, unknown },
    likesByDevice: {
      web: Math.round(likes * 0.3),
      ios: Math.round(likes * 0.3),
      android: Math.round(likes * 0.35),
      unknown: Math.max(0, likes - Math.round(likes * 0.95)),
    },
    loginsByDevice: {
      web: Math.round(base * 0.1),
      ios: Math.round(base * 0.12),
      android: Math.round(base * 0.13),
      unknown: 0,
    },
    dauByDevice: {
      web: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'web').length,
      ios: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'ios').length,
      android: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'android').length,
      unknown: 0,
    },
    dauKeysByDevice: {
      web: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'web'),
      ios: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'ios'),
      android: dauKeys.filter((u) => SAMPLE_USERS.find((x) => x.username === u)?.device === 'android'),
      unknown: [],
    },
  };
}
writeJson('campaign_analytics_v1', { version: 1, days, updatedAt: now });

// --- live presence ---
const presenceUsers = {};
const playingTracks = SAMPLE_TRACKS.slice(0, 4);
SAMPLE_USERS.forEach((u, i) => {
  const tr = playingTracks[i % playingTracks.length];
  presenceUsers[u.username] = {
    lastSeenAt: now - i * 25_000,
    device: u.device,
    isPlaying: i < 4,
    trackPath: tr.rel,
    trackTitle: tr.title,
    trackArtist: tr.artist,
    progress: 0.15 + i * 0.12,
  };
});
writeJson('user_presence_v1', { version: 2, users: presenceUsers, updatedAt: now });

// --- activity log (last 24h) ---
const events = [];
for (let i = 0; i < 80; i++) {
  const u = SAMPLE_USERS[i % SAMPLE_USERS.length];
  const tr = SAMPLE_TRACKS[i % SAMPLE_TRACKS.length];
  const kinds = ['play', 'like', 'heartbeat', 'login', 'namayeh'];
  const kind = kinds[i % kinds.length];
  events.push({
    at: now - i * 12 * 60_000,
    username: u.username,
    device: u.device,
    kind,
    trackPath: tr.rel,
    trackTitle: tr.title,
    isPlaying: kind === 'heartbeat' || kind === 'play',
  });
}
writeJson('analytics_activity_v1', { version: 1, events });

// --- namayeh catalog + engagement ---
writeJson('namayeh_catalog', {
  version: 1,
  updatedAt: now,
  items: NAMAYEH.map((n, i) => ({
    id: n.id,
    artistUsername: 'madyah_artist',
    artistDisplayName: 'مداح نمونه',
    title: n.title,
    description: 'نمونه نمایه برای دمو آنالیز',
    videoRelPath: `Namayeh/sample_${i + 1}.mp4`,
    linkedTrackPath: SAMPLE_TRACKS[i % SAMPLE_TRACKS.length].rel,
    linkedTrackTitle: SAMPLE_TRACKS[i % SAMPLE_TRACKS.length].title,
    linkedTrackArtist: 'مداح نمونه',
    durationSec: 45 + i * 10,
    aspectMode: 'story',
    createdAt: now - (i + 1) * 86400_000,
  })),
});
writeJson('namayeh_views', {
  version: 1,
  updatedAt: now,
  counts: Object.fromEntries(NAMAYEH.map((n) => [n.id, n.views])),
});
writeJson('namayeh_likes', {
  version: 1,
  updatedAt: now,
  counts: Object.fromEntries(NAMAYEH.map((n) => [n.id, n.likes])),
  userVotes: Object.fromEntries(
    NAMAYEH.flatMap((n) =>
      SAMPLE_USERS.slice(0, 3).map((u) => [`${u.username}:${n.id}`, true]),
    ),
  ),
});
writeJson('namayeh_saves', {
  version: 1,
  updatedAt: now,
  userVotes: Object.fromEntries(
    NAMAYEH.flatMap((n) =>
      SAMPLE_USERS.slice(0, Math.min(n.saves, SAMPLE_USERS.length)).map((u) => [`${u.username}:${n.id}`, true]),
    ),
  ),
});

writeJson('artist_follows', {
  version: 1,
  updatedAt: now,
  byArtist: {
    madyah_artist: SAMPLE_USERS.filter((u) => u.role !== 'artist').map((u) => u.username),
  },
});

writeJson('artist_index', {
  version: 1,
  updatedAt: now,
  artists: ['madyah_artist'],
});

writeJson('shell_visit_log_v1', {
  version: 1,
  entries: Array.from({ length: 25 }, (_, i) => ({
    at: now - i * 45 * 60_000,
    ip: `203.0.113.${10 + (i % 40)}`,
    path: i % 3 === 0 ? '/' : i % 3 === 1 ? '/explore' : '/player',
    ua: i % 2 === 0 ? 'Mozilla/5.0 (iPhone)' : 'Mozilla/5.0 (Windows NT 10.0)',
    device: i % 3 === 0 ? 'ios' : i % 3 === 1 ? 'web' : 'android',
  })),
});

writeJson('music_metadata_overrides', {
  version: 1,
  updatedAt: now,
  byPath: Object.fromEntries(
    SAMPLE_TRACKS.map((t) => [
      t.rel,
      {
        title: t.title,
        artist: t.artist,
        artists: [t.artist],
        album: 'نمونه کمپین',
        category: 'Sample',
        genres: ['نوحه'],
      },
    ]),
  ),
});

console.log('\nSample analytics seeded.');
console.log('Restart the server to load the music index cache, then open /admin → آنالیز');
