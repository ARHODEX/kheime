import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  loadDonateLink,
  normalizeDonateUrl,
  publicDonatePayload,
  saveDonateLink,
  type DonateLinkDoc,
} from '../services/donateLink';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerDonateLinkRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate } = deps;

  app.get('/api/app/donate-link', async (_req, res) => {
    try {
      const doc = await loadDonateLink(store);
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.json(publicDonatePayload(doc));
    } catch (err) {
      console.error('[app/donate-link GET]', err);
      res.status(500).json({ enabled: false, url: null, label: '????? ????' });
    }
  });

  app.get('/api/admin/donate-link', adminAuthenticate, async (_req, res) => {
    try {
      const doc = await loadDonateLink(store);
      res.json({ config: doc });
    } catch (err) {
      console.error('[admin/donate-link GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.put('/api/admin/donate-link', adminAuthenticate, async (req, res) => {
    try {
      const body = req.body || {};
      const prev = await loadDonateLink(store);
      const rawUrl = String(body.url ?? prev.url ?? '').trim();
      const normalized = rawUrl ? normalizeDonateUrl(rawUrl) : null;
      if (body.enabled === true && rawUrl && !normalized) {
        return res.status(400).json({ error: 'invalid_url', message: '???? ???? ????? ???? (http ?? https).' });
      }
      const next: DonateLinkDoc = {
        version: 1,
        updatedAt: Date.now(),
        enabled: body.enabled === true,
        url: normalized || rawUrl,
        label: String(body.label ?? prev.label ?? '????? ????').trim().slice(0, 80) || '????? ????',
      };
      await saveDonateLink(store, next);
      res.json({ ok: true, config: next, public: publicDonatePayload(next) });
    } catch (err) {
      console.error('[admin/donate-link PUT]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });
}