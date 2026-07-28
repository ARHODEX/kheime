import type { Track } from '../features/khime/types';

const RECENT_QUERIES_KEY = 'khime:searchRecent';
const RECENT_PLAYED_KEY = 'khime:searchPlayedTracks';

const MAX_QUERIES = 8;
const MAX_PLAYED = 10;

export type SearchPlayedTrack = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  playedAt: number;
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota */
  }
}

export function loadRecentSearchQueries(): string[] {
  const list = readJson<string[]>(RECENT_QUERIES_KEY, []);
  return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s.trim()) : [];
}

export function saveRecentSearchQuery(query: string): string[] {
  const clean = query.trim();
  if (!clean) return loadRecentSearchQueries();
  const next = [clean, ...loadRecentSearchQueries().filter((s) => s.toLowerCase() !== clean.toLowerCase())].slice(
    0,
    MAX_QUERIES,
  );
  writeJson(RECENT_QUERIES_KEY, next);
  return next;
}

export function clearRecentSearchQueries(): void {
  try {
    localStorage.removeItem(RECENT_QUERIES_KEY);
  } catch {
    /* ignore */
  }
}

export function loadSearchPlayedTracks(): SearchPlayedTrack[] {
  const list = readJson<SearchPlayedTrack[]>(RECENT_PLAYED_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter((t) => t && typeof t.path === 'string' && t.path.trim());
}

export function rememberSearchPlayedTrack(track: Track): SearchPlayedTrack[] {
  const path = String(track.path || '').trim();
  if (!path) return loadSearchPlayedTracks();
  const entry: SearchPlayedTrack = {
    path,
    title: track.title,
    name: track.name,
    artist: track.artist,
    playedAt: Date.now(),
  };
  const next = [
    entry,
    ...loadSearchPlayedTracks().filter((t) => t.path !== path),
  ].slice(0, MAX_PLAYED);
  writeJson(RECENT_PLAYED_KEY, next);
  return next;
}

export function clearSearchPlayedTracks(): void {
  try {
    localStorage.removeItem(RECENT_PLAYED_KEY);
  } catch {
    /* ignore */
  }
}

export function removeSearchPlayedTrack(path: string): SearchPlayedTrack[] {
  const clean = String(path || '').trim();
  if (!clean) return loadSearchPlayedTracks();
  const next = loadSearchPlayedTracks().filter((t) => t.path !== clean);
  writeJson(RECENT_PLAYED_KEY, next);
  return next;
}
