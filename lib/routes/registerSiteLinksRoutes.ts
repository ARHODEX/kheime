import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildPublicSiteLinksPayload,
  loadSiteLinksConfig,
  normalizeSafeSiteUrl,
  normalizeSiteLinksDoc,
  saveSiteLinksConfig,
} from '../services/siteLinks';

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerSiteLinksRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate } = deps;

  app.get('/api/public/site-links', async (_req, res) => {
    try {
      const doc = await loadSiteLinksConfig(store);
      res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
      res.json(buildPublicSiteLinksPayload(doc));
    } catch (err) {
      console.error('[public/site-links GET]', err);
      res.status(500).json({
        links: [],
        appDownloads: {
          androidDirectUrl: null,
          cafeBazaarUrl: null,
          myketUrl: null,
        },
      });
    }
  });

  app.get('/api/admin/site-links', adminAuthenticate, async (_req, res) => {
    try {
      const doc = await loadSiteLinksConfig(store);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ config: doc, public: buildPublicSiteLinksPayload(doc) });
    } catch (err) {
      console.error('[admin/site-links GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.put('/api/admin/site-links', adminAuthenticate, async (req, res) => {
    try {
      const normalized = normalizeSiteLinksDoc(req.body);

      for (const item of normalized.links) {
        if (!item.url) continue;
        const safe = normalizeSafeSiteUrl(item.url, { allowRelative: true });
        if (!safe) {
          return res.status(400).json({
            error: 'invalid_link_url',
            message: `نشانی پیوند «${item.label}» نامعتبر است. فقط http://، https:// یا مسیر نسبی مجاز است.`,
          });
        }
        item.url = safe;
      }

      const downloadChecks: Array<[keyof typeof normalized.appDownloads, string]> = [
        ['androidDirectUrl', 'دانلود مستقیم اندروید'],
        ['cafeBazaarUrl', 'کافه‌بازار'],
        ['myketUrl', 'مایکت'],
      ];
      for (const [key, label] of downloadChecks) {
        const rawVal = normalized.appDownloads[key];
        if (!rawVal) continue;
        const safe = normalizeSafeSiteUrl(rawVal);
        if (!safe) {
          return res.status(400).json({
            error: 'invalid_download_url',
            message: `نشانی «${label}» نامعتبر است. فقط نشانی معتبر http:// یا https:// مجاز است.`,
          });
        }
        normalized.appDownloads[key] = safe;
      }

      await saveSiteLinksConfig(store, normalized);
      res.json({ ok: true, config: normalized, public: buildPublicSiteLinksPayload(normalized) });
    } catch (err) {
      console.error('[admin/site-links PUT]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });
}
