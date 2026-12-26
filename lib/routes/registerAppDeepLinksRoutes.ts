import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  DeepLinksValidationError,
  buildAasaPayload,
  buildAssetLinksPayload,
  loadAppDeepLinksConfig,
  saveAppDeepLinksConfig,
} from '../services/appDeepLinks';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  rootDir: string;
  logActivity?: (req: Request, action: string, details: unknown) => Promise<void>;
};

export function registerAppDeepLinksRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate, rootDir, logActivity } = deps;

  app.get('/api/admin/app-deep-links', adminAuthenticate, async (_req, res) => {
    try {
      const config = await loadAppDeepLinksConfig(store);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        config,
        assetLinksJson: buildAssetLinksPayload(config),
        aasaJson: buildAasaPayload(config),
      });
    } catch (err) {
      console.error('[admin/app-deep-links GET]', err);
      res.status(500).json({ error: 'load_failed', message: 'خطا در دریافت تنظیمات لینک مستقیم اپلیکیشن.' });
    }
  });

  app.put('/api/admin/app-deep-links', adminAuthenticate, async (req, res) => {
    try {
      const actor =
        (req.session as any)?.adminUsername ||
        req.session?.user?.username ||
        'admin';
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const config = await saveAppDeepLinksConfig(store, body, String(actor), rootDir);
      if (logActivity) {
        await logActivity(req, 'Update App Deep Links', {
          androidPackageName: config.androidPackageName,
          fingerprintsCount: config.androidSha256Fingerprints.length,
          iosTeamId: config.iosTeamId,
          iosBundleId: config.iosBundleId,
          linkPathsCount: config.linkPaths.length,
        }).catch(() => undefined);
      }
      res.json({
        ok: true,
        config,
        assetLinksJson: buildAssetLinksPayload(config),
        aasaJson: buildAasaPayload(config),
      });
    } catch (err) {
      if (err instanceof DeepLinksValidationError) {
        res.status(400).json({ error: 'validation_error', message: err.message });
        return;
      }
      console.error('[admin/app-deep-links PUT]', err);
      res.status(500).json({ error: 'save_failed', message: 'خطا در ذخیره تنظیمات لینک مستقیم اپلیکیشن.' });
    }
  });
}
