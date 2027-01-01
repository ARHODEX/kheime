import type { Express, RequestHandler } from 'express';
import type { EitaaBotConfigService } from '../services/eitaaBotConfig';
import { redactEitaaSecrets } from '../utils/eitaaAuth';

export type AdminEitaaBotRouteDeps = {
  eitaaBot: EitaaBotConfigService;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  logActivity?: (req: any, action: string, details?: string) => void;
};

function isOwnerReq(req: any): boolean {
  const role = req?.adminAuth?.role || req?.session?.adminRole || '';
  return String(role).toLowerCase() === 'owner';
}

function getActor(req: any): string {
  return String(
    req?.adminAuth?.username ||
      req?.session?.adminUsername ||
      req?.session?.user?.username ||
      'admin',
  ).slice(0, 64);
}

/**
 * Admin REST routes for the Khime Eitaa Bot & Mini-App Control Center.
 * Never returns raw EITAA_BOT_TOKEN; mutating token or session lifetime requires Owner role.
 */
export function registerAdminEitaaBotRoutes(app: Express, deps: AdminEitaaBotRouteDeps): void {
  const { eitaaBot, adminAuthenticate, ownerAuthenticate, logActivity } = deps;

  app.get('/api/admin/eitaa-bot/config', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      await eitaaBot.loadConfig();
      res.json({
        ok: true,
        viewerRole: isOwnerReq(req) ? 'owner' : 'limited',
        config: eitaaBot.getPublicConfigPayload(),
      });
    } catch (err) {
      const msg = redactEitaaSecrets(err, eitaaBot.getEffectiveToken()) || 'خطا در خواندن تنظیمات ربات ایتا.';
      res.status(500).json({ ok: false, error: msg, message: msg });
    }
  });

  const handleSaveConfig = async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const owner = isOwnerReq(req);
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (
        !owner &&
        (body.botToken !== undefined || body.clearBotToken === true || body.authMaxAgeSeconds !== undefined)
      ) {
        const msg = 'تغییر EITAA_BOT_TOKEN یا زمان اعتبار نشست فقط برای مالک اصلی سیستم مجاز است.';
        res.status(403).json({ ok: false, error: msg, message: msg });
        return;
      }
      await eitaaBot.updateConfig(body, { isOwner: owner, actor: getActor(req) });
      logActivity?.(req, 'Eitaa Bot Config Updated', owner ? 'owner' : 'admin');
      res.json({
        ok: true,
        viewerRole: owner ? 'owner' : 'limited',
        config: eitaaBot.getPublicConfigPayload(),
      });
    } catch (err) {
      const msg = redactEitaaSecrets(err, eitaaBot.getEffectiveToken()) || 'ذخیره تنظیمات ربات ایتا ناموفق بود.';
      res.status(400).json({ ok: false, error: msg, message: msg });
    }
  };

  // Accept both POST and PUT so reverse proxies/WAFs that restrict PUT still save cleanly.
  app.post('/api/admin/eitaa-bot/config', adminAuthenticate, handleSaveConfig);
  app.put('/api/admin/eitaa-bot/config', adminAuthenticate, handleSaveConfig);

  app.post('/api/admin/eitaa-bot/test', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const sendTestToChannel = Boolean(req.body?.sendTestToChannel);
      const overrideToken = typeof req.body?.botToken === 'string' && req.body.botToken.trim()
        ? req.body.botToken.trim()
        : undefined;
      const overrideChannelId = typeof req.body?.channelId === 'string' && req.body.channelId.trim()
        ? req.body.channelId.trim()
        : undefined;
      const result = await eitaaBot.testConnection({
        sendTestToChannel,
        actor: getActor(req),
        overrideToken,
        overrideChannelId,
      });
      const safeError = result.error
        ? redactEitaaSecrets(result.error, overrideToken || eitaaBot.getEffectiveToken())
        : undefined;
      logActivity?.(req, 'Eitaa Bot Connection Test', result.ok ? 'ok' : safeError || 'failed');
      res.status(result.ok ? 200 : 400).json({
        ...result,
        error: safeError,
        message: result.message || safeError,
        config: eitaaBot.getPublicConfigPayload(),
      });
    } catch (err) {
      const msg = redactEitaaSecrets(err, eitaaBot.getEffectiveToken()) || 'تست اتصال ربات ایتا ناموفق بود.';
      res.status(500).json({ ok: false, error: msg, message: msg });
    }
  });

  app.post('/api/admin/eitaa-bot/send-message', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const chatId = String(req.body?.chatId || eitaaBot.getEffectiveChannelId() || '').trim();
      const text = String(req.body?.text || '').trim();
      const result = await eitaaBot.sendMessageToTarget({ chatId, text, actor: getActor(req) });
      logActivity?.(req, 'Eitaa Bot Message Sent', result.ok ? chatId : result.error || 'failed');
      res.status(result.ok ? 200 : 400).json({
        ...result,
        message: result.ok ? 'ارسال شد.' : result.error,
        config: eitaaBot.getPublicConfigPayload(),
      });
    } catch (err) {
      const msg = redactEitaaSecrets(err, eitaaBot.getEffectiveToken()) || 'ارسال پیام در ایتا ناموفق بود.';
      res.status(500).json({ ok: false, error: msg, message: msg });
    }
  });

  app.post('/api/admin/eitaa-bot/broadcast', ownerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const text = String(req.body?.text || '').trim();
      const result = await eitaaBot.broadcastToOptedInUsers({ text, actor: getActor(req) });
      logActivity?.(req, 'Eitaa Bot Broadcast', `sent=${result.sent} failed=${result.failed}`);
      res.status(result.ok ? 200 : 400).json({
        ...result,
        message: result.ok ? 'ارسال همگانی انجام شد.' : result.error,
        config: eitaaBot.getPublicConfigPayload(),
      });
    } catch (err) {
      const msg = redactEitaaSecrets(err, eitaaBot.getEffectiveToken()) || 'ارسال همگانی ناموفق بود.';
      res.status(500).json({ ok: false, error: msg, message: msg });
    }
  });

  app.get('/api/admin/eitaa-bot/stats', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const stats = await eitaaBot.getStats();
      res.json({ ok: true, stats });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خواندن آمار کاربران ایتا ناموفق بود.';
      res.status(500).json({ ok: false, error: msg, message: msg });
    }
  });
}
