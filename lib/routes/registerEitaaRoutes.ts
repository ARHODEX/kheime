import type express from 'express';
import rateLimit from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getEitaaAppUsername,
  getEitaaBotToken,
  getEitaaSupportId,
  verifyEitaaInitData,
} from '../utils/eitaaAuth';
import {
  createEitaaLinkCode,
  findOrCreateEitaaUser,
  redeemEitaaLinkCode,
  updateEitaaWriteAccess,
} from '../services/eitaaUserService';
import { getRequestUser, markUserActive, sanitizePublicProfile } from '../utils/auth';
import { issueAccessToken } from '../utils/accessToken';
import { issueRefreshToken } from '../utils/refreshToken';
import { sendApiError } from '../utils/http';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { recordProductEvent } from '../services/productAnalytics';
import { resolveUserRowByIdentifier } from '../services/usernameService';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';

export function registerEitaaRoutes(app: express.Express, store: MontiboxDataStore): void {
  const eitaaAuthLimiter = rateLimit({
    windowMs: 60_000,
    max: 30,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { code: 'rate_limited', error: 'تعداد درخواست بیش از حد مجاز است.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

  const eitaaLinkLimiter = rateLimit({
    windowMs: 60_000,
    max: 12,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { code: 'rate_limited', error: 'تعداد تلاش بیش از حد مجاز است؛ کمی صبر کنید.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Safe public configuration for `/eitaa` shell (zero secrets leaked).
  app.get('/api/eitaa/config', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=120');
    const appUsername = getEitaaAppUsername();
    const supportId = getEitaaSupportId();
    res.json({
      configured: Boolean(getEitaaBotToken()),
      appUsername: appUsername || null,
      supportId: supportId || null,
      supportUrl: supportId ? `https://eitaa.com/${supportId}` : null,
      appUrl: appUsername ? `https://eitaa.com/${appUsername}` : null,
    });
  });

  // Official Eitaa Mini-App preload authentication via server-side HMAC-SHA256 verification.
  app.post('/api/auth/eitaa', eitaaAuthLimiter, async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const initDataRaw = String(req.body?.initData || '').trim();
      const verified = verifyEitaaInitData(initDataRaw);
      if (verified.ok === false) {
        const status = verified.code === 'bot_token_unconfigured' ? 503 : 401;
        return res.status(status).json({ code: verified.code, error: verified.message });
      }

      const { row, isNew } = await findOrCreateEitaaUser(store, verified.data.user);
      markUserActive(row.username);

      const profile = (row.profile || {}) as Record<string, unknown>;
      const displayName = String(profile.displayName || row.username);

      // Update session cookie too (harmless if blocked inside cross-origin iframe).
      if (req.session) {
        req.session.user = { username: row.username, displayName };
      }

      // Issue stateless Bearer + refresh tokens (works reliably in Web Eitaa iframe).
      const issued = await issueAccessToken(store, row.username);
      const refresh = await issueRefreshToken(store, row.username);

      if (isNew) {
        void bumpPlatformMetric(store, 'registrations', 1).catch(() => undefined);
        void recordProductEvent(store, {
          event: 'registration_completed',
          req,
          username: row.username,
          path: '/eitaa',
        }).catch(() => undefined);
      } else {
        void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
      }

      res.json({
        success: true,
        isNew,
        startParam: verified.data.startParam || null,
        user: {
          id: row.id || null,
          ...sanitizePublicProfile(profile),
        },
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
    } catch (err) {
      console.error('[auth/eitaa]', err);
      res.status(500).json({ code: 'eitaa_auth_failed', error: 'ورود از طریق ایتا با خطا مواجه شد.' });
    }
  });

  // Explicit opt-in / opt-out toggle for Eitaa bot notifications (Clause 10 compliant).
  app.post('/api/eitaa/write-access', async (req, res) => {
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب کاربری شوید.');
    }
    const granted = req.body?.granted === true;
    const ok = await updateEitaaWriteAccess(store, user.username, granted);
    if (!ok) {
      return res.status(400).json({ code: 'not_eitaa_linked', error: 'این حساب به ایتا متصل نیست.' });
    }
    res.json({ success: true, writeAccess: granted });
  });

  // Generate single-use code inside `/eitaa` so user can merge their data into a standalone OTP account.
  app.post('/api/eitaa/link-code', eitaaLinkLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب ایتا شوید.');
    }
    const result = await createEitaaLinkCode(store, user.username);
    if (result.ok === false) {
      return res.status(400).json({ code: 'link_code_failed', error: result.message });
    }
    res.json({
      success: true,
      code: result.code,
      expiresAt: result.expiresAt,
    });
  });

  // Redeem single-use code inside the standalone OTP Khime app to become a "کاربر انتقالی از ایتا".
  app.post('/api/eitaa/link-account', eitaaLinkLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا با شماره موبایل وارد حساب خیمه شوید.');
    }
    const targetRow = await resolveUserRowByIdentifier(store, user.username);
    const targetProfile = (targetRow?.profile || {}) as Record<string, unknown>;
    if (!targetProfile.phone && targetProfile.signupSource === 'eitaa') {
      return res.status(400).json({
        code: 'otp_account_required',
        error: 'برای انتقال حساب، این کد را در نسخه اصلی خیمه پس از ورود با شماره موبایل وارد کنید.',
      });
    }

    const code = String(req.body?.code || '').trim();
    const result = await redeemEitaaLinkCode(store, code, user.username);
    if (result.ok === false) {
      return res.status(400).json({ code: result.code, error: result.message });
    }
    res.json({
      success: true,
      mergedPlaylists: result.mergedPlaylists,
      mergedFavorites: result.mergedFavorites,
      mergedHistory: result.mergedHistory,
      eitaaUsername: result.eitaaUsername,
      transitionalFromEitaa: true,
    });
  });
}
