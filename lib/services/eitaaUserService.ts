import crypto from 'crypto';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import type { VerifiedEitaaUser } from '../utils/eitaaAuth';
import { SIGNUP_SOURCE_EITAA } from './otpUserRegistration';
import {
  generateUniqueUsernameFromName,
  isUsernameAvailable,
  renameUserAccount,
  resolveUserRowByIdentifier,
  validateCustomUsername,
} from './usernameService';
import { resolveUsernameAlias } from './namayehStore';

const EITAA_INDEX_DOC_ID = 'eitaa_index';
const EITAA_LINK_CODES_DOC_ID = 'eitaa_link_codes';
const PERMANENT_EXPIRES_AT = Number.MAX_SAFE_INTEGER;
const MAX_ACTIVE_LINK_CODES = 100_000;
const KHIME_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (unbiased modulo 256)
const REDEEM_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const REDEEM_MAX_FAILED_ATTEMPTS = 5;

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
  kind?: 'khime_code' | 'one_time';
  redeemedAt?: number;
  redeemedInto?: string;
};

type EitaaLinkCodesDoc = {
  version: 1;
  updatedAt: number;
  pepper?: string;
  byCodeHash: Record<string, LinkCodeRecord>;
};

// Sliding-window failed-attempt tracker to stop online brute-force guessing across users & IPs.
const failedRedeemAttempts = new Map<string, number[]>();

function pruneAttemptTimestamps(list: number[] | undefined, now: number): number[] {
  if (!list || list.length === 0) return [];
  return list.filter((ts) => now - ts < REDEEM_ATTEMPT_WINDOW_MS);
}

function isRedeemRateBlocked(targetUsername: string, ipKey?: string): boolean {
  const now = Date.now();
  const userKey = `user:${targetUsername.trim().toLowerCase()}`;
  const uList = pruneAttemptTimestamps(failedRedeemAttempts.get(userKey), now);
  if (uList.length > 0) failedRedeemAttempts.set(userKey, uList);
  else failedRedeemAttempts.delete(userKey);
  if (uList.length >= REDEEM_MAX_FAILED_ATTEMPTS) return true;

  if (ipKey) {
    const cleanIp = `ip:${ipKey.trim()}`;
    const ipList = pruneAttemptTimestamps(failedRedeemAttempts.get(cleanIp), now);
    if (ipList.length > 0) failedRedeemAttempts.set(cleanIp, ipList);
    else failedRedeemAttempts.delete(cleanIp);
    if (ipList.length >= REDEEM_MAX_FAILED_ATTEMPTS * 2) return true;
  }
  return false;
}

function recordFailedRedeemAttempt(targetUsername: string, ipKey?: string): void {
  const now = Date.now();
  const userKey = `user:${targetUsername.trim().toLowerCase()}`;
  const uList = pruneAttemptTimestamps(failedRedeemAttempts.get(userKey), now);
  uList.push(now);
  failedRedeemAttempts.set(userKey, uList);

  if (ipKey) {
    const cleanIp = `ip:${ipKey.trim()}`;
    const ipList = pruneAttemptTimestamps(failedRedeemAttempts.get(cleanIp), now);
    ipList.push(now);
    failedRedeemAttempts.set(cleanIp, ipList);
  }
}

function clearFailedRedeemAttempts(targetUsername: string): void {
  failedRedeemAttempts.delete(`user:${targetUsername.trim().toLowerCase()}`);
}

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

function getServerPepper(docPepper?: string): string {
  const envPepper = (
    process.env.EITAA_LINK_CODE_PEPPER ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  return `${envPepper}:${docPepper || 'khime-eitaa-hmac-v1'}`;
}

function hashKhimeCodeHmac(canonicalCode: string, docPepper?: string): string {
  return crypto
    .createHmac('sha256', getServerPepper(docPepper))
    .update(canonicalCode.trim().toUpperCase())
    .digest('hex');
}

function hashLegacySha256(canonicalCode: string): string {
  return crypto.createHash('sha256').update(canonicalCode.trim().toUpperCase()).digest('hex');
}

/** Accepts `KH-XXXX-XXXX-XXXX`, `KHXXXXXXXXXXXX`, or legacy `KH-XXXXXX`. */
export function normalizeKhimeCodeInput(rawCode: string): {
  valid: boolean;
  canonical: string;
  kind: 'khime_code' | 'legacy_6' | 'invalid';
} {
  const stripped = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]+/g, '');
  if (!stripped.startsWith('KH')) {
    return { valid: false, canonical: '', kind: 'invalid' };
  }
  const body = stripped.slice(2);
  if (/^[A-Z0-9]{12}$/.test(body)) {
    return {
      valid: true,
      canonical: `KH-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`,
      kind: 'khime_code',
    };
  }
  if (/^[A-Z0-9]{6}$/.test(body)) {
    return {
      valid: true,
      canonical: `KH-${body}`,
      kind: 'legacy_6',
    };
  }
  return { valid: false, canonical: '', kind: 'invalid' };
}

function generateHighEntropyKhimeCode(): string {
  const bytes = crypto.randomBytes(12);
  let body = '';
  for (let i = 0; i < 12; i++) {
    body += KHIME_CODE_ALPHABET[bytes[i] % KHIME_CODE_ALPHABET.length];
  }
  return `KH-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

async function loadLinkCodes(store: MontiboxDataStore): Promise<EitaaLinkCodesDoc> {
  const raw = await store.loadAppDocument<EitaaLinkCodesDoc | null>(EITAA_LINK_CODES_DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.byCodeHash !== 'object') {
    return {
      version: 1,
      updatedAt: 0,
      pepper: crypto.randomBytes(24).toString('hex'),
      byCodeHash: {},
    };
  }
  return {
    version: 1,
    updatedAt: raw.updatedAt || 0,
    pepper: typeof raw.pepper === 'string' && raw.pepper ? raw.pepper : crypto.randomBytes(24).toString('hex'),
    byCodeHash: { ...(raw.byCodeHash || {}) },
  };
}

async function saveLinkCodes(store: MontiboxDataStore, doc: EitaaLinkCodesDoc): Promise<void> {
  const now = Date.now();
  const keptEntries = Object.entries(doc.byCodeHash)
    .filter(([, rec]) => {
      if (!rec) return false;
      // Permanent Khime codes never expire; only prune truly expired legacy temporary entries.
      if (rec.kind === 'khime_code') return true;
      return Number(rec.expiresAt) > now;
    })
    .sort((a, b) => Number(b[1].createdAt) - Number(a[1].createdAt))
    .slice(0, MAX_ACTIVE_LINK_CODES);
  doc.byCodeHash = Object.fromEntries(keptEntries);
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
    await ensureOwnEitaaKhimeCode(store, existing).catch(() => undefined);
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
      autoRegisteredViaEitaa: true,
      onboardingCompletedAt: now,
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
  await ensureOwnEitaaKhimeCode(store, row).catch(() => undefined);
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

function getLinkedEitaaId(profile: Record<string, unknown> | undefined | null): number | null {
  if (!profile) return null;
  const eitaa = profile.eitaa && typeof profile.eitaa === 'object' ? (profile.eitaa as Record<string, unknown>) : null;
  const eitaaId = Number(eitaa?.id);
  if (!Number.isSafeInteger(eitaaId) || eitaaId <= 0) return null;
  return eitaaId;
}

let linkCodeRedeemChain: Promise<unknown> = Promise.resolve();
function withLinkCodeLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = linkCodeRedeemChain.then(fn, fn);
  linkCodeRedeemChain = run.catch(() => undefined);
  return run;
}

async function issuePermanentCodeLocked(
  store: MontiboxDataStore,
  row: UserRow,
  eitaaId: number,
  options?: { claimed?: boolean },
): Promise<{ code: string; expiresAt: number }> {
  const doc = await loadLinkCodes(store);
  const now = Date.now();

  let code = '';
  let codeHash = '';
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateHighEntropyKhimeCode();
    const h = hashKhimeCodeHmac(candidate, doc.pepper);
    if (!doc.byCodeHash[h]) {
      code = candidate;
      codeHash = h;
      break;
    }
  }
  if (!code || !codeHash) {
    code = generateHighEntropyKhimeCode();
    codeHash = hashKhimeCodeHmac(code, doc.pepper);
  }

  doc.byCodeHash[codeHash] = {
    username: row.username,
    eitaaId,
    createdAt: now,
    expiresAt: PERMANENT_EXPIRES_AT,
    kind: 'khime_code',
    ...(options?.claimed ? { redeemedAt: now, redeemedInto: row.username } : {}),
  };
  await saveLinkCodes(store, doc);

  const profile = { ...((row.profile || {}) as Record<string, unknown>) };
  profile.khimeCode = code;
  profile.khimeCodeHash = codeHash;
  profile.khimeCodeIssuedAt = now;
  profile.khimeCodeStatus = options?.claimed ? 'claimed' : 'active';
  row.profile = profile;
  await store.saveUserRow(row);

  return { code, expiresAt: PERMANENT_EXPIRES_AT };
}

/**
 * Ensures each Eitaa or synced-from-Eitaa user has ONE permanent, immutable, globally unique
 * 60-bit `khimeCode` (`KH-XXXX-XXXX-XXXX`) — created once like a National ID and never
 * cancelled, rotated, or expired. Never exposed on public endpoints (`sanitizePublicProfile` strips it).
 */
export async function ensureOwnEitaaKhimeCode(
  store: MontiboxDataStore,
  row: UserRow,
): Promise<{ eligible: boolean; claimed: boolean; code: string | null }> {
  const profile = (row.profile || {}) as Record<string, unknown>;
  const claimed = Boolean(
    profile.transitionalFromEitaa === true ||
      profile.khimeCodeStatus === 'claimed' ||
      (typeof profile.mergedInto === 'string' && profile.mergedInto.trim()),
  );
  const isEitaaOriginated = profile.signupSource === SIGNUP_SOURCE_EITAA || claimed;
  const eitaaId = getLinkedEitaaId(profile);
  if (!isEitaaOriginated || !eitaaId || profile.isSuspended === true) {
    return { eligible: false, claimed, code: null };
  }

  return withLinkCodeLock(async () => {
    const freshRow = await resolveUserRowByIdentifier(store, row.username);
    if (!freshRow) return { eligible: false, claimed, code: null };
    const freshProfile = (freshRow.profile || {}) as Record<string, unknown>;
    if (freshProfile.isSuspended === true) {
      return { eligible: false, claimed, code: null };
    }
    const freshClaimed = Boolean(
      freshProfile.transitionalFromEitaa === true ||
        freshProfile.khimeCodeStatus === 'claimed' ||
        (typeof freshProfile.mergedInto === 'string' && freshProfile.mergedInto.trim()),
    );
    const freshEitaaId = getLinkedEitaaId(freshProfile);
    if (!freshEitaaId) {
      return { eligible: false, claimed: freshClaimed, code: null };
    }

    const existingRaw = typeof freshProfile.khimeCode === 'string' ? freshProfile.khimeCode.trim().toUpperCase() : '';
    const norm = normalizeKhimeCodeInput(existingRaw);
    if (norm.valid && norm.kind === 'khime_code') {
      const doc = await loadLinkCodes(store);
      const codeHash = hashKhimeCodeHmac(norm.canonical, doc.pepper);
      const rec = doc.byCodeHash[codeHash];
      if (!rec) {
        const now = Date.now();
        doc.byCodeHash[codeHash] = {
          username: freshRow.username,
          eitaaId: freshEitaaId,
          createdAt: Number(freshProfile.khimeCodeIssuedAt) || now,
          expiresAt: PERMANENT_EXPIRES_AT,
          kind: 'khime_code',
          ...(freshClaimed ? { redeemedAt: Number(freshProfile.khimeCodeClaimedAt) || now, redeemedInto: freshRow.username } : {}),
        };
        await saveLinkCodes(store, doc);
      }
      return { eligible: !freshClaimed, claimed: freshClaimed, code: norm.canonical };
    }

    const issued = await issuePermanentCodeLocked(store, freshRow, freshEitaaId, { claimed: freshClaimed });
    return { eligible: !freshClaimed, claimed: freshClaimed, code: issued.code };
  });
}

/**
 * Returns the permanent Khime code for an Eitaa account (never invalidating an existing permanent code).
 * If none has been issued yet, creates it once permanently.
 */
export async function createEitaaLinkCode(
  store: MontiboxDataStore,
  username: string,
): Promise<{ ok: true; code: string; expiresAt: number } | { ok: false; message: string }> {
  const row = await resolveUserRowByIdentifier(store, username);
  if (!row) return { ok: false, message: 'حساب کاربری یافت نشد.' };
  const profile = (row.profile || {}) as Record<string, unknown>;
  if (profile.isSuspended === true) {
    return { ok: false, message: 'این حساب کاربری مسدود شده است.' };
  }
  const eitaa = (profile.eitaa && typeof profile.eitaa === 'object')
    ? (profile.eitaa as Record<string, unknown>)
    : null;
  const eitaaId = Number(eitaa?.id);
  if (!Number.isSafeInteger(eitaaId) || eitaaId <= 0) {
    return { ok: false, message: 'این حساب به ایتا متصل نیست.' };
  }

  const info = await ensureOwnEitaaKhimeCode(store, row);
  if (!info.code) {
    return { ok: false, message: 'امکان دریافت کد خیمه برای این حساب وجود ندارد.' };
  }
  return { ok: true, code: info.code, expiresAt: PERMANENT_EXPIRES_AT };
}

export function needsEitaaOnboarding(profile: Record<string, unknown> | undefined | null): boolean {
  if (!profile) return false;
  if (profile.signupSource !== SIGNUP_SOURCE_EITAA) return false;
  if (profile.onboardingCompletedAt) return false;
  return true;
}

function sanitizeDisplayName(raw: string): string {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Completes the first-time Eitaa Mini-App registration profile step without forcing OTP.
 * Allows editing displayName and optionally choosing a custom username (preserving all data & tokens).
 */
export async function completeEitaaOnboarding(
  store: MontiboxDataStore,
  currentUsername: string,
  input: { displayName?: string; customUsername?: string; skip?: boolean },
): Promise<
  | { ok: true; row: UserRow; renamed: boolean; oldUsername: string; newUsername: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const existing = await resolveUserRowByIdentifier(store, currentUsername);
  if (!existing) {
    return { ok: false, status: 404, code: 'user_not_found', message: 'حساب کاربری یافت نشد.' };
  }

  let row = existing;
  const oldUsername = row.username;
  let renamed = false;

  const profileBefore = (row.profile || {}) as Record<string, unknown>;
  const eitaaObj = (profileBefore.eitaa && typeof profileBefore.eitaa === 'object')
    ? (profileBefore.eitaa as Record<string, unknown>)
    : null;
  if (!eitaaObj) {
    return { ok: false, status: 400, code: 'not_eitaa_account', message: 'این حساب از طریق ایتا ایجاد نشده است.' };
  }

  const nextDisplayNameRaw = typeof input.displayName === 'string' ? sanitizeDisplayName(input.displayName) : '';
  if (!input.skip && typeof input.displayName === 'string' && nextDisplayNameRaw.length < 2) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_display_name',
      message: 'نام نمایشی باید حداقل ۲ کاراکتر باشد.',
    };
  }

  const requestedUsername = typeof input.customUsername === 'string' ? input.customUsername.trim() : '';
  if (!input.skip && requestedUsername) {
    const validation = validateCustomUsername(requestedUsername);
    if ('code' in validation) {
      return { ok: false, status: 400, code: validation.code, message: validation.message };
    }
    if (validation.username !== row.username.toLowerCase()) {
      const avail = await isUsernameAvailable(store, validation.username, { currentUsername: row.username });
      if (!avail.available) {
        return {
          ok: false,
          status: 409,
          code: 'username_taken',
          message: 'این نام کاربری قبلاً انتخاب شده است. نام دیگری وارد کنید.',
        };
      }
      const renameRes = await renameUserAccount(store, row.username, validation.username);
      if (renameRes.ok === false) {
        return {
          ok: false,
          status: renameRes.status,
          code: renameRes.code,
          message: renameRes.message,
        };
      }
      row = renameRes.row;
      renamed = renameRes.newUsername !== oldUsername;
      const eitaaId = Number(eitaaObj.id);
      if (Number.isSafeInteger(eitaaId) && eitaaId > 0) {
        await registerEitaaIndex(store, eitaaId, row.username).catch(() => undefined);
      }
    }
  }

  const now = Date.now();
  const nextProfile: Record<string, unknown> = { ...((row.profile || {}) as Record<string, unknown>) };
  if (!input.skip && nextDisplayNameRaw) {
    nextProfile.displayName = nextDisplayNameRaw;
  }
  nextProfile.onboardingCompletedAt = now;
  nextProfile.updatedAt = now;
  row.profile = nextProfile;
  await store.saveUserRow(row);

  if (renamed) {
    // Re-point the user's permanent Khime code index entry to the renamed username
    await withLinkCodeLock(async () => {
      const doc = await loadLinkCodes(store);
      let changed = false;
      for (const rec of Object.values(doc.byCodeHash)) {
        if (rec && rec.username === oldUsername) {
          rec.username = row.username;
          changed = true;
        }
      }
      if (changed) {
        await saveLinkCodes(store, doc);
      }
    });
  }

  return {
    ok: true,
    row,
    renamed,
    oldUsername,
    newUsername: row.username,
  };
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
 * Links an Eitaa account into an authenticated OTP Khime account using the user's unique,
 * permanent high-entropy Khime code (`KH-XXXX-XXXX-XXXX`).
 *
 * The Khime code itself stays permanently attached to the unified user identity (never expires or resets),
 * while cross-user re-linking / hijacking is strictly blocked after the first link (`409 code_already_claimed`).
 */
export async function redeemEitaaLinkCode(
  store: MontiboxDataStore,
  rawCode: string,
  targetOtpUsername: string,
  meta?: { ipKey?: string },
): Promise<{
  ok: true;
  mergedPlaylists: number;
  mergedFavorites: number;
  mergedHistory: number;
  eitaaUsername: string | null;
  khimeCode: string;
} | {
  ok: false;
  status?: number;
  code: string;
  message: string;
}> {
  return withLinkCodeLock(async () => {
    const ipKey = meta?.ipKey;
    if (isRedeemRateBlocked(targetOtpUsername, ipKey)) {
      return {
        ok: false,
        status: 429,
        code: 'too_many_attempts',
        message: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است؛ لطفاً ۱۵ دقیقه دیگر دوباره امتحان کنید.',
      };
    }

    const targetRow = await resolveUserRowByIdentifier(store, targetOtpUsername);
    if (!targetRow) {
      return { ok: false, status: 404, code: 'target_not_found', message: 'حساب مقصد یافت نشد.' };
    }

    const targetProfileExisting = (targetRow.profile || {}) as Record<string, unknown>;
    const existingTargetEitaaId = Number(
      (targetProfileExisting.eitaa as Record<string, unknown> | undefined)?.id,
    );
    if (
      targetProfileExisting.transitionalFromEitaa === true ||
      Boolean(targetProfileExisting.mergedInto) ||
      (Number.isSafeInteger(existingTargetEitaaId) && existingTargetEitaaId > 0)
    ) {
      return {
        ok: false,
        status: 409,
        code: 'already_linked_to_eitaa',
        message: 'این حساب قبلاً به یک حساب ایتا متصل شده است و امکان ثبت کد دیگر وجود ندارد.',
      };
    }

    const normalized = normalizeKhimeCodeInput(rawCode);
    if (!normalized.valid) {
      recordFailedRedeemAttempt(targetOtpUsername, ipKey);
      return {
        ok: false,
        status: 400,
        code: 'invalid_code_format',
        message: 'فرمت کد خیمه نامعتبر است (مثال: KH-8K4M-P9QW-2R7T).',
      };
    }

    const doc = await loadLinkCodes(store);
    const hmacHash = hashKhimeCodeHmac(normalized.canonical, doc.pepper);
    const legacyHash = hashLegacySha256(normalized.canonical);
    const matchedHash = doc.byCodeHash[hmacHash]
      ? hmacHash
      : doc.byCodeHash[legacyHash]
        ? legacyHash
        : '';
    const record = matchedHash ? doc.byCodeHash[matchedHash] : undefined;

    if (!record || (record.kind !== 'khime_code' && Number(record.expiresAt) <= Date.now())) {
      if (record && matchedHash && record.kind !== 'khime_code') {
        delete doc.byCodeHash[matchedHash];
        await saveLinkCodes(store, doc);
      }
      recordFailedRedeemAttempt(targetOtpUsername, ipKey);
      return {
        ok: false,
        status: 400,
        code: 'code_expired',
        message: 'کد خیمه یافت نشد یا معتبر نیست.',
      };
    }

    if (record.redeemedAt || record.redeemedInto) {
      recordFailedRedeemAttempt(targetOtpUsername, ipKey);
      return {
        ok: false,
        status: 409,
        code: 'code_already_claimed',
        message: 'این کد خیمه قبلاً به یک حساب متصل شده است و توسط کاربر دیگری قابل استفاده نیست.',
      };
    }

    const sourceRow = await resolveUserRowByIdentifier(store, record.username);
    if (!sourceRow) {
      recordFailedRedeemAttempt(targetOtpUsername, ipKey);
      return { ok: false, status: 400, code: 'source_not_found', message: 'کد خیمه معتبر نیست.' };
    }

    const sourceProfileCheck = (sourceRow.profile || {}) as Record<string, unknown>;
    if (
      sourceProfileCheck.isSuspended === true ||
      sourceProfileCheck.transitionalFromEitaa === true ||
      sourceProfileCheck.khimeCodeStatus === 'claimed' ||
      (typeof sourceProfileCheck.mergedInto === 'string' && sourceProfileCheck.mergedInto.trim())
    ) {
      recordFailedRedeemAttempt(targetOtpUsername, ipKey);
      return {
        ok: false,
        status: 409,
        code: 'code_already_claimed',
        message: 'این کد خیمه قبلاً به یک حساب متصل شده است و توسط کاربر دیگری قابل استفاده نیست.',
      };
    }

    const now = Date.now();
    // Lock concurrent/cross-user claims up front while keeping the permanent code identity intact.
    doc.byCodeHash[matchedHash] = {
      ...record,
      username: targetRow.username,
      expiresAt: PERMANENT_EXPIRES_AT,
      kind: 'khime_code',
      redeemedAt: now,
      redeemedInto: targetRow.username,
    };
    await saveLinkCodes(store, doc);

    const permanentCode = typeof sourceProfileCheck.khimeCode === 'string' && sourceProfileCheck.khimeCode.trim()
      ? sourceProfileCheck.khimeCode.trim().toUpperCase()
      : normalized.canonical;
    const permanentHash = typeof sourceProfileCheck.khimeCodeHash === 'string' && sourceProfileCheck.khimeCodeHash
      ? sourceProfileCheck.khimeCodeHash
      : matchedHash;
    const permanentIssuedAt = Number(sourceProfileCheck.khimeCodeIssuedAt) || record.createdAt || now;

    if (sourceRow.username === targetRow.username) {
      clearFailedRedeemAttempts(targetOtpUsername);
      const eitaaObj = (sourceRow.profile as Record<string, unknown>)?.eitaa as Record<string, unknown> | undefined;
      return {
        ok: true,
        mergedPlaylists: 0,
        mergedFavorites: 0,
        mergedHistory: 0,
        eitaaUsername: typeof eitaaObj?.username === 'string' && eitaaObj.username ? eitaaObj.username : null,
        khimeCode: permanentCode,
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

    const sourceProfile = { ...sourceProfileCheck };
    const targetProfile = { ...targetProfileExisting };
    const sourceEitaa: Record<string, unknown> = (sourceProfile.eitaa && typeof sourceProfile.eitaa === 'object')
      ? { ...(sourceProfile.eitaa as Record<string, unknown>) }
      : { id: record.eitaaId };

    // Keep the permanent Khime code on the unified user forever (never cancelled/wiped!)
    targetProfile.khimeCode = permanentCode;
    targetProfile.khimeCodeHash = permanentHash;
    targetProfile.khimeCodeIssuedAt = permanentIssuedAt;
    targetProfile.khimeCodeStatus = 'claimed';
    targetProfile.khimeCodeClaimedAt = now;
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

    // Mark source stub merged so it cannot be re-claimed by anyone else while keeping audit record
    sourceRow.profile = {
      ...sourceProfile,
      khimeCode: permanentCode,
      khimeCodeHash: permanentHash,
      khimeCodeIssuedAt: permanentIssuedAt,
      khimeCodeStatus: 'claimed',
      khimeCodeClaimedAt: now,
      mergedInto: targetRow.username,
      mergedAt: now,
      hasCompletedAppLogin: true,
    };
    await store.saveUserRow(sourceRow);

    // Re-point Eitaa index to the unified OTP account
    await registerEitaaIndex(store, record.eitaaId, targetRow.username);
    clearFailedRedeemAttempts(targetOtpUsername);

    return {
      ok: true,
      mergedPlaylists: Math.max(0, mergedPlaylistsArr.length - targetPlaylists.length),
      mergedFavorites: Math.max(0, mergedFavoritesArr.length - targetFavorites.length),
      mergedHistory: Math.max(0, mergedHistoryArr.length - targetHistory.length),
      eitaaUsername: typeof sourceEitaa.username === 'string' && sourceEitaa.username ? sourceEitaa.username : null,
      khimeCode: permanentCode,
    };
  });
}
