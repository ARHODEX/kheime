import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildCampaignOverview,
  buildCampaignSeries,
  getActiveNow,
  getActivityUsers,
  listSignupsInRange,
  parseActivityWindow,
  parseDeviceFilter,
  parseRangeQuery,
  touchCampaignUser,
  type MusicIndexTrack,
} from '../services/campaignAnalytics';
import { detectClientDevice } from '../services/analyticsDevice';
import { summarizePlatformAnalytics } from '../services/platformAnalytics';
import { getAdminDeepListeningReport } from '../services/deepListeningAnalytics';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  authenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => MusicIndexTrack[];
};

export function registerAdminAnalyticsRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate, authenticate, getMusicIndex } = deps;

  /** Client heartbeat — presence + currently playing. */
  app.post('/api/analytics/heartbeat', authenticate, async (req, res) => {
    try {
      const username = String(req.session?.user?.username || '').trim();
      if (!username) return res.status(401).json({ error: 'unauthorized' });
      const body = (req.body || {}) as Record<string, unknown>;
      const device = detectClientDevice(req, body.device);
      await touchCampaignUser(store, username, {
        device,
        isPlaying: body.isPlaying === true,
        trackPath: body.trackPath != null ? String(body.trackPath) : undefined,
        trackTitle: body.trackTitle != null ? String(body.trackTitle) : undefined,
        trackArtist: body.trackArtist != null ? String(body.trackArtist) : undefined,
        progress: body.progress != null ? Number(body.progress) : undefined,
        kind: 'heartbeat',
      });
      res.json({ ok: true, device });
    } catch (e) {
      console.error('[analytics/heartbeat]', e);
      res.status(500).json({ error: 'heartbeat_failed' });
    }
  });

  app.get('/api/admin/analytics/overview', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const range = parseRangeQuery(req.query as Record<string, unknown>);
      const device = parseDeviceFilter(req.query.device);
      const activityWindowMs = parseActivityWindow(req.query.window || req.query.activityWindow || '24h');
      const bypassCache = req.query.refresh === '1' || req.query.bust === '1';
      const data = await buildCampaignOverview(store, {
        from: range.from,
        to: range.to,
        getMusicIndex,
        device,
        activityWindowMs,
        bypassCache,
      });
      res.json({ ...data, preset: range.preset });
    } catch (e) {
      console.error('[admin/analytics/overview]', e);
      res.status(500).json({ error: 'analytics_overview_failed' });
    }
  });

  app.get('/api/admin/analytics/series', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const range = parseRangeQuery(req.query as Record<string, unknown>);
      const device = parseDeviceFilter(req.query.device);
      const rawG = String(req.query.granularity || 'day').toLowerCase();
      const granularity = (['day', 'week', 'month'].includes(rawG) ? rawG : 'day') as
        | 'day'
        | 'week'
        | 'month';
      const data = await buildCampaignSeries(store, range.from, range.to, granularity, device);
      res.json({ range, ...data });
    } catch (e) {
      console.error('[admin/analytics/series]', e);
      res.status(500).json({ error: 'analytics_series_failed' });
    }
  });

  app.get('/api/admin/analytics/active-now', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const device = parseDeviceFilter(req.query.device);
      const data = await getActiveNow(store, { device });
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/active-now]', e);
      res.status(500).json({ error: 'active_now_failed' });
    }
  });

  app.get('/api/admin/analytics/leaderboard', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const { buildUserListeningLeaderboard } = await import('../services/userListeningLeaderboard');
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));
      const range = parseRangeQuery(req.query as Record<string, unknown>);
      const scope = String(req.query.scope || 'lifetime').toLowerCase();
      const data =
        scope === 'range'
          ? await buildUserListeningLeaderboard(store, {
              limit,
              from: range.from,
              to: range.to,
            })
          : await buildUserListeningLeaderboard(store, { limit });
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/leaderboard]', e);
      res.status(500).json({ error: 'analytics_leaderboard_failed' });
    }
  });

  app.get('/api/admin/analytics/signups', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const range = parseRangeQuery(req.query as Record<string, unknown>);
      const data = await listSignupsInRange(store, range.from, range.to);
      res.json({ range: { from: range.from, to: range.to, preset: range.preset }, ...data });
    } catch (e) {
      console.error('[admin/analytics/signups]', e);
      res.status(500).json({ error: 'analytics_signups_failed' });
    }
  });

  app.get('/api/admin/analytics/activity', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const device = parseDeviceFilter(req.query.device);
      const sinceMs = parseActivityWindow(req.query.window || '24h');
      const data = await getActivityUsers(store, {
        sinceMs,
        device,
        limit: Math.min(1000, Number(req.query.limit) || 500),
      });
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/activity]', e);
      res.status(500).json({ error: 'activity_failed' });
    }
  });

  /** Legacy shape — keeps old AdminPanel / mobile clients working. */
  app.get('/api/admin/analytics', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const days = Math.min(120, Math.max(1, Number(req.query.days) || 14));
      const summary = await summarizePlatformAnalytics(store, days);
      const range = parseRangeQuery({ days });
      const overview = await buildCampaignOverview(store, {
        from: range.from,
        to: range.to,
        getMusicIndex,
        device: parseDeviceFilter(req.query.device),
      });
      res.json({
        ...summary,
        campaign: {
          period: overview.period,
          live: overview.live,
          users: overview.users,
          catalog: overview.catalog,
          device: overview.device,
        },
        note: 'از /api/admin/analytics/overview برای داشبورد کامل استفاده کنید.',
      });
    } catch (e) {
      console.error('[admin/analytics]', e);
      res.status(500).json({ error: 'analytics_failed' });
    }
  });

  app.get('/api/admin/analytics/deep-listening', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
      const report = await getAdminDeepListeningReport(
        store,
        getMusicIndex() as Array<Record<string, unknown>>,
        days,
      );
      res.json(report);
    } catch (e) {
      console.error('[admin/analytics/deep-listening]', e);
      res.status(500).json({ error: 'deep_listening_failed' });
    }
  });
}
