/**
 * One-shot migration: ./users (JSON + profile images) -> MongoDB.
 *
 * Prerequisites (on server, in project root):
 *   npm install mongodb
 *
 * Environment:
 *   MONGO_URI       — required, e.g. mongodb://USER:PASS@127.0.0.1:27017/montibox?authSource=admin
 *   MONGO_DB_NAME   — optional, default: montibox (if not in URI path)
 *   USERS_DIR       — optional, default: ./users
 *   DRY_RUN=1       — optional, only print what would be imported
 *
 * Idempotency: users and app docs use replaceOne/upsert by _id/username.
 * Activity: inserts every line of activity.json; use DROP_ACTIVITY=1 to clear collection first.
 *
 * Indexes: only non-_id fields may use { unique: true }. Never call createIndex on { _id: 1 }
 * with unique — MongoDB already enforces uniqueness on _id and rejects that option.
 *
 * Usage:
 *   node scripts/migrate-users-to-mongo.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env') });

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

const INTERNAL_DIRS = new Set(['sessions', 'temp']);

function isProfileImage(name) {
  const ext = path.extname(name).toLowerCase();
  return /^profile\./i.test(name) && ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext);
}

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('Set MONGO_URI (and optionally MONGO_DB_NAME, USERS_DIR).');
    process.exit(1);
  }

  const dbName =
    process.env.MONGO_DB_NAME ||
    (() => {
      try {
        const normalized = uri.replace(/^mongodb(\+srv)?:\/\//, 'http://');
        const u = new URL(normalized);
        const p = (u.pathname || '').replace(/^\//, '').split('?')[0];
        // Path "admin" is usually auth DB, not app data — use montibox unless overridden.
        if (p && p.length > 0 && p !== 'admin') return p;
      } catch {
        /* ignore */
      }
      return 'montibox';
    })();

  const usersDir = path.resolve(root, process.env.USERS_DIR || 'users');
  const dry = process.env.DRY_RUN === '1';
  const dropActivity = process.env.DROP_ACTIVITY === '1';

  if (!fs.existsSync(usersDir)) {
    console.error('Users dir not found:', usersDir);
    process.exit(1);
  }

  console.log('DB name:', dbName);
  console.log('Users dir:', usersDir);
  console.log('Dry run:', dry);

  const client = new MongoClient(uri);
  if (!dry) await client.connect();
  const db = dry ? null : client.db(dbName);

  const usersCol = db?.collection('users');
  const appCol = db?.collection('app_documents');
  const activityCol = db?.collection('activity_events');

  if (!dry) {
    await usersCol.createIndex({ username: 1 }, { unique: true });
    // app_documents uses string _id keys; default _id index is enough — do not add unique on _id.
    await activityCol.createIndex({ createdAt: 1 });
  }

  // --- Per-user folders ---
  const entries = fs.readdirSync(usersDir, { withFileTypes: true });
  let userCount = 0;

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (INTERNAL_DIRS.has(ent.name)) continue;

    const userFolder = path.join(usersDir, ent.name);
    const profilePath = path.join(userFolder, 'profile.json');
    if (!fs.existsSync(profilePath)) continue;

    const username = ent.name;
    const profile = readJson(profilePath, null);
    if (!profile || typeof profile !== 'object') {
      console.warn('Skip (bad profile):', username);
      continue;
    }

    const doc = {
      username,
      profile,
      playlists: readJson(path.join(userFolder, 'playlists.json'), []),
      favorites: readJson(path.join(userFolder, 'favorites.json'), []),
      favoritePlaylists: readJson(path.join(userFolder, 'favorite_playlists.json'), []),
      listeningHistory: readJson(path.join(userFolder, 'listening_history.json'), []),
      listeningStats: readJson(path.join(userFolder, 'listening_stats.json'), { daily: {} }),
      profileFiles: {},
      migratedAt: new Date(),
    };

    for (const f of fs.readdirSync(userFolder)) {
      if (!isProfileImage(f)) continue;
      const abs = path.join(userFolder, f);
      if (!fs.statSync(abs).isFile()) continue;
      doc.profileFiles[f] = fs.readFileSync(abs);
    }

    userCount += 1;
    if (dry) {
      console.log('[dry-run] user:', username, 'profileFiles:', Object.keys(doc.profileFiles));
      continue;
    }

    await usersCol.replaceOne({ username }, doc, { upsert: true });
    console.log('Upserted user:', username);
  }

  console.log('User folders processed:', userCount);

  // --- Root JSON blobs in users/ ---
  const rootImports = [
    ['config', path.join(usersDir, 'config.json')],
    ['notifications', path.join(usersDir, 'notifications.json')],
    ['montibin_state', path.join(usersDir, 'montibin_state.json')],
    ['music_index_cache', path.join(usersDir, 'music_index_cache.json')],
  ];

  for (const [_id, filePath] of rootImports) {
    if (!fs.existsSync(filePath)) {
      console.log('Skip missing:', path.basename(filePath));
      continue;
    }
    const raw = readJson(filePath, null);
    if (raw === null) continue;
    if (dry) {
      console.log('[dry-run] app_document:', _id);
      continue;
    }
    await appCol.replaceOne(
      { _id },
      { _id, payload: raw, updatedAt: new Date() },
      { upsert: true },
    );
    console.log('Upserted app_document:', _id);
  }

  // --- activity.json (line-delimited JSON) ---
  const activityPath = path.join(usersDir, 'activity.json');
  if (fs.existsSync(activityPath)) {
    const lines = fs.readFileSync(activityPath, 'utf-8').split('\n').filter((l) => l.trim());
    if (dry) {
      console.log('[dry-run] activity lines:', lines.length);
    } else {
      if (dropActivity) {
        await activityCol.deleteMany({});
        console.log('Dropped activity_events');
      }
      const existing = await activityCol.estimatedDocumentCount();
      if (existing > 0 && !dropActivity) {
        console.warn(
          'activity_events already has documents; skipping activity import. Re-run with DROP_ACTIVITY=1 to replace.',
        );
      } else {
        const batch = [];
        const chunk = 500;
        for (let i = 0; i < lines.length; i++) {
          try {
            const o = JSON.parse(lines[i]);
            batch.push({ ...o, _importedAt: new Date() });
          } catch {
            /* skip bad line */
          }
          if (batch.length >= chunk) {
            await activityCol.insertMany(batch, { ordered: false });
            batch.length = 0;
          }
        }
        if (batch.length) await activityCol.insertMany(batch, { ordered: false });
        console.log('Imported activity lines:', lines.length);
      }
    }
  }

  if (!dry) await client.close();
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
