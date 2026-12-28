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

  app.post('/api/admin/khimeban/recommendations/execute-all', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const actor = String((req as any).session?.user?.username || 'owner');
      const result = await khimeban.executeAllPendingRecommendations(actor);
      logActivity?.(req, 'KhimeBan Execute All Recommendations', `executed=${result.executedCount} failed=${result.failedCount}`);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'اجرای گروهی پیشنهادها ناموفق بود.' });
    }
  });

  app.post('/api/admin/khimeban/recommendations/:id/execute', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_]+$/i.test(id)) {
        res.status(400).json({ ok: false, message: 'شناسه پیشنهاد نامعتبر است.' });
        return;
      }
      const actor = String((req as any).session?.user?.username || 'owner');
      const result = await khimeban.executeRecommendation(id, actor);
      logActivity?.(req, 'KhimeBan Execute Recommendation', `id=${id} ok=${result.ok}`);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'اجرای خودکار پیشنهاد ناموفق بود.' });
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

  // ─── Autonomous Actions & Downloadable Markdown Reports ───────────────────

  app.post('/api/admin/khimeban/actions/generate', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const role = String(req.body?.role || 'overview') as KhimebanRole;
      const result = await khimeban.generateActionProposalsDetailed(role, { useAi: true });
      logActivity?.(req, 'KhimeBan Actions Generated', `role=${role} count=${result.actions.length} aiUsed=${result.aiUsed}`);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'خطا در بررسی پیشنهادهای اجرایی.' });
    }
  });

  app.post('/api/admin/khimeban/full-review', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const role = String(req.body?.role || 'overview') as KhimebanRole;
      const result = await khimeban.runFullAiReview(role);
      logActivity?.(req, 'KhimeBan Full AI Review', `role=${role} degraded=${result.audit.degraded}`);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'اجرای بررسی کامل هوشمند ناموفق بود.' });
    }
  });

  app.post('/api/admin/khimeban/actions/approve-all-safe', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const actor = String((req as any).session?.user?.username || 'owner');
      const result = await khimeban.approveAllSafeActions(actor);
      logActivity?.(req, 'KhimeBan Approve All Safe', `executed=${result.executedCount} failed=${result.failedCount}`);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'اجرای گروهی اقدامات ایمن ناموفق بود.' });
    }
  });

  app.post('/api/admin/khimeban/actions/:id/decide', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_]+$/i.test(id)) {
        res.status(400).json({ ok: false, message: 'شناسه اقدام نامعتبر است.' });
        return;
      }
      const decision = String(req.body?.decision || '');
      if (decision !== 'approve' && decision !== 'manual' && decision !== 'reject') {
        res.status(400).json({ ok: false, message: 'تصمیم نامعتبر است.' });
        return;
      }
      const actor = String((req as any).session?.user?.username || 'owner');
      const result = await khimeban.decideAction(id, decision, actor);
      logActivity?.(req, 'KhimeBan Action Decision', `id=${id} decision=${decision} ok=${result.ok}`);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'خطا در ثبت تصمیم اقدام.' });
    }
  });

  app.get('/api/admin/khimeban/actions/:id/report.md', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_]+$/i.test(id)) {
        res.status(400).json({ message: 'شناسه اقدام نامعتبر است.' });
        return;
      }
      const md = await khimeban.getActionReportMarkdown(id);
      if (!md) {
        res.status(404).json({ message: 'گزارش اقدام یافت نشد.' });
        return;
      }
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="khimeban-action-${id}.md"`);
      res.send(md);
    } catch {
      res.status(500).json({ message: 'تولید فایل گزارش مارک‌داون ناموفق بود.' });
    }
  });

  app.get('/api/admin/khimeban/report.md', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const md = await khimeban.getFullMarkdownReport();
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="khimeban-overview-${stamp}.md"`);
      res.send(md);
    } catch {
      res.status(500).json({ message: 'تولید گزارش جامع مارک‌داون ناموفق بود.' });
    }
  });

  // ─── Weekly Report & Content Calendar ─────────────────────────────────────

  app.post('/api/admin/khimeban/weekly-report', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const weeklyReport = await khimeban.buildWeeklyReport();
      logActivity?.(req, 'KhimeBan Weekly Report Refreshed', `7d=${weeklyReport.current7dSignups}`);
      res.json({ ok: true, weeklyReport });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'تولید گزارش هفتگی ناموفق بود.' });
    }
  });

  // ─── Dynamic Calendar-Driven Home Playlists ───────────────────────────────

  app.get('/api/admin/khimeban/calendar', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const view = await khimeban.getCalendarScheduleView();
      res.json(view);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'دریافت تقویم مناسبتی ناموفق بود.' });
    }
  });

  app.post('/api/admin/khimeban/calendar', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await khimeban.addCustomCalendarItem({
        title: String(body.title || ''),
        theme: body.theme ? String(body.theme) : undefined,
        window: body.window ? String(body.window) : undefined,
        suggestedPlaylistTitle: body.suggestedPlaylistTitle ? String(body.suggestedPlaylistTitle) : undefined,
        suggestedPlaylistDesc: body.suggestedPlaylistDesc ? String(body.suggestedPlaylistDesc) : undefined,
        suggestedGenres: Array.isArray(body.suggestedGenres) ? body.suggestedGenres : undefined,
        scheduleRule: body.scheduleRule && typeof body.scheduleRule === 'object' ? body.scheduleRule : undefined,
        linkedPlaylistId: body.linkedPlaylistId ? String(body.linkedPlaylistId) : null,
        autoFeatureEnabled: body.autoFeatureEnabled,
        priority: body.priority,
      });
      logActivity?.(req, 'KhimeBan Calendar Item Created', result.item.title);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'افزودن مناسبت ناموفق بود.' });
    }
  });

  app.put('/api/admin/khimeban/calendar/:id', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_-]+$/i.test(id)) {
        res.status(400).json({ ok: false, message: 'شناسه مناسبت نامعتبر است.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const view = await khimeban.saveCalendarItemBinding(id, {
        linkedPlaylistId: body.linkedPlaylistId !== undefined ? (body.linkedPlaylistId ? String(body.linkedPlaylistId) : null) : undefined,
        linkedPlaylistName: body.linkedPlaylistName !== undefined ? (body.linkedPlaylistName ? String(body.linkedPlaylistName) : null) : undefined,
        autoFeatureEnabled: body.autoFeatureEnabled,
        scheduleRule: body.scheduleRule && typeof body.scheduleRule === 'object' ? body.scheduleRule : undefined,
        priority: body.priority,
        title: body.title,
        window: body.window,
        suggestedPlaylistTitle: body.suggestedPlaylistTitle,
      });
      logActivity?.(req, 'KhimeBan Calendar Binding Updated', `id=${id}`);
      res.json(view);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ذخیره تنظیمات مناسبت ناموفق بود.' });
    }
  });

  app.delete('/api/admin/khimeban/calendar/:id', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_-]+$/i.test(id)) {
        res.status(400).json({ ok: false, message: 'شناسه مناسبت نامعتبر است.' });
        return;
      }
      const result = await khimeban.deleteCustomCalendarItem(id);
      logActivity?.(req, 'KhimeBan Calendar Item Deleted', `id=${id}`);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'حذف مناسبت ناموفق بود.' });
    }
  });

  app.post('/api/admin/khimeban/calendar/:id/create-playlist', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-z0-9_-]+$/i.test(id)) {
        res.status(400).json({ ok: false, message: 'شناسه مناسبت نامعتبر است.' });
        return;
      }
      const result = await khimeban.createSuggestedPlaylistForCalendar(id);
      logActivity?.(req, 'KhimeBan Smart Playlist Created', `id=${id} playlist=${result.playlist.id} tracks=${result.trackCount}`);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ساخت هوشمند پلی‌لیست ناموفق بود.' });
    }
  });

  // Public endpoint used by Home screen to dynamically feature active occasion playlists
  app.get('/api/home/active-calendar-playlist', async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const payload = await khimeban.resolveActiveCalendarPlaylists();
      res.json(payload);
    } catch {
      res.json({ active: [], tehranLabel: '', checkedAt: Date.now() });
    }
  });

  // ─── Media Cache Split (Images Edge vs Audio Stream Origin) ───────────────

  app.get('/api/admin/khimeban/cache-policy', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const policy = await khimeban.getMediaCachePolicy();
      res.json({ ok: true, policy });
    } catch {
      res.status(500).json({ ok: false, message: 'دریافت سیاست کش رسانه ناموفق بود.' });
    }
  });

  app.put('/api/admin/khimeban/cache-policy', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const policy = await khimeban.updateMediaCachePolicy({
        splitEnabled: body.splitEnabled,
        imageBrowserMaxAgeSec: body.imageBrowserMaxAgeSec,
        imageEdgeMaxAgeSec: body.imageEdgeMaxAgeSec,
        thumbnailEdgeMaxAgeSec: body.thumbnailEdgeMaxAgeSec,
        swrSec: body.swrSec,
        streamCacheMode: body.streamCacheMode,
        streamRangeEnabled: body.streamRangeEnabled,
        sendCdnHeaders: body.sendCdnHeaders,
      });
      logActivity?.(req, 'Media Cache Split Updated', JSON.stringify(policy));
      res.json({ ok: true, policy });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ذخیره سیاست کش رسانه ناموفق بود.' });
    }
  });

  // ─── Artist Support Staging (STRICTLY NON-PRODUCTION / ADMIN DRAFT ONLY) ──

  app.get('/api/admin/khimeban/artist-support-staging', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const staging = await khimeban.getArtistSupportStaging();
      res.json({ ok: true, staging });
    } catch {
      res.status(500).json({ ok: false, message: 'دریافت پیش‌نویس حمایت از مداحان ناموفق بود.' });
    }
  });

  app.put('/api/admin/khimeban/artist-support-staging', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      // Security: Always lock productionEnabled=false in staging phase
      const staging = await khimeban.updateArtistSupportStaging({
        adFreePolicyNote: body.adFreePolicyNote,
        eligibilityCriteria: body.eligibilityCriteria,
        platformFeePercentDraft: body.platformFeePercentDraft,
        packages: body.packages,
        checklist: body.checklist,
        productionEnabled: false,
        stage: 'draft_admin_only',
      });
      logActivity?.(req, 'Artist Support Staging Updated', 'stage=draft_admin_only productionEnabled=false');
      res.json({ ok: true, staging });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ذخیره پیش‌نویس حمایت از مداحان ناموفق بود.' });
    }
  });
}
