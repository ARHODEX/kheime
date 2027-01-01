import { authFetchInit, getStoredAccessToken } from './accessToken';

export type PaginatedResponse<T> = {
  items?: T[];
  users?: T[];
  notifications?: T[];
  entries?: T[];
  playlists?: T[];
  total: number;
  page: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

export type NamayehFeedItem = {
  id: string;
  artistId?: string;
  artistUsername: string;
  artistDisplayName: string;
  artistVerified?: boolean;
  artistProfilePic?: string | null;
  title: string;
  description: string;
  videoUrl: string;
  linkedTrackPath: string;
  linkedTrackTitle: string;
  linkedTrackArtist: string;
  durationSec: number | null;
  aspectMode?: 'story' | 'landscape';
  createdAt: number;
  likeCount?: number;
  viewCount?: number;
  likedByMe?: boolean;
  savedByMe?: boolean;
};

export type ArtistProfileSummary = {
  id?: string;
  username: string;
  displayName: string;
  profilePic: string | null;
  profileColor?: string | null;
  role: string;
  isArtist: boolean;
  verified?: boolean;
  artistProfile: {
    stageName: string;
    headline: string;
    bio: string;
    bannerUrl: string | null;
  };
  trackCount: number;
  namayehCount: number;
  followerCount?: number;
  isFollowing?: boolean;
};

/** @deprecated Use ArtistProfileSummary + paginated track/namayeh lists */
export type ArtistPublicProfile = ArtistProfileSummary & {
  tracks: Record<string, unknown>[];
  namayehs: NamayehFeedItem[];
};

const authCred = (): RequestInit => authFetchInit();

export async function fetchNamayehFeed(opts?: { offset?: number; page?: number; limit?: number; q?: string }) {
  const params = new URLSearchParams();
  if (opts?.offset != null) params.set('offset', String(opts.offset));
  if (opts?.page != null) params.set('page', String(opts.page));
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  const res = await fetch(`/api/namayeh/feed?${params}`, authCred());
  if (!res.ok) throw new Error('feed_failed');
  return res.json() as Promise<{
    items: NamayehFeedItem[];
    total: number;
    hasMore: boolean;
    offset: number;
    limit: number;
    page: number;
  }>;
}

export type FollowingArtistSummary = {
  username: string;
  displayName: string;
  stageName: string;
  profilePic: string | null;
  verified?: boolean;
};

export type ArtistFollowState = {
  followerCount: number;
  isFollowing: boolean;
};

export async function fetchArtistFollowState(username: string): Promise<ArtistFollowState> {
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/follow`, authCred());
  if (!res.ok) throw new Error('follow_state_failed');
  return res.json() as Promise<ArtistFollowState>;
}

export async function toggleArtistFollow(
  username: string,
  follow: boolean,
): Promise<ArtistFollowState> {
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/follow`, {
    method: follow ? 'POST' : 'DELETE',
    ...authCred(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || 'follow_failed');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('khime:follows-updated'));
  }
  return data as ArtistFollowState;
}

export async function fetchUserFollowing(): Promise<{ artists: FollowingArtistSummary[]; total: number }> {
  const res = await fetch('/api/user/following', authCred());
  if (!res.ok) throw new Error('following_failed');
  return res.json();
}

export async function fetchUserFollowingPublic(username: string) {
  const res = await fetch(`/api/users/${encodeURIComponent(username)}/following`, authCred());
  if (!res.ok) throw new Error('following_failed');
  return res.json() as Promise<{ artists: FollowingArtistSummary[]; total: number }>;
}

export async function recordNamayehView(id: string) {
  const res = await fetch(`/api/namayeh/items/${encodeURIComponent(id)}/view`, {
    method: 'POST',
    ...authCred(),
  });
  if (!res.ok) return { viewCount: 0 };
  return res.json() as Promise<{ viewCount: number }>;
}

export async function toggleNamayehSave(id: string) {
  const res = await fetch(`/api/namayeh/items/${encodeURIComponent(id)}/save`, {
    method: 'POST',
    ...authCred(),
  });
  if (!res.ok) throw new Error('save_failed');
  return res.json() as Promise<{ saved: boolean }>;
}

export async function reportNamayehItem(
  id: string,
  reason: string,
  meta?: { sourceView?: string; appVersion?: string },
) {
  const base = authCred();
  const headers = new Headers(base.headers);
  headers.set('Content-Type', 'application/json');
  const res = await fetch(`/api/namayeh/items/${encodeURIComponent(id)}/report`, {
    ...base,
    method: 'POST',
    headers,
    body: JSON.stringify({
      reason,
      ...(meta?.sourceView ? { sourceView: meta.sourceView } : {}),
      ...(meta?.appVersion ? { appVersion: meta.appVersion } : {}),
    }),
  });
  if (!res.ok) throw new Error('report_failed');
  return res.json() as Promise<{ success: boolean }>;
}

export async function toggleNamayehLike(id: string) {
  const res = await fetch(`/api/namayeh/items/${encodeURIComponent(id)}/like`, {
    method: 'POST',
    ...authCred(),
  });
  if (!res.ok) throw new Error('like_failed');
  return res.json() as Promise<{ likeCount: number; liked: boolean }>;
}

export function namayehShareUrl(itemId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/namayeh/${encodeURIComponent(itemId)}`;
}

export async function fetchNamayehItem(id: string) {
  const res = await fetch(`/api/namayeh/items/${encodeURIComponent(id)}`, authCred());
  if (!res.ok) throw new Error('not_found');
  const data = await res.json();
  return data.item as NamayehFeedItem;
}

/** Resolve artist account id (username) from display/stage name — indexed lookup, not a full scan. */
export async function resolveArtistAccount(name: string) {
  const params = new URLSearchParams({ name: name.trim() });
  const res = await fetch(`/api/artists/resolve?${params}`, authCred());
  if (!res.ok) return null;
  return res.json() as Promise<{ id?: string; username: string; stageName: string; verified: boolean }>;
}

/** @deprecated Use resolveArtistAccount */
export const lookupArtistAccount = resolveArtistAccount;

export async function fetchArtistProfile(username: string) {
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}`, authCred());
  if (!res.ok) throw new Error('artist_not_found');
  return res.json() as Promise<ArtistProfileSummary>;
}

export async function fetchArtistTracks(
  username: string,
  opts?: { page?: number; limit?: number; offset?: number },
) {
  const params = new URLSearchParams();
  if (opts?.page != null) params.set('page', String(opts.page));
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  if (opts?.offset != null) params.set('offset', String(opts.offset));
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/tracks?${params}`, authCred());
  if (!res.ok) throw new Error('tracks_failed');
  return res.json() as Promise<PaginatedResponse<Record<string, unknown>> & { items: Record<string, unknown>[] }>;
}

export async function fetchArtistNamayehs(
  username: string,
  opts?: { page?: number; limit?: number; offset?: number },
) {
  const params = new URLSearchParams();
  if (opts?.page != null) params.set('page', String(opts.page));
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  if (opts?.offset != null) params.set('offset', String(opts.offset));
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/namayehs?${params}`, authCred());
  if (!res.ok) throw new Error('namayehs_failed');
  return res.json() as Promise<PaginatedResponse<NamayehFeedItem> & { items: NamayehFeedItem[] }>;
}

export async function fetchArtistTopTracks(username: string, limit = 5) {
  const params = new URLSearchParams({ limit: String(limit) });
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/top-tracks?${params}`, authCred());
  if (!res.ok) return { tracks: [] as Record<string, unknown>[] };
  return res.json() as Promise<{ tracks: Record<string, unknown>[] }>;
}

export async function fetchArtistAlbums(username: string) {
  const res = await fetch(`/api/artists/${encodeURIComponent(username)}/albums`, authCred());
  if (!res.ok) return { albums: [] as Array<{ name: string; album?: string; albumEn?: string; coverUrl: string | null; trackCount: number }> };
  return res.json() as Promise<{ albums: Array<{ name: string; album?: string; albumEn?: string; coverUrl: string | null; trackCount: number }> }>;
}

export async function fetchAlbumTracks(albumName: string, artistName?: string) {
  const params = new URLSearchParams({ ...(artistName ? { artistName } : {}) });
  const res = await fetch(`/api/albums/${encodeURIComponent(albumName)}/tracks?${params}`, authCred());
  if (!res.ok) throw new Error('album_tracks_failed');
  return res.json() as Promise<{
    album: { name: string; album?: string; albumEn?: string; coverUrl: string | null; artistName: string; trackCount: number };
    tracks: Record<string, unknown>[];
  }>;
}

/** Load full artist profile (summary + first page of tracks/namayehs) for legacy callers. */
export async function fetchArtistProfileFull(username: string, trackLimit = 100) {
  const [summary, tracksPage, namayehsPage] = await Promise.all([
    fetchArtistProfile(username),
    fetchArtistTracks(username, { limit: trackLimit }),
    fetchArtistNamayehs(username, { limit: 50 }),
  ]);
  return {
    ...summary,
    tracks: tracksPage.items,
    namayehs: namayehsPage.items,
  } as ArtistPublicProfile;
}

export async function searchUsers(opts: { q?: string; page?: number; limit?: number }) {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.page != null) params.set('page', String(opts.page));
  if (opts.limit != null) params.set('limit', String(opts.limit));
  const res = await fetch(`/api/users/list?${params}`, authCred());
  if (!res.ok) throw new Error('users_failed');
  return res.json() as Promise<{
    users: { username: string; displayName: string; profilePic?: string; publicProfileEnabled?: boolean }[];
    total: number;
    hasMore: boolean;
    page: number;
    limit: number;
  }>;
}

export async function fetchUserByUsername(username: string) {
  const res = await fetch(`/api/users/${encodeURIComponent(username)}`, authCred());
  if (!res.ok) throw new Error('user_not_found');
  const data = await res.json();
  return data.user as {
    username: string;
    displayName: string;
    profilePic?: string;
    bio?: string;
    bannerUrl?: string | null;
    publicProfileEnabled?: boolean;
  };
}

export type UsernameAvailabilityResult = {
  available: boolean;
  normalized: string;
  reason?: string;
  message?: string;
};

export async function checkUsernameAvailability(username: string): Promise<UsernameAvailabilityResult> {
  const params = new URLSearchParams({ username });
  const res = await fetch(`/api/user/username/check?${params}`, authCred());
  const data = (await res.json().catch(() => ({}))) as Partial<UsernameAvailabilityResult> & { error?: string };
  if (!res.ok) {
    return {
      available: false,
      normalized: username.trim().toLowerCase(),
      reason: data.error || 'check_failed',
      message: data.message || 'بررسی نام کاربری ناموفق بود.',
    };
  }
  return {
    available: Boolean(data.available),
    normalized: String(data.normalized || username.trim().toLowerCase()),
    reason: data.reason,
    message: data.message,
  };
}

export async function patchArtistProfile(body: {
  username?: string;
  stageName?: string;
  headline?: string;
  bio?: string;
  bannerUrl?: string | null;
}) {
  const base = authCred();
  const headers = new Headers(base.headers);
  headers.set('Content-Type', 'application/json');
  const res = await fetch('/api/artist/profile', {
    ...base,
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; username?: string };
  if (!res.ok) {
    throw new Error(data.message || data.error || 'profile_update_failed');
  }
  return data;
}

export async function uploadNamayeh(form: FormData) {
  const res = await fetch('/api/namayeh/upload', { method: 'POST', ...authCred(), body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'upload_failed');
  return data;
}

const NAMAYEH_MAX_BYTES = 80 * 1024 * 1024;

export function formatNamayehFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const NAMAYEH_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|3gp|mkv)$/i;

export function validateNamayehVideoFile(file: File): string | null {
  const isVideoMime = Boolean(file.type && file.type.startsWith('video/'));
  const isVideoExt = NAMAYEH_VIDEO_EXT_RE.test(file.name || '');
  if (!isVideoMime && !isVideoExt) return 'فقط فایل ویدیو (mp4 / mov / webm) مجاز است';
  if (file.size > NAMAYEH_MAX_BYTES) {
    return `حجم ویدیو حداکثر ${formatNamayehFileSize(NAMAYEH_MAX_BYTES)} باشد`;
  }
  return null;
}

export function uploadNamayehWithProgress(
  form: FormData,
  opts: {
    onProgress: (pct: number) => void;
    signal?: AbortSignal;
  },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/namayeh/upload');
    xhr.withCredentials = true;
    const token = getStoredAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Khime-Client', 'web');
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      opts.onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let data: { error?: string; message?: string } = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else {
        const err = data.message || data.error || `upload_failed_${xhr.status}`;
        reject(new Error(err === 'ffmpeg_unavailable' ? 'ffmpeg_unavailable' : err));
      }
    };
    xhr.onerror = () => reject(new Error('خطا در اتصال شبکه هنگام آپلود'));
    xhr.onabort = () => reject(new Error('upload_cancelled'));
    if (opts.signal) {
      if (opts.signal.aborted) {
        xhr.abort();
        reject(new Error('upload_cancelled'));
        return;
      }
      opts.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}

export async function uploadArtistBanner(file: File): Promise<{ bannerUrl: string }> {
  const form = new FormData();
  form.append('banner', file);
  const res = await fetch('/api/artist/profile/banner', { method: 'POST', ...authCred(), body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'banner_upload_failed');
  return data as { bannerUrl: string };
}

export async function fetchStudioTrackOptions(opts?: { q?: string; page?: number; limit?: number }) {
  const params = new URLSearchParams();
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  if (opts?.page != null) params.set('page', String(opts.page));
  if (opts?.limit != null) params.set('limit', String(opts.limit));
  const res = await fetch(`/api/studio/track-options?${params}`, authCred());
  if (!res.ok) throw new Error('tracks_failed');
  return res.json() as Promise<{
    items: { path: string; title: string; artist: string }[];
    hasMore: boolean;
  }>;
}

export async function uploadArtistTrack(form: FormData) {
  const res = await fetch('/api/artist/uploads/track', { method: 'POST', ...authCred(), body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'upload_failed');
  return data;
}
