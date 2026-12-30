import express, { type Express, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  CLIENT_ALLOWED_EVENTS,
  type ProductAnalyticsEventName,
  type ProductAnalyticsEventPayload,
} from '../../src/shared/analyticsEvents';
import {
  buildContentAnalyticsReport,
  buildProductAnalyticsReport,
  buildSafeCsv,
  buildSearchAnalyticsReport,
  recordProductEvent,
  type AnalyticsTrackLite,
} from '../services/productAnalytics';
import {
  buildTrafficAnalyticsReport,
  recordClientRuntimeError,
} from '../services/trafficAnalytics';
import {
  getGoogleStatusPublic,
  loadGoogleConfig,
  saveGoogleConfig,
  syncGoogleAnalytics,
} from '../services/googleAnalyticsIntegration';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => AnalyticsTrackLite[];
  loadLyricsDoc: () => Promise<{ entries?: Record<string, { text?: string; updatedAt?: number }> }>;
};

const eventRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  keyGenerator: trustedRateLimitKeyGenerator,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'rate_limited' },
});

export function registerProductAnalyticsRoutes(app: Express, deps: Deps): void {
  const { store, adminAuthenticate, getMusicIndex, loadLyricsDoc } = deps;

  /** Public (guest + authenticated) privacy-safe analytics event ingestion. */
  app.post('/api/analytics/event', eventRateLimiter, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const body = req.body as ProductAnalyticsEventPayload | { events?: ProductAnalyticsEventPayload[] } | undefined;
      const list: ProductAnalyticsEventPayload[] = Array.isArray((body as { events?: ProductAnalyticsEventPayload[] })?.events)
        ? (body as { events: ProductAnalyticsEventPayload[] }).events.slice(0, 15)
        : body && typeof body === 'object' && 'event' in body
          ? [body as ProductAnalyticsEventPayload]
          : [];

      if (list.length === 0) {
        return res.status(400).json({ ok: false, error: 'invalid_event_payload' });
      }

      let recorded = 0;
      let deduped = 0;
      let rejected = 0;

      for (const item of list) {
        const name = String(item?.event || '').trim();
        if (!CLIENT_ALLOWED_EVENTS.has(name)) {
          rejected += 1;
          continue;
        }
        const result = await recordProductEvent(store, {
          event: name as ProductAnalyticsEventName,
          req,
          username: req.session?.user?.username || null,
          path: item.path,
          entityId: item.entityId,
          entityTitle: item.entityTitle,
          artist: item.artist,
          query: item.query,
          resultCount: item.resultCount,
          durationSeconds: item.durationSeconds,
          fromSearch: item.fromSearch === true,
          fromLanding: item.fromLanding === true,
          errorCode: item.errorCode,
          referrer: item.referrer,
          language: item.language,
        });
        if (result.recorded) recorded += 1;
        else if (result.deduped) deduped += 1;
      }

      if (recorded === 0 && deduped === 0 && rejected > 0) {
        return res.status(400).json({ ok: false, error: 'unsupported_event', rejected });
      }

      res.json({ ok: true, recorded, deduped, rejected });
    } catch (e) {
      console.error('[analytics/event]', e);
      res.status(500).json({ ok: false, error: 'analytics_event_failed' });
    }
  });

  const ALLOWED_CLIENT_ERROR_KINDS = new Set([
    'js_error',
    'unhandled_rejection',
    'chunk_error',
    'audio_error',
    'boundary_error',
  ]);

  /** Public privacy-safe client runtime telemetry (chunk/JS/audio crashes). */
  app.post('/api/analytics/client-error', eventRateLimiter, express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const body = (req.body || {}) as { kind?: unknown; path?: unknown; code?: unknown };
      const kind = typeof body.kind === 'string' ? body.kind.trim().toLowerCase() : '';
      if (!ALLOWED_CLIENT_ERROR_KINDS.has(kind)) {
        return res.status(400).json({ ok: false, error: 'invalid_error_kind' });
      }
      const pathStr = typeof body.path === 'string' ? body.path : '/';
      const code = typeof body.code === 'string' ? body.code : undefined;
      const result = await recordClientRuntimeError(store, req, { kind, path: pathStr, code });
      res.json({ ok: true, recorded: result.recorded, deduped: result.deduped });
    } catch (e) {
      console.error('[analytics/client-error]', e);
      res.status(500).json({ ok: false, error: 'client_error_ingest_failed' });
    }
  });

  app.get('/api/admin/analytics/traffic', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const data = await buildTrafficAnalyticsReport(store, req.query.days as string | undefined);
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/traffic]', e instanceof Error ? e.message : 'unknown');
      res.status(500).json({ error: 'traffic_analytics_failed' });
    }
  });

  app.get('/api/admin/analytics/product', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const data = await buildProductAnalyticsReport(store, {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        preset: req.query.preset ? String(req.query.preset) : undefined,
      });
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/product]', e);
      res.status(500).json({ error: 'product_analytics_failed' });
    }
  });

  app.get('/api/admin/analytics/search', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const data = await buildSearchAnalyticsReport(store, {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        preset: req.query.preset ? String(req.query.preset) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        zeroOnly: req.query.zeroOnly === '1' || req.query.zeroOnly === 'true',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/search]', e);
      res.status(500).json({ error: 'search_analytics_failed' });
    }
  });

  app.get('/api/admin/analytics/content', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const data = await buildContentAnalyticsReport(
        store,
        { getMusicIndex, loadLyricsDoc },
        {
          from: req.query.from ? String(req.query.from) : undefined,
          to: req.query.to ? String(req.query.to) : undefined,
          preset: req.query.preset ? String(req.query.preset) : undefined,
          q: req.query.q ? String(req.query.q) : undefined,
          filter: req.query.filter ? String(req.query.filter) : 'all',
          page: req.query.page ? Number(req.query.page) : 1,
          limit: req.query.limit ? Number(req.query.limit) : 25,
        },
      );
      res.json(data);
    } catch (e) {
      console.error('[admin/analytics/content]', e);
      res.status(500).json({ error: 'content_analytics_failed' });
    }
  });

  app.get('/api/admin/analytics/export', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const kind = String(req.query.kind || 'product').toLowerCase();
      const format = String(req.query.format || 'csv').toLowerCase();
      const rangeArgs = {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        preset: req.query.preset ? String(req.query.preset) : undefined,
      };

      if (kind === 'traffic') {
        const rep = await buildTrafficAnalyticsReport(store, (req.query.days || req.query.preset) as string | undefined);
        if (format === 'json') return res.json(rep);
        const csv = buildSafeCsv(
          ['date_utc', 'visits', 'errors', 'server_errors', 'client_errors'],
          rep.series.map((s) => [s.date, s.visits, s.errors, s.serverErrors, s.clientErrors]),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="khime-traffic-${rep.range.to}.csv"`);
        return res.send(csv);
      }

      if (kind === 'search') {
        const rep = await buildSearchAnalyticsReport(store, { ...rangeArgs, limit: 100 });
        if (format === 'json') return res.json(rep);
        const csv = buildSafeCsv(
          ['query', 'count', 'zero_results', 'zero_rate_pct', 'result_plays', 'conversion_pct'],
          rep.items.map((x) => [x.q, x.count, x.zeroResults, x.zeroRatePct, x.resultPlays, x.conversionPct]),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="khime-search-${rep.range.to}.csv"`);
        return res.send(csv);
      }

      if (kind === 'content') {
        const rep = await buildContentAnalyticsReport(store, { getMusicIndex, loadLyricsDoc }, { ...rangeArgs, limit: 100 });
        if (format === 'json') return res.json(rep);
        const csv = buildSafeCsv(
          ['title', 'artist', 'album', 'has_lyrics', 'range_starts', 'range_views', 'listen_seconds', 'errors', 'lifetime_plays'],
          rep.items.map((x) => [x.title, x.artist, x.album, x.hasLyrics ? 'yes' : 'no', x.rangeStarts, x.rangeViews, x.rangeListenSeconds, x.rangeErrors, x.lifetimePlays]),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="khime-content-${rep.range.to}.csv"`);
        return res.send(csv);
      }

      const rep = await buildProductAnalyticsReport(store, rangeArgs);
      if (format === 'json') return res.json(rep);
      const csv = buildSafeCsv(
        ['date', 'page_views', 'unique_visitors', 'playback_starts', 'unique_listeners', 'listen_seconds', 'completions', 'searches', 'zero_result_searches', 'registrations', 'errors', 'guest_plays', 'auth_plays'],
        rep.series.map((s) => [s.date, s.pageViews, s.uniqueVisitors, s.playbackStarts, s.uniqueListeners, s.listenSeconds, s.completions, s.searches, s.zeroResultSearches, s.registrations, s.errors, s.guestPlays, s.authPlays]),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="khime-analytics-${rep.range.to}.csv"`);
      return res.send(csv);
    } catch (e) {
      console.error('[admin/analytics/export]', e);
      res.status(500).json({ error: 'analytics_export_failed' });
    }
  });

  // Google Search Console & GA4 configuration & sync endpoints (secrets never returned)
  app.get('/api/admin/analytics/google/status', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      res.json(await getGoogleStatusPublic(store));
    } catch (e) {
      console.error('[admin/analytics/google/status]', e);
      res.status(500).json({ error: 'google_status_failed' });
    }
  });

  app.put('/api/admin/analytics/google/config', adminAuthenticate, express.json(), async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = (req.body || {}) as {
        gscSiteUrl?: string;
        ga4PropertyId?: string;
        ga4MeasurementId?: string;
        syncEnabled?: boolean;
      };
      await saveGoogleConfig(store, body);
      res.json(await getGoogleStatusPublic(store));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'config_update_failed';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/analytics/google/sync', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const days = Math.min(90, Math.max(7, Number(req.query.days) || 28));
      const result = await syncGoogleAnalytics(store, { force: true, days });
      res.json(result);
    } catch (e) {
      console.error('[admin/analytics/google/sync]', e);
      res.status(500).json({ ok: false, error: 'google_sync_failed' });
    }
  });

  app.get('/api/admin/analytics/google/report', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const status = await getGoogleStatusPublic(store);
      const cfg = await loadGoogleConfig(store);
      res.json({
        status,
        gsc: status.gscConnected ? cfg.cachedGsc : null,
        ga4: status.ga4Connected ? cfg.cachedGa4 : null,
      });
    } catch (e) {
      console.error('[admin/analytics/google/report]', e);
      res.status(500).json({ error: 'google_report_failed' });
    }
  });
}
