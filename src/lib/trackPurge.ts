import { authFetchInit } from './accessToken';
import { removeSearchPlayedTrack } from './searchHistory';

export type TrackPresence = 'present' | 'missing' | 'unknown';

export type PurgeMissingTrackResult = {
  ok: boolean;
  path: string;
  exists?: boolean;
  removed?: {
    favorites: number;
    playlists: number;
    listeningHistory: number;
    recentlyPlayed: number;
    pickedForYou: number;
    playbackSession: boolean;
  };
};

export async function purgeMissingTrack(path: string): Promise<PurgeMissingTrackResult | null> {
  const clean = String(path || '').trim();
  if (!clean) return null;
  try {
    const res = await fetch('/api/tracks/purge-missing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...authFetchInit(),
      body: JSON.stringify({ path: clean }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as PurgeMissingTrackResult;
    removeSearchPlayedTrack(clean);
    return data;
  } catch {
    return null;
  }
}

export async function checkTrackPresence(path: string): Promise<TrackPresence> {
  const clean = String(path || '').trim();
  if (!clean) return 'missing';
  try {
    const res = await fetch(`/api/tracks/exists?path=${encodeURIComponent(clean)}`, authFetchInit());
    if (!res.ok) return 'unknown';
    const data = await res.json();
    return (data as { exists?: boolean }).exists ? 'present' : 'missing';
  } catch {
    return 'unknown';
  }
}
