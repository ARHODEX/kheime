import type express from 'express';
import { sendApiError } from '../utils/http.ts';
import {
  applyOfflineChanges,
  pageOfflineLibrary,
  parseOfflineChanges,
  readOfflineLibrary,
  type OfflineLibraryItem,
} from '../services/offlineLibrary.ts';

type UserRowLike = {
  username: string;
  offlineLibrary?: unknown;
};

export type OfflineLibraryStore = {
  getUserRow(username: string): Promise<UserRowLike | null>;
  saveUserRow(row: UserRowLike): Promise<void>;
};

function requestUsername(req: express.Request): string | null {
  const sessionUser = (req.session as { user?: { username?: string } } | undefined)?.user;
  if (sessionUser?.username) return sessionUser.username;
  const headerUser = (req as express.Request & { authUser?: { username?: string } }).authUser;
  return headerUser?.username || null;
}

const chains = new Map<string, Promise<unknown>>();

function serial<T>(username: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(username) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  chains.set(
    username,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * Account download manifest. Audio files are not stored or transferred here.
 * The user id always comes from the session, never from the body.
 */
export function registerOfflineLibraryRoutes(
  app: express.Express,
  store: OfflineLibraryStore,
  authenticate: express.RequestHandler,
): void {
  app.get('/api/user/offline-library', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const row = await store.getUserRow(username);
    if (!row || row.username !== username) {
      res.json({ items: [], nextCursor: null });
      return;
    }
    const items = readOfflineLibrary(row.offlineLibrary);
    const limit = Number(req.query.limit ?? 100);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const page = pageOfflineLibrary(items, cursor, limit);
    res.json(page);
  });

  app.post('/api/user/offline-library/sync', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const parsed = parseOfflineChanges(req.body);
    if (!parsed.ok) {
      sendApiError(res, 400, 'bad_request', 'فهرست تغییرات نامعتبر است.');
      return;
    }
    try {
      const result = await serial(username, async () => {
        const row = await store.getUserRow(username);
        if (!row || row.username !== username) {
          return { missing: true as const };
        }
        const current = readOfflineLibrary(row.offlineLibrary);
        const applied = applyOfflineChanges(current, parsed.changes);
        if (!applied.ok) {
          return { full: true as const };
        }
        row.offlineLibrary = applied.items;
        await store.saveUserRow(row);
        return { items: applied.items };
      });
      if ('missing' in result) {
        sendApiError(res, 404, 'not_found', 'حساب پیدا نشد.');
        return;
      }
      if ('full' in result) {
        sendApiError(res, 400, 'bad_request', 'کتابخانه دانلود پر است.');
        return;
      }
      const limit = Number(req.query.limit ?? 100);
      res.json(pageOfflineLibrary(result.items as OfflineLibraryItem[], undefined, limit));
    } catch {
      sendApiError(res, 500, 'internal', 'همگام‌سازی انجام نشد.');
    }
  });
}
