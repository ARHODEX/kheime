import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildCampaignOverview,
  buildCampaignSeries,
  getActiveNow,
  parseRangeQuery,
  touchCampaignUser,
  type MusicIndexTrack,
} from '../services/campaignAnalytics';
import { summarizePlatformAnalytics } from '../services/platformAnalytics';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  authenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => MusicIndexTrack[];
};

export function registerAdminAnalyticsRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate, authenticate, getMusicIndex } = deps;

  /** Client heartbeat — powers «فعال لحظه‌ای». */
  app.post('/api/analytics/heartbeat', authenticate, async (req, res) => {
    try {
      const username = String(req.session?.user?.username || '').trim();
      if (username) await touchCampaignUser(store, username);
      res.json({ ok: true });
    } catch (e) {
      console.error('[analytics/heartbeat]', e);
      res.status(500).json({ error: 'heartbeat_failed' });
    }
  });

  app.get('/api/admin/analytics/overview', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const range = parseRangeQuery(req.query as Record<string, unknown>);
      const data = await buildCampaignOverview(store, {
        from: range.from,
        to: range.to,
        getMusicIndex,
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
      const rawG = String(req.query.granularity || 'day').toLowerCase();
      const granularity = (['day', 'week', 'month'].includes(rawG) ? rawG : 'day') as
        | 'day'
        | 'week'
        | 'month';
      const data = await buildCampaignSeries(store, range.from, range.to, granularity);
      res.json({ range, ...data });
    } catch (e) {
      console.error('[admin/analytics/series]', e);
      res.status(500).json({ error: 'analytics_series_failed' });
    }
  });

  app.get('/api/admin/analytics/active-now', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const data = await getActiveNow(store);
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/active-now]', e);
      res.status(500).json({ error: 'active_now_failed' });
    }
  });

  /** Legacy shape used by old AdminPanel table — keep for compatibility. */
  app.get('/api/admin/analytics', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const days = Math.min(120, Math.max(1, Number(req.query.days) || 14));
      const summary = await summarizePlatformAnalytics(store, days);
      const overview = await buildCampaignOverview(store, {
        from: parseRangeQuery({ days }).from,
        to: parseRangeQuery({ days }).to,
        getMusicIndex,
      });
      res.json({
        ...summary,
        campaign: {
          period: overview.period,
          live: overview.live,
          users: overview.users,
          catalog: overview.catalog,
        },
        note: 'برای داشبورد کامل از GET /api/admin/analytics/overview استفاده کنید.',
      });
    } catch (e) {
      console.error('[admin/analytics]', e);
      res.status(500).json({ error: 'analytics_failed' });
    }
  });
}
