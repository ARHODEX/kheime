import crypto from 'crypto';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import type { VerifiedEitaaUser } from '../utils/eitaaAuth';
import { SIGNUP_SOURCE_EITAA } from './otpUserRegistration';
import { generateUniqueUsernameFromName, resolveUserRowByIdentifier } from './usernameService';
import { resolveUsernameAlias } from './namayehStore';

const EITAA_INDEX_DOC_ID = 'eitaa_index';
const EITAA_LINK_CODES_DOC_ID = 'eitaa_link_codes';
const LINK_CODE_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING_LINK_CODES = 500;

const PROFILE_COLORS = [
  '#14B8A6', '#0EA5E9', '#10B981', '#F59E0B', '#F97316',
  '#38BDF8', '#2DD4BF', '#64748B',
];

type EitaaIndexDoc = {
  version: 1;
  updatedAt: number;
  byEitaaId: Record<string, string>;
};

type LinkCodeRecord = {
  username: string;
  eitaaId: number;
  createdAt: number;
  expiresAt: number;
};

type EitaaLinkCodesDoc = {
  version: 1;
  updatedAt: number;
  byCodeHash: Record<string, LinkCodeRecord>;
};

async function loadEitaaIndex(store: MontiboxDataStore): Promise<EitaaIndexDoc> {
  const raw = await store.loadAppDocument<EitaaIndexDoc | null>(EITAA_INDEX_DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.byEitaaId !== 'object') {
    return { version: 1, updatedAt: 0, byEitaaId: {} };
  }
  return { version: 1, updatedAt: raw.updatedAt || 0, byEitaaId: { ...(raw.byEitaaId || {}) } };
}

async function saveEitaaIndex(store: MontiboxDataStore, doc: EitaaIndexDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(EITAA_INDEX_DOC_ID, doc);
}

export async function registerEitaaIndex(
  store: MontiboxDataStore,
  eitaaId: number,
  username: string,
): Promise<void> {
  const key = String(eitaaId || '').trim();
  const cleanUser = String(username || '').trim();
  if (!key || !cleanUser) return;
  const doc = await loadEitaaIndex(store);
  if (doc.byEitaaId[key] === cleanUser) return;
  doc.byEitaaId[key] = cleanUser;
  await saveEitaaIndex(store, doc);
}

function hashLinkCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

async function loadLinkCodes(store: MontiboxDataStore): Promise<EitaaLinkCodesDoc> {
  const raw = await store.loadAppDocument<EitaaLinkCodesDoc | null>(EITAA_LINK_CODES_DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.byCodeHash !== 'object') {
    return { version: 1, updatedAt: 0, byCodeHash: {} };
  }
  return { version: 1, updatedAt: raw.updatedAt || 0, byCodeHash: { ...(raw.byCodeHash || {}) } };
}

async function saveLinkCodes(store: MontiboxDataStore, doc: EitaaLinkCodesDoc): Promise<void> {
  const now = Date.now();
  const prunedEntries = Object.entries(doc.byCodeHash)
    .filter(([, rec]) => rec && Number(rec.expiresAt) > now)
    .sort((a, b) => Number(b[1].createdAt) - Number(a[1].createdAt))
    .slice(0, MAX_PENDING_LINK_CODES);
  doc.byCodeHash = Object.fromEntries(prunedEntries);
  doc.updatedAt = now;
  await store.saveAppDocument(EITAA_LINK_CODES_DOC_ID, doc);
}

export async function findUserRowByEitaaId(
  store: MontiboxDataStore,
  eitaaId: number,
): Promise<UserRow | null> {
  const key = String(eitaaId || '').trim();
  if (!key) return null;
  const idx = await loadEitaaIndex(store);
  const mapped = idx.byEitaaId[key];
  if (!mapped) return null;

  let row = await store.getUserRow(mapped).catch(() => null);
  if (!row) {
    const aliased = await resolveUsernameAlias(store, mapped).catch(() => null);
    if (aliased) {
      row = await store.getUserRow(aliased).catch(() => null);
    }
  }
  if (!row) return null;

  // Follow merged pointer if the stub was merged into an OTP account
  const profile = (row.profile || {}) as Record<string, unknown>;
  const mergedInto = typeof profile.mergedInto === 'string' ? profile.mergedInto.trim() : '';
  if (mergedInto) {
    const target = await resolveUserRowByIdentifier(store, mergedInto).catch(() => null);
    if (target) {
      await registerEitaaIndex(store, eitaaId, target.username).catch(() => undefined);
      return target;
    }
  }
  return row;
}

export async function findOrCreateEitaaUser(
  store: MontiboxDataStore,
  eitaaUser: VerifiedEitaaUser,
): Promise<{ row: UserRow; isNew: boolean }> {
  const now = Date.now();
  const fullName = [eitaaUser.firstName, eitaaUser.lastName].filter(Boolean).join(' ').trim() || 'کاربر ایتا';

  const existing = await findUserRowByEitaaId(store, eitaaUser.id);
  if (existing) {
    const profile = { ...((existing.profile || {}) as Record<string, unknown>) };
    const prevEitaa = (profile.eitaa && typeof profile.eitaa === 'object')
      ? (profile.eitaa as Record<string, unknown>)
      : {};
    profile.eitaa = {
      ...prevEitaa,
      id: eitaaUser.id,
      firstName: eitaaUser.firstName,
      ...(eitaaUser.lastName ? { lastName: eitaaUser.lastName } : {}),
      ...(eitaaUser.username ? { username: eitaaUser.username } : {}),
      ...(eitaaUser.photoUrl ? { photoUrl: eitaaUser.photoUrl } : {}),
      ...(eitaaUser.allowsWriteToPm === true ? { writeAccess: true } : {}),
      lastAuthAt: now,
    };
    profile.lastEitaaAuthAt = now;
    existing.profile = profile;
    await store.saveUserRow(existing);
    await registerEitaaIndex(store, eitaaUser.id, existing.username).catch(() => undefined);
    return { row: existing, isNew: false };
  }

  const chosenUsername = await generateUniqueUsernameFromName(
    store,
    eitaaUser.username || fullName,
    { fallbackPrefix: 'user' },
  );
  const color = PROFILE_COLORS[eitaaUser.id % PROFILE_COLORS.length];

  const row: UserRow = {
    username: chosenUsername,
    profile: {
      username: chosenUsername,
      publicUsername: chosenUsername,
      password: '',
      displayName: fullName,
      profilePic: eitaaUser.photoUrl || null,
      profileColor: color,
      createdAt: now,
      referralCode: null,
      role: 'user',
      signupSource: SIGNUP_SOURCE_EITAA,
      originSource: SIGNUP_SOURCE_EITAA,
      hasCompletedAppLogin: false,
      transitionalFromEitaa: false,
      registeredViaEitaaAt: now,
      lastEitaaAuthAt: now,
      eitaa: {
        id: eitaaUser.id,
        firstName: eitaaUser.firstName,
        ...(eitaaUser.lastName ? { lastName: eitaaUser.lastName } : {}),
        ...(eitaaUser.username ? { username: eitaaUser.username } : {}),
        ...(eitaaUser.photoUrl ? { photoUrl: eitaaUser.photoUrl } : {}),
        writeAccess: eitaaUser.allowsWriteToPm === true,
        linkedAt: now,
        lastAuthAt: now,
      },
    },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
    profileFiles: {},
  };

  await store.saveUserRow(row);
  await registerEitaaIndex(store, eitaaUser.id, chosenUsername);
  return { row, isNew: true };
}

export async function updateEitaaWriteAccess(
  store: MontiboxDataStore,
  username: string,
  granted: boolean,
): Promise<boolean> {
  const row = await resolveUserRowByIdentifier(store, username);
  if (!row) return false;
  const profile = { ...((row.profile || {}) as Record<string, unknown>) };
  const eitaa = (profile.eitaa && typeof profile.eitaa === 'object')
    ? { ...(profile.eitaa as Record<string, unknown>) }
    : null;
  if (!eitaa) return false;
  eitaa.writeAccess = Boolean(granted);
  eitaa.writeAccessUpdatedAt = Date.now();
  profile.eitaa = eitaa;
  row.profile = profile;
  await store.saveUserRow(row);
  return true;
}

/** Generates a single-use human-readable linking code (e.g. KH-48291A) for Eitaa -> OTP migration. */
export async function createEitaaLinkCode(
  store: MontiboxDataStore,
  username: string,
): Promise<{ ok: true; code: string; expiresAt: number } | { ok: false; message: string }> {
  const row = await resolveUserRowByIdentifier(store, username);
  if (!row) return { ok: false, message: 'حساب کاربری یافت نشد.' };
  const profile = (row.profile || {}) as Record<string, unknown>;
  const eitaa = (profile.eitaa && typeof profile.eitaa === 'object')
    ? (profile.eitaa as Record<string, unknown>)
    : null;
  const eitaaId = Number(eitaa?.id);
  if (!Number.isSafeInteger(eitaaId) || eitaaId <= 0) {
    return { ok: false, message: 'این حساب به ایتا متصل نیست.' };
  }

  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  const code = `KH-${suffix}`;
  const now = Date.now();
  const expiresAt = now + LINK_CODE_TTL_MS;

  const doc = await loadLinkCodes(store);
  doc.byCodeHash[hashLinkCode(code)] = {
    username: row.username,
    eitaaId,
    createdAt: now,
    expiresAt,
  };
  await saveLinkCodes(store, doc);
  return { ok: true, code, expiresAt };
}

function mergeUniqueByKey(base: unknown[], incoming: unknown[], getKey: (item: unknown) => string): unknown[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const item of [...base, ...incoming]) {
    if (item == null) continue;
    const key = getKey(item);
    if (!key) {
      out.push(item);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function itemKey(item: unknown): string {
  if (typeof item === 'string') return `s:${item.trim()}`;
  if (item && typeof item === 'object') {
    const o = item as Record<string, unknown>;
    const id = String(o.id || o.trackId || o.path || o.playlistId || '').trim();
    if (id) return `o:${id}`;
  }
  return '';
}

/**
 * Merges an Eitaa Mini-App account into an authenticated OTP Khime account,
 * marking the destination account as `transitionalFromEitaa: true` ("انتقالی از ایتا").
 */
export async function redeemEitaaLinkCode(
  store: MontiboxDataStore,
  rawCode: string,
  targetOtpUsername: string,
): Promise<{
  ok: true;
  mergedPlaylists: number;
  mergedFavorites: number;
  mergedHistory: number;
  eitaaUsername: string | null;
} | {
  ok: false;
  code: string;
  message: string;
}> {
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!/^KH-[A-Z0-9]{6}$/.test(cleanCode)) {
    return { ok: false, code: 'invalid_code_format', message: 'فرمت کد اتصال نامعتبر است (مثال: KH-ABC123).' };
  }

  const doc = await loadLinkCodes(store);
  const codeHash = hashLinkCode(cleanCode);
  const record = doc.byCodeHash[codeHash];
  if (!record || Number(record.expiresAt) <= Date.now()) {
    return { ok: false, code: 'code_expired', message: 'کد اتصال یافت نشد یا منقضی شده است.' };
  }

  const targetRow = await resolveUserRowByIdentifier(store, targetOtpUsername);
  if (!targetRow) {
    return { ok: false, code: 'target_not_found', message: 'حساب مقصد یافت نشد.' };
  }

  const sourceRow = await resolveUserRowByIdentifier(store, record.username);
  if (!sourceRow) {
    delete doc.byCodeHash[codeHash];
    await saveLinkCodes(store, doc);
    return { ok: false, code: 'source_not_found', message: 'حساب ایتا یافت نشد.' };
  }

  if (sourceRow.username === targetRow.username) {
    delete doc.byCodeHash[codeHash];
    await saveLinkCodes(store, doc);
    return {
      ok: true,
      mergedPlaylists: 0,
      mergedFavorites: 0,
      mergedHistory: 0,
      eitaaUsername: String((sourceRow.profile as Record<string, unknown>)?.eitaa ? ((sourceRow.profile as Record<string, unknown>).eitaa as Record<string, unknown>).username || '' : '') || null,
    };
  }

  const targetPlaylists = Array.isArray(targetRow.playlists) ? targetRow.playlists : [];
  const sourcePlaylists = Array.isArray(sourceRow.playlists) ? sourceRow.playlists : [];
  const normalizedSourcePlaylists = sourcePlaylists.map((pl) => {
    if (!pl || typeof pl !== 'object') return pl;
    return { ...(pl as Record<string, unknown>), owner: targetRow.username };
  });
  const mergedPlaylistsArr = mergeUniqueByKey(targetPlaylists, normalizedSourcePlaylists, itemKey);

  const targetFavorites = Array.isArray(targetRow.favorites) ? targetRow.favorites : [];
  const sourceFavorites = Array.isArray(sourceRow.favorites) ? sourceRow.favorites : [];
  const mergedFavoritesArr = mergeUniqueByKey(targetFavorites, sourceFavorites, itemKey);

  const targetFavPl = Array.isArray(targetRow.favoritePlaylists) ? targetRow.favoritePlaylists : [];
  const sourceFavPl = Array.isArray(sourceRow.favoritePlaylists) ? sourceRow.favoritePlaylists : [];
  const mergedFavPlArr = mergeUniqueByKey(targetFavPl, sourceFavPl, itemKey);

  const targetHistory = Array.isArray(targetRow.listeningHistory) ? targetRow.listeningHistory : [];
  const sourceHistory = Array.isArray(sourceRow.listeningHistory) ? sourceRow.listeningHistory : [];
  const mergedHistoryArr = mergeUniqueByKey(targetHistory, sourceHistory, itemKey);

  const targetRecent = Array.isArray(targetRow.recentlyPlayed) ? targetRow.recentlyPlayed : [];
  const sourceRecent = Array.isArray(sourceRow.recentlyPlayed) ? sourceRow.recentlyPlayed : [];
  const mergedRecentArr = mergeUniqueByKey(targetRecent, sourceRecent, itemKey).slice(0, 100);

  // Merge daily listening stats safely
  const targetDaily = {
    ...(((targetRow.listeningStats as { daily?: Record<string, number> } | undefined)?.daily) || {}),
  };
  const sourceDaily = ((sourceRow.listeningStats as { daily?: Record<string, number> } | undefined)?.daily) || {};
  for (const [day, val] of Object.entries(sourceDaily)) {
    targetDaily[day] = (Number(targetDaily[day]) || 0) + (Number(val) || 0);
  }

  const now = Date.now();
  const sourceProfile = (sourceRow.profile || {}) as Record<string, unknown>;
  const targetProfile = { ...((targetRow.profile || {}) as Record<string, unknown>) };
  const sourceEitaa: Record<string, unknown> = (sourceProfile.eitaa && typeof sourceProfile.eitaa === 'object')
    ? { ...(sourceProfile.eitaa as Record<string, unknown>) }
    : { id: record.eitaaId };

  targetProfile.originSource = SIGNUP_SOURCE_EITAA;
  targetProfile.transitionalFromEitaa = true;
  targetProfile.transitionedAt = now;
  targetProfile.hasCompletedAppLogin = true;
  targetProfile.eitaa = {
    ...sourceEitaa,
    id: record.eitaaId,
    mergedFromUsername: sourceRow.username,
    mergedAt: now,
  };

  targetRow.profile = targetProfile;
  targetRow.playlists = mergedPlaylistsArr as UserRow['playlists'];
  targetRow.favorites = mergedFavoritesArr as UserRow['favorites'];
  targetRow.favoritePlaylists = mergedFavPlArr as UserRow['favoritePlaylists'];
  targetRow.listeningHistory = mergedHistoryArr as UserRow['listeningHistory'];
  targetRow.recentlyPlayed = mergedRecentArr as UserRow['recentlyPlayed'];
  targetRow.listeningStats = {
    ...(targetRow.listeningStats || {}),
    daily: targetDaily,
  };
  await store.saveUserRow(targetRow);

  // Mark stub account as merged (kept hidden from Admin list for audit traceability)
  sourceRow.profile = {
    ...sourceProfile,
    mergedInto: targetRow.username,
    mergedAt: now,
    hasCompletedAppLogin: true,
  };
  await store.saveUserRow(sourceRow);

  // Re-point Eitaa index to the unified OTP account
  await registerEitaaIndex(store, record.eitaaId, targetRow.username);

  // Consume single-use code
  delete doc.byCodeHash[codeHash];
  await saveLinkCodes(store, doc);

  return {
    ok: true,
    mergedPlaylists: Math.max(0, mergedPlaylistsArr.length - targetPlaylists.length),
    mergedFavorites: Math.max(0, mergedFavoritesArr.length - targetFavorites.length),
    mergedHistory: Math.max(0, mergedHistoryArr.length - targetHistory.length),
    eitaaUsername: typeof sourceEitaa.username === 'string' && sourceEitaa.username ? sourceEitaa.username : null,
  };
}
