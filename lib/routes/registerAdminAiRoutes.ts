import type { Express, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getGeminiPublicPayload,
  resetGeminiUsageStats,
  updateGeminiSettings,
  validateGeminiModelId,
  normalizeThinkingLevelForModel,
  type GeminiThinkingLevel,
} from '../services/geminiSettings';
import {
  clearSmartTitleTranslationCache,
  getSmartTitleTranslationCacheSize,
  smartTranslateEnglishTitleToPersian,
} from '../services/smartAudioMetadata';
import { isOpenAiModel } from '../services/openAiClient';
import {
  applyPersianTitlesToCatalog,
  scanNonPersianTitles,
  suggestPersianTitleForTrack,
  type NonPersianLanguageCode,
} from '../services/nonPersianTitleScanner';

export type AdminAiRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  getMusicIndex?: () => any[];
  loadMusicIndexCache?: () => any | Promise<any>;
  saveMusicIndexCache?: (cache: any) => void | Promise<void>;
  logActivity?: (req: any, action: string, details?: string) => void;
};

export function registerAdminAiRoutes(app: Express, deps: AdminAiRouteDeps): void {
  const {
    store,
    adminAuthenticate,
    ownerAuthenticate,
    getMusicIndex,
    loadMusicIndexCache,
    saveMusicIndexCache,
    logActivity,
  } = deps;

  // Read-only model configuration and live usage telemetry (never returns API keys).
  app.get('/api/admin/ai/settings', adminAuthenticate, async (_req, res) => {
    try {
      const payload = await getGeminiPublicPayload(store);
      res.json({
        ...payload,
        cacheEntries: getSmartTitleTranslationCacheSize(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت تنظیمات هوش مصنوعی با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  // Owner-only write endpoint for non-secret model, thinking level, timeout, and cache settings.
  app.put('/api/admin/ai/settings', ownerAuthenticate, async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = String(
        (req as any).session?.adminUsername || (req as any).session?.user?.username || 'owner',
      ).slice(0, 64);

      const payload = await updateGeminiSettings(
        store,
        {
          enabled: body.enabled,
          model: body.model,
          thinkingLevel: body.thinkingLevel,
          timeoutMs: body.timeoutMs,
          cacheEnabled: body.cacheEnabled,
          cacheTtlHours: body.cacheTtlHours,
          openaiBaseUrl: typeof body.openaiBaseUrl === 'string' ? body.openaiBaseUrl : undefined,
        },
        actor,
      );

      logActivity?.(
        req,
        'Gemini AI Settings Updated',
        `enabled=${payload.config.enabled} model=${payload.config.model} thinking=${payload.config.thinkingLevel} timeoutMs=${payload.config.timeoutMs}`,
      );

      res.json({
        success: true,
        ...payload,
        cacheEntries: getSmartTitleTranslationCacheSize(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره تنظیمات هوش مصنوعی با خطا مواجه شد.';
      res.status(400).json({ message: msg });
    }
  });

  // Live translation test using either saved config or candidate draft model/thinking/timeout.
  app.post('/api/admin/ai/test', ownerAuthenticate, async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const sampleTitle = String(body.sampleTitle || 'The Night of Tears').trim().slice(0, 120);
      if (!sampleTitle) {
        res.status(400).json({ message: 'یک عنوان انگلیسی نمونه برای تست وارد کنید.' });
        return;
      }

      const current = await getGeminiPublicPayload(store);
      const testModel = body.model ? validateGeminiModelId(body.model) : current.config.model;
      const rawThinking = (body.thinkingLevel || current.config.thinkingLevel) as GeminiThinkingLevel;
      const testThinking = normalizeThinkingLevelForModel(testModel, rawThinking);
      const testTimeoutMs =
        body.timeoutMs !== undefined
          ? Math.max(15_000, Math.min(120_000, Math.round(Number(body.timeoutMs) || 60_000)))
          : current.config.timeoutMs;

      const started = Date.now();
      const result = await smartTranslateEnglishTitleToPersian(sampleTitle, {
        artistContext: body.artistContext ? String(body.artistContext).slice(0, 80) : undefined,
        bypassCache: true,
        isTest: true,
        overrideConfig: {
          enabled: true,
          model: testModel,
          thinkingLevel: testThinking,
          timeoutMs: testTimeoutMs,
          cacheEnabled: false,
          cacheTtlHours: current.config.cacheTtlHours,
        },
      });
      const durationMs = Date.now() - started;

      if (result.ok) {
        res.json({
          ok: true,
          sampleTitle,
          titleFa: result.titleFa,
          model: testModel,
          thinkingLevel: testThinking,
          durationMs,
        });
        return;
      }

      const failReason = 'reason' in result ? result.reason : 'api_error';
      const failError = 'error' in result ? result.error : undefined;
      res.status(failReason === 'missing_key' ? 400 : 502).json({
        ok: false,
        sampleTitle,
        model: testModel,
        thinkingLevel: testThinking,
        durationMs,
        reason: failReason,
        error: failError,
        message:
          failReason === 'missing_key'
            ? failError ||
              (isOpenAiModel(testModel)
                ? 'کلید OPENAI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.'
                : 'کلید GEMINI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.')
            : failReason === 'empty_or_persian'
              ? 'عنوان نمونه باید انگلیسی (دارای حروف لاتین و بدون حروف فارسی) باشد.'
              : failReason === 'timeout'
                ? `مهلت انتظار (${Math.round(testTimeoutMs / 1000)} ثانیه) به پایان رسید.`
                : failError || 'پاسخ معتبری از مدل دریافت نشد.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اجرای تست هوش مصنوعی با خطا مواجه شد.';
      res.status(400).json({ message: msg });
    }
  });

  app.post('/api/admin/ai/usage/reset', ownerAuthenticate, async (req, res) => {
    try {
      const actor = String(
        (req as any).session?.adminUsername || (req as any).session?.user?.username || 'owner',
      ).slice(0, 64);
      const payload = await resetGeminiUsageStats(store, actor);
      logActivity?.(req, 'Gemini AI Usage Reset', 'Usage stats and logs cleared');
      res.json({
        success: true,
        ...payload,
        cacheEntries: getSmartTitleTranslationCacheSize(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'پاک‌سازی آمار مصرف با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  app.post('/api/admin/ai/cache/clear', ownerAuthenticate, async (req, res) => {
    try {
      const removed = clearSmartTitleTranslationCache();
      logActivity?.(req, 'Gemini AI Cache Cleared', `removed=${removed}`);
      res.json({ success: true, removed, cacheEntries: getSmartTitleTranslationCacheSize() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'پاک‌سازی کش با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  // Scan catalog for English, Istanbul Turkish, Azerbaijani Turkish, and Latin titles without Persian title.
  app.get('/api/admin/ai/non-persian-titles', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const musicIndex = getMusicIndex ? getMusicIndex() : [];
      const lang = String(req.query.lang || 'all');
      const q = String(req.query.q || '');
      const limit = Number(req.query.limit) || 250;
      const result = scanNonPersianTitles(musicIndex, { lang, q, limit });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اسکن عنوان‌های غیرفارسی با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  // Owner-only AI suggestion for a single non-Persian track title (English / Turkish / Azerbaijani / Latin).
  app.post('/api/admin/ai/non-persian-titles/suggest', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const title = String(body.title || '').trim().slice(0, 180);
      const artist = String(body.artist || '').trim().slice(0, 120);
      const rawName = String(body.rawName || '').trim().slice(0, 180);
      const rawLang = String(body.language || '').trim().toLowerCase();
      const language: NonPersianLanguageCode | undefined =
        rawLang === 'en' || rawLang === 'tr' || rawLang === 'az' || rawLang === 'latin'
          ? rawLang
          : undefined;

      if (!title) {
        res.status(400).json({ ok: false, message: 'عنوان قطعه ارسال نشده است.' });
        return;
      }

      const result = await suggestPersianTitleForTrack({
        title,
        artist: artist || undefined,
        rawName: rawName || undefined,
        language,
        bypassCache: Boolean(body.bypassCache),
      });

      if (result.ok) {
        res.json({ ok: true, titleFa: result.titleFa, source: result.source, model: result.model });
        return;
      }

      const failReason = 'reason' in result ? result.reason : 'api_error';
      const failError = 'error' in result ? result.error : undefined;
      res.status(failReason === 'missing_key' ? 400 : 502).json({
        ok: false,
        reason: failReason,
        message:
          failReason === 'missing_key'
            ? 'کلید هوش مصنوعی در سرور تنظیم نشده است. می‌توانید عنوان فارسی را به‌صورت دستی وارد و ذخیره کنید.'
            : failReason === 'disabled'
              ? 'ترجمه هوشمند در تنظیمات غیرفعال است.'
              : failReason === 'timeout'
                ? 'مهلت انتظار پاسخ تمام شد.'
                : failError || 'پیشنهاد هوش مصنوعی دریافت نشد.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در پیشنهاد عنوان فارسی.';
      res.status(500).json({ ok: false, message: msg });
    }
  });

  // Owner-only apply endpoint to save approved Persian title(s) into memory index and persisted cache.
  app.post('/api/admin/ai/non-persian-titles/apply', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      if (!getMusicIndex || !loadMusicIndexCache || !saveMusicIndexCache) {
        res.status(503).json({ message: 'دسترسی به فهرست نواها در دسترس نیست.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const updates: Array<{ path: string; titleFa: string }> = Array.isArray(body.updates)
        ? body.updates
            .slice(0, 100)
            .map((u: any) => ({ path: String(u?.path || '').trim(), titleFa: String(u?.titleFa || '').trim() }))
            .filter((u: { path: string; titleFa: string }) => u.path && u.titleFa)
        : body.path && body.titleFa
          ? [{ path: String(body.path).trim(), titleFa: String(body.titleFa).trim() }]
          : [];

      if (updates.length === 0) {
        res.status(400).json({ message: 'هیچ عنوان فارسی معتبری برای ذخیره ارسال نشده است.' });
        return;
      }

      const result = await applyPersianTitlesToCatalog({
        updates,
        musicIndex: getMusicIndex(),
        loadMusicIndexCache,
        saveMusicIndexCache,
      });

      logActivity?.(
        req,
        'Non-Persian Titles Updated',
        `applied=${result.appliedCount} failed=${result.failedCount}`,
      );
      res.json({ success: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره عنوان فارسی با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });
}
