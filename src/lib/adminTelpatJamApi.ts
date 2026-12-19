/**
 * Admin & public REST helpers for Khime Telpat (Spotify-style shared listening rooms).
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
  closingAt?: number | null;
};

export type TelpatPublicRoomSummary = {
  id: string;
  hostName: string;
  membersCount: number;
  memberPreview?: string[];
  currentTrack: string | null;
  currentArtist?: string | null;
  isPlaying?: boolean;
  status?: string;
  isPublic: boolean;
  closingReason?: string | null;
};

export type TelpatStoreHealth = {
  configuredMode: 'redis' | 'memory';
  activeMode: 'redis' | 'memory';
  redisConnected: boolean;
  degraded: boolean;
  strictRedis: boolean;
  fallbackWrites: number;
  prefix: string;
  lastError: string | null;
  lastDisconnectAt: number | null;
  lastReconnectAt: number | null;
};

export type TelpatSettingsSnapshot = {
  maxRooms: number;
  activeRooms: number;
  openSlots: number;
  publicTelpatDiscoveryEnabled: boolean;
  storageMode: 'redis' | 'memory';
  storeHealth?: TelpatStoreHealth;
};

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Khime-Client': 'web',
  'X-Requested-With': 'XMLHttpRequest',
};

async function parseJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const msg =
      (data as { message?: string; error?: string }).message ||
      (data as { error?: string }).error ||
      'درخواست ناموفق بود.';
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchPublicTelpats() {
  const response = await fetch('/api/telpat/public', {
    credentials: 'include',
    cache: 'no-store',
  });
  return parseJson<{
    ok: boolean;
    discoveryEnabled: boolean;
    rooms: TelpatPublicRoomSummary[];
    capacity: TelpatCapacitySnapshot;
  }>(response);
}

export async function fetchTelpatRoomPreview(jamId: string) {
  const response = await fetch(`/api/telpat/rooms/${encodeURIComponent(jamId.trim().toUpperCase())}`, {
    credentials: 'include',
    cache: 'no-store',
  });
  return parseJson<{ ok: boolean; room: TelpatPublicRoomSummary }>(response);
}

export async function fetchSpotifyJamRooms() {
  const response = await fetch('/api/admin/spotify-jams/rooms', {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
  });
  return parseJson<{
    rooms: TelpatAdminRoomSummary[];
    capacity: TelpatCapacitySnapshot;
    discoveryEnabled?: boolean;
    storageMode?: 'redis' | 'memory';
    storeHealth?: TelpatStoreHealth;
  }>(response);
}

export async function fetchSpotifyJamAudit(limit = 100) {
  const response = await fetch(`/api/admin/spotify-jams/audit?limit=${encodeURIComponent(String(limit))}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
  });
  return parseJson<{ auditLogs: Array<Record<string, unknown>>; storageMode?: 'redis' | 'memory' }>(response);
}

export async function fetchTelpatSettings() {
  const response = await fetch('/api/admin/telpat/settings', {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
  });
  return parseJson<TelpatSettingsSnapshot>(response);
}

export async function updateTelpatCapacity(maxRooms: number) {
  const response = await fetch('/api/admin/telpat-capacity', {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ maxRooms }),
  });
  return parseJson<{ success: boolean; capacity: TelpatCapacitySnapshot }>(response);
}

export async function updateTelpatDiscovery(enabled: boolean) {
  const response = await fetch('/api/admin/telpat-discovery', {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ enabled }),
  });
  return parseJson<{ success: boolean; publicTelpatDiscoveryEnabled: boolean }>(response);
}

export async function closeSpotifyJamRoom(roomId: string, reason: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/close`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ reason }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function notifySpotifyJamRoom(roomId: string, message: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/notify`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ message }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function setSpotifyJamClosing(
  roomId: string,
  payload: string | { reason?: string; closingInSeconds?: number },
) {
  const body = typeof payload === 'string' ? { reason: payload } : payload;
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/set-closing`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return parseJson<{ success: boolean; closingAt?: number | null }>(response);
}
