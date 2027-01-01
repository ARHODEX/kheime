import type { Express, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { MusicIndexCacheFile } from '../services/index';
import {
  applyBilingualAuditItems,
  buildBilingualOverview,
  loadBilingualAuditDoc,
  runBilingualAiScan,
  saveBilingualAuditDoc,
  saveBilingualConfig,
  type BilingualAuditStatus,
  type BilingualScope,
  type ScanFilter,
} from '../services/bilingualAuditService';

export type AdminBilingualRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  getMusicIndex: () => any[];
  loadMusicIndexCache: () => Promise<MusicIndexCacheFile>;
  saveMusicIndexCache: (cache: MusicIndexCacheFile) => void;
  logActivity?: (req: any, action: string, details?: string) => void;
};

const VALID_SCOPES = new Set<BilingualScope>([
  'tracks',
  'albums',
  'artists',
  'genres',
  'playlists',
  'namayehs',
  'site_settings',
]);

const VALID_FILTERS = new Set<ScanFilter>([
  'all',
  'missing_en',
  'missing_fa',
  'missing_fa_pure_en',
  'has_en_check',
  'unscanned',
]);

export function registerAdminBilingualRoutes(app: Express, deps: AdminBilingualRouteDeps): void {
  const {
    store,
    adminAuthenticate,
    ownerAuthenticate,
    getMusicIndex,
    loadMusicIndexCache,
    saveMusicIndexCache,
    logActivity,
  } = deps;

  app.get('/api/admin/bilingual/overview', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const overview = await buildBilingualOverview(store, getMusicIndex());
      res.json(overview);
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'دریافت گزارش دوزبانه‌سازی ناموفق بود.',
      });
    }
  });

  app.put('/api/admin/bilingual/config', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = String(
        (req as any).session?.adminUsername || (req as any).session?.user?.username || 'owner',
      ).slice(0, 64);
      const config = await saveBilingualConfig(store, body, actor);
      logActivity?.(req, 'Bilingual Config Updated', JSON.stringify(config.scopeDisplayModes));
      res.json({ success: true, config });
    } catch (err) {
      res.status(400).json({
        message: err instanceof Error ? err.message : 'ذخیره تنظیمات دوزبانه‌سازی ناموفق بود.',
      });
    }
  });

  app.post('/api/admin/bilingual/scan', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const scopeRaw = String(body.scope || 'tracks') as BilingualScope;
      const scope: BilingualScope = VALID_SCOPES.has(scopeRaw) ? scopeRaw : 'tracks';
      const filterRaw = String(body.filter || 'unscanned') as ScanFilter;
      const filter: ScanFilter = VALID_FILTERS.has(filterRaw) ? filterRaw : 'unscanned';
      const limit = Math.max(1, Math.min(200, Number(body.limit) || 25));
      const verifyExistingEnglish = body.verifyExistingEnglish !== false;
      const forceRescan = Boolean(body.forceRescan);

      const result = await runBilingualAiScan({
        store,
        musicIndex: getMusicIndex(),
        scope,
        filter,
        limit,
        verifyExistingEnglish,
        forceRescan,
      });

      logActivity?.(
        req,
        'Bilingual AI Scan',
        `scope=${scope} filter=${filter} scanned=${result.scannedCount} skipped=${result.skippedAlreadyVerified} issues=${result.addedOrUpdated} ok=${result.verifiedOkCount} fake=${result.fakeFound}`,
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اجرای اسکن هوش مصنوعی ناموفق بود.';
      res.status(502).json({ ok: false, message: msg });
    }
  });

  app.patch('/api/admin/bilingual/items/:id', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const doc = await loadBilingualAuditDoc(store);
      const item = doc.items.find((x) => x.id === id);
      if (!item) {
        res.status(404).json({ message: 'آیتم مورد نظر یافت نشد.' });
        return;
      }
      if (typeof body.suggestedFa === 'string') {
        item.suggestedFa = body.suggestedFa.trim().slice(0, 300);
      }
      if (typeof body.suggestedEn === 'string') {
        item.suggestedEn = body.suggestedEn.trim().slice(0, 300);
      }
      if (body.status && ['pending', 'approved', 'rejected', 'applied'].includes(String(body.status))) {
        item.status = String(body.status) as BilingualAuditStatus;
        if (item.status === 'rejected' && item.sourceHash) {
          if (!doc.verifiedHashes) doc.verifiedHashes = {};
          doc.verifiedHashes[`${item.scope}:${item.targetKey}`] = item.sourceHash;
        }
      }
      await saveBilingualAuditDoc(store, doc);
      res.json({ success: true, item });
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'به‌روزرسانی آیتم ناموفق بود.',
      });
    }
  });

  app.post('/api/admin/bilingual/apply', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const itemIds = Array.isArray(body.itemIds)
        ? body.itemIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : [];
      if (itemIds.length === 0) {
        res.status(400).json({ message: 'هیچ آیتمی برای اعمال انتخاب نشده است.' });
        return;
      }
      const actor = String(
        (req as any).session?.adminUsername || (req as any).session?.user?.username || 'owner',
      ).slice(0, 64);

      const result = await applyBilingualAuditItems({
        store,
        itemIds,
        actor,
        musicIndex: getMusicIndex(),
        loadMusicIndexCache,
        saveMusicIndexCache,
      });

      logActivity?.(
        req,
        'Bilingual AI Apply',
        `applied=${result.appliedCount} failed=${result.failedCount}`,
      );
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'اعمال تغییرات دوزبانه ناموفق بود.',
      });
    }
  });

  app.delete('/api/admin/bilingual/items', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const mode = String(req.query.mode || 'resolved');
      const doc = await loadBilingualAuditDoc(store);
      const before = doc.items.length;
      if (mode === 'all') {
        doc.items = [];
        if (req.query.resetVerified === '1') {
          doc.verifiedHashes = {};
        }
      } else {
        doc.items = doc.items.filter((i) => i.status === 'pending' || i.status === 'approved');
      }
      await saveBilingualAuditDoc(store, doc);
      res.json({ success: true, removed: before - doc.items.length, remaining: doc.items.length });
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'پاک‌سازی لیست ممیزی ناموفق بود.',
      });
    }
  });
}
