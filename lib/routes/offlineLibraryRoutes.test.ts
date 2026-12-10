import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import { registerOfflineLibraryRoutes, type OfflineLibraryStore } from './offlineLibraryRoutes.ts';
import { sanitizeHighlightHtml } from '../../src/shared/highlightHtml.ts';
import { isAllowedPublicFile } from '../utils/publicMedia.ts';
import { safeEqualString } from '../utils/secretEqual.ts';
import {
  containInsideStorage,
  resolveInsideStorage,
  resolveStorageChild,
  resolveStorageDirectory,
} from '../utils/storagePath.ts';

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
  assert.equal(containInsideStorage(root, '../khime-storage-evil/x'), null);
  assert.equal(resolveStorageDirectory(root, ''), path.resolve(root));
  assert.equal(resolveStorageDirectory(root, '../etc'), null);
  assert.equal(resolveStorageChild(root, '../etc', 'passwd'), null);
  assert.equal(resolveStorageChild(root, 'Playlists', '..'), null);
  const child = resolveStorageChild(root, 'Playlists', '../secret');
  assert.ok(child?.endsWith(`${path.sep}Playlists${path.sep}secret`));
  assert.ok(resolveInsideStorage(root, 'artist/album/song.mp3')?.endsWith('/artist/album/song.mp3'));
});

test('a symlink inside storage cannot expose files outside it', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-storage-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-outside-'));
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
    fs.symlinkSync(outside, path.join(root, 'link'));
    fs.mkdirSync(path.join(root, 'Playlists'));
    fs.writeFileSync(path.join(root, 'Playlists', 'a.mp3'), 'audio');
    assert.equal(containInsideStorage(root, 'link/secret.txt'), null);
    assert.ok(containInsideStorage(root, 'Playlists/a.mp3')?.endsWith(`${path.sep}Playlists${path.sep}a.mp3`));
    assert.equal(isAllowedPublicFile('notes.json', path.join(root, 'notes.json'), ['audio', 'image']), false);
    assert.equal(isAllowedPublicFile('Playlists/a.mp3', path.join(root, 'Playlists', 'a.mp3'), ['audio']), true);
    assert.equal(isAllowedPublicFile('.covers/a.webp', path.join(root, '.covers', 'a.webp'), ['image']), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('highlight html keeps mark and em only', () => {
  const raw = 'سلام <mark onclick="alert(1)">نوا</mark> <script>bad()</script> &amp; <em>خوب</em>';
  const safe = sanitizeHighlightHtml(raw);
  assert.equal(safe.includes('<mark>'), true);
  assert.equal(safe.includes('</mark>'), true);
  assert.equal(safe.includes('<em>'), true);
  assert.equal(safe.includes('onclick'), false);
  assert.equal(safe.includes('<script>'), false);
  assert.equal(safe.includes('&amp;'), true);
  assert.equal(sanitizeHighlightHtml(safe), safe);
});

test('file manager password compare does not match empties or different lengths', () => {
  assert.equal(safeEqualString('8888', '8888'), true);
  assert.equal(safeEqualString('8888', '8889'), false);
  assert.equal(safeEqualString('', '8888'), false);
  assert.equal(safeEqualString('8888', ''), false);
});
