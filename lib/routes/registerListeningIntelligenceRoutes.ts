import type express from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore.ts';
import {
  calculateInterestProfile,
  getOrComputeProfile,
  getRecalcStatus,
  getRecommendationMetricsSummary,
  previewAudienceSegment,
  recordRecommendationEngagement,
  runBulkInterestRecalculation,
  type AudienceSegmentCriteria,
  type TrackMeta,
} from '../services/listeningIntelligence.ts';
import { readAllDevices } from '../services/notificationPlatform.ts';
import type { PushPlatform } from '../services/pushProviders.ts';
import { AnalyticsResponseCache, loadAllUserRowsCached } from '../services/analyticsCache.ts';

type Deps = {
  store: MontiboxDataStore;
  authenticate: express.RequestHandler;
  adminAuthenticate: express.RequestHandler;
  getMusicIndex: () => TrackMeta[];
  logActivity: (req: express.Request, action: string, details: unknown) => Promise<void>;
};

export function registerListeningIntelligenceRoutes(app: express.Express, deps: Deps): void {
  const { store, authenticate, adminAuthenticate, getMusicIndex, logActivity } = deps;

  // User-facing recommendation engagement tracking (rate-limited & strictly bounded)
  const engagementBuckets = new Map<string, { count: number; resetAt: number }>();
  app.post('/api/suggestions/engagement', authenticate, async (req, res) => {
    const username = (req.session as { user?: { username?: string } } | undefined)?.user?.username;
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    const now = Date.now();
    const bucket = engagementBuckets.get(username);
    if (!bucket || bucket.resetAt <= now) {
      engagementBuckets.set(username, { count: 1, resetAt: now + 60_000 });
    } else if (bucket.count >= 30) {
      return res.status(429).json({ error: 'Too many engagement events' });
    } else {
      bucket.count += 1;
    }
    const body = (req.body || {}) as {
      recommendationId?: string;
      section?: string;
      songId?: string;
      action?: 'impression' | 'play' | 'complete' | 'skip' | 'dismiss';
    };
    const allowed = new Set(['impression', 'play', 'complete', 'skip', 'dismiss']);
    if (!body.action || !allowed.has(body.action)) {
      return res.status(400).json({ error: 'Invalid action' });
    }
    await recordRecommendationEngagement(store, {
      username,
      recommendationId: typeof body.recommendationId === 'string' ? body.recommendationId.slice(0, 120) : undefined,
      section: typeof body.section === 'string' ? body.section.slice(0, 40) : undefined,
      songId: typeof body.songId === 'string' ? body.songId.slice(0, 240) : undefined,
      action: body.action,
      timestamp: now,
    });
    res.json({ ok: true });
  });

  const intelligenceOverviewCache = new AnalyticsResponseCache<Record<string, unknown>>(4);

  // Admin: global listening intelligence overview
  app.get('/api/admin/analytics/intelligence/overview', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const bypass = req.query.refresh === '1' || req.query.bust === '1';
    const payload = await intelligenceOverviewCache.getOrCompute(
      'overview',
      20_000,
      async () => {
        const userEntries = await loadAllUserRowsCached(store, { bypass });
        const index = getMusicIndex();

        const styleTotals = new Map<string, { label: string; score: number; users: number; playCount: number; totalSeconds: number }>();
        const artistTotals = new Map<string, { label: string; score: number; users: number; playCount: number; totalSeconds: number }>();
        const collectionTotals = new Map<string, { label: string; score: number; users: number }>();
        const nawaPlays = new Map<string, { songId: string; playCount: number; totalSeconds: number; completed: number; skips: number }>();
        const userSummaries: Array<{
          username: string;
          confidence: number;
          historyCount: number;
          totalListenSeconds: number;
          topStyle: string | null;
          topArtist: string | null;
          emergingInterests: string[];
        }> = [];

        let profiledUsers = 0;
        let totalConfidence = 0;
        let totalListenSeconds = 0;
        let totalCompleted = 0;
        let totalSkips = 0;

        for (const { username, row } of userEntries) {
          if (!row) continue;
          const profile = getOrComputeProfile(row, index);
          if (profile.historyCount > 0 || profile.evidenceCount > 0) {
            profiledUsers += 1;
            totalConfidence += profile.confidence;
          }
          totalListenSeconds += profile.totalListenSeconds;
          totalCompleted += profile.totalCompleted;
          totalSkips += profile.totalSkips;

          for (const s of profile.topStyles.slice(0, 6)) {
            const cur = styleTotals.get(s.key) || { label: s.label, score: 0, users: 0, playCount: 0, totalSeconds: 0 };
            cur.score += s.score;
            cur.users += 1;
            cur.playCount += s.playCount;
            cur.totalSeconds += s.totalSeconds;
            styleTotals.set(s.key, cur);
          }
          for (const a of profile.topArtists.slice(0, 6)) {
            const cur = artistTotals.get(a.key) || { label: a.label, score: 0, users: 0, playCount: 0, totalSeconds: 0 };
            cur.score += a.score;
            cur.users += 1;
            cur.playCount += a.playCount;
            cur.totalSeconds += a.totalSeconds;
            artistTotals.set(a.key, cur);
          }
          for (const c of profile.preferredCollections.slice(0, 4)) {
            const cur = collectionTotals.get(c.key) || { label: c.label, score: 0, users: 0 };
            cur.score += c.score;
            cur.users += 1;
            collectionTotals.set(c.key, cur);
          }

          if (Array.isArray(row.listeningHistory)) {
            for (const entry of row.listeningHistory as Array<{ songId?: string; playCount?: number; totalDuration?: number; completedCount?: number; skipCount?: number }>) {
              if (!entry?.songId) continue;
              const cur = nawaPlays.get(entry.songId) || { songId: entry.songId, playCount: 0, totalSeconds: 0, completed: 0, skips: 0 };
              cur.playCount += Number(entry.playCount || 0);
              cur.totalSeconds += Number(entry.totalDuration || 0);
              cur.completed += Number(entry.completedCount || 0);
              cur.skips += Number(entry.skipCount || 0);
              nawaPlays.set(entry.songId, cur);
            }
          }

          if (profile.historyCount > 0) {
            userSummaries.push({
              username,
              confidence: profile.confidence,
              historyCount: profile.historyCount,
              totalListenSeconds: profile.totalListenSeconds,
              topStyle: profile.topStyles[0]?.label || null,
              topArtist: profile.topArtists[0]?.label || null,
              emergingInterests: profile.emergingInterests.slice(0, 3),
            });
          }
        }

        const indexByPath = new Map(index.map((t) => [t.path, t]));
        const topNawa = [...nawaPlays.values()]
          .sort((a, b) => b.totalSeconds - a.totalSeconds || b.playCount - a.playCount)
          .slice(0, 15)
          .map((n) => {
            const meta = indexByPath.get(n.songId);
            return {
              ...n,
              totalSeconds: Math.round(n.totalSeconds),
              title: meta?.title || n.songId.split('/').pop() || n.songId,
              artist: meta?.artist || 'نامشخص',
              completionRatePct: n.playCount > 0 ? Math.round((n.completed / n.playCount) * 1000) / 10 : 0,
            };
          });

        const recommendationMetrics = await getRecommendationMetricsSummary(store);

        return {
          ok: true,
          summary: {
            totalUsers: userEntries.length,
            profiledUsers,
            avgConfidence: profiledUsers > 0 ? Math.round((totalConfidence / profiledUsers) * 100) / 100 : 0,
            totalListenHours: Math.round((totalListenSeconds / 3600) * 10) / 10,
            totalCompleted,
            totalSkips,
          },
          topStyles: [...styleTotals.values()].sort((a, b) => b.score - a.score).slice(0, 12).map((x) => ({ ...x, score: Math.round(x.score * 10) / 10, totalSeconds: Math.round(x.totalSeconds) })),
          topArtists: [...artistTotals.values()].sort((a, b) => b.score - a.score).slice(0, 12).map((x) => ({ ...x, score: Math.round(x.score * 10) / 10, totalSeconds: Math.round(x.totalSeconds) })),
          topCollections: [...collectionTotals.values()].sort((a, b) => b.score - a.score).slice(0, 10).map((x) => ({ ...x, score: Math.round(x.score * 10) / 10 })),
          topNawa,
          topUsers: userSummaries.sort((a, b) => b.totalListenSeconds - a.totalListenSeconds).slice(0, 20),
          recommendations: recommendationMetrics,
          recalculation: getRecalcStatus(),
        };
      },
      { bypass },
    );

    res.json(payload);
  });

  // Admin: individual explainable user interest profile
  app.get('/api/admin/analytics/intelligence/users/:username', adminAuthenticate, async (req, res) => {
    const targetUsername = String(req.params.username || '').trim();
    if (!targetUsername) return res.status(400).json({ error: 'Username required' });
    const row = await store.getUserRow(targetUsername);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const profile = calculateInterestProfile(row, getMusicIndex());
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      ok: true,
      username: targetUsername,
      profile,
      privacyNote: 'پروفایل صرفاً بر اساس رفتار شنیداری در خیمه محاسبه می‌شود و هیچ ویژگی حساس شخصی استنباط نمی‌شود.',
    });
  });

  // Admin: audience segment preview / estimation
  app.post('/api/admin/analytics/intelligence/segments/preview', adminAuthenticate, async (req, res) => {
    const criteria = (req.body?.criteria || req.body || {}) as AudienceSegmentCriteria;
    const devices = await readAllDevices(store);
    const platformMap = new Map<string, Set<PushPlatform>>();
    for (const d of devices) {
      if (!d.active) continue;
      const set = platformMap.get(d.username) || new Set<PushPlatform>();
      set.add(d.platform);
      platformMap.set(d.username, set);
    }
    const preview = await previewAudienceSegment(store, criteria, getMusicIndex(), {
      sampleLimit: Math.min(30, Number(req.body?.sampleLimit) || 15),
      devicePlatformsByUser: platformMap,
    });
    res.json({ ok: true, ...preview });
  });

  // Admin: trigger background interest profile recalculation (single user or full batch)
  app.post('/api/admin/analytics/intelligence/recalculate', adminAuthenticate, async (req, res) => {
    const username = typeof req.body?.username === 'string' && req.body.username.trim()
      ? req.body.username.trim()
      : undefined;
    const result = await runBulkInterestRecalculation(store, getMusicIndex, username);
    void logActivity(req, 'intelligence_recalculate', { username: username || 'ALL', ...result });
    res.json({ ok: true, ...result });
  });
}
