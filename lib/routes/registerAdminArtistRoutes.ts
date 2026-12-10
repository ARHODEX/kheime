import multer from 'multer';
import sharp from 'sharp';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { profilePhotoApiPath, PROFILE_PHOTO_FULL_NAME, PROFILE_PHOTO_THUMB_NAME } from '../services/profilePhotoProcess';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { upsertArtistIndexEntry } from '../services/artistIndex';
import { normalizePhone, profilePhoneCandidates } from '../../src/shared/phoneNormalize';
import {
  getArtistProfile,
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  publicStageName,
  type ArtistVerificationDoc,
} from '../services/namayehStore';
import { followerCountFromDoc, loadArtistFollows } from '../services/artistFollows';
import { invalidateCatalogArtistsCache } from '../services/catalogArtistsCache';

export type AdminArtistRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  adminUsername: (req: Request) => string;
  /** Platform admin account ids � excluded from artist phone lookup. */
  platformAdminUsernames?: () => Promise<string[]>;
};

async function verifyArtistAccount(
  store: MontiboxDataStore,
  adminUsername: (req: Request) => string,
  req: Request,
  res: Response,
  opts: { contactPhone: string; note: string; stageName: string },
) {
  const username = String(req.params.username || '').trim();
  if (!username) return res.status(400).json({ error: 'account_required' });

  const row = await store.getUserRow(username);
  if (!row) return res.status(404).json({ error: 'user_not_found' });

  const profile = row.profile as Record<string, unknown>;
  const { contactPhone, note, stageName } = opts;

  profile.role = 'artist';
  profile.isArtist = true;
  delete (profile as Record<string, unknown>).adminRole;
  if (contactPhone) profile.phone = contactPhone;

  const verification: ArtistVerificationDoc = {
    verifiedAt: Date.now(),
    verifiedBy: adminUsername(req),
    ...(contactPhone ? { contactPhone } : {}),
    ...(note ? { note } : {}),
  };
  profile.artistVerification = verification;

  const ap = getArtistProfile(profile);
  if (stageName) {
    profile.artistProfile = { ...ap, stageName };
  } else if (!ap.stageName) {
    profile.artistProfile = { ...ap, stageName: String(profile.displayName || username) };
  }

  row.profile = profile;
  await store.saveUserRow(row);
  await upsertArtistIndexEntry(store, username, profile);
  invalidateCatalogArtistsCache();

  res.json({
    success: true,
    displayName: profile.displayName,
    stageName: publicStageName(profile, username),
    artistVerification: verification,
  });
}

export function registerAdminArtistRoutes(app: Express, deps: AdminArtistRouteDeps) {
  const { store, adminAuthenticate, adminUsername, platformAdminUsernames } = deps;

  app.get('/api/admin/artists/find', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const phone = normalizePhone(String(req.query.phone || ''));
    if (phone.length < 10) {
      return res.status(400).json({ error: 'phone_required', message: '????? ???? ????? ???? ????' });
    }

    const adminIds = new Set(await (platformAdminUsernames?.() ?? Promise.resolve([])));
    const names = (await store.listUsernames()).filter(Boolean);

    for (const username of names) {
      if (adminIds.has(username)) continue;
      const row = await store.getUserRow(username);
      if (!row) continue;
      const profile = row.profile as Record<string, unknown>;
      const candidates = profilePhoneCandidates(username, profile);
      if (!candidates.includes(phone)) continue;

      const displayName = String(profile.displayName || '').trim();
      if (displayName.toLowerCase() === 'administrator') continue;

      const ap = getArtistProfile(profile);
      const isArtist = isArtistUser(profile);
      return res.json({
        found: true,
        user: {
          accountId: username,
          displayName: displayName || '?????',
          phone,
          role: profile.role || 'user',
          isArtist,
          stageName: isArtist ? publicStageName(profile, username) : ap.stageName || null,
          profilePic: profile.profilePic || null,
        },
      });
    }

    res.json({ found: false });
  });

  app.get('/api/admin/artists', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const query = parseListQuery(req, { defaultLimit: 40, maxLimit: 100 });
      const filter = String(req.query.filter || 'all');

      const [names, followsDoc] = await Promise.all([
        store.listUsernames(),
        loadArtistFollows(store),
      ]);

      const rows: Record<string, unknown>[] = [];
      for (const username of names.filter(Boolean)) {
        const row = await store.getUserRow(username);
        if (!row) continue;
        const profile = row.profile as Record<string, unknown>;
        const isArtist = isArtistUser(profile);
        const verification = getArtistVerification(profile);
        const displayName = String(profile.displayName || username);
        const phone = String((profile.phone as string) || verification?.contactPhone || '');

        if (filter === 'verified' && !isArtist) continue;
        if (filter === 'pending' && isArtist) continue;

        if (query.q) {
          const low = query.q.toLowerCase();
          const hay = [
            displayName,
            username,
            phone,
            verification?.contactPhone || '',
            verification?.note || '',
            isArtist ? publicStageName(profile, username) : '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(low)) continue;
        }

        rows.push({
          accountId: username,
          displayName,
          profilePic: profile.profilePic || null,
          role: profile.role || 'user',
          isArtist,
          stageName: isArtist ? publicStageName(profile, username) : null,
          artistVerification: verification,
          contactPhone: verification?.contactPhone || phone || null,
          followerCount: isArtist ? followerCountFromDoc(followsDoc, username) : 0,
        });
      }

      rows.sort((a, b) => {
        const aArtist = a.isArtist ? 1 : 0;
        const bArtist = b.isArtist ? 1 : 0;
        if (aArtist !== bArtist) return bArtist - aArtist;
        return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'fa');
      });

      const page = paginateArray(rows, { ...query, q: '' });
      res.json({
        artists: page.items,
        total: page.total,
        page: page.page,
        limit: page.limit,
        offset: page.offset,
        hasMore: page.hasMore,
      });
    } catch (err) {
      console.error('[admin/artists]', err);
      res.status(500).json({ error: 'artists_list_failed' });
    }
  });

  app.post('/api/admin/artists/verify', adminAuthenticate, async (req, res) => {
    const phone = normalizePhone(String(req.body?.phone || req.body?.contactPhone || ''));
    if (phone.length < 10) return res.status(400).json({ error: 'phone_required' });

    const adminIds = new Set(await (platformAdminUsernames?.() ?? Promise.resolve([])));
    let targetUsername: string | null = null;
    const names = (await store.listUsernames()).filter(Boolean);
    for (const username of names) {
      if (adminIds.has(username)) continue;
      const row = await store.getUserRow(username);
      if (!row) continue;
      const profile = row.profile as Record<string, unknown>;
      if (profilePhoneCandidates(username, profile).includes(phone)) {
        targetUsername = username;
        break;
      }
    }
    if (!targetUsername) return res.status(404).json({ error: 'user_not_found' });

    req.params.username = targetUsername;
    return verifyArtistAccount(store, adminUsername, req, res, {
      contactPhone: phone,
      note: String(req.body?.note || '').trim().slice(0, 500),
      stageName: String(req.body?.stageName || '').trim(),
    });
  });

  app.post('/api/admin/artists/:username/verify', adminAuthenticate, async (req, res) => {
    return verifyArtistAccount(store, adminUsername, req, res, {
      contactPhone: normalizePhone(String(req.body?.contactPhone || req.body?.phone || '')),
      note: String(req.body?.note || '').trim().slice(0, 500),
      stageName: String(req.body?.stageName || '').trim(),
    });
  });

  app.patch('/api/admin/artists/:username', adminAuthenticate, async (req, res) => {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ error: 'account_required' });

    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'user_not_found' });

    const profile = row.profile as Record<string, unknown>;
    const displayName = req.body?.displayName;
    const stageName = req.body?.stageName;
    const note = req.body?.note;

    if (displayName != null && String(displayName).trim()) {
      profile.displayName = String(displayName).trim();
    }

    const ap = getArtistProfile(profile);
    if (stageName != null) {
      profile.artistProfile = { ...ap, stageName: String(stageName).trim() };
    }

    if (note != null && getArtistVerification(profile)) {
      const verification = { ...getArtistVerification(profile)! };
      verification.note = String(note).trim().slice(0, 500);
      profile.artistVerification = verification;
    }

    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, username, profile);

    res.json({
      success: true,
      accountId: username,
      displayName: profile.displayName,
      stageName: isArtistUser(profile) ? publicStageName(profile, username) : null,
      isArtist: isArtistUser(profile),
      verified: isVerifiedArtist(profile, username),
    });
  });

  app.post('/api/admin/artists/:username/revoke', adminAuthenticate, async (req, res) => {
    const { username } = req.params;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'user_not_found' });

    const profile = row.profile as Record<string, unknown>;
    profile.role = 'user';
    delete profile.isArtist;
    delete profile.artistVerification;
    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, username, profile);

    res.json({ success: true, displayName: profile.displayName, role: 'user' });
  });

  const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

  app.post('/api/admin/artists/:username/photo', adminAuthenticate, photoUpload.single('photo'), async (req, res) => {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ error: 'username_required' });
    const file = req.file;
    if (!file?.buffer?.length) return res.status(400).json({ error: 'photo_required' });
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'not_found' });
    try {
      const input = sharp(file.buffer).rotate();
      const [full, thumb] = await Promise.all([
        input.clone().resize(720, 720, { fit: 'cover', position: 'centre' }).webp({ quality: 88 }).toBuffer(),
        input.clone().resize(144, 144, { fit: 'cover', position: 'centre' }).webp({ quality: 80 }).toBuffer(),
      ]);
      await store.writeProfilePhotoVariants(username, full, thumb);
      const v = Date.now();
      const profile = row.profile as Record<string, unknown>;
      // Point profilePic at the FULL image (not the thumb) — the app renders it as the large
      // artist header, so the thumb made verified artists' photos look low-res.
      profile.profilePic = profilePhotoApiPath(username, PROFILE_PHOTO_FULL_NAME, v);
      profile.profilePhotoUrl = profilePhotoApiPath(username, PROFILE_PHOTO_FULL_NAME, v);
      row.profile = profile;
      await store.saveUserRow(row);
      await upsertArtistIndexEntry(store, username, profile);
      res.json({ success: true, profilePic: profile.profilePic });
    } catch (err) {
      console.error('[admin/artist/photo]', err);
      res.status(500).json({ error: 'photo_process_failed' });
    }
  });
}