/**
 * Pre-registration OTP, admin user import, leaderboard, database export/import.
 */

import type express from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import {
  createOtpUserRow,
  finalizePreRegistrationAppLogin,
  signupSourceLabel,
  SIGNUP_SOURCE_PRE_REGISTRATION,
} from '../services/otpUserRegistration';
import {
  findUserRowByPhone,
  safePublicUsername,
  waitForPhoneUsernameMigration,
} from '../services/usernameService';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import { normalizePhone, isValidIranMobile } from '../../src/shared/phoneNormalize';
import { consumeMobileVerified, clearVerifiedMobile } from '../utils/otpStore';
import { issueAccessToken } from '../utils/accessToken';
import { issueRefreshToken } from '../utils/refreshToken';
import { sendApiError } from '../utils/http';
import {
  hashFmPassword,
  isBcryptHash,
  sanitizeAppConfigForExport,
  sanitizeUserProfileForExport,
} from '../utils/fmPassword';

type Deps = {
  store: MontiboxDataStore;
  profileColors: string[];
  isAdmin: (req: Request) => boolean;
  ownerAuthenticate: (req: Request, res: Response, next: () => void) => void;
  logActivity: (req: Request, action: string, details?: unknown) => Promise<void> | void;
  bumpPlatformMetric: (store: MontiboxDataStore, key: string, delta: number) => Promise<void>;
};

function stripBinaryFromRow(row: UserRow): UserRow {
  const { profileFiles: _pf, profile, ...rest } = row;
  return {
    ...rest,
    profile: sanitizeUserProfileForExport(profile),
  } as UserRow;
}

function restoreBinaryFromRow(row: UserRow): UserRow {
  return row;
}

export function registerPreRegistrationRoutes(app: express.Express, deps: Deps) {
  const { store, profileColors, isAdmin, ownerAuthenticate, logActivity, bumpPlatformMetric } = deps;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 256 * 1024 * 1024 } });

  /** External landing: OTP verified ? save name as pre-registration (no app login yet). */
  app.post('/api/auth/pre-register-otp', async (req, res) => {
    try {
      const mobile = normalizePhone(String(req.body?.mobile || '').trim());
      const displayName = String(req.body?.displayName || '').trim();

      if (!mobile || !displayName || !isValidIranMobile(mobile)) {
        return sendApiError(res, 400, 'bad_request', 'شماره موبایل معتبر و نام الزامی هستند.');
      }
      const consumedServerFlag = await consumeMobileVerified(mobile, 'pre_register');
      const sessionMatches = req.session.verifiedMobile === mobile && req.session.verifiedMobilePurpose === 'pre_register';
      if (!consumedServerFlag && !sessionMatches) {
        return sendApiError(res, 400, 'bad_request', 'شماره موبایل برای پیش‌ثبت‌نام تایید نشده است.');
      }
      delete req.session.verifiedMobile;
      delete req.session.verifiedMobilePurpose;
      await waitForPhoneUsernameMigration();
      if (await findUserRowByPhone(store, mobile)) {
        return sendApiError(res, 409, 'conflict', 'این شماره قبلاً ثبت شده است.');
      }

      const color = profileColors[Math.floor(Math.random() * profileColors.length)];
      const row = await createOtpUserRow(store, mobile, displayName, color, SIGNUP_SOURCE_PRE_REGISTRATION);
      await store.saveUserRow(row);

      await clearVerifiedMobile(mobile);

      await logActivity(req, 'Pre-register (OTP)', { username: row.username });
      void bumpPlatformMetric(store, 'preRegistrations', 1).catch(() => undefined);

      res.json({
        success: true,
        preRegistered: true,
        signupSource: SIGNUP_SOURCE_PRE_REGISTRATION,
        message: 'پیش‌ثبت‌نام با موفقیت انجام شد.',
      });
    } catch (err) {
      console.error('[auth/pre-register-otp]', err instanceof Error ? err.message : 'unknown');
      sendApiError(res, 500, 'internal', 'خطایی در پیش‌ثبت‌نام رخ داد.');
    }
  });

  /** Admin: bulk pre-register without OTP (campaign / import). */
  app.post('/api/admin/users/pre-register', async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    try {
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      if (entries.length === 0) {
        return res.status(400).json({ error: 'entries array required' });
      }
      await waitForPhoneUsernameMigration();
      const results: { mobile: string; username?: string; ok: boolean; error?: string }[] = [];
      for (const entry of entries) {
        const mobile = normalizePhone(String(entry?.mobile || '').trim());
        const displayName = String(entry?.displayName || '').trim();
        if (!mobile || !displayName) {
          results.push({ mobile: mobile || '?', ok: false, error: 'missing fields' });
          continue;
        }
        if (await findUserRowByPhone(store, mobile)) {
          results.push({ mobile, ok: false, error: 'already exists' });
          continue;
        }
        const color = profileColors[Math.floor(Math.random() * profileColors.length)];
        const row = await createOtpUserRow(store, mobile, displayName, color, SIGNUP_SOURCE_PRE_REGISTRATION);
        await store.saveUserRow(row);
        results.push({ mobile, username: row.username, ok: true });
      }
      res.json({ success: true, results });
    } catch (err) {
      console.error('[admin/users/pre-register]', err);
      res.status(500).json({ error: 'pre_register_failed' });
    }
  });

  /** Top listeners / plays — admin dashboard cards (shared with analytics). */
  app.get('/api/admin/users/leaderboard', async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const { buildUserListeningLeaderboard } = await import('../services/userListeningLeaderboard');
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const data = await buildUserListeningLeaderboard(store, { limit, includeZeros: false });
      res.json({
        scope: data.scope,
        topByListenTime: data.topByListenTime,
        topByPlays: data.topByPlays,
        totals: data.totals,
        generatedAt: data.generatedAt,
      });
    } catch (err) {
      console.error('[admin/users/leaderboard]', err);
      res.status(500).json({ error: 'leaderboard_failed' });
    }
  });

  /** Full database snapshot as JSON download (Owner only; secrets redacted). */
  app.get('/api/admin/database/export', ownerAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const usernames = await store.listUsernames();
      const users: UserRow[] = [];
      for (const u of usernames) {
        const row = await store.getUserRow(u);
        if (row) users.push(stripBinaryFromRow(row));
      }
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        mongo: store.mongo,
        users,
        appConfig: sanitizeAppConfigForExport(store.appConfig as unknown as Record<string, unknown>),
        notifications: store.notifications,
      };
      const filename = `khime-db-export-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(JSON.stringify(payload, null, 2));
    } catch (err) {
      console.error('[admin/database/export]', err);
      res.status(500).json({ error: 'export_failed' });
    }
  });

  /** Import snapshot — upserts users without deleting missing users (Owner only). */
  app.post('/api/admin/database/import', ownerAuthenticate, upload.single('file'), async (req, res) => {
    try {
      const raw = req.file?.buffer?.toString('utf-8') || String(req.body?.json || '');
      if (!raw.trim()) return res.status(400).json({ error: 'file or json body required' });

      const data = JSON.parse(raw) as {
        users?: UserRow[];
        appConfig?: Record<string, unknown>;
        notifications?: unknown[];
      };
      let imported = 0;
      for (const row of data.users || []) {
        if (!row?.username) continue;
        const existing = await store.getUserRow(row.username).catch(() => null);
        const incomingProfile = (row.profile && typeof row.profile === 'object')
          ? { ...(row.profile as Record<string, unknown>) }
          : {};
        const existingProfile = (existing?.profile && typeof existing.profile === 'object')
          ? (existing.profile as Record<string, unknown>)
          : {};
        // Preserve existing credentials when omitted by sanitized exports
        if (incomingProfile.password === undefined && existingProfile.password !== undefined) {
          incomingProfile.password = existingProfile.password;
        }
        if (incomingProfile.twoFactorSecret === undefined && existingProfile.twoFactorSecret !== undefined) {
          incomingProfile.twoFactorSecret = existingProfile.twoFactorSecret;
        }
        await store.saveUserRow(restoreBinaryFromRow({ ...row, profile: incomingProfile }));
        imported += 1;
      }
      if (data.appConfig && typeof data.appConfig === 'object') {
        const incomingCfg = { ...data.appConfig };
        delete incomingCfg.fmPasswordConfigured;
        delete incomingCfg.fmPasswordHash;
        const prevFmPassword = store.appConfig.fmPassword;
        let nextFmPassword = prevFmPassword;
        if (typeof incomingCfg.fmPassword === 'string' && incomingCfg.fmPassword.trim().length > 0) {
          nextFmPassword = isBcryptHash(incomingCfg.fmPassword)
            ? incomingCfg.fmPassword
            : await hashFmPassword(incomingCfg.fmPassword);
        }
        delete incomingCfg.fmPassword;
        store.appConfig = {
          ...store.appConfig,
          ...incomingCfg,
          fmPassword: nextFmPassword,
        };
        await store.saveAppConfigAsync();
      }
      if (Array.isArray(data.notifications)) {
        store.notifications = data.notifications;
        await store.saveNotifications();
      }
      res.json({ success: true, importedUsers: imported });
    } catch (err) {
      console.error('[admin/database/import]', err);
      res.status(500).json({ error: 'import_failed' });
    }
  });
}

/** Call from verify-otp handler after OTP success when user exists. */
export async function completeOtpLoginResponse(
  store: MontiboxDataStore,
  row: UserRow,
  mobile: string,
  req: Request,
  res: Response,
  logActivity: Deps['logActivity'],
  bumpPlatformMetric: Deps['bumpPlatformMetric'],
) {
  const profile = { ...(row.profile as Record<string, unknown>) };
  if (!profile.phone) profile.phone = mobile;
  const canonicalUsername = row.username;
  const publicHandle = safePublicUsername(profile, canonicalUsername);
  profile.username = canonicalUsername;
  profile.publicUsername = publicHandle;
  row.profile = profile;

  const welcomePreRegistration = await finalizePreRegistrationAppLogin(store, row);

  void logActivity(req, 'Login (OTP)', { username: canonicalUsername });
  void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
  void import('../services/campaignAnalytics')
    .then(({ bumpCampaignMetric, touchCampaignUser }) => {
      void bumpCampaignMetric(store, 'logins', 1).catch(() => undefined);
      void touchCampaignUser(store, canonicalUsername).catch(() => undefined);
    })
    .catch(() => undefined);
  const issued = await issueAccessToken(store, canonicalUsername);
  const refresh = await issueRefreshToken(store, canonicalUsername);

  // Regenerate session ID to prevent session fixation
  return new Promise<void>((resolve) => {
    req.session.regenerate((err) => {
      if (err) console.error('[auth] session regenerate error:', err);
      req.session.user = {
        username: canonicalUsername,
        displayName: String(profile.displayName || publicHandle),
      };
      res.json({
        success: true,
        exists: true,
        user: {
          username: publicHandle,
          displayName: String(profile.displayName || publicHandle),
        },
        signupSource: profile.signupSource || 'app',
        signupLabel: signupSourceLabel(String(profile.signupSource || 'app')),
        welcomePreRegistration,
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
      resolve();
    });
  });
}