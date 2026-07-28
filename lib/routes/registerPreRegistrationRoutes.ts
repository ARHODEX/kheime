/**
 * Pre-registration OTP, admin user import, leaderboard, database export/import.
 */

import type express from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import {
  buildOtpUserRow,
  finalizePreRegistrationAppLogin,
  signupSourceLabel,
  summarizeListeningHistory,
  SIGNUP_SOURCE_PRE_REGISTRATION,
} from '../services/otpUserRegistration';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import { normalizePhone } from '../../src/shared/phoneNormalize';
import { isMobileVerified, clearVerifiedMobile } from '../utils/otpStore';
import { issueAccessToken } from '../utils/accessToken';
import { issueRefreshToken } from '../utils/refreshToken';
import { sendApiError } from '../utils/http';

type Deps = {
  store: MontiboxDataStore;
  profileColors: string[];
  isAdmin: (req: Request) => boolean;
  logActivity: (req: Request, action: string, details?: unknown) => Promise<void> | void;
  bumpPlatformMetric: (store: MontiboxDataStore, key: string, delta: number) => Promise<void>;
};

function stripBinaryFromRow(row: UserRow): UserRow {
  const { profileFiles: _pf, ...rest } = row;
  return rest as UserRow;
}

function restoreBinaryFromRow(row: UserRow): UserRow {
  return row;
}

export function registerPreRegistrationRoutes(app: express.Express, deps: Deps) {
  const { store, profileColors, isAdmin, logActivity, bumpPlatformMetric } = deps;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 256 * 1024 * 1024 } });

  /** External landing: OTP verified ? save name as pre-registration (no app login yet). */
  app.post('/api/auth/pre-register-otp', async (req, res) => {
    try {
      const mobile = normalizePhone(String(req.body?.mobile || '').trim());
      const displayName = String(req.body?.displayName || '').trim();

      if (!mobile || !displayName) {
        return sendApiError(res, 400, 'bad_request', '????? ?????? ? ??? ?????? ?????.');
      }
      if (!isMobileVerified(mobile) && req.session.verifiedMobile !== mobile) {
        return sendApiError(res, 400, 'bad_request', '????? ?????? ????? ???? ???.');
      }
      if (await store.userExists(mobile)) {
        return sendApiError(res, 409, 'conflict', '??? ????? ?? ??? ??? ??? ???.');
      }

      const color = profileColors[Math.floor(Math.random() * profileColors.length)];
      const row = buildOtpUserRow(mobile, displayName, color, SIGNUP_SOURCE_PRE_REGISTRATION);
      await store.saveUserRow(row);

      clearVerifiedMobile(mobile);
      delete req.session.verifiedMobile;

      await logActivity(req, 'Pre-register (OTP)', { username: mobile });
      void bumpPlatformMetric(store, 'preRegistrations', 1).catch(() => undefined);

      res.json({
        success: true,
        preRegistered: true,
        signupSource: SIGNUP_SOURCE_PRE_REGISTRATION,
        message: '??????????? ?? ?????? ????? ??. ?? ?? ?????????? ??? ??? ?? ???? ????? ???? ????.',
      });
    } catch (err) {
      console.error('[auth/pre-register-otp]', err);
      sendApiError(res, 500, 'internal', '????? ?? ??????????? ?? ???.');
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
      const results: { mobile: string; ok: boolean; error?: string }[] = [];
      for (const entry of entries) {
        const mobile = normalizePhone(String(entry?.mobile || '').trim());
        const displayName = String(entry?.displayName || '').trim();
        if (!mobile || !displayName) {
          results.push({ mobile: mobile || '?', ok: false, error: 'missing fields' });
          continue;
        }
        if (await store.userExists(mobile)) {
          results.push({ mobile, ok: false, error: 'already exists' });
          continue;
        }
        const color = profileColors[Math.floor(Math.random() * profileColors.length)];
        await store.saveUserRow(buildOtpUserRow(mobile, displayName, color, SIGNUP_SOURCE_PRE_REGISTRATION));
        results.push({ mobile, ok: true });
      }
      res.json({ success: true, results });
    } catch (err) {
      console.error('[admin/users/pre-register]', err);
      res.status(500).json({ error: 'pre_register_failed' });
    }
  });

  /** Top listeners / plays � admin dashboard cards. */
  app.get('/api/admin/users/leaderboard', async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const names = await store.listUsernames();
      const scored: {
        username: string;
        displayName: string;
        profilePic: unknown;
        signupSource: string;
        signupLabel: string;
        totalDurationSec: number;
        totalPlays: number;
      }[] = [];

      for (const username of names) {
        const row = await store.getUserRow(username);
        if (!row) continue;
        const profile = row.profile as Record<string, unknown>;
        const history = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
        const { totalDurationSec, totalPlays } = summarizeListeningHistory(history);
        scored.push({
          username: String(profile.username || username),
          displayName: String(profile.displayName || username),
          profilePic: profile.profilePic ?? null,
          signupSource: String(profile.signupSource || 'app'),
          signupLabel: signupSourceLabel(String(profile.signupSource || 'app')),
          totalDurationSec,
          totalPlays,
        });
      }

      res.json({
        topByListenTime: [...scored].sort((a, b) => b.totalDurationSec - a.totalDurationSec).slice(0, limit),
        topByPlays: [...scored].sort((a, b) => b.totalPlays - a.totalPlays).slice(0, limit),
      });
    } catch (err) {
      console.error('[admin/users/leaderboard]', err);
      res.status(500).json({ error: 'leaderboard_failed' });
    }
  });

  /** Full database snapshot as JSON download. */
  app.get('/api/admin/database/export', async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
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
        appConfig: store.appConfig,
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

  /** Import snapshot � upserts users (does not delete missing users). */
  app.post('/api/admin/database/import', upload.single('file'), async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    try {
      const raw = req.file?.buffer?.toString('utf-8') || String(req.body?.json || '');
      if (!raw.trim()) return res.status(400).json({ error: 'file or json body required' });

      const data = JSON.parse(raw) as { users?: UserRow[]; appConfig?: unknown; notifications?: unknown[] };
      let imported = 0;
      for (const row of data.users || []) {
        if (!row?.username) continue;
        await store.saveUserRow(restoreBinaryFromRow(row));
        imported += 1;
      }
      if (data.appConfig && typeof data.appConfig === 'object') {
        store.appConfig = { ...store.appConfig, ...(data.appConfig as object) };
        await store.saveAppConfig();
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
  row.profile = profile;

  const welcomePreRegistration = await finalizePreRegistrationAppLogin(store, row);

  void logActivity(req, 'Login (OTP)', { username: mobile });
  void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
  void import('../services/campaignAnalytics')
    .then(({ bumpCampaignMetric, touchCampaignUser }) => {
      void bumpCampaignMetric(store, 'logins', 1).catch(() => undefined);
      void touchCampaignUser(store, mobile).catch(() => undefined);
    })
    .catch(() => undefined);
  const issued = await issueAccessToken(store, mobile);
  const refresh = await issueRefreshToken(store, mobile);

  // Regenerate session ID to prevent session fixation
  return new Promise<void>((resolve) => {
    req.session.regenerate((err) => {
      if (err) console.error('[auth] session regenerate error:', err);
      req.session.user = {
        username: mobile,
        displayName: String(profile.displayName || mobile),
      };
      res.json({
        success: true,
        exists: true,
        user: req.session.user,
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