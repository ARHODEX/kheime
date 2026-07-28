import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadAppVersion, saveAppVersion, publicAppVersionPayload } from '../services/appVersion';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerAppVersionRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate } = deps;

  // Public — the mobile app calls this on launch. Pass ?platform=android|ios&version=1.2.0
  // to also get updateRequired/updateAvailable computed server-side.
  app.get('/api/app/version', async (req, res) => {
    try {
      const doc = await loadAppVersion(store);
      const payload = publicAppVersionPayload(doc, {
        platform: typeof req.query.platform === 'string' ? req.query.platform : undefined,
        version: typeof req.query.version === 'string' ? req.query.version : undefined,
      });
      // Short cache; must revalidate so a force-update flips on quickly after the admin sets it.
      res.setHeader('Cache-Control', 'public, max-age=30, must-revalidate');
      res.json(payload);
    } catch (err) {
      console.error('[app/version GET]', err);
      res.status(500).json({ minVersion: { android: '', ios: '' }, latestVersion: { android: '', ios: '' }, updateUrl: { android: '', ios: '' }, message: '' });
    }
  });

  app.get('/api/admin/app-version', adminAuthenticate, async (_req, res) => {
    try {
      const doc = await loadAppVersion(store);
      res.json({ config: doc });
    } catch (err) {
      console.error('[admin/app-version GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.put('/api/admin/app-version', adminAuthenticate, async (req, res) => {
    try {
      const next = await saveAppVersion(store, (req.body || {}) as Record<string, unknown>);
      res.json({ ok: true, config: next });
    } catch (err) {
      console.error('[admin/app-version PUT]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });
}
