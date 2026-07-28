import express from 'express';
import bcrypt from 'bcryptjs';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import {
  getRequestUser,
  getRequestAuthMethod,
  sanitizePublicProfile
} from '../utils/auth';
import { sendApiError } from '../utils/http';
import { issueAccessToken, revokeAccessToken, extractBearerToken } from '../utils/accessToken';
import { issueRefreshToken, revokeRefreshToken, resolveRefreshToken } from '../utils/refreshToken';
import { getPendingOtp, setPendingOtp, clearPendingOtp, markMobileVerified } from '../utils/otpStore';
import { isValidIranMobile, normalizePhone } from '../../src/shared/phoneNormalize';
import { canUseArtistStudio } from '../services/namayehStore';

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
  let ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || req.ip || '127.0.0.1';
  if (Array.isArray(ip)) ip = ip[0];
  if (typeof ip === 'string' && ip.includes(',')) ip = ip.split(',')[0].trim();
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

      if (!/^[a-zA-Z0-9_\u0600-\u06FF\s-]+$/.test(username)) {
        return res.status(400).json({ code: 'invalid_username', error: 'Username must be alphanumeric.' });
      }

      if (username.length < 3 || username.length > 30) {
        return res.status(400).json({ code: 'invalid_username_length', error: 'Username must be 3-30 characters.' });
      }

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

      const exists = await store.userExists(username);
      if (exists) {
        return res.status(400).json({ code: 'user_exists', error: 'This username is already taken.' });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const color = profileColors[Math.floor(Math.random() * profileColors.length)];
      const profile = {
        username,
        displayName,
        phone: normPhone,
        password: passwordHash,
        color,
        createdAt: Date.now(),
        profilePic: null,
      };

      const userRow = store.emptyUser(username);
      userRow.profile = profile;
      await store.saveUserRow(userRow);

      req.session.user = { username, displayName };
      void logActivity(req, 'Register', { username, phone: normPhone }, store);
      void bumpPlatformMetric(store, 'registrations', 1).catch(() => undefined);

      const issued = await issueAccessToken(store, username);
      const refresh = await issueRefreshToken(store, username);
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

      const row = await store.getUserRow(username);
      if (!row) {
        return res.status(401).json({ code: 'user_not_found', error: 'No account exists with that username.' });
      }

      const profile = row.profile as any;
      const match = await bcrypt.compare(password, profile.password);
      if (!match) {
        return res.status(401).json({ code: 'invalid_password', error: 'Wrong password for this account.' });
      }

      req.session.user = { username, displayName: profile.displayName };
      void logActivity(req, 'Login', { username }, store);
      void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
      const issued = await issueAccessToken(store, username);
      const refresh = await issueRefreshToken(store, username);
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
    const row = await store.getUserRow(sessionUser.username);
    if (!row) {
      return sendApiError(res, 401, 'unauthorized', 'نشست نامعتبر — دوباره وارد شوید');
    }
    const profile = sanitizePublicProfile(row.profile as Record<string, unknown>);
    let isAdmin = !!(req.session.adminRole || sessionUser.username === 'admin');
    if (!isAdmin) {
      const admins = await getAdminUsers(store);
      isAdmin = admins.some((a) => a.username === sessionUser.username);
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
            const issued = await issueAccessToken(store, sessionUser.username);
            return { accessToken: issued.token, tokenType: 'Bearer', expiresAt: issued.expiresAt };
          })()
        : {}),
    });
  });

  app.post('/api/auth/otp/send', async (req, res) => {
    try {
      const phone = String(req.body?.phone || '').trim();
      const action = String(req.body?.action || 'login').trim();

      const normPhone = normalizePhone(phone);
      if (!isValidIranMobile(normPhone)) {
        return res.status(400).json({ error: 'invalid_mobile' });
      }

      if (action === 'register') {
        // Handled in register form
      } else {
        // Try finding user by phone
        const usernames = await store.listUsernames();
        let foundUser = false;
        for (const u of usernames) {
          const row = await store.getUserRow(u);
          if (row && (row.profile as any).phone === normPhone) {
            foundUser = true;
            break;
          }
        }
        if (!foundUser) {
          return res.status(400).json({ error: 'user_not_found', message: 'هیچ حسابی با این شماره تلفن وجود ندارد.' });
        }
      }

      const code = Math.floor(100000 + Math.random() * 900000).toString();
      const expires = Date.now() + 120 * 1000;
      await setPendingOtp(normPhone, code, expires);

      console.log(`[OTP] Sent to ${normPhone}: ${code}`);
      res.json({ success: true, debugCode: code });
    } catch (err) {
      console.error('[otp/send]', err);
      res.status(500).json({ error: 'otp_send_failed' });
    }
  });

  app.post('/api/auth/otp/verify', async (req, res) => {
    try {
      const phone = String(req.body?.phone || '').trim();
      const code = String(req.body?.code || '').trim();
      const action = String(req.body?.action || 'login').trim();

      const normPhone = normalizePhone(phone);
      const pending = await getPendingOtp(normPhone);

      if (!pending || pending.mobile !== normPhone || pending.code !== code || Date.now() > pending.expires) {
        return res.status(400).json({ error: 'invalid_code', message: 'کد وارد شده نامعتبر یا منقضی شده است.' });
      }

      await clearPendingOtp(normPhone);
      await markMobileVerified(normPhone);

      if (action === 'login') {
        const usernames = await store.listUsernames();
        let username = '';
        let displayName = '';
        for (const u of usernames) {
          const row = await store.getUserRow(u);
          if (row && (row.profile as any).phone === normPhone) {
            username = u;
            displayName = String((row.profile as any).displayName || u);
            break;
          }
        }

        if (username) {
          req.session.user = { username, displayName };
          void logActivity(req, 'OTP Login', { username }, store);
          void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
          const issued = await issueAccessToken(store, username);
          const refresh = await issueRefreshToken(store, username);
          return res.json({
            success: true,
            authenticated: true,
            user: req.session.user,
            accessToken: issued.token,
            tokenType: 'Bearer',
            expiresAt: issued.expiresAt,
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt,
          });
        }
      }

      res.json({ success: true, verified: true });
    } catch (err) {
      console.error('[otp/verify]', err);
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
