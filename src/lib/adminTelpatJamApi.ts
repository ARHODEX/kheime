/**
 * Admin REST helpers for Khime Telpat (Spotify-style shared rooms).
 * Kept separate from the removed Montibin video module.
 */

export type TelpatCapacitySnapshot = {
  maxRooms: number;
  activeRooms: number;
  openSlots: number;
};

export type TelpatAdminMemberRow = {
  username: string;
  displayName: string;
  connected: boolean;
  reconnecting?: boolean;
};

export type TelpatAdminRoomSummary = {
  id: string;
  leader: string;
  leaderUserId: string;
  participantCount: number;
  connectedCount?: number;
  createdAt: number;
  lastActiveAt: number;
  idleTimeMs: number;
  status: 'active' | 'idle' | 'closing' | 'closed';
  isPublic?: boolean;
  controlPolicy?: string;
  currentTrack: string | null;
  currentArtist?: string | null;
  isPlaying?: boolean;
  queueLength?: number;
  hostConnected?: boolean;
  members?: TelpatAdminMemberRow[];
  chatActive: boolean;
  lastChatAt?: number | null;
  closingReason?: string | null;
};

async function parseJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const msg = (data as { message?: string; error?: string }).message || (data as { error?: string }).error || 'Request failed';
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchSpotifyJamRooms() {
  const response = await fetch('/api/admin/spotify-jams/rooms', { credentials: 'include', cache: 'no-store' });
  return parseJson<{ rooms: TelpatAdminRoomSummary[]; capacity: TelpatCapacitySnapshot }>(response);
}

export async function fetchSpotifyJamAudit() {
  const response = await fetch('/api/admin/spotify-jams/audit', { credentials: 'include', cache: 'no-store' });
  return parseJson<{ auditLogs: Array<Record<string, unknown>> }>(response);
}

export async function closeSpotifyJamRoom(roomId: string, reason: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/close`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function notifySpotifyJamRoom(roomId: string, message: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/notify`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function setSpotifyJamClosing(roomId: string, reason: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/set-closing`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return parseJson<{ success: boolean }>(response);
}
