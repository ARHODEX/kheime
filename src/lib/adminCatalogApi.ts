/** Admin catalog API client (nohe / monajat library management). */

export type CatalogTrack = {
  path: string;
  name?: string;
  title?: string;
  titleEn?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  albumEn?: string;
  category?: string | null;
  genres?: string[];
  duration?: number | null;
  hasCover?: boolean;
  coverBust?: number;
  modified?: number;
  size?: number;
  format?: string;
  codec?: string | null;
  bitrate?: number | null;
  sampleRate?: number | null;
  channels?: number | null;
  trackNo?: number | null;
  trackTotal?: number | null;
  trackLabel?: string | null;
  year?: number | null;
  /** ISO date string e.g. "2026-06-01" — publication/release date */
  created_date?: string | null;
  /** Unix ms timestamp for created_date; falls back to file mtime */
  createdDate?: number | null;
  /** Unified Unix ms timestamp synchronized with createdDate / created_date */
  createdAt?: number | null;
  /** Total play count from trackPlayStats */
  playCount?: number;
  /** True when the lyrics doc has non-empty text for this track */
  hasLyrics?: boolean;
  /** Synced (timed LRC) vs plain lyrics */
  lyricsKind?: 'synced' | 'plain' | null;
  /** Client-side only: cache-busting cover URL set after a fresh upload */
  _coverBustUrl?: string;
};

export type CatalogBrowseItem = {
  name: string;
  path: string;
  type: 'file' | 'folder';
  isAudio: boolean;
  size: number | null;
  modified: number;
  track: CatalogTrack | null;
};

function adminFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('X-Khime-Client')) headers.set('X-Khime-Client', 'web');
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'XMLHttpRequest');
  return fetch(input, { ...init, headers, credentials: 'include', cache: 'no-store' });
}

export async function fetchCatalogSummary() {
  const res = await adminFetch('/api/admin/catalog/summary');
  if (!res.ok) throw new Error('summary_failed');
  return res.json() as Promise<{
    version: number;
    trackCount: number;
    overrideCount: number;
    playlists: string[];
    albums: string[];
    lyricsWithCount?: number;
    lyricsWithoutCount?: number;
  }>;
}

export async function browseCatalog(dir = '') {
  const q = dir ? `?dir=${encodeURIComponent(dir)}` : '';
  const res = await adminFetch(`/api/admin/catalog/browse${q}`);
  if (!res.ok) throw new Error('browse_failed');
  return res.json() as Promise<{ dir: string; parent: string; items: CatalogBrowseItem[] }>;
}

export type BrowseCategoryPageRow = { id: string; label: string; trackCount: number };
export type CatalogGenreRow = { name: string; count: number };

export type CatalogHealthFilter = '' | 'missing_cover' | 'missing_genre' | 'missing_lyrics' | 'missing_artist';

export async function searchCatalogTracks(
  q: string,
  limit = 40,
  offset = 0,
  opts?: { genre?: string; category?: string; artist?: string; health?: CatalogHealthFilter; sortBy?: 'modified' | 'created_date' | 'title' | 'artist' | 'playCount'; sortOrder?: 'asc' | 'desc' },
) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (q.trim()) params.set('q', q.trim());
  if (opts?.genre?.trim()) params.set('genre', opts.genre.trim());
  if (opts?.category?.trim()) params.set('category', opts.category.trim());
  if (opts?.artist?.trim()) params.set('artist', opts.artist.trim());
  if (opts?.health?.trim()) params.set('health', opts.health.trim());
  if (opts?.sortBy) params.set('sortBy', opts.sortBy);
  if (opts?.sortOrder) params.set('sortOrder', opts.sortOrder);
  const res = await adminFetch(`/api/admin/catalog/tracks?${params}`);
  if (!res.ok) throw new Error('tracks_failed');
  return res.json() as Promise<{ total: number; tracks: CatalogTrack[] }>;
}

export async function patchCatalogTrack(
  path: string,
  metadata: Partial<CatalogTrack> & { artists?: string[]; lyricsSlug?: string; seoDescription?: string },
) {
  const res = await adminFetch('/api/admin/catalog/track', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, metadata }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string; error?: string }).message || (data as { error?: string }).error || 'patch_failed');
  }
  return data as {
    success: boolean;
    version: number;
    track: CatalogTrack;
    librarySync?: { usersUpdated: number; entriesUpdated: number };
  };
}

export type ReleaseNotifyOptions = {
  push?: boolean;
  eitaaChannel?: boolean;
  eitaaUsers?: boolean;
  customTitle?: string;
  customMessage?: string;
};

export type ReleaseNotificationSummary = {
  requested: boolean;
  push: {
    requested: boolean;
    notificationId?: string;
    targetedDevices: number;
    accepted: number;
    failed: number;
  };
  eitaaChannel: {
    requested: boolean;
    ok: boolean;
    error?: string;
  };
  eitaaUsers: {
    requested: boolean;
    attempted: number;
    sent: number;
    failed: number;
    error?: string;
  };
};

/** Re-read tracks from files, sync user playlists/favorites, bump catalog version for the app. */
export async function publishCatalogToApp(paths?: string[], notify?: ReleaseNotifyOptions) {
  const payload: Record<string, unknown> = {};
  if (paths?.length) payload.paths = paths;
  if (notify && (notify.push || notify.eitaaChannel || notify.eitaaUsers)) {
    payload.notify = notify;
  }
  const res = await adminFetch('/api/admin/catalog/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('publish_failed');
  return res.json() as Promise<{
    success: boolean;
    version: number;
    tracks: number;
    librarySync: { usersUpdated: number; entriesUpdated: number };
    releaseNotification?: ReleaseNotificationSummary | null;
  }>;
}

/** Send coordinated release notification across Push/In-App, Eitaa Channel, and opted-in Eitaa users. */
export async function notifyCatalogRelease(
  payload: ReleaseNotifyOptions & { paths?: string[] },
) {
  const res = await adminFetch('/api/admin/catalog/notify-release', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || 'notify_release_failed');
  }
  return data as { ok: boolean; releaseNotification: ReleaseNotificationSummary };
}

export async function createCatalogFolder(kind: 'playlist' | 'album', name: string) {
  const res = await adminFetch('/api/admin/catalog/folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, name }),
  });
  if (!res.ok) throw new Error('folder_failed');
  return res.json();
}

export async function uploadCatalogTrack(form: FormData) {
  const res = await adminFetch('/api/admin/catalog/upload', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'upload_failed');
  return data as { success: boolean; version: number; track: CatalogTrack };
}

export async function fetchCatalogGenres() {
  const res = await adminFetch('/api/admin/catalog/genres');
  if (!res.ok) throw new Error('genres_failed');
  return res.json() as Promise<{ genres: CatalogGenreRow[]; total: number }>;
}

export async function createCatalogGenre(name: string) {
  const res = await adminFetch('/api/admin/catalog/genre', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error('create_genre_failed');
  return res.json() as Promise<{ success: boolean; name: string }>;
}

export async function renameCatalogGenre(from: string, to: string) {
  const res = await adminFetch('/api/admin/catalog/genre', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to }),
  });
  if (!res.ok) throw new Error('rename_genre_failed');
  return res.json() as Promise<{ success: boolean; version: number; updated: number }>;
}

export async function deleteCatalogGenre(name: string) {
  const res = await adminFetch(
    `/api/admin/catalog/genre?name=${encodeURIComponent(name)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error('delete_genre_failed');
  return res.json() as Promise<{ success: boolean; version: number; updated: number }>;
}

export async function batchAssignMetadata(
  paths: string[],
  metadata: { title?: string; artist?: string; album?: string; albumEn?: string; created_date?: string | null },
) {
  const res = await adminFetch('/api/admin/catalog/batch-metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths, ...metadata }),
  });
  if (!res.ok) throw new Error('batch_metadata_failed');
  return res.json() as Promise<{ success: boolean; version: number; count: number }>;
}

export async function batchAssignGenres(
  paths: string[],
  genres: string[],
  mode: 'add' | 'replace' | 'remove' = 'add',
) {
  const res = await adminFetch('/api/admin/catalog/batch-genres', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths, genres, mode }),
  });
  if (!res.ok) throw new Error('batch_genres_failed');
  return res.json() as Promise<{ success: boolean; version: number; count: number; mode: string }>;
}

export async function fetchBrowseCategories() {
  const res = await adminFetch('/api/admin/catalog/categories');
  if (!res.ok) throw new Error('categories_failed');
  return res.json() as Promise<{ pages: BrowseCategoryPageRow[] }>;
}

export async function createBrowseCategory(label: string) {
  const res = await adminFetch('/api/admin/catalog/category', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  });
  if (!res.ok) throw new Error('create_category_failed');
  return res.json();
}

export async function renameBrowseCategory(from: string, to: string) {
  const res = await adminFetch('/api/admin/catalog/category', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to }),
  });
  if (!res.ok) throw new Error('rename_category_failed');
  return res.json() as Promise<{ success: boolean; version: number; updated: number }>;
}

export async function deleteBrowseCategory(label: string, reassignTo = 'بدون دسته') {
  const res = await adminFetch('/api/admin/catalog/category', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label, reassignTo }),
  });
  if (!res.ok) throw new Error('delete_category_failed');
  return res.json();
}

export async function deleteCatalogTrack(trackPath: string) {
  const res = await adminFetch('/api/admin/catalog/track', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: trackPath }),
  });
  if (!res.ok) throw new Error('delete_track_failed');
  return res.json() as Promise<{ success: boolean }>;
}

export type AdminPlaylistInfo = { id: string; name: string; paths: string[] };

/** Fetch curated playlists from the suggestions config (the "پلی‌لیست‌ها" admin page). */
export async function fetchAdminPlaylistsInfo(): Promise<AdminPlaylistInfo[]> {
  const res = await adminFetch('/api/admin/suggestions-config');
  if (!res.ok) return [];
  const data = await (res.json() as Promise<{ config?: { customDailyPlaylists?: unknown[] } }>);
  return ((data.config?.customDailyPlaylists ?? []) as Record<string, unknown>[])
    .map((p) => ({
      id: String(p.id ?? '').trim(),
      name: String(p.name ?? '').trim(),
      paths: Array.isArray(p.paths) ? (p.paths as unknown[]).map(String) : [],
    }))
    .filter((p) => p.id && p.name);
}

/** Add or remove a track from a curated playlist's paths without touching other config fields. */
export async function toggleTrackInPlaylist(
  playlistId: string,
  trackPath: string,
  action: 'add' | 'remove',
) {
  const res = await adminFetch('/api/admin/suggestions-config/playlist-track', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playlistId, trackPath, action }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `toggle_failed:${res.status}`);
  }
  return res.json() as Promise<{ success: boolean; playlistId: string; trackCount: number }>;
}

export async function fetchArtistAlbums(artistName: string): Promise<string[]> {
  const res = await adminFetch(`/api/admin/catalog/artist-albums?artist=${encodeURIComponent(artistName)}`);
  if (!res.ok) return [];
  const data = await (res.json() as Promise<{ albums?: string[] }>);
  return data.albums ?? [];
}

/** Delete an album entirely — clears both Persian and English album fields from every track of the artist. */
export async function deleteCatalogAlbum(
  artistName: string,
  album: string,
  albumEn?: string,
): Promise<number> {
  const res = await adminFetch('/api/admin/catalog/album-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artist: artistName, album, ...(albumEn ? { albumEn } : {}) }),
  });
  const data = await res.json().catch(() => ({} as { cleared?: number; error?: string }));
  if (!res.ok) throw new Error((data as { error?: string })?.error || 'حذف آلبوم ناموفق بود');
  return (data as { cleared?: number }).cleared ?? 0;
}

export async function fetchAllCatalogArtistNames(limit = 500): Promise<string[]> {
  const res = await adminFetch(`/api/browse/catalog-artists?limit=${limit}`);
  if (!res.ok) return [];
  const data = await (res.json() as Promise<{ artists?: Array<{ name?: string; displayName?: string }> }>);
  return (data.artists || [])
    .map((a) => String(a.name || a.displayName || '').trim())
    .filter(Boolean);
}

export async function batchAssignCategory(category: string, paths: string[]) {
  const res = await adminFetch('/api/admin/catalog/batch-category', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, paths }),
  });
  if (!res.ok) throw new Error('batch_category_failed');
  return res.json() as Promise<{ success: boolean; version: number; count: number }>;
}

export async function uploadCatalogCover(path: string, file: File) {
  const form = new FormData();
  form.append('path', path);
  form.append('file', file);
  const res = await adminFetch('/api/admin/catalog/cover', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string; error?: string }).message || (data as { error?: string }).error || 'cover_failed');
  }
  return data as { success: boolean; version: number; track: CatalogTrack; hasCover: boolean; coverBust?: number };
}

export type BatchCatalogScopes = {
  covers: boolean;
  occasions: boolean;
  titleEn: boolean;
  lyrics: boolean;
};

export type BatchCatalogPreview = {
  totalTracks: number;
  missingCover: number;
  missingOccasions: number;
  fillableOccasions: number;
  missingTitleEn: number;
  missingLyrics: number;
};

export type BatchCatalogJobStatus = {
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  processed: number;
  total: number;
  fixedCovers: number;
  fixedOccasions: number;
  fixedTitleEn: number;
  fixedLyrics: number;
  skippedCount: number;
  startedAt: number | null;
  finishedAt: number | null;
  actor: string | null;
  scopes: BatchCatalogScopes;
  recentLogs: Array<{ at: number; kind: string; text: string }>;
  errorMessage?: string | null;
};

export async function fetchBatchCatalogPreview() {
  const res = await adminFetch('/api/admin/catalog/batch-complete/preview');
  if (!res.ok) throw new Error('batch_preview_failed');
  return res.json() as Promise<{ preview: BatchCatalogPreview; job: BatchCatalogJobStatus }>;
}

export async function fetchBatchCatalogStatus() {
  const res = await adminFetch('/api/admin/catalog/batch-complete/status');
  if (!res.ok) throw new Error('batch_status_failed');
  return res.json() as Promise<{ job: BatchCatalogJobStatus }>;
}

export async function startBatchCatalogCompletion(scopes: BatchCatalogScopes) {
  const res = await adminFetch('/api/admin/catalog/batch-complete/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scopes }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || 'شروع تکمیل دسته‌ای ناموفق بود');
  }
  return data as { ok: boolean; job: BatchCatalogJobStatus };
}

export async function stopBatchCatalogCompletion() {
  const res = await adminFetch('/api/admin/catalog/batch-complete/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error('batch_stop_failed');
  return res.json() as Promise<{ ok: boolean; job: BatchCatalogJobStatus }>;
}

