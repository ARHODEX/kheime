/** Persisted per-user playback (resume after refresh). */

export type PlaybackSessionTrack = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
};

export type UserPlaybackSession = {
  track: PlaybackSessionTrack;
  progress: number;
  isPlaying: boolean;
  updatedAt: number;
  /** Active playback device — only one may play at a time per account. */
  deviceId?: string;
  deviceLabel?: string;
};

export function sanitizePlaybackSession(raw: unknown): UserPlaybackSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const track = o.track as Record<string, unknown> | undefined;
  const path = String(track?.path || '').trim();
  if (!path) return null;
  return {
    track: {
      path,
      title: track?.title != null ? String(track.title) : undefined,
      name: track?.name != null ? String(track.name) : undefined,
      artist: track?.artist != null ? String(track.artist) : undefined,
    },
    progress: Math.max(0, Number(o.progress) || 0),
    isPlaying: Boolean(o.isPlaying),
    updatedAt: Number(o.updatedAt) || Date.now(),
    deviceId: o.deviceId != null ? String(o.deviceId).trim() || undefined : undefined,
    deviceLabel: o.deviceLabel != null ? String(o.deviceLabel).trim().slice(0, 64) || undefined : undefined,
  };
}

const LEASE_MS = 3 * 60 * 1000;

export function playbackLeaseActive(session: UserPlaybackSession | null | undefined): boolean {
  if (!session?.deviceId || !session.isPlaying) return false;
  return Date.now() - (session.updatedAt || 0) < LEASE_MS;
}
