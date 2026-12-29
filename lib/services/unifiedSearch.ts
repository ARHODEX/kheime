import type { Request } from 'express';
import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadArtistIndex, searchArtistIndex } from './artistIndex';
import { loadSuggestionsConfig, type ResolvedSuggestionsConfig } from '../services/suggestionsHelper';
import { isArtistUser, isProfilePublic, isVerifiedArtist, publicStageName } from './namayehStore';
import { paginateArray, parseListQuery } from '../utils/apiPagination';
import {
  parseSmartQuery,
  scoreFieldAgainstQuery,
  scoreTrackAgainstQuery,
  type ParsedSmartQuery,
} from './smartPersianSearch';

const USERS_MUSICS_DIR = 'Users-Musics';

export type UnifiedSearchHit = {
  tracks: unknown[];
  playlists: Array<{ id: string; name: string; path: string; cover?: string | null }>;
  artists: Array<{
    username: string;
    displayName: string;
    profilePic: unknown;
    profileColor: string | null;
    verified: boolean;
    trackCount: number;
  }>;
  users: Array<{
    username: string;
    displayName: string;
    profilePic: unknown;
    profileColor: string | null;
  }>;
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

function fieldMatchScore(text: string, parsed: ParsedSmartQuery): number {
  const res = scoreFieldAgainstQuery(text, parsed);
  if (res.score < 32) return 0;
  if (!res.exactPhrase && parsed.significantTokens.length >= 2 && res.matchedSignificantCount < parsed.significantTokens.length) {
    return 0;
  }
  return res.score;
}

async function searchCuratedPlaylists(
  parsed: ParsedSmartQuery,
  cfg: ResolvedSuggestionsConfig,
  playlistsDir: string,
): Promise<Array<{ id: string; name: string; path: string; cover?: string | null }>> {
  const scoredHits: Array<{ score: number; item: { id: string; name: string; path: string; cover?: string | null } }> = [];
  const seen = new Set<string>();

  const tryAdd = (id: string, name: string, plPath: string, cover?: string | null) => {
    if (!id || seen.has(id)) return;
    if (id.includes('Users-Musics') || plPath.includes('Users-Musics')) return;
    const title = String(name || '').trim();
    if (!title) return;
    const score = Math.max(fieldMatchScore(title, parsed), Math.round(fieldMatchScore(id, parsed) * 0.7));
    if (score <= 0) return;
    seen.add(id);
    scoredHits.push({ score, item: { id, name: title, path: plPath, cover: cover ?? null } });
  };

  if (fs.existsSync(playlistsDir)) {
    for (const item of fs.readdirSync(playlistsDir, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name === USERS_MUSICS_DIR) continue;
      const id = `Playlists/${item.name}`;
      const configItem = cfg.customDailyPlaylists.find((c) => c.id === id);
      if (configItem?.visible === false) continue;
      let cover: string | null = null;
      const playlistPath = path.join(playlistsDir, item.name);
      for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
        if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
          cover = `/api/stream?file=Playlists/${item.name}/cover${ext}`;
          break;
        }
      }
      tryAdd(id, configItem?.name || item.name, `Playlists/${item.name}`, configItem?.coverPath || cover);
    }
  }

  for (const c of cfg.customDailyPlaylists) {
    if (c.visible === false) continue;
    if (c.id === 'latest-new-uploads') {
      tryAdd('latest-new-uploads', c.name || '۵۰ نوای اخیراً منتشر شده', 'latest-new-uploads', c.coverPath ?? null);
    }
  }

  scoredHits.sort((a, b) => b.score - a.score);
  return scoredHits.slice(0, 24).map((x) => x.item);
}

export async function runUnifiedSearch(
  req: Request,
  deps: {
    store: MontiboxDataStore;
    musicIndex: unknown[];
    playlistsDir: string;
    excludeUsername?: string;
  },
): Promise<UnifiedSearchHit> {
  const rawQuery = String(req.query.q || '').trim();
  const parsed = parseSmartQuery(rawQuery);
  const listQuery = parseListQuery(req, { defaultLimit: 48, maxLimit: 100 });

  if (!parsed.norm) {
    return {
      tracks: [],
      playlists: [],
      artists: [],
      users: [],
      total: 0,
      offset: listQuery.offset,
      limit: listQuery.limit,
      hasMore: false,
    };
  }

  // Adaptive whole-word ranked track search (handles descriptor prefixes like "نماهنگ", ZWNJ/mis-spaces, and drops irrelevant noise)
  const scoredTracks: Array<{ score: number; isStrong: boolean; track: Record<string, unknown> }> = [];
  for (const track of deps.musicIndex as Array<Record<string, unknown>>) {
    const match = scoreTrackAgainstQuery(track, parsed);
    if (match.score <= 0) continue;
    scoredTracks.push({ score: match.score, isStrong: match.isStrong, track });
  }
  scoredTracks.sort((a, b) => {
    if (a.isStrong !== b.isStrong) return a.isStrong ? -1 : 1;
    return b.score - a.score;
  });

  // If strong exact/full-token hits exist, keep weak partial matches strictly at the end (and cap weak tail)
  const strongCount = scoredTracks.filter((x) => x.isStrong).length;
  const filteredTracks =
    strongCount > 0
      ? [
          ...scoredTracks.filter((x) => x.isStrong),
          ...scoredTracks.filter((x) => !x.isStrong && x.score >= 85).slice(0, 10),
        ]
      : scoredTracks;

  const trackPage = paginateArray(
    filteredTracks.map((x) => x.track),
    { ...listQuery, q: '' },
  );

  const cfg = await loadSuggestionsConfig(deps.store);
  const playlistResults = await searchCuratedPlaylists(parsed, cfg, deps.playlistsDir);

  const artistDoc = await loadArtistIndex(deps.store);
  const artistHits = searchArtistIndex(artistDoc, parsed.corePhrase || rawQuery, { offset: 0, limit: 24 });
  const artists: UnifiedSearchHit['artists'] = [];
  const artistUsernames = new Set<string>();

  for (const hit of artistHits) {
    if (artistUsernames.has(hit.username)) continue;
    if (deps.excludeUsername && hit.username === deps.excludeUsername) continue;
    const row = await deps.store.getUserRow(hit.username);
    if (!row) continue;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) continue;
    artistUsernames.add(hit.username);
    const stageName = publicStageName(profile, hit.username);
    const stageNameLower = stageName.toLowerCase();
    const usernameLower = hit.username.toLowerCase();
    const trackCount = (deps.musicIndex ?? []).filter((t) => {
      const a = String((t as Record<string, unknown>).artist || '').toLowerCase();
      return a === stageNameLower || a === usernameLower;
    }).length;
    artists.push({
      username: hit.username,
      displayName: stageName,
      profilePic: profile.profilePic ?? null,
      profileColor: (profile.profileColor as string) || null,
      verified: isVerifiedArtist(profile, hit.username),
      trackCount,
    });
    if (artists.length >= 12) break;
  }

  const usersScored: Array<{ score: number; item: UnifiedSearchHit['users'][number] }> = [];
  const names = await deps.store.listUsernames();
  for (const username of names) {
    if (deps.excludeUsername && username === deps.excludeUsername) continue;
    if (artistUsernames.has(username)) continue;
    const row = await deps.store.getUserRow(username);
    if (!row) continue;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) continue;
    if (!isProfilePublic(profile, username)) continue;
    const displayName = String(profile.displayName || username);
    const sc = Math.max(fieldMatchScore(displayName, parsed), fieldMatchScore(username, parsed));
    if (sc <= 0) continue;
    usersScored.push({
      score: sc,
      item: {
        username,
        displayName,
        profilePic: profile.profilePic ?? null,
        profileColor: (profile.profileColor as string) || null,
      },
    });
  }
  usersScored.sort((a, b) => b.score - a.score);
  const users = usersScored.slice(0, 12).map((u) => u.item);

  return {
    tracks: trackPage.items,
    playlists: playlistResults,
    artists,
    users,
    total: trackPage.total,
    offset: trackPage.offset,
    limit: trackPage.limit,
    hasMore: trackPage.hasMore,
  };
}
