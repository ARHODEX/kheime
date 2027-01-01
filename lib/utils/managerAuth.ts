import path from 'path';
import { createHash, randomBytes } from 'crypto';
import session from 'express-session';
import type { RequestHandler, Request, Response, NextFunction } from 'express';
import MongoStore from 'connect-mongo';
import { FileSessionStore } from '../persistence/fileSessionStore';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { sendApiError } from './http';
import { resolveUserRowByIdentifier } from '../services/usernameService';

// Short-lived cache so we don't hit the DB on every manager request.
// Key = managerUsername, value = { valid, canonicalUsername, ts }
const _managerValidCache = new Map<string, { valid: boolean; canonicalUsername: string; ts: number }>();
const _MANAGER_VALID_TTL = 30_000; // 30 s

export function invalidateCachedManagerValid(username: string): void {
  const key = String(username || '').trim().toLowerCase();
  _managerValidCache.delete(username);
  if (key) _managerValidCache.delete(key);
}

async function isManagerStillValid(store: MontiboxDataStore, username: string): Promise<boolean> {
  const cached = _managerValidCache.get(username);
  if (cached && Date.now() - cached.ts < _MANAGER_VALID_TTL) return cached.valid;
  const row = await resolveUserRowByIdentifier(store, username).catch(() => null);
  const profile = row?.profile as Record<string, unknown> | undefined;
  const valid = !!(profile?.managerProfile);
  const canonicalUsername = row?.username || username;
  _managerValidCache.set(username, { valid, canonicalUsername, ts: Date.now() });
  return valid;
}

export type ManagerPermissions = {
  uploadMusic: boolean;
  uploadNamayeh: boolean;
  editProfile: boolean;
  editLyrics: boolean;
  manageAlbums: boolean;
  editBanner: boolean;
};

export type ManagerProfile = {
  artistUsername: string;
  assignedBy: string;
  assignedAt: number;
  passwordHash: string;
  permissions: ManagerPermissions;
};

type ManagerTokenEntry = {
  managerUsername: string;
  artistUsername: string;
  displayName: string;
  permissions: ManagerPermissions;
  expiresAt: number;
};

const MANAGER_TOKENS_DOC_ID = 'manager_tokens';
const MANAGER_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

function hashManagerToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function extractManagerBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  const token = m?.[1]?.trim();
  return token && token.startsWith('khm_mgr_') ? token : null;
}

export async function issueManagerToken(
  store: MontiboxDataStore,
  payload: Omit<ManagerTokenEntry, 'expiresAt'>,
): Promise<string> {
  const rawToken = `khm_mgr_${randomBytes(32).toString('base64url')}`;
  const hash = hashManagerToken(rawToken);
  const now = Date.now();
  const doc = (await store.loadAppDocument<{ version: 1; tokens: Record<string, ManagerTokenEntry> }>(MANAGER_TOKENS_DOC_ID))
    || { version: 1, tokens: {} };
  const tokens = { ...(doc.tokens || {}) };
  for (const [k, v] of Object.entries(tokens)) {
    if (!v || v.expiresAt <= now) delete tokens[k];
  }
  tokens[hash] = {
    ...payload,
    expiresAt: now + MANAGER_TOKEN_TTL_MS,
  };
  await store.saveAppDocument(MANAGER_TOKENS_DOC_ID, { version: 1, tokens });
  return rawToken;
}

export async function resolveManagerFromRequest(
  store: MontiboxDataStore,
  req: Request,
): Promise<{
  managerUsername: string;
  artistUsername: string;
  displayName: string;
  permissions: ManagerPermissions;
} | null> {
  let rawManager = req.session?.managerUsername as string | undefined;
  let rawArtist = req.session?.artistUsername as string | undefined;
  let displayName = req.session?.managerDisplayName as string | undefined;
  let permissions = (req.session?.managerPermissions || undefined) as ManagerPermissions | undefined;
  let fromBearer = false;

  if (!rawManager || !rawArtist) {
    const token = extractManagerBearer(req);
    if (!token) return null;
    const hash = hashManagerToken(token);
    const doc = await store.loadAppDocument<{ version: 1; tokens: Record<string, ManagerTokenEntry> }>(MANAGER_TOKENS_DOC_ID);
    const entry = doc?.tokens?.[hash];
    if (!entry || entry.expiresAt <= Date.now()) return null;
    rawManager = entry.managerUsername;
    rawArtist = entry.artistUsername;
    displayName = entry.displayName;
    permissions = entry.permissions;
    fromBearer = true;
  }

  // Canonicalize manager & artist usernames across any post-migration aliases
  const [mgrRow, artRow] = await Promise.all([
    resolveUserRowByIdentifier(store, rawManager).catch(() => null),
    resolveUserRowByIdentifier(store, rawArtist).catch(() => null),
  ]);

  const canonicalManager = mgrRow?.username || rawManager;
  const mp = (mgrRow?.profile as Record<string, unknown> | undefined)?.managerProfile as ManagerProfile | undefined;
  const canonicalArtist = artRow?.username || (mp?.artistUsername ? (await resolveUserRowByIdentifier(store, mp.artistUsername).catch(() => null))?.username : undefined) || rawArtist;
  const resolvedDisplayName = String(
    displayName || (mgrRow?.profile as Record<string, unknown> | undefined)?.displayName || canonicalManager,
  );
  const resolvedPerms = (mp?.permissions || permissions || {}) as ManagerPermissions;

  if (req.session && (fromBearer || canonicalManager !== rawManager || canonicalArtist !== rawArtist)) {
    req.session.managerUsername = canonicalManager;
    req.session.artistUsername = canonicalArtist;
    req.session.managerDisplayName = resolvedDisplayName;
    req.session.managerPermissions = resolvedPerms;
  }

  const normalized = {
    managerUsername: canonicalManager,
    artistUsername: canonicalArtist,
    displayName: resolvedDisplayName,
    permissions: resolvedPerms,
  };
  (req as unknown as { _managerAuth?: typeof normalized })._managerAuth = normalized;
  return normalized;
}

export async function revokeManagerBearer(store: MontiboxDataStore, req: Request): Promise<void> {
  const token = extractManagerBearer(req);
  if (!token) return;
  const hash = hashManagerToken(token);
  const doc = await store.loadAppDocument<{ version: 1; tokens: Record<string, ManagerTokenEntry> }>(MANAGER_TOKENS_DOC_ID);
  if (!doc?.tokens?.[hash]) return;
  delete doc.tokens[hash];
  await store.saveAppDocument(MANAGER_TOKENS_DOC_ID, doc);
}

export function createManagerSessionMiddleware(store: MontiboxDataStore): RequestHandler {
  const sessStore = store.mongo
    ? MongoStore.create({
        mongoUrl: process.env.MONGO_URI!,
        dbName: process.env.MONGO_DB_NAME || 'montibox',
        collectionName: 'manager_sessions',
        touchAfter: 3600,
      })
    : new FileSessionStore(path.join(store.usersDir, 'manager-sessions'));

  const devFallbackSecret = randomBytes(32).toString('hex');
  const middleware = session({
    name: 'khime_manager_sid',
    secret: process.env.MANAGER_SESSION_SECRET || process.env.SESSION_SECRET || devFallbackSecret,
    store: sessStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: true,
    cookie: {
      secure: false,
      httpOnly: true,
      sameSite: 'lax',
      maxAge: MANAGER_TOKEN_TTL_MS,
    },
  }) as RequestHandler;

  return (req: Request, res: Response, next: NextFunction) => {
    middleware(req, res, (err?: unknown) => {
      if (err) return next(err);
      const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
      const isHttps = req.secure || proto.includes('https');
      const syncCookiePolicy = () => {
        if (req.session?.cookie) {
          if (isHttps) {
            req.session.cookie.secure = true;
            req.session.cookie.sameSite = 'none';
            (req.session.cookie as unknown as { partitioned?: boolean }).partitioned = true;
          } else {
            req.session.cookie.secure = false;
            req.session.cookie.sameSite = 'lax';
          }
        }
      };
      syncCookiePolicy();
      if (req.session && typeof req.session.regenerate === 'function') {
        const origRegenerate = req.session.regenerate.bind(req.session);
        req.session.regenerate = ((cb: (regenErr?: unknown) => void) =>
          origRegenerate((regenErr?: unknown) => {
            if (!regenErr) syncCookiePolicy();
            cb(regenErr);
          })) as typeof req.session.regenerate;
      }
      next();
    });
  };
}

export function createManagerAuthenticate(store: MontiboxDataStore): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const resolved = await resolveManagerFromRequest(store, req);
    if (!resolved) {
      sendApiError(res, 401, 'unauthorized', 'نشست مدیر برنامه یافت نشد — ابتدا وارد شوید.');
      return;
    }
    const valid = await isManagerStillValid(store, resolved.managerUsername);
    if (!valid) {
      req.session?.destroy?.(() => {});
      void revokeManagerBearer(store, req).catch(() => undefined);
      sendApiError(res, 401, 'unauthorized', 'دسترسی مدیر لغو شده است — دوباره وارد شوید.');
      return;
    }
    next();
  };
}

/** @deprecated use createManagerAuthenticate(store) */
export function managerAuthenticate(req: Request, res: Response, next: NextFunction): void {
  if (req.session?.managerUsername && req.session?.artistUsername) {
    next();
    return;
  }
  sendApiError(res, 401, 'unauthorized', 'نشست مدیر برنامه یافت نشد — ابتدا وارد شوید.');
}

/** Reads the managed artist username from session — NEVER from req.body. */
export function getManagedArtist(req: Request): string {
  const username =
    (req as unknown as { _managerAuth?: { artistUsername?: string } })._managerAuth?.artistUsername ||
    (req.session?.artistUsername as string | undefined);
  if (typeof username !== 'string' || !username) {
    throw new Error('getManagedArtist called outside manager session context');
  }
  return username;
}

export function getManagedManagerUsername(req: Request): string {
  return (
    (req as unknown as { _managerAuth?: { managerUsername?: string } })._managerAuth?.managerUsername ||
    (req.session?.managerUsername as string | undefined) ||
    'manager'
  );
}

export function requireManagerPermission(perm: keyof ManagerPermissions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const perms =
      (req as unknown as { _managerAuth?: { permissions?: ManagerPermissions } })._managerAuth?.permissions ||
      (req.session?.managerPermissions as ManagerPermissions | undefined);
    if (perms?.[perm] === true) {
      next();
      return;
    }
    sendApiError(res, 403, 'forbidden', `دسترسی '${perm}' برای این عملیات لازم است.`);
  };
}
