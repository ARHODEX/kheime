import type { Request, Response, NextFunction } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { extractBearerToken, resolveAccessToken } from './accessToken';
import { sendApiError } from './http';
import { isPhoneLikeHandle } from '../../src/shared/usernameValidation';

export type SessionUser = {
  username: string;
  displayName?: string;
  profilePic?: string | null;
};

export type AdminAuthContext = {
  username: string;
  displayName?: string;
  role: 'owner' | 'limited';
  authSource: 'env' | 'db';
  issuedAt: number;
};

declare module 'express-serve-static-core' {
  interface Request {
    /** Set when authenticated via Bearer access token (mobile / API clients). */
    authUser?: SessionUser;
    authMethod?: 'session_cookie' | 'bearer_token';
    /** Set when authenticated via Admin Bearer token (iframe / cookie-restricted browsers). */
    adminAuth?: AdminAuthContext;
  }
}

export function getRequestAdmin(req: Request): AdminAuthContext | null {
  if (req.session?.user?.username && req.session.adminRole) {
    return {
      username: req.session.user.username,
      displayName: req.session.user.displayName,
      role: req.session.adminRole,
      authSource: req.session.adminAuthSource === 'env' ? 'env' : 'db',
      issuedAt: Number(req.session.adminIssuedAt || 0),
    };
  }
  if (req.adminAuth?.username && req.adminAuth.role) {
    return req.adminAuth;
  }
  return null;
}

export function getRequestUser(req: Request): SessionUser | null {
  if (req.session?.user?.username) {
    return req.session.user as SessionUser;
  }
  if (req.authUser?.username) {
    return req.authUser;
  }
  if (req.adminAuth?.username) {
    return {
      username: req.adminAuth.username,
      displayName: req.adminAuth.displayName,
    };
  }
  return null;
}

export function getRequestAuthMethod(req: Request): 'session_cookie' | 'bearer_token' | null {
  if (req.authMethod) return req.authMethod;
  if (req.session?.user?.username) return 'session_cookie';
  if (req.authUser?.username) return 'bearer_token';
  if (req.adminAuth?.username) return 'bearer_token';
  return null;
}

// User-existence cache so a session/token can be deauthorized as soon as the account is
// deleted, without a DB hit on every request. Admin delete marks the user gone (instant);
// otherwise the entry self-heals within EXISTENCE_TTL.
const existenceCache = new Map<string, { exists: boolean; ts: number }>();
const EXISTENCE_TTL = 60_000;

/** Call when an account is deleted so any live session/token stops authorizing at once. */
export function markUserDeleted(username: string): void {
  if (username) existenceCache.set(String(username), { exists: false, ts: Date.now() });
}

/** Call when an account is created or signs in so any prior deletion cache entry is cleared at once. */
export function markUserActive(username: string): void {
  if (username) existenceCache.set(String(username), { exists: true, ts: Date.now() });
}

/** Call when an account is renamed so live session cache updates immediately. */
export function markUsernameRenamed(oldUsername: string, newUsername: string): void {
  if (oldUsername) existenceCache.delete(String(oldUsername));
  if (newUsername) existenceCache.set(String(newUsername), { exists: true, ts: Date.now() });
}

async function userStillExists(store: MontiboxDataStore, username: string): Promise<boolean> {
  const cached = existenceCache.get(username);
  if (cached && Date.now() - cached.ts < EXISTENCE_TTL) return cached.exists;
  let exists = true;
  try {
    exists = await store.userExists(username);
  } catch {
    // On a transient store error, fail open (don't lock out valid users).
    exists = true;
  }
  existenceCache.set(username, { exists, ts: Date.now() });
  return exists;
}

/** Attach req.authUser from Authorization: Bearer when no session cookie user. */
export function createAttachAuthUserMiddleware(store: MontiboxDataStore) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      // Admin/owner sessions aren't backed by a deletable user row — leave them alone.
      const isAdminSession = !!req.session?.adminRole || req.session?.user?.username === 'admin';

      if (req.session?.user?.username) {
        const uname = req.session.user.username;
        // A deleted account must stop working immediately — unless it was renamed/migrated via alias.
        if (!isAdminSession && !(await userStillExists(store, uname))) {
          const { resolveUsernameAlias } = await import('../services/namayehStore');
          const aliased = await resolveUsernameAlias(store, uname);
          if (aliased && (await userStillExists(store, aliased))) {
            req.session.user.username = aliased;
            req.authMethod = 'session_cookie';
            return next();
          } else {
            delete req.session.user;
            // Fall through so a fresh Bearer token in the request still authenticates cleanly.
          }
        } else {
          req.authMethod = 'session_cookie';
          return next();
        }
      }
      const token = extractBearerToken(req.headers.authorization);
      if (!token) return next();
      const resolved = await resolveAccessToken(store, token);
      if (!resolved) return next();
      // resolveAccessToken already verified the row exists; refresh the cache.
      existenceCache.set(resolved.username, { exists: true, ts: Date.now() });
      req.authUser = {
        username: resolved.username,
        displayName: resolved.displayName,
      };
      req.authMethod = 'bearer_token';
      if (!req.session.user?.username) {
        req.session.user = {
          username: resolved.username,
          displayName: resolved.displayName,
        };
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Cookie session or Bearer access token. */
export function requireUserSession(req: Request, res: Response, next: NextFunction): void {
  const user = getRequestUser(req);
  if (user?.username) {
    next();
    return;
  }
  sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد — ابتدا با OTP وارد شوید.');
}

export function requireAdminSession(req: Request, res: Response, next: NextFunction): void {
  const admin = getRequestAdmin(req);
  if (admin?.username && admin.role) {
    next();
    return;
  }
  sendApiError(res, 403, 'forbidden', 'دسترسی ادمین لازم است.');
}

export function requireOwnerSession(req: Request, res: Response, next: NextFunction): void {
  const admin = getRequestAdmin(req);
  if (admin?.username && admin.role === 'owner') {
    next();
    return;
  }
  sendApiError(res, 403, 'forbidden', 'دسترسی مالک لازم است.');
}

export function optionalUserSession(_req: Request, _res: Response, next: NextFunction): void {
  next();
}

export function sanitizePublicProfile(profile: Record<string, unknown>): Record<string, unknown> {
  const out = { ...profile };
  delete out.password;
  delete out.phone;
  delete out.legacyUsernames;
  delete out.migratedFromPhone;
  delete out.khimeCode;
  delete out.khimeCodeHash;
  delete out.khimeCodeSalt;
  delete out.khimeCodeIssuedAt;
  delete out.khimeCodeClaimedAt;
  if (isPhoneLikeHandle(out.username)) {
    const pub = typeof out.publicUsername === 'string' && !isPhoneLikeHandle(out.publicUsername)
      ? out.publicUsername
      : undefined;
    if (pub) out.username = pub;
    else delete out.username;
  }
  return out;
}
