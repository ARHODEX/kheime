export const NAMAYEH_RETURN_KEY = 'khime:namayehReturn';

export type NamayehReturnState = {
  scrollIndex: number;
  itemId: string;
};

export function saveNamayehReturn(state: NamayehReturnState): void {
  try {
    sessionStorage.setItem(NAMAYEH_RETURN_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function peekNamayehReturn(): NamayehReturnState | null {
  try {
    const raw = sessionStorage.getItem(NAMAYEH_RETURN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NamayehReturnState;
    if (typeof parsed.scrollIndex !== 'number' || !parsed.itemId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function consumeNamayehReturn(): NamayehReturnState | null {
  const v = peekNamayehReturn();
  if (!v) return null;
  try {
    sessionStorage.removeItem(NAMAYEH_RETURN_KEY);
  } catch {
    /* ignore */
  }
  return v;
}

/** Album first, then playlist folder from track path. */
export function resolveTrackPlaybackContext(trackPath: string): {
  owner: string;
  playlistId: string;
} | null {
  const p = String(trackPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const album = p.match(/^Albums\/([^/]+)\//);
  if (album) return { owner: 'public-album', playlistId: decodeURIComponent(album[1]) };
  const playlist = p.match(/^Playlists\/([^/]+)\//);
  if (playlist) return { owner: 'public', playlistId: decodeURIComponent(playlist[1]) };
  return null;
}
