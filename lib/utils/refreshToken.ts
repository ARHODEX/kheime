import { createHash, randomBytes } from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

// Long-lived, opaque, revocable refresh tokens — the companion to the short(er)-lived
// access tokens in ./accessToken. A client (esp. mobile) stores the refresh token in
// secure storage and exchanges it at POST /api/auth/refresh for a fresh access token
// whenever the access token nears/passes expiry. On each exchange the refresh token is
// rotated (old revoked, new issued), so an active user stays signed in indefinitely
// while a stolen/old refresh token is invalidated the moment it is rotated.

const DOC_ID = 'refresh_tokens';
const TOKEN_PREFIX = 'khr_';
const MAX_TOKENS_PER_USER = 20;

type RefreshTokenIndex = {
  version: 1;
  tokens: Record<
    string,
    {
      username: string;
      expiresAt: number;
      createdAt: number;
    }
  >;
  byUser: Record<string, string[]>;
};

function tokenTtlMs(): number {
  // Default 90 days — long enough to keep mobile sessions alive for "a month or more".
  return Number(process.env.REFRESH_TOKEN_TTL_MS || 90 * 24 * 60 * 60 * 1000);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function emptyIndex(): RefreshTokenIndex {
  return { version: 1, tokens: {}, byUser: {} };
}

async function loadIndex(store: MontiboxDataStore): Promise<RefreshTokenIndex> {
  const doc = await store.loadAppDocument<RefreshTokenIndex>(DOC_ID);
  if (!doc || doc.version !== 1 || typeof doc.tokens !== 'object') return emptyIndex();
  return { version: 1, tokens: doc.tokens || {}, byUser: doc.byUser || {} };
}

async function saveIndex(store: MontiboxDataStore, index: RefreshTokenIndex): Promise<void> {
  await store.saveAppDocument(DOC_ID, index);
}

function pruneExpired(index: RefreshTokenIndex, now = Date.now()): void {
  for (const [hash, entry] of Object.entries(index.tokens)) {
    if (entry.expiresAt <= now) {
      delete index.tokens[hash];
      const list = index.byUser[entry.username];
      if (list) {
        index.byUser[entry.username] = list.filter((h) => h !== hash);
        if (!index.byUser[entry.username]?.length) delete index.byUser[entry.username];
      }
    }
  }
}

export function isRefreshTokenFormat(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX) && token.length >= 20;
}

export async function issueRefreshToken(
  store: MontiboxDataStore,
  username: string,
): Promise<{ token: string; expiresAt: number }> {
  const now = Date.now();
  const expiresAt = now + tokenTtlMs();
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const hash = hashToken(token);

  const index = await loadIndex(store);
  pruneExpired(index, now);

  const userHashes = index.byUser[username] || [];
  while (userHashes.length >= MAX_TOKENS_PER_USER) {
    const oldest = userHashes.shift();
    if (oldest) delete index.tokens[oldest];
  }

  index.tokens[hash] = { username, expiresAt, createdAt: now };
  userHashes.push(hash);
  index.byUser[username] = userHashes;

  await saveIndex(store, index);
  return { token, expiresAt };
}

export async function resolveRefreshToken(
  store: MontiboxDataStore,
  token: string,
): Promise<{ username: string } | null> {
  if (!isRefreshTokenFormat(token)) return null;
  const hash = hashToken(token);
  const index = await loadIndex(store);
  const entry = index.tokens[hash];
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    delete index.tokens[hash];
    const list = index.byUser[entry.username]?.filter((h) => h !== hash) || [];
    if (list.length) index.byUser[entry.username] = list;
    else delete index.byUser[entry.username];
    await saveIndex(store, index);
    return null;
  }
  let resolvedUsername = entry.username;
  if (!(await store.userExists(resolvedUsername))) {
    const { resolveUsernameAlias } = await import('../services/namayehStore');
    const aliasTarget = await resolveUsernameAlias(store, resolvedUsername);
    if (aliasTarget && (await store.userExists(aliasTarget))) {
      resolvedUsername = aliasTarget;
    }
  }
  return { username: resolvedUsername };
}

export async function migrateRefreshTokenUsername(
  store: MontiboxDataStore,
  oldUsername: string,
  newUsername: string,
): Promise<number> {
  if (!oldUsername || !newUsername || oldUsername === newUsername) return 0;
  const index = await loadIndex(store);
  const oldHashes = index.byUser[oldUsername] || [];
  let changed = 0;
  for (const hash of oldHashes) {
    const entry = index.tokens[hash];
    if (entry) {
      entry.username = newUsername;
      changed++;
    }
  }
  for (const [hash, entry] of Object.entries(index.tokens)) {
    if (entry.username === oldUsername) {
      entry.username = newUsername;
      if (!oldHashes.includes(hash)) oldHashes.push(hash);
      changed++;
    }
  }
  if (oldHashes.length > 0) {
    const existingNew = new Set(index.byUser[newUsername] || []);
    for (const h of oldHashes) existingNew.add(h);
    index.byUser[newUsername] = [...existingNew];
    delete index.byUser[oldUsername];
    await saveIndex(store, index);
  }
  return changed;
}

export async function revokeRefreshToken(store: MontiboxDataStore, token: string): Promise<void> {
  if (!token) return;
  const hash = hashToken(token);
  const index = await loadIndex(store);
  const entry = index.tokens[hash];
  if (!entry) return;
  delete index.tokens[hash];
  const list = index.byUser[entry.username]?.filter((h) => h !== hash) || [];
  if (list.length) index.byUser[entry.username] = list;
  else delete index.byUser[entry.username];
  await saveIndex(store, index);
}

export async function revokeAllRefreshTokens(store: MontiboxDataStore, username: string): Promise<void> {
  const index = await loadIndex(store);
  const hashes = index.byUser[username] || [];
  for (const hash of hashes) delete index.tokens[hash];
  delete index.byUser[username];
  await saveIndex(store, index);
}
