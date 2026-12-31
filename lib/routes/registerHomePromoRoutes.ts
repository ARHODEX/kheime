import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { randomBytes } from 'crypto';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildPublicPromoPayload,
  ensurePromoMediaDir,
  loadHomePromoSlidesDoc,
  normalizeOptionalTimestamp,
  promoSlideRelPath,
  removePromoSlideFiles,
  sanitizePromoRedirectUrl,
  saveHomePromoSlidesDoc,
  type HomePromoSlide,
  type HomePromoSlidesDoc,
} from '../services/homePromoSlides';
import { optimizeBannerImage } from '../utils/imageOptimizer';

type Deps = {
  store: MontiboxDataStore;
  storageDir: string;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  safeRenameSync: (from: string, to: string) => void;
};

export function registerHomePromoRoutes(app: Express, deps: Deps) {
  const { store, storageDir, adminAuthenticate, safeRenameSync } = deps;
  ensurePromoMediaDir(storageDir);

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, ensurePromoMediaDir(storageDir)),
      filename: (_req, file, cb) => cb(null, `tmp_${Date.now()}_${file.originalname}`),
    }),
    limits: { fileSize: 8 * 1024 * 1024 },
  });

  app.get('/api/home/promo-slides', async (_req, res) => {
    try {
      const doc = await loadHomePromoSlidesDoc(store);
      res.setHeader('Cache-Control', 'public, max-age=30, must-revalidate');
      res.json(buildPublicPromoPayload(doc));
    } catch (err) {
      console.error('[home/promo-slides GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.get('/api/admin/home-promo/config', adminAuthenticate, async (_req, res) => {
    try {
      const doc = await loadHomePromoSlidesDoc(store);
      res.json({ config: doc });
    } catch (err) {
      console.error('[admin/home-promo/config GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.put('/api/admin/home-promo/config', adminAuthenticate, async (req, res) => {
    try {
      const body = req.body || {};
      const prev = await loadHomePromoSlidesDoc(store);
      const next: HomePromoSlidesDoc = {
        version: 1,
        updatedAt: Date.now(),
        autoplayEnabled: body.autoplayEnabled !== false,
        autoplayIntervalMs: body.autoplayIntervalMs ?? prev.autoplayIntervalMs,
        promoSlotCount: body.promoSlotCount ?? prev.promoSlotCount,
        slides: Array.isArray(body.slides)
          ? body.slides.map((s: Partial<HomePromoSlide>, idx: number) => {
              const id = String(s.id || '').trim() || `promo-${randomBytes(4).toString('hex')}`;
              const existing = prev.slides.find((x) => x.id === id);
              const titleEn = String(s.titleEn || '').trim().slice(0, 180);
              return {
                id,
                title: String(s.title || '').trim().slice(0, 180),
                ...(titleEn ? { titleEn } : {}),
                imagePath: s.imagePath != null ? String(s.imagePath) : existing?.imagePath ?? null,
                redirectUrl: sanitizePromoRedirectUrl(s.redirectUrl),
                enabled: s.enabled !== false,
                order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx,
                startAt:
                  s.startAt !== undefined
                    ? normalizeOptionalTimestamp(s.startAt)
                    : existing?.startAt ?? null,
                endAt:
                  s.endAt !== undefined
                    ? normalizeOptionalTimestamp(s.endAt)
                    : existing?.endAt ?? null,
              };
            })
          : prev.slides,
      };
      await saveHomePromoSlidesDoc(store, next);
      res.json({ ok: true, config: next });
    } catch (err) {
      console.error('[admin/home-promo/config PUT]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });

  app.post('/api/admin/home-promo/slides/:id/banner', adminAuthenticate, upload.single('banner'), async (req, res) => {
    const slideId = String(req.params.id || '').trim();
    if (!slideId || !req.file) return res.status(400).json({ error: 'slide_id_and_banner_required' });
    const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
    if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
      try { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(400).json({ error: 'invalid_image_type' });
    }
    try {
      removePromoSlideFiles(storageDir, slideId);
      const rel = promoSlideRelPath(slideId, '.webp');
      const dest = path.join(storageDir, rel);
      const opt = await optimizeBannerImage(req.file.path, 'promo_slide');
      await fs.promises.writeFile(dest, opt.buffer);
      try { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      const doc = await loadHomePromoSlidesDoc(store);
      const idx = doc.slides.findIndex((s) => s.id === slideId);
      if (idx === -1) {
        doc.slides.push({
          id: slideId,
          title: '',
          imagePath: rel,
          redirectUrl: '',
          enabled: true,
          order: doc.slides.length,
        });
      } else {
        doc.slides[idx] = { ...doc.slides[idx], imagePath: rel };
      }
      await saveHomePromoSlidesDoc(store, doc);
      res.json({ ok: true, imagePath: rel });
    } catch (err) {
      console.error('[admin/home-promo/banner POST]', err);
      res.status(500).json({ error: 'upload_failed' });
    }
  });

  app.delete('/api/admin/home-promo/slides/:id/banner', adminAuthenticate, async (req, res) => {
    const slideId = String(req.params.id || '').trim();
    if (!slideId) return res.status(400).json({ error: 'slide_id_required' });
    try {
      removePromoSlideFiles(storageDir, slideId);
      const doc = await loadHomePromoSlidesDoc(store);
      const idx = doc.slides.findIndex((s) => s.id === slideId);
      if (idx >= 0) {
        doc.slides[idx] = { ...doc.slides[idx], imagePath: null };
        await saveHomePromoSlidesDoc(store, doc);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('[admin/home-promo/banner DELETE]', err);
      res.status(500).json({ error: 'delete_failed' });
    }
  });
}