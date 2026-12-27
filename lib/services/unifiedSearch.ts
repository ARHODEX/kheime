import type { Request } from 'express';
import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadArtistIndex, searchArtistIndex } from './artistIndex';
import { loadSuggestionsConfig, type ResolvedSuggestionsConfig } from '../services/suggestionsHelper';
import { isArtistUser, isProfilePublic, isVerifiedArtist, publicStageName } from './namayehStore';
import { paginateArray, parseListQuery } from '../utils/apiPagination';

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

function normalizeQuery(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

function matchesQuery(text: string, query: string): boolean {
  if (!query) return false;
  return String(text || '').toLowerCase().includes(query);
}

async function searchCuratedPlaylists(
  query: string,
  cfg: ResolvedSuggestionsConfig,
  playlistsDir: string,
): Promise<Array<{ id: string; name: string; path: string; cover?: string | null }>> {
  const hits: Array<{ id: string; name: string; path: string; cover?: string | null }> = [];
  const seen = new Set<string>();

  const tryAdd = (id: string, name: string, plPath: string, cover?: string | null) => {
    if (!id || seen.has(id)) return;
    if (id.includes('Users-Musics') || plPath.includes('Users-Musics')) return;
    const title = String(name || '').trim();
    if (!title) return;
    if (query && !matchesQuery(title, query) && !matchesQuery(id, query)) return;
    seen.add(id);
    hits.push({ id, name: title, path: plPath, cover: cover ?? null });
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

  return hits.slice(0, 24);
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
  const query = normalizeQuery(String(req.query.q || ''));
  const listQuery = parseListQuery(req, { defaultLimit: 48, maxLimit: 100 });

  if (!query) {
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

  const trackResults = (deps.musicIndex as Array<Record<string, unknown>>).filter((track) =>
    matchesQuery(String(track.name || ''), query) ||
    matchesQuery(String(track.title || ''), query) ||
    matchesQuery(String(track.titleEn || ''), query) ||
    matchesQuery(String(track.artist || ''), query) ||
    matchesQuery(String(track.album || ''), query),
  );
  const trackPage = paginateArray(trackResults, { ...listQuery, q: '' });

  const cfg = await loadSuggestionsConfig(deps.store);
  const playlistResults = await searchCuratedPlaylists(query, cfg, deps.playlistsDir);

  const artistDoc = await loadArtistIndex(deps.store);
  const artistHits = searchArtistIndex(artistDoc, query, { offset: 0, limit: 24 });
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

  const users: UnifiedSearchHit['users'] = [];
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
    if (!matchesQuery(displayName, query) && !matchesQuery(username, query)) continue;
    users.push({
      username,
      displayName,
      profilePic: profile.profilePic ?? null,
      profileColor: (profile.profileColor as string) || null,
    });
    if (users.length >= 12) break;
  }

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
