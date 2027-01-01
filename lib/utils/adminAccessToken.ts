import { createHash, randomBytes } from 'crypto';
import type { Request } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'admin_access_tokens';
const TOKEN_PREFIX = 'khm_adm_';
const MAX_TOKENS_PER_ADMIN = 15;
const DEFAULT_ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export type AdminAccessTokenPayload = {
  username: string;
  displayName: string;
  role: 'owner' | 'limited';
  authSource: 'env' | 'db';
  issuedAt: number;
};

type AdminTokenIndex = {
  version: 1;
  tokens: Record<
    string,
    AdminAccessTokenPayload & {
      expiresAt: number;
    }
  >;
};

function tokenTtlMs(): number {
  const configured = Number(process.env.ADMIN_ACCESS_TOKEN_TTL_MS || 0);
  if (Number.isFinite(configured) && configured >= 60_000) return configured;
  return DEFAULT_ADMIN_TOKEN_TTL_MS;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function emptyIndex(): AdminTokenIndex {
  return { version: 1, tokens: {} };
}

async function loadIndex(store: MontiboxDataStore): Promise<AdminTokenIndex> {
  const doc = await store.loadAppDocument<AdminTokenIndex>(DOC_ID);
  if (!doc || doc.version !== 1 || typeof doc.tokens !== 'object' || !doc.tokens) {
    return emptyIndex();
  }
  return { version: 1, tokens: { ...doc.tokens } };
}

async function saveIndex(store: MontiboxDataStore, index: AdminTokenIndex): Promise<void> {
  await store.saveAppDocument(DOC_ID, index);
}

function pruneExpired(index: AdminTokenIndex, now = Date.now()): boolean {
  let changed = false;
  for (const [hash, entry] of Object.entries(index.tokens)) {
    if (!entry || entry.expiresAt <= now) {
      delete index.tokens[hash];
      changed = true;
    }
  }
  return changed;
}

export function isAdminAccessTokenFormat(token: string): boolean {
  return typeof token === 'string' && token.startsWith(TOKEN_PREFIX) && token.length >= 24;
}

export function extractAdminToken(req: Request): string | null {
  const headerVal = req.headers['x-admin-token'];
  const direct = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof direct === 'string' && isAdminAccessTokenFormat(direct.trim())) {
    return direct.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const bearer = m?.[1]?.trim();
    if (bearer && isAdminAccessTokenFormat(bearer)) {
      return bearer;
    }
  }
  return null;
}

export async function issueAdminAccessToken(
  store: MontiboxDataStore,
  payload: AdminAccessTokenPayload,
): Promise<{ token: string; expiresAt: number }> {
  const now = Date.now();
  const expiresAt = now + tokenTtlMs();
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const hash = hashToken(token);

  const index = await loadIndex(store);
  pruneExpired(index, now);

  const normUser = payload.username.trim().toLowerCase();
  const userEntries = Object.entries(index.tokens)
    .filter(([, entry]) => entry.username.trim().toLowerCase() === normUser)
    .sort((a, b) => a[1].issuedAt - b[1].issuedAt);

  while (userEntries.length >= MAX_TOKENS_PER_ADMIN) {
    const oldest = userEntries.shift();
    if (oldest) delete index.tokens[oldest[0]];
  }

  index.tokens[hash] = {
    username: payload.username,
    displayName: payload.displayName,
    role: payload.role,
    authSource: payload.authSource,
    issuedAt: payload.issuedAt,
    expiresAt,
  };

  await saveIndex(store, index);
  return { token, expiresAt };
}

export async function resolveAdminAccessToken(
  store: MontiboxDataStore,
  token: string,
): Promise<(AdminAccessTokenPayload & { expiresAt: number }) | null> {
  if (!isAdminAccessTokenFormat(token)) return null;
  const hash = hashToken(token);
  const index = await loadIndex(store);
  const entry = index.tokens[hash];
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    delete index.tokens[hash];
    await saveIndex(store, index);
    return null;
  }
  return entry;
}

export async function revokeAdminAccessToken(store: MontiboxDataStore, token: string): Promise<void> {
  if (!isAdminAccessTokenFormat(token)) return;
  const hash = hashToken(token);
  const index = await loadIndex(store);
  if (!index.tokens[hash]) return;
  delete index.tokens[hash];
  await saveIndex(store, index);
}

export async function revokeAllAdminAccessTokensForUser(
  store: MontiboxDataStore,
  username: string,
  keepToken?: string | null,
): Promise<number> {
  const normUser = String(username || '').trim().toLowerCase();
  if (!normUser) return 0;
  const keepHash = keepToken && isAdminAccessTokenFormat(keepToken) ? hashToken(keepToken) : null;
  const index = await loadIndex(store);
  let removed = 0;
  for (const [hash, entry] of Object.entries(index.tokens)) {
    if (keepHash && hash === keepHash) continue;
    if (String(entry.username || '').trim().toLowerCase() === normUser) {
      delete index.tokens[hash];
      removed += 1;
    }
  }
  if (removed > 0) {
    await saveIndex(store, index);
  }
  return removed;
}
