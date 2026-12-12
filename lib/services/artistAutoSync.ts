import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { invalidateCatalogArtistsCache } from './catalogArtistsCache';
import {
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  saveHomeExploreCuration,
} from './homeExploreCuration';
import {
  artistCandidateKeys,
  isIgnoredArtistName,
  loadArtistIndex,
  normalizeArtistExactKey,
  saveArtistIndex,
  splitArtistCredits,
  stripPersianHonorificsDisplay,
} from './artistIndex';
import { getArtistProfile, isArtistUser, publicStageName } from './namayehStore';
import { generateUniqueUsernameFromName } from './usernameService';

export type AutoSyncResult = {
  scannedTracks: number;
  linkedTracks: number;
  createdArtists: number;
  createdList: Array<{ username: string; displayName: string; rawSource: string }>;
  matchedExisting: number;
  aliasesAdded: number;
};

type CachedArtistEntry = {
  username: string;
  stageName: string;
  row: Record<string, unknown>;
  aliases: Set<string>;
  dirty: boolean;
};

let syncChain: Promise<unknown> = Promise.resolve();

function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncChain.then(fn, fn);
  syncChain = run.catch(() => undefined);
  return run;
}

export async function generateUniqueArtistUsername(
  store: MontiboxDataStore,
  displayName: string,
  taken?: Set<string>,
): Promise<string> {
  return generateUniqueUsernameFromName(store, displayName, {
    fallbackPrefix: 'artist',
    taken,
  });
}

function collectTrackArtistNames(track: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushRaw = (val: unknown) => {
    const raw = String(val || '').trim();
    if (!raw || isIgnoredArtistName(raw)) return;
    for (const part of splitArtistCredits(raw)) {
      if (!part || isIgnoredArtistName(part)) continue;
      const k = normalizeArtistExactKey(part);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(part);
    }
  };

  pushRaw(track.artist);
  if (Array.isArray(track.artists)) {
    for (const item of track.artists) pushRaw(item);
  }
  return out;
}

/**
 * Inspects tracks, links every non-empty artist credit to an existing artist profile
 * (handling Persian honorifics such as حاج / کربلایی / مشهدی / آقا / استاد ...),
 * or smartly auto-creates a clean artist profile if none exists yet.
 */
export async function syncArtistsFromCatalogTracks(
  store: MontiboxDataStore,
  tracks: Array<Record<string, unknown>>,
): Promise<AutoSyncResult> {
  return withSyncLock(async () => {
    const result: AutoSyncResult = {
      scannedTracks: tracks.length,
      linkedTracks: 0,
      createdArtists: 0,
      createdList: [],
      matchedExisting: 0,
      aliasesAdded: 0,
    };

    if (!tracks.length) return result;

    const existingUsernames = new Set(await store.listUsernames());
    const exactMap = new Map<string, CachedArtistEntry>();
    const baseMap = new Map<string, CachedArtistEntry>();
    const stemMap = new Map<string, CachedArtistEntry>();
    const entryByUsername = new Map<string, CachedArtistEntry>();

    const registerKeys = (entry: CachedArtistEntry, rawName: string) => {
      const { exactKey, baseKey, stemKey } = artistCandidateKeys(rawName);
      if (exactKey && !exactMap.has(exactKey)) exactMap.set(exactKey, entry);
      if (baseKey && !baseMap.has(baseKey)) baseMap.set(baseKey, entry);
      if (stemKey && stemKey !== baseKey && !stemMap.has(stemKey)) stemMap.set(stemKey, entry);
    };

    for (const username of existingUsernames) {
      const row = await store.getUserRow(username).catch(() => null);
      if (!row) continue;
      const profile = (row.profile || {}) as Record<string, unknown>;
      if (!isArtistUser(profile)) continue;

      const ap = getArtistProfile(profile);
      const apAny = ap as Record<string, unknown>;
      const rawAliases = Array.isArray(apAny.aliases) ? (apAny.aliases as unknown[]).map((x) => String(x || '').trim()).filter(Boolean) : [];
      const stageName = publicStageName(profile, username);
      const entry: CachedArtistEntry = {
        username,
        stageName,
        row: row as unknown as Record<string, unknown>,
        aliases: new Set<string>(rawAliases),
        dirty: false,
      };
      entryByUsername.set(username, entry);

      registerKeys(entry, stageName);
      if (profile.displayName) registerKeys(entry, String(profile.displayName));
      for (const alias of rawAliases) registerKeys(entry, alias);
      exactMap.set(normalizeArtistExactKey(username), entry);
    }

    const indexDoc = await loadArtistIndex(store);
    let indexChanged = false;
    const curation = await loadHomeExploreCuration(store);
    const aliasesDoc = { ...(curation.catalogArtistAliases || {}) };
    let curationChanged = false;

    const ensureIndexMapped = (entry: CachedArtistEntry, name: string) => {
      const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
      if (exactKey && indexDoc.byName[exactKey] !== entry.username) {
        indexDoc.byName[exactKey] = entry.username;
        indexChanged = true;
      }
      if (baseKey && indexDoc.byName[baseKey] !== entry.username) {
        indexDoc.byName[baseKey] = entry.username;
        indexChanged = true;
      }
      if (stemKey && stemKey !== baseKey && indexDoc.byName[stemKey] !== entry.username) {
        indexDoc.byName[stemKey] = entry.username;
        indexChanged = true;
      }
      const uk = normalizeArtistExactKey(entry.username);
      if (uk && indexDoc.byName[uk] !== entry.username) {
        indexDoc.byName[uk] = entry.username;
        indexChanged = true;
      }
    };

    for (const entry of entryByUsername.values()) {
      ensureIndexMapped(entry, entry.stageName);
      for (const a of entry.aliases) ensureIndexMapped(entry, a);
    }

    for (const track of tracks) {
      const credits = collectTrackArtistNames(track);
      if (credits.length === 0) {
        const up = String(track.uploadedBy || '').trim();
        if (up && entryByUsername.has(up)) {
          track.artistUsername = up;
          result.linkedTracks += 1;
        }
        continue;
      }

      let primaryUsername: string | null = null;

      for (const rawName of credits) {
        const { exactKey, baseKey, stemKey } = artistCandidateKeys(rawName);
        let matched =
          (exactKey ? exactMap.get(exactKey) : undefined) ||
          (baseKey ? baseMap.get(baseKey) : undefined) ||
          (stemKey ? stemMap.get(stemKey) : undefined);

        if (matched) {
          result.matchedExisting += 1;
          const stageExact = normalizeArtistExactKey(matched.stageName);
          if (exactKey && exactKey !== stageExact) {
            const hasAlias = Array.from(matched.aliases).some(
              (a) => normalizeArtistExactKey(a) === exactKey,
            );
            if (!hasAlias) {
              matched.aliases.add(rawName);
              matched.dirty = true;
              result.aliasesAdded += 1;
            }
            const catalogKey = normalizeCatalogArtistKey(rawName);
            if (catalogKey && !aliasesDoc[catalogKey]) {
              aliasesDoc[catalogKey] = matched.stageName;
              curationChanged = true;
            }
          }
          registerKeys(matched, rawName);
          ensureIndexMapped(matched, rawName);
          if (!primaryUsername) primaryUsername = matched.username;
          continue;
        }

        // No match -> smartly auto-create a clean artist profile
        const cleanDisplay = stripPersianHonorificsDisplay(rawName) || rawName.trim();
        const username = await generateUniqueArtistUsername(store, cleanDisplay, existingUsernames);
        const initialAliases =
          normalizeArtistExactKey(rawName) !== normalizeArtistExactKey(cleanDisplay)
            ? [rawName.trim()]
            : [];

        const newRow: Record<string, unknown> = {
          username,
          profile: {
            username,
            displayName: cleanDisplay,
            role: 'artist',
            isArtist: true,
            publicProfileEnabled: true,
            autoCreated: true,
            autoCreatedAt: Date.now(),
            createdAt: Date.now(),
            artistProfile: {
              stageName: cleanDisplay,
              headline: '',
              bio: '',
              bannerUrl: null,
              aliases: initialAliases,
            },
          },
          playlists: [],
          favorites: [],
          favoritePlaylists: [],
          listeningHistory: [],
          listeningStats: {},
        };

        await store.saveUserRow(newRow as Parameters<MontiboxDataStore['saveUserRow']>[0]);

        const createdEntry: CachedArtistEntry = {
          username,
          stageName: cleanDisplay,
          row: newRow,
          aliases: new Set(initialAliases),
          dirty: false,
        };
        entryByUsername.set(username, createdEntry);
        registerKeys(createdEntry, cleanDisplay);
        registerKeys(createdEntry, rawName);
        exactMap.set(normalizeArtistExactKey(username), createdEntry);

        ensureIndexMapped(createdEntry, cleanDisplay);
        ensureIndexMapped(createdEntry, rawName);

        if (initialAliases.length) {
          const catalogKey = normalizeCatalogArtistKey(rawName);
          if (catalogKey && !aliasesDoc[catalogKey]) {
            aliasesDoc[catalogKey] = cleanDisplay;
            curationChanged = true;
          }
        }

        result.createdArtists += 1;
        result.createdList.push({ username, displayName: cleanDisplay, rawSource: rawName });
        if (!primaryUsername) primaryUsername = username;
      }

      if (primaryUsername) {
        track.artistUsername = primaryUsername;
        result.linkedTracks += 1;
      }
    }

    for (const entry of entryByUsername.values()) {
      if (!entry.dirty) continue;
      const profile = (entry.row.profile || {}) as Record<string, unknown>;
      const ap = getArtistProfile(profile);
      profile.artistProfile = {
        ...ap,
        aliases: [...entry.aliases],
      };
      entry.row.profile = profile;
      await store.saveUserRow(entry.row as Parameters<MontiboxDataStore['saveUserRow']>[0]);
    }

    if (indexChanged) {
      await saveArtistIndex(store, indexDoc);
    }
    if (curationChanged) {
      await saveHomeExploreCuration(store, { ...curation, catalogArtistAliases: aliasesDoc });
    }
    if (result.createdArtists > 0 || result.aliasesAdded > 0 || indexChanged || curationChanged) {
      invalidateCatalogArtistsCache();
    }

    return result;
  });
}

/** Convenience wrapper for single-track upload / metadata edit. */
export async function syncArtistsForSingleTrack(
  store: MontiboxDataStore,
  track: Record<string, unknown>,
): Promise<AutoSyncResult> {
  return syncArtistsFromCatalogTracks(store, [track]);
}
