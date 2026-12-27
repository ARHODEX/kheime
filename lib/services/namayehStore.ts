import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type NamayehAspectMode = 'story' | 'landscape';

export type NamayehItem = {
  id: string;
  artistId?: string;
  artistUsername: string; // Deprecated, will be removed later
  artistDisplayName: string;
  title: string;
  titleEn?: string;
  description: string;
  videoRelPath: string;
  linkedTrackPath: string;
  linkedTrackTitle: string;
  linkedTrackArtist: string;
  durationSec: number | null;
  fileSizeBytes?: number;
  /** story = full-screen vertical; landscape = 16:9 letterboxed */
  aspectMode?: NamayehAspectMode;
  createdAt: number;
};

export type NamayehCatalogDoc = {
  version: 1;
  updatedAt: number;
  items: NamayehItem[];
};

export type ArtistProfileDoc = {
  stageName?: string;
  headline?: string;
  bio?: string;
  bannerUrl?: string | null;
};

export type ArtistVerificationDoc = {
  verifiedAt: number;
  verifiedBy: string;
  contactPhone?: string;
  note?: string;
};

const CATALOG_ID = 'namayeh_catalog';

const emptyCatalog = (): NamayehCatalogDoc => ({
  version: 1,
  updatedAt: 0,
  items: [],
});

export async function loadNamayehCatalog(store: MontiboxDataStore): Promise<NamayehCatalogDoc> {
  const raw = await store.loadAppDocument<NamayehCatalogDoc | null>(CATALOG_ID);
  if (!raw || raw.version !== 1 || !Array.isArray(raw.items)) return emptyCatalog();
  return raw;
}

export async function saveNamayehCatalog(store: MontiboxDataStore, doc: NamayehCatalogDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(CATALOG_ID, doc);
}

export function getArtistProfile(profile: Record<string, unknown>): ArtistProfileDoc {
  const ap = profile.artistProfile;
  if (!ap || typeof ap !== 'object') return {};
  return ap as ArtistProfileDoc;
}

export function isArtistUser(profile: Record<string, unknown>): boolean {
  if (String(profile.role || '').trim() === 'artist') return true;
  return profile.isArtist === true;
}

export function getArtistVerification(profile: Record<string, unknown>): ArtistVerificationDoc | null {
  const v = profile.artistVerification;
  if (!v || typeof v !== 'object') return null;
  const doc = v as ArtistVerificationDoc;
  if (!doc.verifiedAt || !doc.verifiedBy) return null;
  return doc;
}

/** Verified artist badge (blue tick) — admin accounts or artist accounts with an explicit verification record. */
export function isVerifiedArtist(profile: Record<string, unknown>, username?: string): boolean {
  if (username === 'admin') return true;
  if (String(profile.role || '').trim() === 'admin') return true;
  if (getArtistVerification(profile)) return true;
  return false;
}

/** Profile visible in search / public user endpoints (verified artists + admins always public). */
export function isProfilePublic(profile: Record<string, unknown>, username?: string): boolean {
  if (Boolean(profile.publicProfileEnabled)) return true;
  if (username === 'admin' || String(profile.role || '').trim() === 'admin') return true;
  return isVerifiedArtist(profile, username);
}

export function canUseArtistStudio(
  profile: Record<string, unknown>,
  isAdminSession: boolean,
): boolean {
  return isArtistUser(profile) || isAdminSession;
}

export function publicStageName(profile: Record<string, unknown>, username: string): string {
  const ap = getArtistProfile(profile);
  return String(ap.stageName || profile.displayName || username).trim() || username;
}

export async function syncNamayehArtistDisplayName(
  store: import('../persistence/montiboxDataStore').MontiboxDataStore,
  artistId: string,
  artistUsername: string,
  newDisplayName: string
) {
  const catalog = await loadNamayehCatalog(store);
  let changed = false;
  for (const item of catalog.items) {
    if (item.artistId === artistId || (!item.artistId && item.artistUsername === artistUsername)) {
      if (item.artistDisplayName !== newDisplayName) {
        item.artistDisplayName = newDisplayName;
        changed = true;
      }
    }
  }
  if (changed) {
    await saveNamayehCatalog(store, catalog);
  }
}

/** Updates artistUsername in all catalog items when an artist's login username changes. */
export async function syncNamayehArtistUsername(
  store: import('../persistence/montiboxDataStore').MontiboxDataStore,
  artistId: string,
  oldUsername: string,
  newUsername: string,
) {
  const catalog = await loadNamayehCatalog(store);
  let changed = false;
  for (const item of catalog.items) {
    if (item.artistId === artistId || (!item.artistId && item.artistUsername === oldUsername)) {
      if (item.artistUsername !== newUsername) {
        item.artistUsername = newUsername;
        changed = true;
      }
    }
  }
  if (changed) await saveNamayehCatalog(store, catalog);
}

const ALIASES_DOC_ID = 'username_aliases';

export async function loadUsernameAliases(
  store: import('../persistence/montiboxDataStore').MontiboxDataStore,
): Promise<Record<string, string>> {
  const raw = await store.loadAppDocument<Record<string, string> | null>(ALIASES_DOC_ID);
  return raw ?? {};
}

/** Records old→current username so profile URLs survive renames. Follows rename chains. */
export async function addUsernameAlias(
  store: import('../persistence/montiboxDataStore').MontiboxDataStore,
  oldUsername: string,
  newUsername: string,
) {
  const aliases = await loadUsernameAliases(store);
  // Collapse chains: anything pointing to oldUsername should now point to newUsername
  for (const [k, v] of Object.entries(aliases)) {
    if (v === oldUsername) aliases[k] = newUsername;
  }
  aliases[oldUsername] = newUsername;
  await store.saveAppDocument(ALIASES_DOC_ID, aliases);
}

/** Returns the current username for a (possibly old) alias, or null if not an alias. */
export async function resolveUsernameAlias(
  store: import('../persistence/montiboxDataStore').MontiboxDataStore,
  username: string,
): Promise<string | null> {
  const aliases = await loadUsernameAliases(store);
  return aliases[username] ?? null;
}
