import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import test from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import { registerOfflineLibraryRoutes, type OfflineLibraryStore } from './offlineLibraryRoutes.ts';
import { resolveInsideStorage } from '../utils/storagePath.ts';

const requireUserSession: RequestHandler = (req, res, next) => {
  const user = (req as { authUser?: { username?: string } }).authUser;
  if (!user?.username) {
    res.status(401).json({ error: { code: 'unauthorized', message: 'no session' } });
    return;
  }
  next();
};

type Row = { username: string; offlineLibrary?: unknown[] };

function memoryStore(): OfflineLibraryStore & { rows: Map<string, Row> } {
  const rows = new Map<string, Row>();
  return {
    rows,
    async getUserRow(username: string) {
      return rows.get(username) ?? null;
    },
    async saveUserRow(row: Row) {
      rows.set(row.username, row);
    },
  };
}

async function listen(store: OfflineLibraryStore): Promise<{ port: number; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const header = req.headers['x-test-user'];
    if (typeof header === 'string' && header) {
      req.authUser = { username: header };
    }
    next();
  });
  registerOfflineLibraryRoutes(app, store, requireUserSession);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function call(
  port: number,
  method: string,
  path: string,
  user: string | null,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(user ? { 'x-test-user': user } : {}),
          ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : {} });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('offline library sync is authenticated, idempotent, and private', async () => {
  const store = memoryStore();
  store.rows.set('ada', { username: 'ada', offlineLibrary: [] });
  store.rows.set('bee', { username: 'bee', offlineLibrary: [] });
  const server = await listen(store);
  try {
    const anonymous = await call(server.port, 'GET', '/api/user/offline-library', null);
    assert.equal(anonymous.status, 401);

    const change = {
      trackId: 'artist/song.mp3',
      addedAt: 10,
      updatedAt: 10,
      removed: false,
      title: 'Song',
      artist: 'Ada',
    };
    const first = await call(server.port, 'POST', '/api/user/offline-library/sync', 'ada', {
      changes: [change],
    });
    assert.equal(first.status, 200);
    assert.equal(first.json.items.length, 1);

    const second = await call(server.port, 'POST', '/api/user/offline-library/sync', 'ada', {
      changes: [change],
    });
    assert.equal(second.json.items.length, 1);
    assert.equal(second.json.items[0].trackId, 'artist/song.mp3');

    const bee = await call(server.port, 'GET', '/api/user/offline-library', 'bee');
    assert.equal(bee.status, 200);
    assert.deepEqual(bee.json.items, []);

    const traversal = await call(server.port, 'POST', '/api/user/offline-library/sync', 'ada', {
      changes: [{ trackId: '../secret.mp3', addedAt: 1, updatedAt: 12, removed: false }],
    });
    assert.equal(traversal.status, 400);

    const removed = await call(server.port, 'POST', '/api/user/offline-library/sync', 'ada', {
      changes: [{ ...change, updatedAt: 10, removed: true }],
    });
    assert.equal(removed.json.items[0].removed, true);

    const revived = await call(server.port, 'POST', '/api/user/offline-library/sync', 'bee', {
      changes: [{ trackId: 'other/song.mp3', addedAt: 3, updatedAt: 3, removed: false, title: 'Other' }],
    });
    assert.equal(revived.status, 200);
    const adaAgain = await call(server.port, 'GET', '/api/user/offline-library', 'ada');
    assert.equal(adaAgain.json.items.some((item: { trackId: string }) => item.trackId === 'other/song.mp3'), false);
    assert.equal(store.rows.get('bee')?.offlineLibrary?.length, 1);
  } finally {
    await server.close();
  }
});

test('storage paths cannot escape the storage root', () => {
  const root = '/tmp/khime-storage';
  assert.equal(resolveInsideStorage(root, '../etc/passwd'), null);
  assert.equal(resolveInsideStorage(root, '/etc/passwd'), null);
  assert.equal(resolveInsideStorage(root, 'a/../../etc/passwd'), null);
  assert.ok(resolveInsideStorage(root, 'artist/album/song.mp3')?.endsWith('/artist/album/song.mp3'));
});
