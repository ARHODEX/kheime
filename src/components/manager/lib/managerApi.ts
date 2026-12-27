// All fetch calls for the manager panel — completely isolated from app and admin clients.
import { clearKhimeCaches } from '../../../lib/cacheReset';

export type ManagerPermissions = {
  uploadMusic: boolean;
  uploadNamayeh: boolean;
  editProfile: boolean;
  editLyrics: boolean;
  manageAlbums: boolean;
  editBanner: boolean;
};

export type ManagerSession = {
  loggedIn: boolean;
  managerUsername?: string;
  artistUsername?: string;
  displayName?: string;
  permissions?: ManagerPermissions;
};

export type ManagerTrack = {
  path: string;
  name: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  hasCover?: boolean;
  modified?: number;
  size?: number;
  plays?: number;
  hasLyrics?: boolean;
  lyricsKind?: 'synced' | 'plain' | null;
};

export type ManagerNamayehItem = {
  id: string;
  artistUsername: string;
  artistDisplayName: string;
  title: string;
  videoRelPath: string;
  videoUrl?: string;
  linkedTrackPath: string;
  durationSec: number | null;
  fileSizeBytes?: number;
  createdAt: number;
  viewCount?: number;
  likeCount?: number;
};

export type ManagerAlbum = {
  name: string;
  album?: string;
  albumEn?: string;
  trackCount: number;
  coverUrl?: string | null;
  createdAt?: number | null;
  source?: 'db' | 'metadata';
};

export type ManagerProfile = {
  username: string;
  displayName?: string;
  stageName?: string;
  headline?: string;
  bio?: string;
  bannerUrl?: string | null;
  profilePic?: string | null;
};

export type ManagerStats = {
  totalTracks: number;
  totalAlbums: number;
  totalPlays: number;
  totalNamayehs: number;
  topTrack: ManagerTrack | null;
  recentUploads: ManagerTrack[];
};

export type AnalyticsTrack = {
  path: string;
  title: string;
  album: string;
  coverUrl: string | null;
  playCount: number;
  likeCount: number;
  uniqueListeners: number;
  createdDate: number | null;
  playsByDevice?: { web: number; ios: number; android: number; unknown: number };
};

export type AnalyticsAlbum = {
  name: string;
  trackCount: number;
  totalPlays: number;
  totalLikes: number;
};

export type AnalyticsNamayeh = {
  id: string;
  title: string;
  viewCount: number;
  likeCount: number;
  saveCount: number;
};

export type AnalyticsData = {
  range: 7 | 30 | 90;
  device?: string;
  summary: {
    totalTracks: number;
    totalPlays: number;
    totalLikes: number;
    totalNamayehs: number;
    totalNamayehViews: number;
    uniqueListeners: number;
    followerCount: number;
    tracksWithCovers: number;
    tracksWithLyrics: number;
    playsByDevice?: { web: number; ios: number; android: number; unknown: number };
  };
  topTracks: AnalyticsTrack[];
  allTracks: AnalyticsTrack[];
  playTrend: { date: string; plays: number; tracks: string[] }[];
  weeklyTrend: { label: string; plays: number }[];
  hourlyDist: { hour: number; plays: number }[];
  dayOfWeekDist: { day: number; label: string; plays: number }[];
  peakDay: { date: string; plays: number } | null;
  albums: AnalyticsAlbum[];
  namayehs: AnalyticsNamayeh[];
};

/** Extract a human message from the API error body ({ error: { code, message } } or { error: "code" }). */
function apiErrorMessage(d: unknown, fallback: string): string {
  const err = (d as { error?: unknown })?.error;
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  if (typeof err === 'string' && err) return err;
  return fallback;
}

const MANAGER_TOKEN_STORAGE_KEY = 'khime_mgr_token';

function readStoredManagerToken(): string | null {
  try {
    const val = sessionStorage.getItem(MANAGER_TOKEN_STORAGE_KEY);
    return val && val.startsWith('khm_mgr_') ? val : null;
  } catch {
    return null;
  }
}

function writeStoredManagerToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(MANAGER_TOKEN_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(MANAGER_TOKEN_STORAGE_KEY);
    }
  } catch {
    /* ignore storage disabled in strict sandbox */
  }
}

let inMemoryManagerToken: string | null = readStoredManagerToken();

function setManagerToken(token: string | null): void {
  inMemoryManagerToken = token;
  writeStoredManagerToken(token);
}

function authHeaders(): Record<string, string> {
  const token = inMemoryManagerToken || readStoredManagerToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function mfetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Khime-Client': 'web',
      ...authHeaders(),
      ...(init?.headers || {}),
    },
  });
}

async function mfetchForm(url: string, body: FormData, method = 'POST'): Promise<Response> {
  return fetch(url, {
    method,
    credentials: 'include',
    headers: {
      ...authHeaders(),
    },
    body,
  });
}

/** XHR-based upload that reports real progress (0-100) via callback. Rejects on HTTP error. */
export function uploadWithProgress<T = unknown>(
  url: string,
  formData: FormData,
  onProgress: (pct: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    const token = inMemoryManagerToken || readStoredManagerToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.responseType = 'json';
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    });
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.response as T);
      } else {
        const body = xhr.response as Record<string, unknown> | null;
        const errObj = body?.error;
        const parsedMsg =
          typeof errObj === 'string'
            ? errObj
            : ((errObj as Record<string, unknown> | null)?.message as string | undefined) ||
              (typeof body?.message === 'string' ? body.message : undefined);
        const msg =
          parsedMsg ||
          (xhr.status === 413
            ? 'حجم فایل بیشتر از حد مجاز پراکسی یا سرور است (خطای ۴۱۳).'
            : `خطای HTTP ${xhr.status}`);
        reject(Object.assign(new Error(msg), { status: xhr.status }));
      }
    };
    xhr.onerror = () => reject(new Error('خطا در ارتباط با سرور هنگام آپلود'));
    xhr.send(formData);
  });
}

/**
 * Chunked upload helper (2MB pieces by default) that bypasses strict reverse-proxy
 * 413 body-size limits (Nginx, Cloudflare, Cloud Run, etc.) while keeping live progress.
 */
export async function uploadChunkedWithProgress<T = unknown>(
  kind: 'music' | 'namayeh',
  file: File,
  metadata: Record<string, string>,
  onProgress: (pct: number) => void,
): Promise<T> {
  // Small files (<2MB) still go through direct fast path.
  if (file.size <= 2 * 1024 * 1024) {
    const fd = new FormData();
    fd.append(kind === 'music' ? 'file' : 'video', file);
    for (const [k, v] of Object.entries(metadata)) {
      if (v) fd.append(k, v);
    }
    return uploadWithProgress<T>(
      kind === 'music' ? '/api/manager/music/upload' : '/api/manager/namayeh/upload',
      fd,
      onProgress,
    );
  }

  const initRes = await mfetch('/api/manager/uploads/chunk/init', {
    method: 'POST',
    body: JSON.stringify({
      kind,
      filename: file.name,
      totalSize: file.size,
      metadata,
    }),
  });
  const initData = (await initRes.json().catch(() => ({}))) as {
    uploadId?: string;
    chunkSize?: number;
    totalChunks?: number;
    error?: { message?: string } | string;
  };
  if (!initRes.ok || !initData.uploadId || !initData.chunkSize || !initData.totalChunks) {
    throw new Error(apiErrorMessage(initData, initRes.status === 413 ? 'حجم فایل بیشتر از سقف مجاز است.' : 'شروع آپلود ناموفق بود.'));
  }

  const { uploadId, chunkSize, totalChunks } = initData;
  for (let idx = 0; idx < totalChunks; idx += 1) {
    const start = idx * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const blob = file.slice(start, end);
    const fd = new FormData();
    fd.append('uploadId', uploadId);
    fd.append('index', String(idx));
    fd.append('chunk', blob, `${file.name}.part${idx}`);

    let attempt = 0;
    while (true) {
      try {
        const res = await mfetchForm('/api/manager/uploads/chunk/append', fd);
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(apiErrorMessage(errJson, `خطا در ارسال بخش ${idx + 1} (HTTP ${res.status})`));
        }
        break;
      } catch (err) {
        attempt += 1;
        if (attempt >= 2) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    onProgress(Math.min(99, Math.round(((idx + 1) / totalChunks) * 99)));
  }

  const completeRes = await mfetch('/api/manager/uploads/chunk/complete', {
    method: 'POST',
    body: JSON.stringify({ uploadId }),
  });
  const completeData = (await completeRes.json().catch(() => ({}))) as T & { error?: unknown };
  if (!completeRes.ok) {
    throw new Error(apiErrorMessage(completeData, 'تکمیل و ثبت فایل با خطا مواجه شد.'));
  }
  onProgress(100);
  return completeData;
}

export const managerApi = {
  // AUTH
  async me(): Promise<ManagerSession> {
    const r = await mfetch('/api/manager/auth/me');
    const d = (await r.json().catch(() => ({}))) as ManagerSession;
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بررسی نشست مدیر برنامه'));
    if (!d.loggedIn) setManagerToken(null);
    return d;
  },

  async login(username: string, password: string): Promise<{ success: boolean; error?: string; artistUsername?: string; displayName?: string; permissions?: ManagerPermissions }> {
    const r = await mfetch('/api/manager/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { success: false, error: apiErrorMessage(data, 'نام کاربری یا رمز عبور اشتباه است') };
    if (typeof (data as { token?: unknown }).token === 'string') {
      setManagerToken((data as { token: string }).token);
    }
    return { success: true, ...data };
  },

  async logout(): Promise<void> {
    try {
      await mfetch('/api/manager/auth/logout', { method: 'POST' });
    } finally {
      setManagerToken(null);
      await clearKhimeCaches();
    }
  },

  // PROFILE
  async getProfile(): Promise<ManagerProfile> {
    const r = await mfetch('/api/manager/profile');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری پروفایل'));
    return d as ManagerProfile;
  },

  async updateProfile(data: Partial<Pick<ManagerProfile, 'displayName' | 'bio' | 'headline' | 'stageName'>>): Promise<void> {
    const r = await mfetch('/api/manager/profile', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(apiErrorMessage(d, 'خطا در ذخیره پروفایل'));
    }
  },

  async uploadProfilePhoto(file: File): Promise<{ profilePic: string }> {
    const fd = new FormData();
    fd.append('photo', file);
    const r = await mfetchForm('/api/manager/profile/photo', fd);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در آپلود تصویر پروفایل'));
    return d as { profilePic: string };
  },

  async uploadBanner(file: File): Promise<{ bannerUrl: string }> {
    const fd = new FormData();
    fd.append('banner', file);
    const r = await mfetchForm('/api/manager/banner', fd);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در آپلود بنر'));
    return d as { bannerUrl: string };
  },

  // MUSIC
  async getMusic(page = 1, pageSize = 20): Promise<{ tracks: ManagerTrack[]; total: number; page: number; totalPages: number }> {
    const r = await mfetch(`/api/manager/music?page=${page}&pageSize=${pageSize}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری نواها'));
    return d as { tracks: ManagerTrack[]; total: number; page: number; totalPages: number };
  },

  async getAllMusic(): Promise<ManagerTrack[]> {
    const first = await this.getMusic(1, 50);
    if (first.totalPages <= 1) return first.tracks;
    const rest = await Promise.all(
      Array.from({ length: first.totalPages - 1 }, (_, i) => this.getMusic(i + 2, 50)),
    );
    return [first.tracks, ...rest.map((r) => r.tracks)].flat();
  },

  async uploadMusic(file: File, meta: { title?: string; album?: string; category?: string }): Promise<{ success: boolean; path?: string; error?: string }> {
    const fd = new FormData();
    fd.append('file', file);
    if (meta.title) fd.append('title', meta.title);
    if (meta.album) fd.append('album', meta.album);
    // Send the style/genre too — the backend stores it as the track's genres.
    if (meta.category) fd.append('category', meta.category);
    const r = await mfetchForm('/api/manager/music/upload', fd);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { success: false, error: apiErrorMessage(data, 'خطا در آپلود') };
    return { success: true, ...data };
  },

  async updateTrack(encodedPath: string, patch: { title?: string; album?: string; category?: string; year?: number | null; created_date?: string }): Promise<void> {
    const r = await mfetch(`/api/manager/music/${encodedPath}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d as Record<string, unknown>)?.error as string || 'update_failed'); }
  },

  async deleteTrack(encodedPath: string): Promise<void> {
    const r = await mfetch(`/api/manager/music/${encodedPath}`, { method: 'DELETE' });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d as Record<string, unknown>)?.error as string || 'delete_failed'); }
  },

  async uploadCover(encodedPath: string, file: File): Promise<void> {
    const fd = new FormData();
    fd.append('cover', file);
    const r = await mfetchForm(`/api/manager/music/${encodedPath}/cover`, fd);
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(apiErrorMessage(d, 'خطا در آپلود کاور'));
    }
  },

  async setLyrics(encodedPath: string, lyrics: string): Promise<void> {
    const r = await mfetch(`/api/manager/music/${encodedPath}/lyrics`, {
      method: 'POST',
      body: JSON.stringify({ lyrics }),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(apiErrorMessage(d, 'خطا در ذخیره متن شعر'));
    }
  },

  // GENRES / STYLES
  async getGenres(): Promise<string[]> {
    const r = await mfetch('/api/manager/genres');
    if (!r.ok) return [];
    const d = await r.json().catch(() => ({}));
    return Array.isArray(d.genres) ? d.genres : [];
  },

  async createGenre(name: string): Promise<void> {
    const r = await mfetch('/api/manager/genres', { method: 'POST', body: JSON.stringify({ name }) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d as Record<string, unknown>)?.error as string || 'create_failed'); }
  },

  // ALBUMS
  async getAlbums(): Promise<{ albums: ManagerAlbum[] }> {
    const r = await mfetch('/api/manager/albums');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری آلبوم‌ها'));
    return d as { albums: ManagerAlbum[] };
  },

  async createAlbum(name: string): Promise<{ name?: string }> {
    const r = await mfetch('/api/manager/albums', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'ساخت آلبوم ناموفق بود'));
    return d as { name?: string };
  },

  async renameAlbum(name: string, newName: string): Promise<void> {
    const r = await mfetch(`/api/manager/albums/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify({ newName }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(apiErrorMessage(d, 'تغییر نام ناموفق بود')); }
  },

  async deleteAlbum(name: string): Promise<{ trackCount?: number; removedDir?: boolean }> {
    const r = await mfetch(`/api/manager/albums/${encodeURIComponent(name)}`, { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'حذف آلبوم ناموفق بود'));
    return d as { trackCount?: number; removedDir?: boolean };
  },

  async uploadAlbumCover(albumName: string, file: File, onProgress: (pct: number) => void): Promise<{ coverUrl: string }> {
    const fd = new FormData();
    fd.append('cover', file);
    return uploadWithProgress(`/api/manager/albums/${encodeURIComponent(albumName)}/cover`, fd, onProgress);
  },

  // NAMAYEH
  async getNamayeh(): Promise<{ items: ManagerNamayehItem[] }> {
    const r = await mfetch('/api/manager/namayeh');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری نمایه‌ها'));
    return d as { items: ManagerNamayehItem[] };
  },

  async uploadNamayeh(file: File, meta: { title?: string; linkedTrackPath?: string }): Promise<{ success: boolean; id?: string; error?: string }> {
    const fd = new FormData();
    fd.append('video', file);
    if (meta.title) fd.append('title', meta.title);
    if (meta.linkedTrackPath) fd.append('linkedTrackPath', meta.linkedTrackPath);
    const r = await mfetchForm('/api/manager/namayeh/upload', fd);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { success: false, error: apiErrorMessage(data, 'خطا در آپلود') };
    return { success: true, ...data };
  },

  async deleteNamayeh(id: string): Promise<void> {
    const r = await mfetch(`/api/manager/namayeh/${id}`, { method: 'DELETE' });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(apiErrorMessage(d, 'خطا در حذف نمایه'));
    }
  },

  async editNamayeh(id: string, patch: { title?: string; linkedTrackPath?: string }): Promise<void> {
    const r = await mfetch(`/api/manager/namayeh/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d as Record<string, unknown>)?.error as string || 'edit_failed'); }
  },

  // STATS
  async getStats(): Promise<ManagerStats> {
    const r = await mfetch('/api/manager/stats');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری داشبورد'));
    return d as ManagerStats;
  },

  // ANALYTICS
  async getAnalytics(
    range: 7 | 30 | 90 = 30,
    bust = false,
    device: 'all' | 'web' | 'ios' | 'android' | 'unknown' = 'all',
  ): Promise<AnalyticsData> {
    const params = new URLSearchParams({ range: String(range), device });
    if (bust) params.set('bust', '1');
    const r = await mfetch(`/api/manager/analytics?${params}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(apiErrorMessage(d, 'خطا در بارگذاری آمار'));
    return d as AnalyticsData;
  },
};
