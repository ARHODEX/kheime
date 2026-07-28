import path from 'path';
import session from 'express-session';
import type { RequestHandler, Request, Response, NextFunction } from 'express';
import MongoStore from 'connect-mongo';
import { FileSessionStore } from '../persistence/fileSessionStore';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { sendApiError } from './http';

// Short-lived cache so we don't hit the DB on every manager request.
// Key = managerUsername, value = { valid, ts }
const _managerValidCache = new Map<string, { valid: boolean; ts: number }>();
const _MANAGER_VALID_TTL = 30_000; // 30 s

export function invalidateCachedManagerValid(username: string): void {
  _managerValidCache.delete(username);
}

async function isManagerStillValid(store: MontiboxDataStore, username: string): Promise<boolean> {
  const cached = _managerValidCache.get(username);
  if (cached && Date.now() - cached.ts < _MANAGER_VALID_TTL) return cached.valid;
  const row = await store.getUserRow(username).catch(() => null);
  const profile = row?.profile as Record<string, unknown> | undefined;
  const valid = !!(profile?.managerProfile);
  _managerValidCache.set(username, { valid, ts: Date.now() });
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

export function createManagerSessionMiddleware(store: MontiboxDataStore): RequestHandler {
  const sessStore = store.mongo
    ? MongoStore.create({
        mongoUrl: process.env.MONGO_URI!,
        dbName: process.env.MONGO_DB_NAME || 'montibox',
        collectionName: 'manager_sessions',
        touchAfter: 3600,
      })
    : new FileSessionStore(path.join(store.usersDir, 'manager-sessions'));

  return session({
    name: 'khime_manager_sid',
    secret: process.env.MANAGER_SESSION_SECRET || process.env.SESSION_SECRET || 'manager-fallback-key',
    store: sessStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: true,
    cookie: {
      secure: process.env.SESSION_COOKIE_SECURE === '1',
      sameSite: 'strict',
      httpOnly: true,
      maxAge: 8 * 60 * 60 * 1000, // 8 hours
    },
  }) as RequestHandler;
}

export function createManagerAuthenticate(store: MontiboxDataStore): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const managerUsername = req.session?.managerUsername as string | undefined;
    const artistUsername = req.session?.artistUsername as string | undefined;
    if (!managerUsername || !artistUsername) {
      sendApiError(res, 401, 'unauthorized', 'نشست مدیر برنامه یافت نشد — ابتدا وارد شوید.');
      return;
    }
    const valid = await isManagerStillValid(store, managerUsername);
    if (!valid) {
      req.session?.destroy?.(() => {});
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
  const username = req.session?.artistUsername;
  if (typeof username !== 'string' || !username) {
    throw new Error('getManagedArtist called outside manager session context');
  }
  return username;
}

export function requireManagerPermission(perm: keyof ManagerPermissions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const perms = req.session?.managerPermissions as ManagerPermissions | undefined;
    if (perms?.[perm] === true) {
      next();
      return;
    }
    sendApiError(res, 403, 'forbidden', `دسترسی '${perm}' برای این عملیات لازم است.`);
  };
}
