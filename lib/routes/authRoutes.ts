import express from 'express';
import bcrypt from 'bcryptjs';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { recordProductEvent } from '../services/productAnalytics';
import {
  getRequestUser,
  getRequestAuthMethod,
  sanitizePublicProfile
} from '../utils/auth';
import { sendApiError } from '../utils/http';
import { deactivatePushDevice } from '../services/notificationPlatform';
import { issueAccessToken, revokeAccessToken, extractBearerToken } from '../utils/accessToken';
import { issueRefreshToken, revokeRefreshToken, resolveRefreshToken } from '../utils/refreshToken';
import { clearVerifiedMobile } from '../utils/otpStore';
import {
  handleHardenedOtpSend,
  handleHardenedOtpVerify,
  normalizeOtpPurpose,
} from '../services/otpOrchestrator';
import { isValidIranMobile, normalizePhone } from '../../src/shared/phoneNormalize';
import { resolveClientIp } from '../security/clientIp';
import { canUseArtistStudio } from '../services/namayehStore';
import {
  ensureNonPhoneUsername,
  findUserRowByPhone,
  isUsernameAvailable,
  registerPhoneIndex,
  resolveUserRowByIdentifier,
  safePublicUsername,
  validateCustomUsername,
  waitForPhoneUsernameMigration,
} from '../services/usernameService';

export type AdminUser = {
  username: string;
  passwordHash: string;
  role: 'owner' | 'limited';
  createdAt: number;
};

export const getAdminUsers = async (store: MontiboxDataStore): Promise<AdminUser[]> => {
  const payload = await store.loadAppDocument<{ admins: AdminUser[] }>('admin_users');
  if (payload && Array.isArray(payload.admins) && payload.admins.length > 0) {
    return payload.admins;
  }
  return [{
    username: 'admin',
    passwordHash: await bcrypt.hash('kheime2026', 10),
    role: 'owner',
    createdAt: Date.now()
  }];
};

export const logActivity = async (req: express.Request, action: string, details: any, store: MontiboxDataStore) => {
  const ip = resolveClientIp(req).ip;
  const log = {
    timestamp: Date.now(),
    username: req.session.user?.username || 'Guest',
    ip,
    userAgent: req.headers['user-agent'],
    action,
    details: typeof details === 'object' ? JSON.stringify(details) : details,
  };
  await store.appendActivity(log);
};

export function registerAuthRoutes(app: express.Express, store: MontiboxDataStore) {
  const authenticate = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = getRequestUser(req);
    if (user?.username) {
      next();
      return;
    }
    sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد — ابتدا با OTP وارد شوید.');
  };

  const profileColors = [
    '#1DB954', '#1ed760', '#509bf5', '#f573a0', '#b49bc8',
    '#f037a5', '#e91429', '#ff6437', '#907efc', '#535353'
  ];

  app.post('/api/auth/register', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const displayName = String(req.body?.displayName || '').trim();
      const phone = String(req.body?.phone || '').trim();
      const referralCode = String(req.body?.referralCode || '').trim();

      if (!username || !password || !displayName || !phone || !referralCode) {
        return res.status(400).json({ code: 'missing_fields', error: 'All fields are required.' });
      }

      const validation = validateCustomUsername(username);
      if ('code' in validation) {
        return res.status(400).json({ code: validation.code, error: validation.message });
      }
      const cleanUsername = validation.username;

      if (password.length < 6) {
        return res.status(400).json({ code: 'weak_password', error: 'Password must be at least 6 characters.' });
      }

      const matchCode = store.appConfig.referralCodes.find(
        (c) => String(c).trim().toLowerCase() === referralCode.toLowerCase()
      );
      if (!matchCode) {
        return res.status(400).json({ code: 'invalid_referral', error: 'Referral code is invalid or expired.' });
      }

      const normPhone = normalizePhone(phone);
      if (!isValidIranMobile(normPhone)) {
        return res.status(400).json({ code: 'invalid_mobile', error: 'Please enter a valid Iranian mobile number.' });
      }

      const avail = await isUsernameAvailable(store, cleanUsername);
      if (!avail.available) {
        return res.status(400).json({ code: 'user_exists', error: 'This username is already taken.' });
      }

      const existingPhoneRow = await findUserRowByPhone(store, normPhone);
      if (existingPhoneRow) {
        return res.status(409).json({ code: 'phone_exists', error: 'An account with this mobile number already exists.' });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const color = profileColors[Math.floor(Math.random() * profileColors.length)];
      const profile = {
        username: cleanUsername,
        publicUsername: cleanUsername,
        displayName,
        phone: normPhone,
        password: passwordHash,
        color,
        createdAt: Date.now(),
        profilePic: null,
      };

      const userRow = store.emptyUser(cleanUsername);
      userRow.profile = profile;
      await store.saveUserRow(userRow);
      await registerPhoneIndex(store, normPhone, cleanUsername).catch(() => undefined);

      req.session.user = { username: cleanUsername, displayName };
      void logActivity(req, 'Register', { username: cleanUsername }, store);
      void bumpPlatformMetric(store, 'registrations', 1).catch(() => undefined);
      void recordProductEvent(store, {
        event: 'registration_completed',
        req,
        username: cleanUsername,
        path: '/register',
      }).catch(() => undefined);

      const issued = await issueAccessToken(store, cleanUsername);
      const refresh = await issueRefreshToken(store, cleanUsername);
      res.json({
        success: true,
        user: req.session.user,
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
      return;
    } catch (err: any) {
      console.error('[auth/register]', err);
      res.status(500).json({
        code: 'register_failed',
        error: 'Could not create your account right now. Try again or contact support.',
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!username) {
        return res.status(400).json({ code: 'username_required', error: 'Username is required.' });
      }
      if (!password) {
        return res.status(400).json({ code: 'password_required', error: 'Password is required.' });
      }

      const row = await resolveUserRowByIdentifier(store, username);
      if (!row) {
        return res.status(401).json({ code: 'user_not_found', error: 'No account exists with that username.' });
      }

      const profile = row.profile as any;
      const match = await bcrypt.compare(password, profile.password);
      if (!match) {
        return res.status(401).json({ code: 'invalid_password', error: 'Wrong password for this account.' });
      }

      req.session.user = { username: row.username, displayName: profile.displayName };
      void logActivity(req, 'Login', { username: row.username }, store);
      void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
      const issued = await issueAccessToken(store, row.username);
      const refresh = await issueRefreshToken(store, row.username);
      res.json({
        success: true,
        user: req.session.user,
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
    } catch (err: any) {
      console.error('[auth/login]', err);
      res.status(500).json({
        code: 'login_failed',
        error: 'Could not sign you in right now. Try again or contact support.',
      });
    }
  });

  // Exchange a refresh token for a fresh access token. The refresh token is rotated
  // (old one revoked, a new one issued) so an active client stays signed in well beyond
  // the access-token TTL — and each call re-extends the refresh window. Stateless
  // session cookie is NOT required, which is exactly the mobile case.
  app.post('/api/auth/refresh', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const refreshToken = String(req.body?.refreshToken || '').trim()
        || extractBearerToken(req.headers.authorization) || '';
      if (!refreshToken) {
        return res.status(400).json({ code: 'refresh_token_required', error: 'Refresh token is required.' });
      }
      const resolved = await resolveRefreshToken(store, refreshToken);
      if (!resolved) {
        return res.status(401).json({ code: 'invalid_refresh_token', error: 'Refresh token is invalid or expired. Please sign in again.' });
      }
      const row = await store.getUserRow(resolved.username);
      if (!row) {
        // User was deleted — invalidate the token so it can't be reused.
        await revokeRefreshToken(store, refreshToken).catch(() => undefined);
        return res.status(401).json({ code: 'user_not_found', error: 'Account no longer exists.' });
      }
      const profile = row.profile as Record<string, unknown>;
      if (profile.isSuspended === true) {
        await revokeRefreshToken(store, refreshToken).catch(() => undefined);
        return res.status(403).json({
          code: 'account_suspended',
          error: 'این حساب کاربری توسط مدیریت مسدود شده است.',
        });
      }

      // Rotate: revoke the presented refresh token and issue a new pair.
      await revokeRefreshToken(store, refreshToken).catch(() => undefined);
      const issued = await issueAccessToken(store, resolved.username);
      const refresh = await issueRefreshToken(store, resolved.username);

      // Refresh the cookie session too, so cookie-based clients stay in sync.
      req.session.user = { username: resolved.username, displayName: String(profile.displayName || resolved.username) };

      res.json({
        success: true,
        user: req.session.user,
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
    } catch (err) {
      console.error('[auth/refresh]', err);
      res.status(500).json({ code: 'refresh_failed', error: 'Could not refresh the session right now.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const logoutUser = getRequestUser(req)?.username || null;
    const pushEndpoint = typeof req.body?.endpoint === 'string'
      ? req.body.endpoint.trim()
      : typeof req.body?.pushEndpoint === 'string'
        ? req.body.pushEndpoint.trim()
        : '';
    const pushDeviceId = typeof req.body?.deviceId === 'string'
      ? req.body.deviceId.trim()
      : typeof req.body?.pushDeviceId === 'string'
        ? req.body.pushDeviceId.trim()
        : '';
    const pushToken = typeof req.body?.pushToken === 'string' ? req.body.pushToken.trim() : '';
    if (logoutUser && (pushEndpoint || pushDeviceId || pushToken || req.body?.allPushDevices === true)) {
      await deactivatePushDevice(store, logoutUser, {
        ...(pushEndpoint ? { endpoint: pushEndpoint } : {}),
        ...(pushDeviceId ? { deviceId: pushDeviceId } : {}),
        ...(pushToken ? { token: pushToken } : {}),
        ...(req.body?.allPushDevices === true ? { allForUser: true } : {}),
        reason: 'auth_logout',
      }).catch(() => false);
    }
    const token = extractBearerToken(req.headers.authorization);
    if (token) {
      try {
        await revokeAccessToken(store, token);
      } catch (e) {
        console.warn('[auth/logout] revoke token', e);
      }
    }
    // Also revoke the refresh token if the client sent one, so it can't be used to
    // silently re-authenticate after an explicit logout.
    const refreshToken = String(req.body?.refreshToken || '').trim();
    if (refreshToken) {
      try {
        await revokeRefreshToken(store, refreshToken);
      } catch (e) {
        console.warn('[auth/logout] revoke refresh token', e);
      }
    }
    const c = req.session?.cookie;
    req.session.destroy((err) => {
      if (err) console.error('[auth] session destroy', err);
      if (c) {
        res.clearCookie((c as any).name || 'connect.sid', {
          path: c.path,
          httpOnly: c.httpOnly,
          secure: Boolean(c.secure),
          sameSite: c.sameSite as 'strict' | 'lax' | 'none' | undefined,
        });
      } else {
        res.clearCookie('connect.sid', { path: '/', httpOnly: true });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true });
    });
  });

  app.get('/api/auth/session', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    const sid = req.sessionID;
    const sessionUser = getRequestUser(req);
    if (!sessionUser?.username) {
      return res.json({
        authenticated: false,
        authMethod: null,
        sessionId: sid,
        user: null,
        adminRole: null,
      });
    }
    let row = await resolveUserRowByIdentifier(store, sessionUser.username);
    if (!row) {
      return sendApiError(res, 401, 'unauthorized', 'نشست نامعتبر — دوباره وارد شوید');
    }
    row = await ensureNonPhoneUsername(store, row);
    if (req.session.user && req.session.user.username !== row.username) {
      req.session.user.username = row.username;
    }
    const profile = sanitizePublicProfile(row.profile as Record<string, unknown>);
    let isAdmin = !!(req.session.adminRole || row.username === 'admin');
    if (!isAdmin) {
      const admins = await getAdminUsers(store);
      isAdmin = admins.some((a) => a.username === row.username);
    }
    res.json({
      authenticated: true,
      authMethod: getRequestAuthMethod(req) || 'session_cookie',
      sessionId: sid,
      adminRole: req.session.adminRole || null,
      user: {
        id: row.id,
        ...profile,
        isAdmin,
        canUseArtistStudio: canUseArtistStudio(profile, isAdmin),
      },
      ...(req.query.issueToken === '1' && getRequestAuthMethod(req) === 'session_cookie'
        ? await (async () => {
            const issued = await issueAccessToken(store, row.username);
            return { accessToken: issued.token, tokenType: 'Bearer', expiresAt: issued.expiresAt };
          })()
        : {}),
    });
  });

  app.post('/api/auth/otp/send', async (req, res) => {
    try {
      const action = normalizeOtpPurpose(req.body?.action, 'login');
      const result = await handleHardenedOtpSend(req, {
        operation: 'legacy_otp_send',
        rawPhone: req.body?.phone ?? req.body?.mobile,
        purpose: action,
        digits: 5,
      });
      if (result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      // Never return debugCode or account-existence hints (anti-enumeration)
      res.status(result.httpStatus).json(result.body);
    } catch (err) {
      console.error('[otp/send] unexpected error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'otp_send_failed' });
    }
  });

  app.post('/api/auth/otp/verify', async (req, res) => {
    try {
      const action = normalizeOtpPurpose(req.body?.action, 'login');
      const verifyResult = await handleHardenedOtpVerify(req, {
        operation: 'legacy_otp_verify',
        rawPhone: req.body?.phone ?? req.body?.mobile,
        rawCode: req.body?.code,
        purpose: action,
      });
      if (!verifyResult.ok) {
        return res.status(verifyResult.httpStatus).json(verifyResult.body);
      }

      const normPhone = verifyResult.mobile;

      if (action === 'login') {
        await waitForPhoneUsernameMigration();
        let row = await findUserRowByPhone(store, normPhone);
        if (row) {
          row = await ensureNonPhoneUsername(store, row);
          const profile = (row.profile || {}) as Record<string, unknown>;
          const canonicalUsername = row.username;
          const publicHandle = safePublicUsername(profile, canonicalUsername);
          const displayName = String(profile.displayName || publicHandle);
          await clearVerifiedMobile(normPhone);
          req.session.user = { username: canonicalUsername, displayName };
          void logActivity(req, 'OTP Login', { username: canonicalUsername }, store);
          void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
          const issued = await issueAccessToken(store, canonicalUsername);
          const refresh = await issueRefreshToken(store, canonicalUsername);
          return res.json({
            success: true,
            authenticated: true,
            user: { username: publicHandle, displayName },
            accessToken: issued.token,
            tokenType: 'Bearer',
            expiresAt: issued.expiresAt,
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt,
          });
        }
        // Uniform error when account does not exist post-verification
        return res.status(400).json({ error: 'invalid_code', message: 'کد وارد شده نامعتبر یا منقضی شده است.' });
      }

      res.json({ success: true, verified: true });
    } catch (err) {
      console.error('[otp/verify] unexpected error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'otp_verify_failed' });
    }
  });

  app.post('/api/auth/token/issue', authenticate, async (req, res) => {
    try {
      const user = getRequestUser(req);
      if (!user?.username) {
        return sendApiError(res, 401, 'unauthorized', 'Session user not found');
      }
      const issued = await issueAccessToken(store, user.username);
      const refresh = await issueRefreshToken(store, user.username);
      res.json({
        success: true,
        accessToken: issued.token,
        tokenType: 'Bearer',
        expiresAt: issued.expiresAt,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      });
    } catch (err) {
      console.error('[auth/token/issue]', err);
      res.status(500).json({ error: 'token_issue_failed' });
    }
  });

  app.post('/api/auth/token/revoke', authenticate, async (req, res) => {
    try {
      const token = extractBearerToken(req.headers.authorization) || String(req.body?.accessToken || '').trim();
      if (!token) {
        return res.status(400).json({ error: 'token_required' });
      }
      const ok = await revokeAccessToken(store, token);
      res.json({ success: ok });
    } catch (err) {
      console.error('[auth/token/revoke]', err);
      res.status(500).json({ error: 'token_revoke_failed' });
    }
  });
}
