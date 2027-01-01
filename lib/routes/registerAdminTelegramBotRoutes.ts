import type { Express, RequestHandler } from 'express';
import type { TelegramBackupType, TelegramBotService } from '../services/telegramBot';
import { redactTelegramSecrets } from '../services/telegramTokenCrypto';

export type AdminTelegramBotRouteDeps = {
  telegramBot: TelegramBotService;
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
 * Admin REST routes for the Khime Telegram Bot Control Center.
 * Never returns the raw bot token; modifying token, owners, or admins requires Owner role.
 */
export function registerAdminTelegramBotRoutes(app: Express, deps: AdminTelegramBotRouteDeps): void {
  const { telegramBot, adminAuthenticate, ownerAuthenticate, logActivity } = deps;

  app.get('/api/admin/telegram-bot/config', adminAuthenticate, async (_req, res) => {
    try {
      await telegramBot.loadConfig();
      res.json({ ok: true, config: telegramBot.getPublicConfigPayload() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'خطا در خواندن تنظیمات ربات تلگرام.',
      });
    }
  });

  app.put('/api/admin/telegram-bot/config', adminAuthenticate, async (req, res) => {
    try {
      const owner = isOwnerReq(req);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (
        !owner &&
        (body.botToken !== undefined || body.ownerIds !== undefined || body.adminIds !== undefined)
      ) {
        res.status(403).json({
          ok: false,
          message: 'تغییر توکن ربات، مالکان و ادمین‌ها فقط برای مالک اصلی سیستم مجاز است.',
        });
        return;
      }
      await telegramBot.updateConfig(body, { isOwner: owner, actor: getActor(req) });
      logActivity?.(req, 'Telegram Bot Config Updated', owner ? 'owner' : 'admin');
      res.json({ ok: true, config: telegramBot.getPublicConfigPayload() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: redactTelegramSecrets(err, telegramBot.getEffectiveToken()) || 'ذخیره تنظیمات ربات با خطا مواجه شد.',
      });
    }
  });

  app.post('/api/admin/telegram-bot/test', ownerAuthenticate, async (req, res) => {
    try {
      const sendTestToChannel = Boolean(req.body?.sendTestToChannel);
      const result = await telegramBot.testConnection({ sendTestToChannel });
      const safeError = result.error
        ? redactTelegramSecrets(result.error, telegramBot.getEffectiveToken())
        : undefined;
      logActivity?.(
        req,
        'Telegram Bot Connection Test',
        result.ok ? `ok (${result.bot?.username || ''})` : safeError || 'failed',
      );
      res.status(result.ok ? 200 : 400).json({ ...result, error: safeError });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: redactTelegramSecrets(err, telegramBot.getEffectiveToken()) || 'آزمایش اتصال ناموفق بود.',
      });
    }
  });

  app.post('/api/admin/telegram-bot/backup-now', ownerAuthenticate, async (req, res) => {
    try {
      const rawKind = String(req.body?.kind || '').trim();
      const kind: TelegramBackupType | undefined =
        rawKind === 'full' ||
        rawKind === 'database' ||
        rawKind === 'media' ||
        rawKind === 'config' ||
        rawKind === 'incremental'
          ? rawKind
          : undefined;
      const result = await telegramBot.runBackupToChannel({
        kind,
        actor: getActor(req),
        reason: 'admin_panel_manual',
      });
      const safeError = result.error
        ? redactTelegramSecrets(result.error, telegramBot.getEffectiveToken())
        : undefined;
      logActivity?.(
        req,
        'Telegram Bot Backup Sent',
        result.ok ? `${result.filename || kind || 'backup'}` : safeError || 'failed',
      );
      res.status(result.ok ? 200 : 400).json({ ...result, error: safeError });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: redactTelegramSecrets(err, telegramBot.getEffectiveToken()) || 'ارسال بکاپ به کانال با خطا مواجه شد.',
      });
    }
  });

  app.post('/api/admin/telegram-bot/restart', ownerAuthenticate, async (req, res) => {
    try {
      await telegramBot.restartPolling();
      logActivity?.(req, 'Telegram Bot Restarted');
      res.json({ ok: true, config: telegramBot.getPublicConfigPayload() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: redactTelegramSecrets(err, telegramBot.getEffectiveToken()) || 'راه‌اندازی مجدد ربات ناموفق بود.',
      });
    }
  });

  app.get('/api/admin/telegram-bot/metrics', adminAuthenticate, async (_req, res) => {
    try {
      const metrics = await telegramBot.getServerMetricsSnapshot();
      res.json({ ok: true, metrics });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'خواندن وضعیت منابع سرور ناموفق بود.',
      });
    }
  });
}
