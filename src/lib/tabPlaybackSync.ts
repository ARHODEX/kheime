export type CrossTabTrackSnapshot = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  album?: string;
  duration?: number;
  hasCover?: boolean;
  trackId?: string;
  slug?: string;
  category?: string;
  genres?: string[];
  [key: string]: unknown;
};

export type CrossTabPlaybackSnapshot = {
  tabId: string;
  leaseEpoch?: number;
  updatedAt: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  track: CrossTabTrackSnapshot;
  queue: CrossTabTrackSnapshot[];
  contextQueue: CrossTabTrackSnapshot[];
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
};

export type CrossTabTransferPayload = {
  requestId: string;
  sourceTabId: string;
  targetTabId: string;
  leaseEpoch: number;
  requestedAt: number;
  snapshot?: CrossTabPlaybackSnapshot;
};

type SyncMessage =
  | { type: 'heartbeat'; snapshot: CrossTabPlaybackSnapshot }
  | { type: 'paused'; tabId: string; leaseEpoch?: number; updatedAt: number }
  | { type: 'closed'; tabId: string }
  | { type: 'transfer-request'; payload: CrossTabTransferPayload }
  | { type: 'transfer-release'; sourceTabId: string; targetTabId: string; leaseEpoch?: number; requestId: string };

export const TAB_PLAYBACK_CHANNEL_NAME = 'khime_tab_playback_v1';
export const TAB_PLAYBACK_STORAGE_KEY = 'khime_active_tab_playback_v1';
export const TAB_PLAYBACK_TRANSFER_KEY = 'khime_tab_playback_transfer_v1';
export const TAB_PLAYBACK_STALE_MS = 5500;

let cachedTabId: string | null = null;

export function getCurrentTabId(): string {
  if (cachedTabId) return cachedTabId;
  if (typeof window === 'undefined') return 'ssr-tab';
  try {
    const existing = window.sessionStorage?.getItem('khime_tab_id_v1');
    if (existing && existing.length > 4) {
      cachedTabId = existing;
      return existing;
    }
    const next = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    window.sessionStorage?.setItem('khime_tab_id_v1', next);
    cachedTabId = next;
    return next;
  } catch {
    cachedTabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    return cachedTabId;
  }
}

function sanitizeTrack(raw: CrossTabTrackSnapshot | null | undefined): CrossTabTrackSnapshot | null {
  if (!raw || typeof raw !== 'object' || typeof raw.path !== 'string' || !raw.path.trim()) {
    return null;
  }
  return {
    path: raw.path,
    title: typeof raw.title === 'string' ? raw.title : undefined,
    name: typeof raw.name === 'string' ? raw.name : undefined,
    artist: typeof raw.artist === 'string' ? raw.artist : undefined,
    album: typeof raw.album === 'string' ? raw.album : undefined,
    duration: typeof raw.duration === 'number' && Number.isFinite(raw.duration) ? raw.duration : undefined,
    hasCover: typeof raw.hasCover === 'boolean' ? raw.hasCover : undefined,
    trackId: typeof raw.trackId === 'string' ? raw.trackId : undefined,
    slug: typeof raw.slug === 'string' ? raw.slug : undefined,
    category: typeof raw.category === 'string' ? raw.category : undefined,
    genres: Array.isArray(raw.genres) ? raw.genres.slice(0, 8).map(String) : undefined,
  };
}

export function serializePlaybackSnapshot(input: {
  tabId: string;
  leaseEpoch?: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  track: CrossTabTrackSnapshot | null;
  queue?: CrossTabTrackSnapshot[];
  contextQueue?: CrossTabTrackSnapshot[];
  shuffle?: boolean;
  repeatMode?: 'off' | 'all' | 'one';
  updatedAt?: number;
}): CrossTabPlaybackSnapshot | null {
  const safeTrack = sanitizeTrack(input.track);
  if (!safeTrack) return null;
  const safeQueue = Array.isArray(input.queue)
    ? input.queue.slice(0, 40).map(sanitizeTrack).filter((t): t is CrossTabTrackSnapshot => Boolean(t))
    : [];
  const safeContext = Array.isArray(input.contextQueue)
    ? input.contextQueue.slice(0, 60).map(sanitizeTrack).filter((t): t is CrossTabTrackSnapshot => Boolean(t))
    : [];
  const leaseEpoch =
    typeof input.leaseEpoch === 'number' && Number.isFinite(input.leaseEpoch) && input.leaseEpoch >= 0
      ? Math.floor(input.leaseEpoch)
      : 0;
  return {
    tabId: input.tabId,
    leaseEpoch,
    updatedAt: typeof input.updatedAt === 'number' ? input.updatedAt : Date.now(),
    isPlaying: Boolean(input.isPlaying),
    currentTime: Number.isFinite(input.currentTime) && input.currentTime >= 0 ? input.currentTime : 0,
    duration: Number.isFinite(input.duration) && input.duration >= 0 ? input.duration : 0,
    track: safeTrack,
    queue: safeQueue,
    contextQueue: safeContext,
    shuffle: Boolean(input.shuffle),
    repeatMode: input.repeatMode === 'all' || input.repeatMode === 'one' ? input.repeatMode : 'off',
  };
}

/**
 * Deterministic ownership comparison between two playback leases/snapshots.
 * Returns > 0 if `candidate` wins over `current`, < 0 if `current` wins, 0 if identical.
 * Ordering: highest `leaseEpoch`, then latest `updatedAt`, then lexicographically highest `tabId`.
 */
export function comparePlaybackOwnership(
  candidate: { leaseEpoch?: number; updatedAt: number; tabId: string },
  current: { leaseEpoch?: number; updatedAt: number; tabId: string } | null | undefined,
): number {
  if (!current) return 1;
  const cEpoch = typeof candidate.leaseEpoch === 'number' && Number.isFinite(candidate.leaseEpoch) ? candidate.leaseEpoch : 0;
  const curEpoch = typeof current.leaseEpoch === 'number' && Number.isFinite(current.leaseEpoch) ? current.leaseEpoch : 0;
  if (cEpoch !== curEpoch) return cEpoch - curEpoch;
  if (candidate.updatedAt !== current.updatedAt) return candidate.updatedAt - current.updatedAt;
  if (candidate.tabId === current.tabId) return 0;
  return candidate.tabId > current.tabId ? 1 : -1;
}

export function isRemotePlaybackFresh(
  snapshot: CrossTabPlaybackSnapshot | null | undefined,
  currentTabId: string,
  nowMs = Date.now(),
  staleMs = TAB_PLAYBACK_STALE_MS,
): snapshot is CrossTabPlaybackSnapshot {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (!snapshot.tabId || snapshot.tabId === currentTabId) return false;
  if (!snapshot.isPlaying) return false;
  if (!snapshot.track || typeof snapshot.track.path !== 'string' || !snapshot.track.path.trim()) return false;
  if (!Number.isFinite(snapshot.updatedAt)) return false;
  return nowMs - snapshot.updatedAt <= staleMs && snapshot.updatedAt <= nowMs + 1500;
}

function safeReadStorageSnapshot(): CrossTabPlaybackSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TAB_PLAYBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CrossTabPlaybackSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export type TabPlaybackCoordinatorCallbacks = {
  onRemotePlaybackChange: (snapshot: CrossTabPlaybackSnapshot | null) => void;
  onTransferRequestedByOtherTab: (payload: CrossTabTransferPayload) => void;
};

export class TabPlaybackCoordinator {
  public readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private callbacks: TabPlaybackCoordinatorCallbacks;
  private remoteSnapshot: CrossTabPlaybackSnapshot | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;
  private currentEpoch = 0;

  constructor(callbacks: TabPlaybackCoordinatorCallbacks, tabId?: string) {
    this.tabId = tabId || getCurrentTabId();
    this.callbacks = callbacks;
  }

  public getCurrentEpoch(): number {
    return this.currentEpoch;
  }

  private bumpEpoch(observedEpoch = 0): number {
    this.currentEpoch = Math.max(this.currentEpoch, Math.floor(observedEpoch || 0)) + 1;
    return this.currentEpoch;
  }

  private observeEpoch(remoteEpoch?: number): void {
    if (typeof remoteEpoch === 'number' && Number.isFinite(remoteEpoch) && remoteEpoch > this.currentEpoch) {
      this.currentEpoch = Math.floor(remoteEpoch);
    }
  }

  private acceptRemoteCandidate(candidate: CrossTabPlaybackSnapshot): void {
    this.observeEpoch(candidate.leaseEpoch);
    if (!this.remoteSnapshot || candidate.tabId === this.remoteSnapshot.tabId) {
      this.setRemote(candidate);
      return;
    }
    if (comparePlaybackOwnership(candidate, this.remoteSnapshot) >= 0) {
      this.setRemote(candidate);
    }
  }

  start(): void {
    if (typeof window === 'undefined') return;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(TAB_PLAYBACK_CHANNEL_NAME);
        this.channel.onmessage = (event) => {
          this.handleMessage(event.data as SyncMessage);
        };
      } catch {
        this.channel = null;
      }
    }

    window.addEventListener('storage', this.handleStorageEvent);
    window.addEventListener('beforeunload', this.handleUnload);
    window.addEventListener('pagehide', this.handleUnload);

    const existing = safeReadStorageSnapshot();
    if (existing) {
      this.observeEpoch(existing.leaseEpoch);
    }
    if (isRemotePlaybackFresh(existing, this.tabId)) {
      this.acceptRemoteCandidate(existing);
    }

    this.pruneTimer = setInterval(() => {
      if (this.remoteSnapshot && !isRemotePlaybackFresh(this.remoteSnapshot, this.tabId)) {
        this.setRemote(null);
      }
    }, 2000);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.announceClosed();
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.handleStorageEvent);
      window.removeEventListener('beforeunload', this.handleUnload);
      window.removeEventListener('pagehide', this.handleUnload);
    }
    try {
      this.channel?.close();
    } catch {
      // ignore
    }
    this.channel = null;
  }

  publishHeartbeat(input: Omit<Parameters<typeof serializePlaybackSnapshot>[0], 'tabId'>): void {
    if (this.destroyed || typeof window === 'undefined') return;
    const leaseEpoch =
      typeof input.leaseEpoch === 'number' && input.leaseEpoch > 0
        ? Math.floor(input.leaseEpoch)
        : this.currentEpoch > 0
          ? this.currentEpoch
          : this.bumpEpoch();
    this.observeEpoch(leaseEpoch);
    const snapshot = serializePlaybackSnapshot({ ...input, tabId: this.tabId, leaseEpoch });
    if (!snapshot) return;

    const existing = safeReadStorageSnapshot();
    if (
      existing &&
      existing.tabId !== this.tabId &&
      isRemotePlaybackFresh(existing, this.tabId) &&
      comparePlaybackOwnership(snapshot, existing) < 0
    ) {
      // Remote tab holds a newer epoch lease — do not overwrite its slot.
      this.acceptRemoteCandidate(existing);
      return;
    }

    try {
      window.localStorage.setItem(TAB_PLAYBACK_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors
    }
    this.post({ type: 'heartbeat', snapshot });
  }

  announcePaused(): void {
    if (this.destroyed || typeof window === 'undefined') return;
    const existing = safeReadStorageSnapshot();
    if (existing && existing.tabId === this.tabId) {
      try {
        window.localStorage.setItem(
          TAB_PLAYBACK_STORAGE_KEY,
          JSON.stringify({ ...existing, isPlaying: false, leaseEpoch: this.currentEpoch, updatedAt: Date.now() }),
        );
      } catch {
        // ignore
      }
    }
    this.post({ type: 'paused', tabId: this.tabId, leaseEpoch: this.currentEpoch, updatedAt: Date.now() });
  }

  announceClosed(): void {
    if (typeof window === 'undefined') return;
    const existing = safeReadStorageSnapshot();
    if (existing && existing.tabId === this.tabId) {
      try {
        window.localStorage.removeItem(TAB_PLAYBACK_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    this.post({ type: 'closed', tabId: this.tabId });
  }

  requestTransferFrom(targetRemote: CrossTabPlaybackSnapshot): CrossTabTransferPayload {
    const leaseEpoch = this.bumpEpoch(Math.max(this.currentEpoch, targetRemote.leaseEpoch || 0));
    const payload: CrossTabTransferPayload = {
      requestId: `xfer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      sourceTabId: targetRemote.tabId,
      targetTabId: this.tabId,
      leaseEpoch,
      requestedAt: Date.now(),
      snapshot: { ...targetRemote, leaseEpoch },
    };
    try {
      window.localStorage.setItem(TAB_PLAYBACK_TRANSFER_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
    this.post({ type: 'transfer-request', payload });
    this.setRemote(null);
    return payload;
  }

  getRemoteSnapshot(): CrossTabPlaybackSnapshot | null {
    return this.remoteSnapshot;
  }

  private setRemote(next: CrossTabPlaybackSnapshot | null): void {
    this.remoteSnapshot = next;
    this.callbacks.onRemotePlaybackChange(next);
  }

  private post(msg: SyncMessage): void {
    try {
      this.channel?.postMessage(msg);
    } catch {
      // ignore
    }
  }

  private handleUnload = (): void => {
    this.announceClosed();
  };

  private handleTransferRequest(payload: CrossTabTransferPayload): void {
    if (!payload || payload.sourceTabId !== this.tabId || payload.targetTabId === this.tabId) return;
    if (typeof payload.leaseEpoch === 'number' && payload.leaseEpoch < this.currentEpoch) {
      return;
    }
    this.observeEpoch(payload.leaseEpoch);
    this.callbacks.onTransferRequestedByOtherTab(payload);
  }

  private handleStorageEvent = (event: StorageEvent): void => {
    if (this.destroyed) return;
    if (event.key === TAB_PLAYBACK_STORAGE_KEY) {
      if (!event.newValue) {
        this.setRemote(null);
        return;
      }
      try {
        const parsed = JSON.parse(event.newValue) as CrossTabPlaybackSnapshot;
        if (parsed.tabId === this.tabId) return;
        if (isRemotePlaybackFresh(parsed, this.tabId)) {
          this.acceptRemoteCandidate(parsed);
        } else {
          const prevRemote = this.remoteSnapshot;
          if (prevRemote && prevRemote.tabId === (parsed as CrossTabPlaybackSnapshot).tabId) {
            this.setRemote(null);
          }
        }
      } catch {
        // ignore malformed storage
      }
      return;
    }

    if (event.key === TAB_PLAYBACK_TRANSFER_KEY && event.newValue) {
      try {
        const payload = JSON.parse(event.newValue) as CrossTabTransferPayload;
        this.handleTransferRequest(payload);
      } catch {
        // ignore
      }
    }
  };

  private handleMessage(msg: SyncMessage | null | undefined): void {
    if (this.destroyed || !msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'heartbeat': {
        if (isRemotePlaybackFresh(msg.snapshot, this.tabId)) {
          this.acceptRemoteCandidate(msg.snapshot);
        }
        break;
      }
      case 'paused':
      case 'closed': {
        if (msg.tabId && this.remoteSnapshot?.tabId === msg.tabId) {
          this.setRemote(null);
        }
        break;
      }
      case 'transfer-request': {
        if (msg.payload) this.handleTransferRequest(msg.payload);
        break;
      }
      case 'transfer-release': {
        if (msg.sourceTabId && this.remoteSnapshot?.tabId === msg.sourceTabId) {
          this.setRemote(null);
        }
        break;
      }
    }
  }
}
