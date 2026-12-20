import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { MontiboxDataStore, type UserRow } from '../lib/persistence/montiboxDataStore.ts';
import {
  applyArtistDiversityCap,
  applyListeningEventToRow,
  buildPersonalizedRecommendations,
  calculateInterestProfile,
  evaluateUserSegmentMatch,
  getRecommendationMetricsSummary,
  normalizeDurationIncrement,
  recordRecommendationEngagement,
  runBulkInterestRecalculation,
  type TrackMeta,
} from '../lib/services/listeningIntelligence.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

const CATALOG: TrackMeta[] = [
  { path: 'Shoor/a1.mp3', title: 'شور یک', artist: 'مداح الف', album: 'شب اول', genres: ['شور'], category: 'شور', playCount: 100, addedAt: 1000 },
  { path: 'Shoor/a2.mp3', title: 'شور دو', artist: 'مداح الف', album: 'شب اول', genres: ['شور'], category: 'شور', playCount: 80, addedAt: 2000 },
  { path: 'Shoor/a3.mp3', title: 'شور سه', artist: 'مداح الف', album: 'شب دوم', genres: ['شور'], category: 'شور', playCount: 90, addedAt: 3000 },
  { path: 'Shoor/b1.mp3', title: 'شور چهار', artist: 'مداح ب', album: 'شب اول', genres: ['شور'], category: 'شور', playCount: 70, addedAt: 4000 },
  { path: 'Shoor/c1.mp3', title: 'شور پنج', artist: 'مداح ج', album: 'شب سوم', genres: ['شور'], category: 'شور', playCount: 65, addedAt: 5000 },
  { path: 'Vahed/d1.mp3', title: 'واحد یک', artist: 'مداح د', album: 'مجموعه واحد', genres: ['واحد'], category: 'واحد', playCount: 120, addedAt: 6000 },
  { path: 'Roze/e1.mp3', title: 'روضه یک', artist: 'مداح ه', album: 'روضه‌ها', genres: ['روضه'], category: 'روضه', playCount: 110, addedAt: 7000 },
];

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-intel-test-'));
  const origMongo = process.env.MONGO_URI;
  delete process.env.MONGO_URI;
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  try {
    await test('Duration clamp prevents malformed spikes', () => {
      assert.equal(normalizeDurationIncrement(-10), 0);
      assert.equal(normalizeDurationIncrement(NaN), 0);
      assert.equal(normalizeDurationIncrement(120), 120);
      assert.equal(normalizeDurationIncrement(99_999), 600);
    });

    await test('Listening event ingestion deduplicates repeated eventIds & detects completion/skip', () => {
      const row: UserRow = {
        username: 'listener1',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [],
        listeningStats: { daily: {} },
      };
      const t0 = Date.now();
      const first = applyListeningEventToRow(row, {
        username: 'listener1',
        songId: 'Shoor/a1.mp3',
        eventType: 'play',
        durationSec: 200,
        trackDurationSec: 220,
        eventId: 'evt-001',
        timestamp: t0,
      });
      assert.equal(first.applied, true);
      assert.equal(first.completedDelta, 1);

      // Duplicate retry
      const dup = applyListeningEventToRow(row, {
        username: 'listener1',
        songId: 'Shoor/a1.mp3',
        eventType: 'play',
        durationSec: 200,
        eventId: 'evt-001',
        timestamp: t0 + 1000,
      });
      assert.equal(dup.applied, false);
      assert.equal(dup.deduplicated, true);

      // Early skip
      const skip = applyListeningEventToRow(row, {
        username: 'listener1',
        songId: 'Roze/e1.mp3',
        eventType: 'skip',
        durationSec: 15,
        trackDurationSec: 300,
        eventId: 'evt-002',
        timestamp: t0 + 5000,
      });
      assert.equal(skip.skipDelta, 1);

      const hist = row.listeningHistory as Array<{ songId: string; playCount: number; completedCount: number; skipCount: number }>;
      const a1 = hist.find((h) => h.songId === 'Shoor/a1.mp3');
      assert.equal(a1?.playCount, 1);
      assert.equal(a1?.completedCount, 1);
      const e1 = hist.find((h) => h.songId === 'Roze/e1.mp3');
      assert.equal(e1?.skipCount, 1);
    });

    await test('Exponential recency decay favors recent interests over old history', () => {
      const now = Date.now();
      const row: UserRow = {
        username: 'decay_user',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [
          // Very old Vahed play (90 days ago)
          { songId: 'Vahed/d1.mp3', playCount: 3, totalDuration: 600, completedCount: 2, lastPlayedAt: now - 90 * 86400_000 },
          // Recent Shoor play (today)
          { songId: 'Shoor/a1.mp3', playCount: 3, totalDuration: 600, completedCount: 2, lastPlayedAt: now - 3600_000 },
        ],
        listeningStats: { daily: {} },
      };
      const profile = calculateInterestProfile(row, CATALOG, { now });
      assert.equal(profile.calculationVersion, 2);
      assert.equal(profile.topStyles[0]?.label, 'شور');
      assert.ok(profile.confidence > 0);
      assert.ok(profile.topStyles[0].explanation.includes('شور'));
      assert.ok(profile.recentInterests.includes('شور'));
    });

    await test('Artist diversity cap prevents single artist domination & deduplicates', () => {
      const list = [
        CATALOG[0], // مداح الف
        CATALOG[1], // مداح الف
        CATALOG[2], // مداح الف
        CATALOG[0], // duplicate
        CATALOG[3], // مداح ب
        CATALOG[4], // مداح ج
      ];
      const diverse = applyArtistDiversityCap(list, 4, 2);
      assert.equal(diverse.length, 4);
      const artistACount = diverse.filter((t) => t.artist === 'مداح الف').length;
      assert.equal(artistACount, 2);
      assert.equal(new Set(diverse.map((t) => t.path)).size, 4);
    });

    await test('Personalized recommendations support history, cold-start, and explanations', () => {
      const experienced: UserRow = {
        username: 'exp',
        profile: {},
        playlists: [],
        favorites: ['Shoor/a1.mp3'],
        favoritePlaylists: [],
        listeningHistory: [
          { songId: 'Shoor/a1.mp3', playCount: 6, totalDuration: 1200, completedCount: 5, lastPlayedAt: Date.now() },
        ],
        listeningStats: { daily: {} },
      };
      const rec = buildPersonalizedRecommendations({
        row: experienced,
        username: 'exp',
        dayKey: '2026-12-20',
        musicIndex: CATALOG,
        preferredGenres: [],
        targetSize: 5,
        maxPerArtist: 2,
      });
      assert.equal(rec.mode, 'history');
      assert.equal(rec.diversityApplied, true);
      assert.ok(rec.dailyTracks.length > 0);
      assert.ok(rec.sections.recommendedCollections.length > 0);
      assert.ok(rec.explanations.length > 0);

      // Cold start user (no history, no genres)
      const coldUser: UserRow = {
        username: 'newbie',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [],
        listeningStats: { daily: {} },
      };
      const coldRec = buildPersonalizedRecommendations({
        row: coldUser,
        username: 'newbie',
        dayKey: '2026-12-20',
        musicIndex: CATALOG,
        preferredGenres: [],
        targetSize: 4,
      });
      assert.equal(coldRec.mode, 'cold_start');
      assert.equal(coldRec.dailyTracks.length, 4);
    });

    await test('Audience segmentation matches include/exclude criteria accurately', () => {
      const row: UserRow = {
        username: 'seg_user',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [
          { songId: 'Shoor/a1.mp3', playCount: 5, totalDuration: 900, completedCount: 4, lastPlayedAt: Date.now() },
        ],
        listeningStats: { daily: {} },
      };
      const hit = evaluateUserSegmentMatch(row, { includeStyles: ['شور'], minConfidence: 0.1 }, CATALOG);
      assert.equal(hit.matched, true);
      const excluded = evaluateUserSegmentMatch(row, { includeStyles: ['شور'], excludeStyles: ['شور'] }, CATALOG);
      assert.equal(excluded.matched, false);
      assert.equal(excluded.excludedBy, 'excluded_style');
    });

    await test('Bulk recalculation consistency & engagement tracking metrics', async () => {
      const row: UserRow = {
        username: 'bulk1',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [
          { songId: 'Shoor/a1.mp3', playCount: 4, totalDuration: 700, completedCount: 3, lastPlayedAt: Date.now() },
        ],
        listeningStats: { daily: {} },
      };
      await store.saveUserRow(row);
      const bulk = await runBulkInterestRecalculation(store, () => CATALOG);
      assert.equal(bulk.usersProcessed, 1);
      const reloaded = await store.getUserRow('bulk1');
      const direct = calculateInterestProfile(reloaded!, CATALOG);
      assert.equal((reloaded?.tasteProfile as { calculationVersion?: number })?.calculationVersion, 2);
      assert.equal((reloaded?.tasteProfile as { genres?: Record<string, number> })?.genres?.['شور'], direct.genres['شور']);

      await recordRecommendationEngagement(store, { username: 'bulk1', section: 'dailyNawa', action: 'impression' });
      await recordRecommendationEngagement(store, { username: 'bulk1', section: 'dailyNawa', action: 'impression' });
      await recordRecommendationEngagement(store, { username: 'bulk1', section: 'dailyNawa', action: 'play' });
      await recordRecommendationEngagement(store, { username: 'bulk1', section: 'dailyNawa', action: 'complete' });
      const summary = await getRecommendationMetricsSummary(store);
      assert.equal(summary.totals.impression, 2);
      assert.equal(summary.totals.play, 1);
      assert.equal(summary.clickThroughRatePct, 50);
      assert.equal(summary.completionRatePct, 100);
    });

    console.log(`\nALL LISTENING INTELLIGENCE TESTS PASSED (${passed}/${passed})`);
  } finally {
    if (origMongo !== undefined) process.env.MONGO_URI = origMongo;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
