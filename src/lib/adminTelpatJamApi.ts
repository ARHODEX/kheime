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
  salawatCount?: number;
  ceremonyTitle?: string | null;
  ceremonyOccasion?: string | null;
};

export type TelpatScheduledCeremonyDto = {
  id: string;
  title: string;
  hostDisplayName: string;
  hostUsername?: string;
  scheduledAt: number;
  occasion: string;
  description?: string;
  activeRoomId?: string | null;
  status: 'scheduled' | 'live' | 'ended';
  createdAt: number;
  createdBy?: string;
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
    ceremonies?: TelpatScheduledCeremonyDto[];
    capacity: TelpatCapacitySnapshot;
    activeRoomId?: string | null;
    activeRoomIsHost?: boolean;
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

export type TelpatAccessMode = 'everyone' | 'allowlist' | 'disabled';
export type TelpatShutdownPolicy = 'graceful' | 'immediate' | 'readonly';

export type TelpatAccessAuditEntry = {
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string;
  reason?: string;
};

export type TelpatPolicyConfig = {
  enabled: boolean;
  allowCreate: boolean;
  allowJoin: boolean;
  maintenanceMode: boolean;
  unavailableMessage: string;
  shutdownPolicy: TelpatShutdownPolicy;
  accessMode: TelpatAccessMode;
  allowlist: string[];
  denylist: string[];
  userExpiry: Record<string, number>;
  maxRoomParticipants: number;
  maxQueueSize: number;
  roomTtlMinutes: number;
  inactivityTimeoutMinutes: number;
  reconnectGraceSeconds: number;
  defaultIsPublic: boolean;
  chatEnabled: boolean;
  chatMaxLength: number;
  joinFailMaxPerMinute: number;
  accessAudit: TelpatAccessAuditEntry[];
};

export type TelpatRealMetrics = {
  totalActive: number;
  activeUsers: number;
  roomsCreatedToday: number;
  byStatus: Record<string, number>;
  maxRooms: number;
  openSlots: number;
  policy: TelpatPolicyConfig;
  storageMode: 'redis' | 'memory';
  storeHealth?: TelpatStoreHealth;
};

export type TelpatRoomDetail = TelpatAdminRoomSummary & {
  effectiveStatus?: string;
  locked?: boolean;
  queue: Array<Record<string, any>>;
  history: Array<Record<string, any>>;
  controllerUsernames: string[];
  playbackState: {
    track: Record<string, any> | null;
    progress: number;
    isPlaying: boolean;
    updatedAt: number | null;
    updatedBy: string | null;
  };
  chatCount: number;
  audit: Array<Record<string, any>>;
};

export type TelpatUserSearchRow = {
  username: string;
  displayName: string;
  isArtist: boolean;
  inAllowlist: boolean;
  inDenylist: boolean;
  expiry: number | null;
  eligible: boolean;
  code: string;
  reason: string;
};

export async function fetchTelpatMetrics() {
  const response = await fetch('/api/admin/telpat/metrics', {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<TelpatRealMetrics>(response);
}

export async function fetchTelpatRoomDetail(roomId: string) {
  const response = await fetch(`/api/admin/telpat/rooms/${encodeURIComponent(roomId)}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<{ room: TelpatRoomDetail }>(response);
}

export async function setTelpatRoomLocked(roomId: string, locked: boolean) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/lock`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ locked }),
  });
  return parseJson<{ success: boolean; locked: boolean }>(response);
}

export async function kickTelpatMember(roomId: string, username: string, reason?: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/kick`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ username, reason }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function transferTelpatHost(roomId: string, nextHostUsername: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/transfer-host`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify({ nextHostUsername }),
  });
  return parseJson<{ success: boolean }>(response);
}

export async function clearTelpatQueue(roomId: string) {
  const response = await fetch(`/api/admin/spotify-jams/rooms/${encodeURIComponent(roomId)}/clear-queue`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
  });
  return parseJson<{ success: boolean; clearedCount: number }>(response);
}

export async function fetchTelpatPolicy() {
  const response = await fetch('/api/admin/telpat/policy', {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<{
    policy: TelpatPolicyConfig;
    publicTelpatDiscoveryEnabled: boolean;
    telpatMaxOpenRooms: number;
  }>(response);
}

export async function updateTelpatPolicy(patch: Partial<TelpatPolicyConfig>) {
  const response = await fetch('/api/admin/telpat/policy', {
    method: 'PUT',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
  return parseJson<{ success: boolean; policy: TelpatPolicyConfig; affectedRooms: number }>(response);
}

export async function fetchTelpatAccessState() {
  const response = await fetch('/api/admin/telpat/access', {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<{
    accessMode: TelpatAccessMode;
    allowlist: string[];
    denylist: string[];
    userExpiry: Record<string, number>;
    accessAudit: TelpatAccessAuditEntry[];
  }>(response);
}

export async function updateTelpatUserAccess(payload: {
  username: string;
  action: 'allow' | 'deny' | 'remove_allow' | 'remove_deny' | 'clear_expiry';
  reason?: string;
  expiresAt?: number;
}) {
  const response = await fetch('/api/admin/telpat/access/user', {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  return parseJson<{
    success: boolean;
    accessMode: TelpatAccessMode;
    allowlist: string[];
    denylist: string[];
    userExpiry: Record<string, number>;
    accessAudit: TelpatAccessAuditEntry[];
  }>(response);
}

export async function searchTelpatUsers(q: string) {
  const response = await fetch(`/api/admin/telpat/users/search?q=${encodeURIComponent(q)}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<{ users: TelpatUserSearchRow[] }>(response);
}

export async function fetchTelpatCeremonies() {
  const response = await fetch('/api/admin/telpat/ceremonies', {
    credentials: 'include',
    cache: 'no-store',
    headers: JSON_HEADERS,
  });
  return parseJson<{ ceremonies: TelpatScheduledCeremonyDto[] }>(response);
}

export async function createTelpatCeremony(payload: {
  title: string;
  hostDisplayName: string;
  hostUsername?: string;
  scheduledAt: number;
  occasion: string;
  description?: string;
}) {
  const response = await fetch('/api/admin/telpat/ceremonies', {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  return parseJson<{ success: boolean; ceremony: TelpatScheduledCeremonyDto }>(response);
}

export async function launchTelpatCeremony(id: string) {
  const response = await fetch(`/api/admin/telpat/ceremonies/${encodeURIComponent(id)}/launch`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
  });
  return parseJson<{ success: boolean; ceremony: TelpatScheduledCeremonyDto; roomId: string }>(response);
}

export async function deleteTelpatCeremony(id: string) {
  const response = await fetch(`/api/admin/telpat/ceremonies/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: JSON_HEADERS,
  });
  return parseJson<{ success: boolean }>(response);
}


