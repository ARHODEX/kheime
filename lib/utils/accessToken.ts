import { createHash, randomBytes } from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'access_tokens';
const TOKEN_PREFIX = 'khm_';
const MAX_TOKENS_PER_USER = 20;

type AccessTokenIndex = {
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
  return Number(process.env.ACCESS_TOKEN_TTL_MS || 30 * 24 * 60 * 60 * 1000);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function emptyIndex(): AccessTokenIndex {
  return { version: 1, tokens: {}, byUser: {} };
}

async function loadIndex(store: MontiboxDataStore): Promise<AccessTokenIndex> {
  const doc = await store.loadAppDocument<AccessTokenIndex>(DOC_ID);
  if (!doc || doc.version !== 1 || typeof doc.tokens !== 'object') return emptyIndex();
  return {
    version: 1,
    tokens: doc.tokens || {},
    byUser: doc.byUser || {},
  };
}

async function saveIndex(store: MontiboxDataStore, index: AccessTokenIndex): Promise<void> {
  await store.saveAppDocument(DOC_ID, index);
}

function pruneExpired(index: AccessTokenIndex, now = Date.now()): void {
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

export function extractBearerToken(header: string | undefined): string | null {
  if (!header || typeof header !== 'string') return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  const token = m?.[1]?.trim();
  return token || null;
}

export function isAccessTokenFormat(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX) && token.length >= 20;
}

export async function issueAccessToken(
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

export async function resolveAccessToken(
  store: MontiboxDataStore,
  token: string,
): Promise<{ username: string; displayName?: string } | null> {
  if (!isAccessTokenFormat(token)) return null;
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

  let row = await store.getUserRow(entry.username);
  let canonicalUsername = entry.username;
  if (!row) {
    const { resolveUsernameAlias } = await import('../services/namayehStore');
    const aliasTarget = await resolveUsernameAlias(store, entry.username);
    if (aliasTarget) {
      row = await store.getUserRow(aliasTarget);
      if (row) canonicalUsername = row.username;
    }
  }
  if (!row) return null;
  const profile = row.profile as Record<string, unknown>;
  return {
    username: canonicalUsername,
    displayName: String(profile.displayName || canonicalUsername),
  };
}

export async function migrateAccessTokenUsername(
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
  // Also catch any dangling tokens not in byUser[oldUsername]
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

export async function revokeAccessToken(store: MontiboxDataStore, token: string): Promise<void> {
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

export async function revokeAllAccessTokens(store: MontiboxDataStore, username: string): Promise<void> {
  const index = await loadIndex(store);
  const hashes = index.byUser[username] || [];
  for (const hash of hashes) delete index.tokens[hash];
  delete index.byUser[username];
  await saveIndex(store, index);
}
