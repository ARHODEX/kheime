import fs from 'fs';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { transliterate } from 'transliteration';
import { markUsernameRenamed } from '../utils/auth';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import {
  isPhoneLikeHandle,
  normalizeUsernameInput,
  RESERVED_USERNAMES,
  transliterateDisplayNameToSlug,
  validateCustomUsername,
  type UsernameValidationResult,
} from '../../src/shared/usernameValidation';
import { normalizePhone, profilePhoneCandidates } from '../../src/shared/phoneNormalize';
import {
  addUsernameAlias,
  getArtistProfile,
  isArtistUser,
  loadUsernameAliases,
  publicStageName,
  resolveUsernameAlias,
  syncNamayehArtistUsername,
} from './namayehStore';
import { loadArtistFollows, saveArtistFollows } from './artistFollows';
import { loadArtistIndex, saveArtistIndex, upsertArtistIndexEntry } from './artistIndex';
import { invalidateCatalogArtistsCache } from './catalogArtistsCache';
import { migratePlaylistShortLinkOwner } from './playlistShortLinks';
import { migrateAccessTokenUsername } from '../utils/accessToken';
import { migrateRefreshTokenUsername } from '../utils/refreshToken';
import { invalidateCachedManagerValid, type ManagerProfile } from '../utils/managerAuth';
import {
  PROFILE_PHOTO_FULL_NAME,
  PROFILE_PHOTO_THUMB_NAME,
  profilePhotoApiPath,
} from './profilePhotoProcess';

export {
  isPhoneLikeHandle,
  normalizeUsernameInput,
  RESERVED_USERNAMES,
  transliterateDisplayNameToSlug,
  validateCustomUsername,
  type UsernameValidationResult,
};

const PHONE_INDEX_DOC_ID = 'phone_index';

type PhoneIndexDoc = {
  version: 1;
  updatedAt: number;
  byPhone: Record<string, string>;
};

let renameChain: Promise<unknown> = Promise.resolve();
function withRenameLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = renameChain.then(fn, fn);
  renameChain = run.catch(() => undefined);
  return run;
}

let migrationPromise: Promise<{ migrated: number; skipped: number; failed: number }> | null = null;

async function loadPhoneIndex(store: MontiboxDataStore): Promise<PhoneIndexDoc> {
  const raw = await store.loadAppDocument<PhoneIndexDoc | null>(PHONE_INDEX_DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.byPhone !== 'object') {
    return { version: 1, updatedAt: 0, byPhone: {} };
  }
  return { version: 1, updatedAt: raw.updatedAt || 0, byPhone: { ...(raw.byPhone || {}) } };
}

async function savePhoneIndex(store: MontiboxDataStore, doc: PhoneIndexDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(PHONE_INDEX_DOC_ID, doc);
}

export async function registerPhoneIndex(
  store: MontiboxDataStore,
  rawPhone: string,
  username: string,
): Promise<void> {
  const phone = normalizePhone(rawPhone);
  const cleanUser = String(username || '').trim();
  if (!phone || phone.length < 10 || !cleanUser) return;
  const doc = await loadPhoneIndex(store);
  if (doc.byPhone[phone] === cleanUser) return;
  doc.byPhone[phone] = cleanUser;
  await savePhoneIndex(store, doc);
}

/**
 * Generates an ASCII lowercase base slug from a Persian or English display name.
 * Always avoids phone-like patterns and reserved handles.
 */
export function slugifyDisplayNameWithFallback(
  displayName: string,
  fallbackPrefix: 'user' | 'artist' = 'user',
): string {
  const raw = String(displayName || '').trim();
  const slug = transliterateDisplayNameToSlug(raw, {
    extraLatinFallback: (text) => transliterate(text),
  });
  if (slug && validateCustomUsername(slug).ok) {
    return slug;
  }
  const hash = createHash('sha1')
    .update(`${raw || fallbackPrefix}:${Date.now()}:${Math.random()}`)
    .digest('hex')
    .slice(0, 8);
  return `${fallbackPrefix}_${hash}`;
}

export async function isUsernameAvailable(
  store: MontiboxDataStore,
  candidateRaw: string,
  opts?: { currentUsername?: string; taken?: Set<string> },
): Promise<{ available: boolean; reason?: 'invalid' | 'taken'; validation?: UsernameValidationResult }> {
  const validation = validateCustomUsername(candidateRaw);
  if (!validation.ok) {
    return { available: false, reason: 'invalid', validation };
  }
  const candidate = validation.username;
  const currentLower = opts?.currentUsername ? opts.currentUsername.trim().toLowerCase() : '';
  if (candidate === currentLower) {
    return { available: true, validation };
  }

  if (opts?.taken) {
    for (const t of opts.taken) {
      if (t.toLowerCase() === candidate) return { available: false, reason: 'taken', validation };
    }
  }

  if (await store.userExists(candidate)) {
    return { available: false, reason: 'taken', validation };
  }

  const all = await store.listUsernames().catch(() => []);
  if (all.some((u) => u.trim().toLowerCase() === candidate && u.trim().toLowerCase() !== currentLower)) {
    return { available: false, reason: 'taken', validation };
  }

  const aliases = await loadUsernameAliases(store);
  const aliasTarget = aliases[candidate];
  if (aliasTarget && aliasTarget.trim().toLowerCase() !== currentLower) {
    const targetExists = await store.userExists(aliasTarget).catch(() => false);
    if (targetExists) {
      return { available: false, reason: 'taken', validation };
    }
  }

  return { available: true, validation };
}

export async function generateUniqueUsernameFromName(
  store: MontiboxDataStore,
  displayName: string,
  opts?: {
    fallbackPrefix?: 'user' | 'artist';
    taken?: Set<string>;
    currentUsername?: string;
  },
): Promise<string> {
  const prefix = opts?.fallbackPrefix || 'user';
  const base = slugifyDisplayNameWithFallback(displayName, prefix);

  // Build fast lowercased lookup sets once to avoid N repeated disk scans during bulk sync
  const allUsers = await store.listUsernames().catch(() => []);
  const aliases = await loadUsernameAliases(store);
  const currentLower = opts?.currentUsername ? opts.currentUsername.trim().toLowerCase() : '';
  const usedLower = new Set<string>();
  for (const u of allUsers) {
    const low = u.trim().toLowerCase();
    if (low && low !== currentLower) usedLower.add(low);
  }
  for (const [aliasKey, target] of Object.entries(aliases)) {
    const low = aliasKey.trim().toLowerCase();
    if (low && target.trim().toLowerCase() !== currentLower) {
      usedLower.add(low);
    }
  }
  if (opts?.taken) {
    for (const t of opts.taken) usedLower.add(t.trim().toLowerCase());
  }

  let candidate = base;
  let counter = 2;
  while (
    usedLower.has(candidate) ||
    !validateCustomUsername(candidate).ok ||
    (await store.userExists(candidate).catch(() => false))
  ) {
    const suffix = `_${counter}`;
    const trimmedBase = base.slice(0, Math.max(3, 28 - suffix.length)).replace(/_+$/g, '') || prefix;
    candidate = `${trimmedBase}${suffix}`;
    counter += 1;
    if (counter > 150) {
      const rand = createHash('sha1')
        .update(`${displayName}:${Date.now()}:${Math.random()}`)
        .digest('hex')
        .slice(0, 8);
      candidate = `${prefix}_${rand}`;
      if (!usedLower.has(candidate)) break;
    }
  }

  opts?.taken?.add(candidate);
  return candidate;
}

/**
 * Finds a user row by their phone number (regardless of whether their username is
 * transliterated, custom, or a legacy phone number).
 */
export async function findUserRowByPhone(
  store: MontiboxDataStore,
  rawMobile: string,
  opts?: { excludeUsernames?: Set<string> },
): Promise<UserRow | null> {
  const mobile = normalizePhone(rawMobile);
  if (!mobile || mobile.length < 10) return null;

  const isExcluded = (uname: string) => opts?.excludeUsernames?.has(uname) ?? false;

  const verifyMatch = (row: UserRow | null): UserRow | null => {
    if (!row || isExcluded(row.username)) return null;
    const candidates = profilePhoneCandidates(row.username, row.profile || {});
    return candidates.includes(mobile) ? row : null;
  };

  // 1. Check phone_index cache
  const phoneIdx = await loadPhoneIndex(store);
  const cachedUsername = phoneIdx.byPhone[mobile];
  if (cachedUsername) {
    const direct = verifyMatch(await store.getUserRow(cachedUsername).catch(() => null));
    if (direct) return direct;
    const aliased = await resolveUsernameAlias(store, cachedUsername);
    if (aliased) {
      const resolved = verifyMatch(await store.getUserRow(aliased).catch(() => null));
      if (resolved) {
        await registerPhoneIndex(store, mobile, resolved.username);
        return resolved;
      }
    }
  }

  // 2. Check legacy direct username (09...) or its alias
  const directLegacy = verifyMatch(await store.getUserRow(mobile).catch(() => null));
  if (directLegacy) {
    await registerPhoneIndex(store, mobile, directLegacy.username);
    return directLegacy;
  }
  const legacyAlias = await resolveUsernameAlias(store, mobile);
  if (legacyAlias) {
    const aliasedRow = verifyMatch(await store.getUserRow(legacyAlias).catch(() => null));
    if (aliasedRow) {
      await registerPhoneIndex(store, mobile, aliasedRow.username);
      return aliasedRow;
    }
  }

  // 3. MongoDB indexed fast lookup
  const altVariants = [mobile];
  if (mobile.startsWith('09') && mobile.length === 11) {
    altVariants.push(`98${mobile.slice(1)}`, `+98${mobile.slice(1)}`, mobile.slice(1));
  }
  const mongoHit = await store.findUsernameByPhoneFast(altVariants).catch(() => null);
  if (mongoHit && !isExcluded(mongoHit)) {
    const row = verifyMatch(await store.getUserRow(mongoHit).catch(() => null));
    if (row) {
      await registerPhoneIndex(store, mobile, row.username);
      return row;
    }
  }

  // 4. Full scan fallback (filesystem mode / unindexed phone)
  const usernames = await store.listUsernames().catch(() => []);
  for (const u of usernames) {
    if (isExcluded(u)) continue;
    const row = await store.getUserRow(u).catch(() => null);
    const verified = verifyMatch(row);
    if (verified) {
      await registerPhoneIndex(store, mobile, verified.username);
      return verified;
    }
  }

  return null;
}

/**
 * Resolves a user by canonical username, alias (including renamed or migrated phone),
 * case-insensitive username, or UUID `id`.
 */
export async function resolveUserRowByIdentifier(
  store: MontiboxDataStore,
  identifier: string,
): Promise<UserRow | null> {
  const clean = String(identifier || '').trim();
  if (!clean) return null;

  const direct = await store.getUserRow(clean).catch(() => null);
  if (direct) return direct;

  const aliasTarget = await resolveUsernameAlias(store, clean);
  if (aliasTarget) {
    const aliased = await store.getUserRow(aliasTarget).catch(() => null);
    if (aliased) return aliased;
  }

  if (isPhoneLikeHandle(clean) || (clean.startsWith('09') && clean.length === 11)) {
    const byPhone = await findUserRowByPhone(store, clean).catch(() => null);
    if (byPhone) return byPhone;
  }

  const normalizedLower = clean.toLowerCase();
  if (normalizedLower !== clean) {
    const lowerRow = await store.getUserRow(normalizedLower).catch(() => null);
    if (lowerRow) return lowerRow;
    const lowerAlias = await resolveUsernameAlias(store, normalizedLower);
    if (lowerAlias) {
      const row = await store.getUserRow(lowerAlias).catch(() => null);
      if (row) return row;
    }
  }

  const byId = await store.getUserRowById(clean).catch(() => null);
  if (byId) return byId;

  const all = await store.listUsernames().catch(() => []);
  const ciHit = all.find((u) => u.trim().toLowerCase() === normalizedLower);
  if (ciHit) {
    return store.getUserRow(ciHit).catch(() => null);
  }

  return null;
}

/** Returns a safe non-phone public handle for any serialized user/artist response. */
export function safePublicUsername(profile: Record<string, unknown>, username: string): string {
  const pub = typeof profile.publicUsername === 'string' ? profile.publicUsername.trim() : '';
  if (pub && !isPhoneLikeHandle(pub)) return pub;
  const profUser = typeof profile.username === 'string' ? profile.username.trim() : '';
  if (profUser && !isPhoneLikeHandle(profUser)) return profUser;
  const u = String(username || '').trim();
  if (u && !isPhoneLikeHandle(u)) return u;
  const stageOrName = publicStageName(profile, '');
  if (stageOrName && !isPhoneLikeHandle(stageOrName)) {
    const slug = slugifyDisplayNameWithFallback(stageOrName, isArtistUser(profile) ? 'artist' : 'user');
    return slug;
  }
  const hash = createHash('sha1').update(u || 'user').digest('hex').slice(0, 8);
  return `${isArtistUser(profile) ? 'artist' : 'user'}_${hash}`;
}

export async function renameUserAccount(
  store: MontiboxDataStore,
  oldUsernameRaw: string,
  newUsernameRaw: string,
  opts?: { storageDir?: string },
): Promise<{
  ok: true;
  oldUsername: string;
  newUsername: string;
  row: UserRow;
} | {
  ok: false;
  status: number;
  code: string;
  message: string;
}> {
  return withRenameLock(async () => {
    const oldUsername = String(oldUsernameRaw || '').trim();
    if (!oldUsername) {
      return { ok: false, status: 400, code: 'username_required', message: 'نام کاربری فعلی مشخص نیست.' };
    }

    const validation = validateCustomUsername(newUsernameRaw);
    if ('code' in validation) {
      return { ok: false, status: 400, code: validation.code, message: validation.message };
    }
    const newUsername = validation.username;

    const oldRow = await store.getUserRow(oldUsername);
    if (!oldRow) {
      return { ok: false, status: 404, code: 'user_not_found', message: 'حساب کاربری یافت نشد.' };
    }

    if (oldRow.username === newUsername) {
      return { ok: true, oldUsername: oldRow.username, newUsername, row: oldRow };
    }

    const avail = await isUsernameAvailable(store, newUsername, { currentUsername: oldRow.username });
    if (!avail.available) {
      return {
        ok: false,
        status: 409,
        code: 'username_taken',
        message: 'این نام کاربری قبلاً انتخاب شده است. نام دیگری وارد کنید.',
      };
    }

    const canonicalOld = oldRow.username;
    const profile: Record<string, unknown> = { ...(oldRow.profile || {}) };
    if (!oldRow.id) {
      oldRow.id = randomUUID();
    }
    const userId = oldRow.id;

    // Preserve private phone number BEFORE changing username if old username was phone-like
    if (isPhoneLikeHandle(canonicalOld) && !profile.phone) {
      const normalized = normalizePhone(canonicalOld);
      if (normalized.length >= 10) profile.phone = normalized;
    }

    // Track non-phone previous usernames internally if desired; never retain raw phone numbers in public fields
    const prevLegacy = Array.isArray(profile.legacyUsernames) ? (profile.legacyUsernames as string[]) : [];
    const nextLegacy = new Set(prevLegacy.filter((u) => !isPhoneLikeHandle(u)));
    if (!isPhoneLikeHandle(canonicalOld)) nextLegacy.add(canonicalOld);
    if (nextLegacy.size > 0) profile.legacyUsernames = [...nextLegacy];

    profile.username = newUsername;
    profile.publicUsername = newUsername;

    // Rewrite legacy username-based photo URLs to use stable UUID `userId`
    const oldEncoded = encodeURIComponent(canonicalOld);
    const rewritePhotoUrl = (val: unknown, fallbackFile: string): string | null => {
      const s = typeof val === 'string' ? val.trim() : '';
      if (!s) return null;
      if (
        s.startsWith(`/api/user/photo/${canonicalOld}/`) ||
        s.startsWith(`/api/user/photo/${oldEncoded}/`)
      ) {
        const qIdx = s.indexOf('?');
        const ver = qIdx >= 0 ? s.slice(qIdx + 1).replace(/^v=/, '') : undefined;
        const vNum = ver && /^\d+$/.test(ver) ? Number(ver) : Date.now();
        return profilePhotoApiPath(userId, fallbackFile, vNum);
      }
      return s;
    };
    const nextPic = rewritePhotoUrl(profile.profilePic, PROFILE_PHOTO_THUMB_NAME);
    if (nextPic) profile.profilePic = nextPic;
    const nextFull = rewritePhotoUrl(profile.profilePhotoUrl, PROFILE_PHOTO_FULL_NAME);
    if (nextFull) profile.profilePhotoUrl = nextFull;

    // Move banners if storageDir provided
    if (opts?.storageDir) {
      const userBannerDir = path.join(opts.storageDir, 'UserBanners');
      const oldUserBanner = path.join(userBannerDir, `${canonicalOld}.webp`);
      const newUserBanner = path.join(userBannerDir, `${newUsername}.webp`);
      if (fs.existsSync(oldUserBanner) && !fs.existsSync(newUserBanner)) {
        try {
          fs.mkdirSync(userBannerDir, { recursive: true });
          fs.renameSync(oldUserBanner, newUserBanner);
        } catch { /* ignore */ }
      }

      const artistBannerDir = path.join(opts.storageDir, 'ArtistBanners');
      const oldArtistBanner = path.join(artistBannerDir, `${canonicalOld}.webp`);
      const newArtistBanner = path.join(artistBannerDir, `${newUsername}.webp`);
      if (fs.existsSync(oldArtistBanner) && !fs.existsSync(newArtistBanner)) {
        try {
          fs.mkdirSync(artistBannerDir, { recursive: true });
          fs.renameSync(oldArtistBanner, newArtistBanner);
        } catch { /* ignore */ }
      }
    }

    const ap = { ...getArtistProfile(profile) } as Record<string, unknown>;
    if (
      typeof ap.bannerUrl === 'string' &&
      (ap.bannerUrl.includes(`/api/artist/banner/${canonicalOld}`) ||
        ap.bannerUrl.includes(`/api/artist/banner/${oldEncoded}`) ||
        ap.bannerUrl.includes(`/api/artist-banner/${canonicalOld}`) ||
        ap.bannerUrl.includes(`/api/artist-banner/${oldEncoded}`))
    ) {
      ap.bannerUrl = `/api/artist/banner/${encodeURIComponent(newUsername)}?v=${Date.now()}`;
      profile.artistProfile = ap;
    }

    // Update playlist owners so owner checks (`pl.owner === user.username`) remain consistent
    const playlists = Array.isArray(oldRow.playlists) ? oldRow.playlists.map((pl) => {
      if (!pl || typeof pl !== 'object') return pl;
      const p = { ...(pl as Record<string, unknown>) };
      if (p.owner === canonicalOld || p.owner === oldRow.profile?.username) {
        p.owner = newUsername;
      }
      return p;
    }) : [];

    const nextRow: UserRow = {
      ...oldRow,
      id: userId,
      username: newUsername,
      profile,
      playlists,
    };

    // 1. Atomically rename primary user directory/document
    await store.renameUserRecord(canonicalOld, newUsername, nextRow);

    // 2. Record bidirectional/chain alias so old links/tokens/paths resolve seamlessly
    await addUsernameAlias(store, canonicalOld, newUsername);

    // 3. Migrate active auth tokens so logged-in sessions on web & mobile keep working
    await migrateAccessTokenUsername(store, canonicalOld, newUsername).catch(() => 0);
    await migrateRefreshTokenUsername(store, canonicalOld, newUsername).catch(() => 0);

    // 4. Update artist_follows (both as artist AND as follower)
    try {
      const follows = await loadArtistFollows(store);
      let followsChanged = false;
      if (Array.isArray(follows.byArtist[canonicalOld])) {
        const merged = new Set([
          ...(follows.byArtist[newUsername] || []),
          ...follows.byArtist[canonicalOld],
        ]);
        follows.byArtist[newUsername] = [...merged];
        delete follows.byArtist[canonicalOld];
        followsChanged = true;
      }
      for (const [artistKey, list] of Object.entries(follows.byArtist)) {
        if (Array.isArray(list) && list.includes(canonicalOld)) {
          follows.byArtist[artistKey] = [...new Set(list.map((u) => (u === canonicalOld ? newUsername : u)))];
          followsChanged = true;
        }
      }
      if (followsChanged) await saveArtistFollows(store, follows);
    } catch (e) {
      console.warn('[renameUserAccount] follows migration warning:', e);
    }

    // 5. Update Namayeh catalog items
    try {
      await syncNamayehArtistUsername(store, userId, canonicalOld, newUsername);
    } catch (e) {
      console.warn('[renameUserAccount] namayeh migration warning:', e);
    }

    // 6. Update artist_index
    try {
      const idx = await loadArtistIndex(store);
      let idxChanged = false;
      for (const [k, v] of Object.entries(idx.byName)) {
        if (v === canonicalOld) {
          // Drop stale raw-phone key if the old username was a phone number
          if (isPhoneLikeHandle(k)) {
            delete idx.byName[k];
          } else {
            idx.byName[k] = newUsername;
          }
          idxChanged = true;
        }
      }
      if (idxChanged) await saveArtistIndex(store, idx);
      await upsertArtistIndexEntry(store, newUsername, profile);
    } catch (e) {
      console.warn('[renameUserAccount] artist_index migration warning:', e);
    }

    // 7. Update manager accounts linked to this artist
    try {
      const allUsers = await store.listUsernames();
      for (const u of allUsers) {
        const r = await store.getUserRow(u).catch(() => null);
        if (!r) continue;
        const p = (r.profile || {}) as Record<string, unknown>;
        const mp = p.managerProfile as ManagerProfile | undefined;
        if (mp && mp.artistUsername === canonicalOld) {
          mp.artistUsername = newUsername;
          p.managerProfile = mp;
          r.profile = p;
          await store.saveUserRow(r);
          invalidateCachedManagerValid(u);
        }
      }
    } catch (e) {
      console.warn('[renameUserAccount] manager link migration warning:', e);
    }

    // 8. Migrate manager album cover overrides document if present
    try {
      const oldMeta = await store.loadAppDocument<Record<string, unknown>>(`manager_album_meta_${canonicalOld}`);
      if (oldMeta && typeof oldMeta === 'object') {
        const curMeta = (await store.loadAppDocument<Record<string, unknown>>(`manager_album_meta_${newUsername}`)) || {};
        await store.saveAppDocument(`manager_album_meta_${newUsername}`, { ...oldMeta, ...curMeta });
      }
    } catch { /* ignore */ }

    // 9. Update playlist short links
    await migratePlaylistShortLinkOwner(store, canonicalOld, newUsername).catch(() => 0);

    // 10. Update phone_index
    try {
      const phoneIdx = await loadPhoneIndex(store);
      let phoneChanged = false;
      for (const [ph, target] of Object.entries(phoneIdx.byPhone)) {
        if (target === canonicalOld) {
          phoneIdx.byPhone[ph] = newUsername;
          phoneChanged = true;
        }
      }
      if (typeof profile.phone === 'string' && profile.phone) {
        const np = normalizePhone(profile.phone);
        if (np.length >= 10 && phoneIdx.byPhone[np] !== newUsername) {
          phoneIdx.byPhone[np] = newUsername;
          phoneChanged = true;
        }
      }
      if (phoneChanged) await savePhoneIndex(store, phoneIdx);
    } catch { /* ignore */ }

    invalidateCatalogArtistsCache();
    markUsernameRenamed(canonicalOld, newUsername);

    return { ok: true, oldUsername: canonicalOld, newUsername, row: nextRow };
  });
}

/**
 * Ensures an existing account with a phone-number username is cleanly migrated
 * to a transliterated English username without interrupting access.
 */
export async function ensureNonPhoneUsername(
  store: MontiboxDataStore,
  row: UserRow,
  opts?: { storageDir?: string },
): Promise<UserRow> {
  if (!row || !isPhoneLikeHandle(row.username)) {
    const p = (row?.profile || {}) as Record<string, unknown>;
    if (row && typeof p.phone === 'string' && p.phone) {
      await registerPhoneIndex(store, p.phone, row.username).catch(() => undefined);
    }
    return row;
  }

  const profile = (row.profile || {}) as Record<string, unknown>;
  const isArtist = isArtistUser(profile);
  const rawName = isArtist
    ? publicStageName(profile, '')
    : String(profile.displayName || '').trim();

  const generated = await generateUniqueUsernameFromName(store, rawName, {
    fallbackPrefix: isArtist ? 'artist' : 'user',
    currentUsername: row.username,
  });

  const res = await renameUserAccount(store, row.username, generated, opts);
  return res.ok ? res.row : row;
}

/**
 * One-shot idempotent startup migration: converts any legacy phone-number usernames
 * to transliterated English handles while preserving every session, token, follow,
 * playlist, namayeh, and manager association.
 */
export async function migrateAllPhoneUsernames(
  store: MontiboxDataStore,
  opts?: { storageDir?: string },
): Promise<{ migrated: number; skipped: number; failed: number }> {
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    let migrated = 0;
    let skipped = 0;
    let failed = 0;
    try {
      const usernames = await store.listUsernames();
      for (const uname of usernames) {
        if (!isPhoneLikeHandle(uname)) {
          skipped++;
          continue;
        }
        try {
          const row = await store.getUserRow(uname);
          if (!row) {
            skipped++;
            continue;
          }
          const updated = await ensureNonPhoneUsername(store, row, opts);
          if (updated.username !== uname) {
            migrated++;
            console.log(`[username-migration] migrated legacy phone account → @${updated.username}`);
          } else {
            skipped++;
          }
        } catch (err) {
          failed++;
          console.error('[username-migration] failed for one legacy entry:', err);
        }
      }

      // Also clean any leftover phone keys inside artist_index
      try {
        const idx = await loadArtistIndex(store);
        let idxDirty = false;
        const aliases = await loadUsernameAliases(store);
        for (const [key, target] of Object.entries(idx.byName)) {
          if (isPhoneLikeHandle(key)) {
            delete idx.byName[key];
            idxDirty = true;
            continue;
          }
          if (isPhoneLikeHandle(target)) {
            const newTarget = aliases[target];
            if (newTarget && !isPhoneLikeHandle(newTarget)) {
              idx.byName[key] = newTarget;
            } else {
              delete idx.byName[key];
            }
            idxDirty = true;
          }
        }
        if (idxDirty) await saveArtistIndex(store, idx);
      } catch { /* ignore */ }
    } catch (err) {
      console.error('[username-migration] scan failed:', err);
    }
    return { migrated, skipped, failed };
  })();

  return migrationPromise;
}

export async function waitForPhoneUsernameMigration(): Promise<void> {
  if (migrationPromise) {
    await migrationPromise.catch(() => undefined);
  }
}
