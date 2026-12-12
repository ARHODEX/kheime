import bcrypt from 'bcryptjs';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { sendApiError } from '../utils/http';
import { loadArtistIndex, upsertArtistIndexEntry } from '../services/artistIndex';
import { invalidateCachedManagerValid, type ManagerPermissions, type ManagerProfile } from '../utils/managerAuth';
import {
  generateUniqueUsernameFromName,
  isUsernameAvailable,
  resolveUserRowByIdentifier,
  safePublicUsername,
} from '../services/usernameService';
import { isPhoneLikeHandle } from '../../src/shared/usernameValidation';

const BCRYPT_ROUNDS = 12;
const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;

export type AdminManagerRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Record<string, unknown>[];
  scheduleMusicIndexSoon: () => void;
};

export function registerAdminManagerRoutes(app: Express, deps: AdminManagerRouteDeps): void {
  const { store, adminAuthenticate, getMusicIndex, scheduleMusicIndexSoon } = deps;

  // ──────────────────────────────────────────────────────────
  // LIST
  // ──────────────────────────────────────────────────────────
  app.get('/api/admin/managers', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const usernames = await store.listUsernames();
    const managers = [];
    for (const username of usernames) {
      const row = await store.getUserRow(username);
      if (!row) continue;
      const mp = (row.profile as Record<string, unknown>).managerProfile as ManagerProfile | undefined;
      if (!mp?.artistUsername) continue;
      const resolvedArtist = await resolveUserRowByIdentifier(store, mp.artistUsername);
      const artistCanonical = resolvedArtist?.username || mp.artistUsername;
      managers.push({
        username,
        displayName: (row.profile as Record<string, unknown>).displayName || username,
        artistUsername: safePublicUsername((resolvedArtist?.profile as Record<string, unknown>) || {}, artistCanonical),
        assignedBy: mp.assignedBy,
        assignedAt: mp.assignedAt,
        permissions: mp.permissions,
      });
    }
    res.json({ managers });
  });

  // ──────────────────────────────────────────────────────────
  // GET ONE
  // ──────────────────────────────────────────────────────────
  app.get('/api/admin/managers/:username', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const username = String(req.params.username || '').trim().toLowerCase();
    const row = await store.getUserRow(username);
    if (!row) return sendApiError(res, 404, 'not_found', 'کاربر یافت نشد.');
    const mp = (row.profile as Record<string, unknown>).managerProfile as ManagerProfile | undefined;
    if (!mp) return sendApiError(res, 404, 'not_found', 'این کاربر مدیر برنامه نیست.');

    const resolvedArtist = await resolveUserRowByIdentifier(store, mp.artistUsername);
    const artistRow = resolvedArtist ?? await store.getUserRow(mp.artistUsername);
    const artistProfile = artistRow?.profile as Record<string, unknown> | undefined;
    const artistCanonical = artistRow?.username || mp.artistUsername;

    res.json({
      username,
      displayName: (row.profile as Record<string, unknown>).displayName || username,
      artistUsername: safePublicUsername(artistProfile || {}, artistCanonical),
      artistDisplayName: artistProfile?.displayName || safePublicUsername(artistProfile || {}, artistCanonical),
      assignedBy: mp.assignedBy,
      assignedAt: mp.assignedAt,
      permissions: mp.permissions,
    });
  });

  // ──────────────────────────────────────────────────────────
  // CREATE
  // ──────────────────────────────────────────────────────────
  app.post('/api/admin/managers', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const {
      username,
      password,
      displayName,
      mobile,
      artistUsername,
      permissions,
    } = req.body || {};

    if (!username || !password || !artistUsername || !displayName) {
      return sendApiError(res, 400, 'bad_request', 'نام کاربری، رمز عبور، نام نمایشی و نام کاربری آرتیست الزامی است.');
    }

    const cleanUsername = String(username).trim().toLowerCase();
    if (!USERNAME_RE.test(cleanUsername) || isPhoneLikeHandle(cleanUsername)) {
      return sendApiError(res, 400, 'bad_request', 'نام کاربری باید ۳–۳۲ کاراکتر لاتین (a-z, 0-9, _, ., -) و غیر از شماره تلفن باشد.');
    }
    if (String(password).length < 8) {
      return sendApiError(res, 400, 'bad_request', 'رمز عبور باید حداقل ۸ کاراکتر باشد.');
    }

    // Check username not taken (including aliases)
    const avail = await isUsernameAvailable(store, cleanUsername);
    if (!avail) return sendApiError(res, 409, 'conflict', 'این نام کاربری قبلاً ثبت شده است.');

    // Check artist exists: registered user (via identifier/alias) OR catalog name in music index OR artist index entry
    const cleanArtist = String(artistUsername).trim();
    let artistRow = await resolveUserRowByIdentifier(store, cleanArtist);
    if (!artistRow) {
      const inMusicIndex = getMusicIndex().some(
        (t) => String(t.artist || '').trim() === cleanArtist,
      );
      if (!inMusicIndex) {
        const idx = await loadArtistIndex(store);
        const mappedUname = idx.byName[cleanArtist.toLowerCase()];
        if (mappedUname) {
          artistRow = await resolveUserRowByIdentifier(store, mappedUname);
        }
        const inArtistIndex =
          !!artistRow ||
          Object.values(idx.byName).includes(cleanArtist) ||
          Object.keys(idx.byName).some((k) => k === cleanArtist.toLowerCase());
        if (!inArtistIndex) {
          return sendApiError(res, 404, 'not_found', 'آرتیست مورد نظر یافت نشد. نام کاربری یا نام آرتیست را بررسی کنید.');
        }
      }
    }

    const canonicalArtistUsername = artistRow
      ? artistRow.username
      : await generateUniqueUsernameFromName(store, cleanArtist, { fallbackPrefix: 'artist' });

    // Check no other manager already assigned to this artist
    const allUsernames = await store.listUsernames();
    for (const u of allUsernames) {
      const r = await store.getUserRow(u);
      if (!r) continue;
      const mp = (r.profile as Record<string, unknown>).managerProfile as ManagerProfile | undefined;
      if (mp?.artistUsername === canonicalArtistUsername || mp?.artistUsername === cleanArtist) {
        return sendApiError(res, 409, 'conflict', `آرتیست "${artistUsername}" قبلاً به مدیر دیگری (${u}) اختصاص داده شده است.`);
      }
    }

    const defaultPermissions: ManagerPermissions = {
      uploadMusic: true,
      uploadNamayeh: true,
      editProfile: true,
      editLyrics: true,
      manageAlbums: true,
      editBanner: true,
    };

    const finalPermissions: ManagerPermissions = {
      ...defaultPermissions,
      ...(permissions && typeof permissions === 'object' ? permissions : {}),
    };

    const passwordHash = await bcrypt.hash(String(password), BCRYPT_ROUNDS);
    const adminUsername = (req.session?.user?.username as string | undefined) || 'admin';

    const managerProfile: ManagerProfile = {
      artistUsername: canonicalArtistUsername,
      assignedBy: adminUsername,
      assignedAt: Date.now(),
      passwordHash,
      permissions: finalPermissions,
    };

    const newRow = {
      username: cleanUsername,
      profile: {
        username: cleanUsername,
        displayName: String(displayName).slice(0, 60),
        ...(mobile ? { phone: String(mobile) } : {}),
        managerProfile,
        createdAt: Date.now(),
        role: 'manager',
      },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: {},
    };

    await store.saveUserRow(newRow);

    // Auto-verify the artist: ensures clicking their name opens the full profile page.
    const artistVerification = {
      verifiedAt: Date.now(),
      verifiedBy: adminUsername,
      note: 'auto-verified via manager assignment',
    };
    const existingArtistRow = artistRow ?? await store.getUserRow(canonicalArtistUsername);
    if (existingArtistRow) {
      const artistProfile = existingArtistRow.profile as Record<string, unknown>;
      artistProfile.role = 'artist';
      artistProfile.isArtist = true;
      artistProfile.artistVerification = artistVerification;
      existingArtistRow.profile = artistProfile;
      await store.saveUserRow(existingArtistRow);
      await upsertArtistIndexEntry(store, existingArtistRow.username, artistProfile);
    } else {
      // Artist is catalog-only — create a minimal UserRow so the manager panel can manage their profile.
      const stubProfile: Record<string, unknown> = {
        username: canonicalArtistUsername,
        displayName: cleanArtist,
        role: 'artist',
        isArtist: true,
        artistVerification,
        createdAt: Date.now(),
      };
      await store.saveUserRow({
        username: canonicalArtistUsername,
        profile: stubProfile,
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [],
        listeningStats: {},
      });
      await upsertArtistIndexEntry(store, canonicalArtistUsername, stubProfile);
    }
    scheduleMusicIndexSoon();

    await store.appendActivity({
      type: 'admin_action',
      action: 'create_manager',
      managerUsername: cleanUsername,
      artistUsername: canonicalArtistUsername,
      adminUsername,
      timestamp: Date.now(),
    });

    res.status(201).json({
      success: true,
      username: cleanUsername,
      artistUsername: canonicalArtistUsername,
    });
  });

  // ──────────────────────────────────────────────────────────
  // UPDATE
  // ──────────────────────────────────────────────────────────
  app.put('/api/admin/managers/:username', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawParam = String(req.params.username || '').trim().toLowerCase();
    const row = (await resolveUserRowByIdentifier(store, rawParam)) ?? (await store.getUserRow(rawParam));
    if (!row) return sendApiError(res, 404, 'not_found', 'کاربر یافت نشد.');
    const username = row.username || rawParam;
    const profile = row.profile as Record<string, unknown>;
    const mp = profile.managerProfile as ManagerProfile | undefined;
    if (!mp) return sendApiError(res, 404, 'not_found', 'این کاربر مدیر برنامه نیست.');

    const { permissions, newPassword, displayName, newUsername } = req.body || {};

    if (permissions && typeof permissions === 'object') {
      mp.permissions = { ...mp.permissions, ...permissions };
    }
    if (typeof newPassword === 'string' && newPassword.length >= 8) {
      mp.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    }
    if (typeof displayName === 'string' && displayName.trim()) {
      profile.displayName = displayName.trim().slice(0, 60);
    }

    profile.managerProfile = mp;
    row.profile = profile;

    const adminUsername = (req.session?.user?.username as string | undefined) || 'admin';

    // Username rename — the username is the document key, so we save under the new key
    // first (no data loss) and only then delete the old row.
    const cleanNew = String(newUsername || '').trim().toLowerCase();
    if (cleanNew && cleanNew !== username) {
      if (!USERNAME_RE.test(cleanNew) || isPhoneLikeHandle(cleanNew)) {
        return sendApiError(res, 400, 'bad_request', 'نام کاربری باید ۳–۳۲ کاراکتر لاتین (a-z, 0-9, _, ., -) و غیر از شماره تلفن باشد.');
      }
      const avail = await isUsernameAvailable(store, cleanNew);
      if (!avail) return sendApiError(res, 409, 'conflict', 'این نام کاربری قبلاً ثبت شده است.');

      profile.username = cleanNew;
      await store.saveUserRow({ ...row, username: cleanNew, profile });
      await store.deleteUser(username);
      invalidateCachedManagerValid(username);
      invalidateCachedManagerValid(cleanNew);

      await store.appendActivity({
        type: 'admin_action',
        action: 'rename_manager',
        managerUsername: cleanNew,
        previousUsername: username,
        adminUsername,
        timestamp: Date.now(),
      });

      return res.json({ success: true, username: cleanNew, renamed: true });
    }

    await store.saveUserRow(row);
    invalidateCachedManagerValid(username);

    await store.appendActivity({
      type: 'admin_action',
      action: 'update_manager',
      managerUsername: username,
      adminUsername,
      timestamp: Date.now(),
    });

    res.json({ success: true });
  });

  // ──────────────────────────────────────────────────────────
  // DELETE / REVOKE
  // ──────────────────────────────────────────────────────────
  app.delete('/api/admin/managers/:username', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const username = String(req.params.username || '').trim().toLowerCase();
    const row = await store.getUserRow(username);
    if (!row) return sendApiError(res, 404, 'not_found', 'کاربر یافت نشد.');
    const profile = row.profile as Record<string, unknown>;
    if (!profile.managerProfile) return sendApiError(res, 404, 'not_found', 'این کاربر مدیر برنامه نیست.');

    await store.deleteUser(username);
    invalidateCachedManagerValid(username);

    const adminUsername = (req.session?.user?.username as string | undefined) || 'admin';
    await store.appendActivity({
      type: 'admin_action',
      action: 'revoke_manager',
      managerUsername: username,
      adminUsername,
      timestamp: Date.now(),
    });

    res.json({ success: true });
  });
}
