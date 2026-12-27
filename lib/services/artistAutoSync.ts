import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { invalidateCatalogArtistsCache } from './catalogArtistsCache';
import {
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  saveHomeExploreCuration,
} from './homeExploreCuration';
import {
  artistCandidateKeys,
  artistPhoneticKey,
  isIgnoredArtistName,
  loadArtistIndex,
  normalizeArtistExactKey,
  saveArtistIndex,
  splitArtistCredits,
  stripPersianHonorificsDisplay,
} from './artistIndex';
import {
  containsPersianScript,
  doArtistNamesMatchCrossScript,
} from './smartAudioMetadata';
import { getArtistProfile, isArtistUser, publicStageName } from './namayehStore';
import { generateUniqueUsernameFromName } from './usernameService';
import { markUserActive } from '../utils/auth';

export type AutoSyncResult = {
  scannedTracks: number;
  linkedTracks: number;
  createdArtists: number;
  createdList: Array<{ username: string; displayName: string; rawSource: string }>;
  matchedExisting: number;
  aliasesAdded: number;
  normalizedCount: number;
  normalizedTracks: Array<{
    path: string;
    artist: string;
    artists: string[];
    artistUsername: string;
  }>;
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

function collectTrackArtistNames(track: Record<string, unknown> | null | undefined): string[] {
  if (!track || typeof track !== 'object') return [];
  const seen = new Set<string>();
  const out: string[] = [];

  const pushRaw = (val: unknown) => {
    if (val === null || val === undefined) return;
    const raw = typeof val === 'string' ? val.trim() : String(val).trim();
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
    const safeTracks = Array.isArray(tracks) ? tracks : [];
    const result: AutoSyncResult = {
      scannedTracks: safeTracks.length,
      linkedTracks: 0,
      createdArtists: 0,
      createdList: [],
      matchedExisting: 0,
      aliasesAdded: 0,
      normalizedCount: 0,
      normalizedTracks: [],
    };

    if (!safeTracks.length) return result;

    const existingUsernames = new Set(await store.listUsernames().catch(() => []));
    const exactMap = new Map<string, CachedArtistEntry>();
    const baseMap = new Map<string, CachedArtistEntry>();
    const stemMap = new Map<string, CachedArtistEntry>();
    const phoneticMap = new Map<string, CachedArtistEntry>();
    const entryByUsername = new Map<string, CachedArtistEntry>();

    const registerKeys = (entry: CachedArtistEntry, rawName: string) => {
      if (!rawName || typeof rawName !== 'string') return;
      const { exactKey, baseKey, stemKey } = artistCandidateKeys(rawName);
      if (exactKey && !exactMap.has(exactKey)) exactMap.set(exactKey, entry);
      if (baseKey && !baseMap.has(baseKey)) baseMap.set(baseKey, entry);
      if (stemKey && stemKey !== baseKey && !stemMap.has(stemKey)) stemMap.set(stemKey, entry);
      const phKey = artistPhoneticKey(rawName);
      if (phKey && !phoneticMap.has(phKey)) phoneticMap.set(phKey, entry);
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
      const exactUname = normalizeArtistExactKey(username);
      if (exactUname) exactMap.set(exactUname, entry);
    }

    const indexDoc = await loadArtistIndex(store);
    if (!indexDoc.byName || typeof indexDoc.byName !== 'object') {
      indexDoc.byName = {};
    }
    let indexChanged = false;
    const curation = await loadHomeExploreCuration(store);
    const aliasesDoc = { ...(curation?.catalogArtistAliases || {}) };
    let curationChanged = false;

    const ensureIndexMapped = (entry: CachedArtistEntry, name: string) => {
      if (!name || typeof name !== 'string') return;
      if (!indexDoc.byName) indexDoc.byName = {};
      const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
      const phKey = artistPhoneticKey(name);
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
      if (phKey && indexDoc.byName[phKey] !== entry.username) {
        indexDoc.byName[phKey] = entry.username;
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

    for (const track of safeTracks) {
      if (!track || typeof track !== 'object') continue;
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
      const resolvedEntries: CachedArtistEntry[] = [];
      const seenResolvedUsernames = new Set<string>();

      for (const rawName of credits) {
        if (!rawName || typeof rawName !== 'string') continue;
        const { exactKey, baseKey, stemKey } = artistCandidateKeys(rawName);
        const phKey = artistPhoneticKey(rawName);
        let matched =
          (exactKey ? exactMap.get(exactKey) : undefined) ||
          (baseKey ? baseMap.get(baseKey) : undefined) ||
          (stemKey ? stemMap.get(stemKey) : undefined) ||
          (phKey ? phoneticMap.get(phKey) : undefined);

        if (!matched) {
          let bestScore = 0;
          for (const entry of entryByUsername.values()) {
            const namesToCheck = [entry.stageName, ...entry.aliases];
            for (const cand of namesToCheck) {
              const res = doArtistNamesMatchCrossScript(rawName, cand);
              if (res.match && res.score > bestScore) {
                bestScore = res.score;
                matched = entry;
              }
            }
          }
        }

        if (matched) {
          result.matchedExisting += 1;
          const stageExact = normalizeArtistExactKey(matched.stageName);
          if (exactKey && exactKey !== stageExact) {
            const hasAlias = Array.from(matched.aliases).some(
              (a) => normalizeArtistExactKey(a) === exactKey,
            );
            if (!hasAlias) {
              matched.aliases.add(rawName.trim());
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
          if (!seenResolvedUsernames.has(matched.username)) {
            seenResolvedUsernames.add(matched.username);
            resolvedEntries.push(matched);
          }
          continue;
        }

        // No match -> smartly auto-create a clean artist profile
        // Prefer any Persian equivalent detected on track (e.g. detectedPersianArtist) over Latin ID3 tag
        const fallbackFa =
          typeof track.detectedPersianArtist === 'string' && containsPersianScript(track.detectedPersianArtist)
            ? track.detectedPersianArtist.trim()
            : '';
        const sourceForDisplay = !containsPersianScript(rawName) && fallbackFa ? fallbackFa : rawName;
        const stripped = stripPersianHonorificsDisplay(sourceForDisplay);
        const cleanDisplay = (stripped && stripped.trim()) || sourceForDisplay.trim() || 'هنرمند';
        let username: string;
        try {
          username = await generateUniqueArtistUsername(store, cleanDisplay, existingUsernames);
        } catch (genErr) {
          console.warn('[artistAutoSync] Error generating username, fallback to random:', genErr);
          username = `artist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        }
        existingUsernames.add(username);

        const initialAliases = [...new Set(
          [rawName.trim(), fallbackFa]
            .filter((n) => n && normalizeArtistExactKey(n) !== normalizeArtistExactKey(cleanDisplay)),
        )];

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

        try {
          await store.saveUserRow(newRow as Parameters<MontiboxDataStore['saveUserRow']>[0]);
          markUserActive(username);
        } catch (saveErr) {
          console.error(`[artistAutoSync] Failed to save user row for ${username}:`, saveErr);
          continue;
        }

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
        const exactUname = normalizeArtistExactKey(username);
        if (exactUname) exactMap.set(exactUname, createdEntry);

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
        if (!seenResolvedUsernames.has(username)) {
          seenResolvedUsernames.add(username);
          resolvedEntries.push(createdEntry);
        }
      }

      if (primaryUsername) {
        const canonicalNames = [...new Set(resolvedEntries.map((e) => e.stageName.trim()).filter(Boolean))];
        const canonicalPrimary = canonicalNames[0] || '';
        const prevArtist = String(track.artist || '').trim();
        const prevArtists = Array.isArray(track.artists) ? track.artists.map((a) => String(a || '').trim()).filter(Boolean) : [];
        const prevUsername = String(track.artistUsername || '').trim();

        const artistsDiffer =
          canonicalNames.length > 0 &&
          (prevArtist !== canonicalPrimary ||
            prevArtists.length !== canonicalNames.length ||
            canonicalNames.some((n, idx) => prevArtists[idx] !== n));

        if (artistsDiffer && canonicalPrimary) {
          track.artist = canonicalPrimary;
          track.artists = canonicalNames;
        }
        track.artistUsername = primaryUsername;
        result.linkedTracks += 1;

        if (artistsDiffer || prevUsername !== primaryUsername) {
          result.normalizedCount += 1;
          const relPath = String(track.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
          if (relPath && canonicalPrimary) {
            result.normalizedTracks.push({
              path: relPath,
              artist: canonicalPrimary,
              artists: canonicalNames,
              artistUsername: primaryUsername,
            });
          }
        }
      }
    }

    for (const entry of entryByUsername.values()) {
      if (!entry.dirty) continue;
      try {
        const profile = (entry.row.profile || {}) as Record<string, unknown>;
        const ap = getArtistProfile(profile);
        profile.artistProfile = {
          ...ap,
          aliases: [...entry.aliases],
        };
        entry.row.profile = profile;
        await store.saveUserRow(entry.row as Parameters<MontiboxDataStore['saveUserRow']>[0]);
      } catch (err) {
        console.error(`[artistAutoSync] Failed to update aliases for ${entry.username}:`, err);
      }
    }

    if (indexChanged) {
      await saveArtistIndex(store, indexDoc).catch((err) => {
        console.error('[artistAutoSync] Failed to save artistIndex:', err);
      });
    }
    if (curationChanged) {
      await saveHomeExploreCuration(store, { ...curation, catalogArtistAliases: aliasesDoc }).catch((err) => {
        console.error('[artistAutoSync] Failed to save curation:', err);
      });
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
