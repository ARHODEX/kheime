import type { Express, RequestHandler } from 'express';
import type { KhimebanRecStatus, KhimebanRole, KhimebanService } from '../services/khimebanService';

export type AdminKhimebanRouteDeps = {
  khimeban: KhimebanService;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  logActivity?: (req: any, action: string, details?: string) => void;
};

export function registerAdminKhimebanRoutes(app: Express, deps: AdminKhimebanRouteDeps): void {
  const { khimeban, adminAuthenticate, ownerAuthenticate, logActivity } = deps;

  app.get('/api/admin/khimeban/status', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const payload = await khimeban.getStatusPayload();
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'دریافت وضعیت خیمه‌بان ناموفق بود.',
      });
    }
  });

  app.put('/api/admin/khimeban/config', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      // Security: Never accept API keys via request body — server env only.
      const config = await khimeban.updateConfig({
        enabled: body.enabled,
        dailyCallLimit: body.dailyCallLimit,
        timeoutMs: body.timeoutMs,
        autoDigestHours: body.autoDigestHours,
      });
      logActivity?.(req, 'KhimeBan Config Updated', JSON.stringify(config));
      res.json({ success: true, config });
    } catch (err) {
      res.status(400).json({
        message: err instanceof Error ? err.message : 'ذخیره تنظیمات خیمه‌بان ناموفق بود.',
      });
    }
  });

  app.post('/api/admin/khimeban/audit', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const role = String(req.body?.role || 'overview') as KhimebanRole;
      const forceFresh = Boolean(req.body?.forceFresh);
      const result = await khimeban.runAudit(role, forceFresh);
      logActivity?.(req, 'KhimeBan Audit', `role=${result.role} degraded=${result.degraded}`);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        degraded: true,
        message: err instanceof Error ? err.message : 'اجرای ممیزی خیمه‌بان ناموفق بود.',
      });
    }
  });

  app.post('/api/admin/khimeban/chat', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const question = String(req.body?.question || '').trim();
      const role = String(req.body?.role || 'overview') as KhimebanRole;
      const result = await khimeban.chat({
        question,
        channel: 'admin_panel',
        role,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        degraded: true,
        reply: err instanceof Error ? err.message : 'خطا در گفت‌وگو با خیمه‌بان.',
      });
    }
  });

  app.patch('/api/admin/khimeban/recommendations/:id', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      const statusRaw = String(req.body?.status || 'resolved');
      if (!['open', 'resolved', 'dismissed'].includes(statusRaw)) {
        res.status(400).json({ message: 'وضعیت نامعتبر است.' });
        return;
      }
      const updated = await khimeban.updateRecommendationStatus(id, statusRaw as KhimebanRecStatus);
      if (!updated) {
        res.status(404).json({ message: 'پیشنهاد یافت نشد.' });
        return;
      }
      res.json({ success: true, recommendation: updated });
    } catch (err) {
      res.status(500).json({ message: 'خطا در به‌روزرسانی پیشنهاد.' });
    }
  });

  app.delete('/api/admin/khimeban/recommendations', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const mode = String(req.query.mode || 'resolved') === 'all' ? 'all' : 'resolved';
      const removed = await khimeban.clearRecommendations(mode);
      res.json({ success: true, removed });
    } catch (err) {
      res.status(500).json({ message: 'خطا در پاک‌سازی پیشنهادها.' });
    }
  });
}
