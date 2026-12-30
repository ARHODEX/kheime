import type express from 'express';
import rateLimit from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getEitaaAppUsername,
  getEitaaBotToken,
  getEitaaMiniAppUrl,
  getEitaaSupportId,
  isEitaaAutoRegistrationEnabled,
  isEitaaFeatureEnabled,
  isEitaaWriteAccessPromptEnabled,
  verifyEitaaInitData,
} from '../utils/eitaaAuth';
import type { EitaaBotConfigService } from '../services/eitaaBotConfig';
import {
  completeEitaaOnboarding,
  createEitaaLinkCode,
  ensureOwnEitaaKhimeCode,
  findOrCreateEitaaUser,
  findUserRowByEitaaId,
  redeemEitaaLinkCode,
  updateEitaaWriteAccess,
} from '../services/eitaaUserService';
import { getRequestUser, markUserActive, sanitizePublicProfile } from '../utils/auth';
import { deactivatePushDevice } from '../services/notificationPlatform';
import { extractBearerToken, issueAccessToken, revokeAccessToken } from '../utils/accessToken';
import { issueRefreshToken, revokeRefreshToken } from '../utils/refreshToken';
import { sendApiError } from '../utils/http';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { recordProductEvent } from '../services/productAnalytics';
import { isUsernameAvailable, resolveUserRowByIdentifier } from '../services/usernameService';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';
import { logActivity } from './authRoutes';

function regenerateSessionUser(
  req: express.Request,
  user: { username: string; displayName: string },
): Promise<void> {
  return new Promise((resolve) => {
    if (!req.session || typeof req.session.regenerate !== 'function') {
      if (req.session) req.session.user = user;
      resolve();
      return;
    }
    req.session.regenerate((err) => {
      if (!err && req.session) {
        req.session.user = user;
      }
      resolve();
    });
  });
}

export function registerEitaaRoutes(
  app: express.Express,
  store: MontiboxDataStore,
  eitaaBot?: EitaaBotConfigService,
): void {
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
    windowMs: 5 * 60_000,
    max: 10,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { code: 'rate_limited', error: 'تعداد تلاش بیش از حد مجاز است؛ چند دقیقه صبر کنید.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

  const eitaaProfileLimiter = rateLimit({
    windowMs: 60_000,
    max: 25,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { code: 'rate_limited', error: 'تعداد درخواست بیش از حد مجاز است؛ کمی صبر کنید.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Safe public configuration for `/eitaa` shell (zero secrets leaked).
  app.get('/api/eitaa/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    const appUsername = getEitaaAppUsername();
    const supportId = getEitaaSupportId();
    res.json({
      enabled: isEitaaFeatureEnabled(),
      configured: Boolean(getEitaaBotToken()),
      autoRegistrationEnabled: isEitaaAutoRegistrationEnabled(),
      writeAccessPromptEnabled: isEitaaWriteAccessPromptEnabled(),
      appUsername: appUsername || null,
      supportId: supportId || null,
      supportUrl: supportId ? `https://eitaa.com/${supportId}` : null,
      appUrl: appUsername ? `https://eitaa.com/${appUsername}` : null,
      miniAppUrl: getEitaaMiniAppUrl(),
      termsUrl: '/eitaa/trust',
    });
  });

  // Public Eitaa Mini-Apps policy & SDK compliance metadata (zero secrets).
  app.get('/api/eitaa/compliance', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.json({
      enabled: isEitaaFeatureEnabled(),
      authMethod: 'initData_hmac_sha256',
      autoRegistration: isEitaaAutoRegistrationEnabled(),
      trustsInitDataUnsafe: false,
      writeAccessPolicy: isEitaaWriteAccessPromptEnabled() ? 'optional_opt_in' : 'disabled',
      iframeScope: '/eitaa',
      sdkScript: 'https://developer.eitaa.com/eitaa-web-app.js',
      supportedSdkMethods: [
        'ready',
        'expand',
        'close',
        'BackButton',
        'HapticFeedback',
        'setHeaderColor',
        'setBackgroundColor',
        'openEitaaLink',
        'requestWriteAccess',
        'safeAreaInset',
        'themeParams',
      ],
      termsPath: '/eitaa/trust',
      supportId: getEitaaSupportId() || null,
    });
  });

  // Official Eitaa Mini-App preload authentication via server-side HMAC-SHA256 verification.
  app.post('/api/auth/eitaa', eitaaAuthLimiter, async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const initDataRaw = typeof req.body?.initData === 'string' ? req.body.initData.trim() : '';
      const verified = verifyEitaaInitData(initDataRaw);
      if (verified.ok === false) {
        const status = verified.code === 'bot_token_unconfigured' ? 503 : 401;
        return res.status(status).json({ code: verified.code, error: verified.message });
      }

      if (!isEitaaFeatureEnabled()) {
        return res.status(503).json({
          code: 'eitaa_disabled',
          error: 'ورود از طریق برنامک ایتا موقتاً غیرفعال است.',
        });
      }

      // Refuse suspended accounts before mutating timestamps or issuing any session/token.
      const existingRow = await findUserRowByEitaaId(store, verified.data.user.id);
      if (existingRow) {
        const existingProfile = (existingRow.profile || {}) as Record<string, unknown>;
        if (existingProfile.isSuspended === true) {
          return res.status(403).json({
            code: 'account_suspended',
            error: 'این حساب کاربری توسط مدیریت مسدود شده است.',
          });
        }
      } else if (!isEitaaAutoRegistrationEnabled()) {
        return res.status(403).json({
          code: 'registration_disabled',
          error: 'ثبت‌نام خودکار کاربران جدید از طریق ایتا موقتاً غیرفعال است.',
        });
      }

      const { row, isNew } = await findOrCreateEitaaUser(store, verified.data.user);
      if (isNew && eitaaBot) {
        void eitaaBot.sendWelcomeIfEligible({
          chatId: verified.data.user.id,
          allowsWriteToPm: verified.data.user.allowsWriteToPm,
        });
      }
      markUserActive(row.username);

      const profile = (row.profile || {}) as Record<string, unknown>;
      const displayName = String(profile.displayName || row.username);

      // Regenerate session cookie to prevent session fixation (harmless if blocked inside iframe).
      await regenerateSessionUser(req, { username: row.username, displayName });

      // Issue stateless Bearer + refresh tokens (works reliably in Web Eitaa iframe).
      const issued = await issueAccessToken(store, row.username);
      const refresh = await issueRefreshToken(store, row.username);

      // Audit-safe log: never store raw initData or bot token.
      void logActivity(
        req,
        isNew ? 'Eitaa Register' : 'Eitaa Login',
        { username: row.username, platform: 'eitaa', automatic: true },
        store,
      ).catch(() => undefined);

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

      const khimeCodeInfo = await ensureOwnEitaaKhimeCode(store, row).catch(() => ({
        eligible: false,
        claimed: false,
        code: null as string | null,
      }));

      res.json({
        success: true,
        isNew,
        autoRegistered: isNew,
        needsOnboarding: false,
        startParam: verified.data.startParam || null,
        user: {
          id: row.id || null,
          ...sanitizePublicProfile(profile),
          ...(khimeCodeInfo.code ? { khimeCode: khimeCodeInfo.code } : {}),
        },
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
    } catch (err) {
      console.error('[auth/eitaa]', err instanceof Error ? err.message : 'unknown_error');
      res.status(500).json({ code: 'eitaa_auth_failed', error: 'ورود از طریق ایتا با خطا مواجه شد.' });
    }
  });

  // Check custom username availability during Eitaa onboarding.
  app.get('/api/eitaa/check-username', eitaaProfileLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب ایتا شوید.');
    }
    const candidate = String(req.query?.username || '').trim();
    if (!candidate) {
      return res.status(400).json({ available: false, reason: 'invalid', message: 'نام کاربری را وارد کنید.' });
    }
    const check = await isUsernameAvailable(store, candidate, { currentUsername: user.username });
    res.json({
      available: check.available,
      reason: check.reason || null,
      message: check.available
        ? 'این نام کاربری آزاد است.'
        : check.reason === 'taken'
          ? 'این نام کاربری قبلاً انتخاب شده است.'
          : check.validation && 'message' in check.validation
            ? check.validation.message
            : 'نام کاربری نامعتبر است.',
    });
  });

  // Complete first-time Eitaa Mini-App registration profile (optional display name / username edit).
  app.post('/api/eitaa/complete-profile', eitaaProfileLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب ایتا شوید.');
    }
    try {
      const skip = req.body?.skip === true;
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : undefined;
      const customUsername = typeof req.body?.username === 'string' ? req.body.username : undefined;

      const result = await completeEitaaOnboarding(store, user.username, {
        displayName,
        customUsername,
        skip,
      });
      if (result.ok === false) {
        return res.status(result.status).json({ code: result.code, error: result.message });
      }

      const profile = (result.row.profile || {}) as Record<string, unknown>;
      const finalDisplayName = String(profile.displayName || result.row.username);
      if (req.session?.user) {
        req.session.user = { username: result.row.username, displayName: finalDisplayName };
      }

      const khimeCodeInfo = await ensureOwnEitaaKhimeCode(store, result.row).catch(() => ({
        eligible: false,
        claimed: false,
        code: null as string | null,
      }));

      res.json({
        success: true,
        renamed: result.renamed,
        user: {
          id: result.row.id || null,
          ...sanitizePublicProfile(profile),
          ...(khimeCodeInfo.code ? { khimeCode: khimeCodeInfo.code } : {}),
        },
      });
    } catch (err) {
      console.error('[eitaa/complete-profile]', err instanceof Error ? err.message : 'unknown_error');
      res.status(500).json({ code: 'complete_profile_failed', error: 'ذخیره اطلاعات پروفایل انجام نشد.' });
    }
  });

  // Clean logout inside `/eitaa`: revokes access & refresh tokens without leaving the Mini-App shell.
  app.post('/api/eitaa/logout', eitaaAuthLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const logoutUser = getRequestUser(req)?.username || null;
    const pushEndpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    const pushDeviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    if (logoutUser && (pushEndpoint || pushDeviceId)) {
      await deactivatePushDevice(store, logoutUser, {
        ...(pushEndpoint ? { endpoint: pushEndpoint } : {}),
        ...(pushDeviceId ? { deviceId: pushDeviceId } : {}),
        reason: 'eitaa_logout',
      }).catch(() => false);
    }
    const token = extractBearerToken(req.headers.authorization);
    if (token) {
      await revokeAccessToken(store, token).catch(() => undefined);
    }
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    if (refreshToken) {
      await revokeRefreshToken(store, refreshToken).catch(() => undefined);
    }
    if (req.session && typeof req.session.destroy === 'function') {
      req.session.destroy(() => {
        res.json({ success: true });
      });
      return;
    }
    res.json({ success: true });
  });

  // Explicit opt-in / opt-out toggle for Eitaa bot notifications (Clause 10 compliant).
  app.post('/api/eitaa/write-access', eitaaProfileLimiter, async (req, res) => {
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

  // Retrieve the authenticated Eitaa user's own unique personal Khime code (zero cross-user leakage).
  app.get('/api/eitaa/khime-code', eitaaProfileLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب ایتا شوید.');
    }
    const row = await resolveUserRowByIdentifier(store, user.username);
    if (!row) {
      return sendApiError(res, 404, 'not_found', 'حساب کاربری یافت نشد.');
    }
    if ((row.profile as Record<string, unknown> | undefined)?.isSuspended === true) {
      return res.status(403).json({
        code: 'account_suspended',
        error: 'این حساب کاربری توسط مدیریت مسدود شده است.',
      });
    }
    const info = await ensureOwnEitaaKhimeCode(store, row);
    res.json({
      success: true,
      eligible: info.eligible,
      claimed: info.claimed,
      code: info.code,
    });
  });

  // Khime code is permanent and immutable (created once like a National ID).
  app.post('/api/eitaa/khime-code/rotate', eitaaLinkLimiter, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      code: 'immutable_code',
      error: 'کد خیمه برای هر حساب ثابت و یکتاست و قابل تغییر یا ابطال نیست.',
    });
  });

  // Return permanent Khime code for an Eitaa user (without expiring or rotating).
  app.post('/api/eitaa/link-code', eitaaLinkLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا وارد حساب ایتا شوید.');
    }
    const row = await resolveUserRowByIdentifier(store, user.username);
    if ((row?.profile as Record<string, unknown> | undefined)?.isSuspended === true) {
      return res.status(403).json({
        code: 'account_suspended',
        error: 'این حساب کاربری توسط مدیریت مسدود شده است.',
      });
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

  // Redeem permanent Khime code inside the standalone OTP Khime app to become a "کاربر انتقالی از ایتا".
  app.post('/api/eitaa/link-account', eitaaLinkLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getRequestUser(req);
    if (!user?.username) {
      return sendApiError(res, 401, 'unauthorized', 'ابتدا با شماره موبایل وارد حساب خیمه شوید.');
    }
    const targetRow = await resolveUserRowByIdentifier(store, user.username);
    if (!targetRow) {
      return sendApiError(res, 404, 'not_found', 'حساب کاربری یافت نشد.');
    }
    const targetProfile = (targetRow.profile || {}) as Record<string, unknown>;
    if (targetProfile.isSuspended === true) {
      return res.status(403).json({
        code: 'account_suspended',
        error: 'این حساب کاربری توسط مدیریت مسدود شده است.',
      });
    }
    if (!targetProfile.phone && targetProfile.signupSource === 'eitaa') {
      return res.status(400).json({
        code: 'otp_account_required',
        error: 'برای انتقال حساب، این کد خیمه را پس از ورود با شماره موبایل ثبت کنید.',
      });
    }

    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const ipKey = trustedRateLimitKeyGenerator(req);
    const result = await redeemEitaaLinkCode(store, code, targetRow.username, { ipKey });
    if (result.ok === false) {
      return res.status(result.status || 400).json({ code: result.code, error: result.message });
    }
    res.json({
      success: true,
      mergedPlaylists: result.mergedPlaylists,
      mergedFavorites: result.mergedFavorites,
      mergedHistory: result.mergedHistory,
      eitaaUsername: result.eitaaUsername,
      khimeCode: result.khimeCode,
      transitionalFromEitaa: true,
    });
  });
}
