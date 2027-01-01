/**
 * Persistent multi-layer client-side behavioral & guest tracker for Web, PWA, and Eitaa WebView.
 * Mirrors guest identity across localStorage, IndexedDB, and an HttpOnly server anchor cookie
 * (with privacy-safe device/screen/timezone signals) so clearing browser cache does not orphan
 * a returning guest's profile.
 */

const GUEST_STORAGE_KEY = 'khime_guest_id';
const IDB_NAME = 'khime_identity_db';
const IDB_STORE = 'kv';
const IDB_KEY = 'guest_id';
const GUEST_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;

export type ClientBehaviorEvent = {
  eventType: 'play' | 'progress' | 'complete' | 'playlist' | 'search' | 'like' | 'follow' | 'visit';
  trackPath?: string;
  title?: string;
  artist?: string;
  genres?: string[];
  playlistId?: string;
  playlistName?: string;
  query?: string;
  listenSec?: number;
};

type ClientTelemetryPayload = {
  screen?: {
    width: number;
    height: number;
    viewportWidth?: number;
    viewportHeight?: number;
    pixelRatio: number;
    colorDepth?: number;
  };
  timezone?: string;
  language?: string;
  languages?: string[];
  network?: {
    effectiveType?: string;
    downlinkMbps?: number;
    rttMs?: number;
    saveData?: boolean;
  };
  referrer?: string;
  entryPath?: string;
  pwaInstalled?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  touchPoints?: number;
  colorScheme?: 'dark' | 'light' | 'no-preference';
  platformHint?: string;
  deviceModelHint?: string;
  osVersionHint?: string;
};

let memoryGuestId = '';
let idbMirrorChecked = false;
let serverSyncPromise: Promise<string> | null = null;
let cachedHighEntropyHints: { model?: string; platform?: string; platformVersion?: string } | null = null;

function generateGuestId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `g_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function readLocalGuestId(): string {
  try {
    const val = localStorage.getItem(GUEST_STORAGE_KEY) || '';
    return GUEST_ID_RE.test(val) ? val : '';
  } catch {
    return '';
  }
}

function writeLocalGuestId(id: string): void {
  if (!GUEST_ID_RE.test(id)) return;
  memoryGuestId = id;
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

function openIdentityDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbGuestId(): Promise<string> {
  const db = await openIdentityDb();
  if (!db) return '';
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : '';
        resolve(GUEST_ID_RE.test(val) ? val : '');
      };
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

async function writeIdbGuestId(id: string): Promise<void> {
  if (!GUEST_ID_RE.test(id)) return;
  const db = await openIdentityDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(id, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function getStorageLayersSnapshot(): string[] {
  const layers: string[] = [];
  if (readLocalGuestId()) layers.push('localStorage');
  if (idbMirrorChecked) layers.push('indexedDB');
  layers.push('cookie');
  return layers;
}

function collectHighEntropyHintsOnce(): void {
  if (cachedHighEntropyHints !== null) return;
  cachedHighEntropyHints = {};
  try {
    const nav = navigator as Navigator & {
      userAgentData?: {
        platform?: string;
        getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string; platform?: string; platformVersion?: string }>;
      };
    };
    if (nav.userAgentData?.platform) {
      cachedHighEntropyHints.platform = nav.userAgentData.platform;
    }
    if (typeof nav.userAgentData?.getHighEntropyValues === 'function') {
      void nav.userAgentData
        .getHighEntropyValues(['model', 'platform', 'platformVersion'])
        .then((vals) => {
          cachedHighEntropyHints = {
            model: vals?.model || undefined,
            platform: vals?.platform || cachedHighEntropyHints?.platform,
            platformVersion: vals?.platformVersion || undefined,
          };
        })
        .catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
}

export function collectClientTelemetry(): ClientTelemetryPayload {
  if (typeof window === 'undefined') return {};
  collectHighEntropyHintsOnce();
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean };
    standalone?: boolean;
  };
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    /* ignore */
  }
  let pwaInstalled = false;
  try {
    pwaInstalled = Boolean(window.matchMedia('(display-mode: standalone)').matches || nav.standalone);
  } catch {
    /* ignore */
  }
  let colorScheme: 'dark' | 'light' | 'no-preference' | undefined;
  try {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) colorScheme = 'dark';
    else if (window.matchMedia('(prefers-color-scheme: light)').matches) colorScheme = 'light';
    else colorScheme = 'no-preference';
  } catch {
    /* ignore */
  }

  return {
    screen: {
      width: window.screen?.width || 0,
      height: window.screen?.height || 0,
      viewportWidth: window.innerWidth || undefined,
      viewportHeight: window.innerHeight || undefined,
      pixelRatio: window.devicePixelRatio || 1,
      colorDepth: window.screen?.colorDepth || undefined,
    },
    timezone,
    language: nav.language || undefined,
    languages: Array.isArray(nav.languages) ? nav.languages.slice(0, 5) : undefined,
    network: nav.connection
      ? {
          effectiveType: nav.connection.effectiveType || undefined,
          downlinkMbps: typeof nav.connection.downlink === 'number' ? nav.connection.downlink : undefined,
          rttMs: typeof nav.connection.rtt === 'number' ? nav.connection.rtt : undefined,
          saveData: typeof nav.connection.saveData === 'boolean' ? nav.connection.saveData : undefined,
        }
      : undefined,
    referrer: document.referrer || undefined,
    entryPath: window.location.pathname || undefined,
    pwaInstalled,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    touchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : undefined,
    colorScheme,
    platformHint: cachedHighEntropyHints?.platform,
    deviceModelHint: cachedHighEntropyHints?.model,
    osVersionHint: cachedHighEntropyHints?.platformVersion,
  };
}

export function getOrCreateGuestId(): string {
  if (typeof window === 'undefined') return '';
  if (memoryGuestId && GUEST_ID_RE.test(memoryGuestId)) return memoryGuestId;
  const fromLocal = readLocalGuestId();
  if (fromLocal) {
    memoryGuestId = fromLocal;
    void writeIdbGuestId(fromLocal);
    return fromLocal;
  }
  const next = generateGuestId();
  writeLocalGuestId(next);
  void writeIdbGuestId(next);
  return next;
}

/**
 * Reconciles guestId across localStorage, IndexedDB, and the server HttpOnly anchor cookie.
 * Runs once per page load so cleared localStorage restores the original guest profile.
 */
export function syncGuestIdentity(): Promise<string> {
  if (typeof window === 'undefined') return Promise.resolve('');
  if (serverSyncPromise) return serverSyncPromise;
  serverSyncPromise = (async () => {
    collectHighEntropyHintsOnce();
    const localId = readLocalGuestId();
    const idbId = await readIdbGuestId();
    idbMirrorChecked = true;
    const candidate = localId || idbId || memoryGuestId || generateGuestId();
    writeLocalGuestId(candidate);
    await writeIdbGuestId(candidate);

    try {
      const tel = collectClientTelemetry();
      const params = new URLSearchParams({
        guestId: candidate,
        platform: detectClientPlatform(),
        ...(tel.timezone ? { tz: tel.timezone } : {}),
        ...(tel.language ? { lang: tel.language } : {}),
        ...(tel.screen?.width ? { sw: String(tel.screen.width) } : {}),
        ...(tel.screen?.height ? { sh: String(tel.screen.height) } : {}),
        ...(tel.screen?.pixelRatio ? { dpr: String(tel.screen.pixelRatio) } : {}),
      });
      const res = await fetch(`/api/behavior/identity?${params.toString()}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'X-Khime-Client': detectClientPlatform(),
          'X-Khime-Guest-Id': candidate,
        },
      });
      if (res.ok) {
        const data = (await res.json()) as { guestId?: string };
        if (data?.guestId && GUEST_ID_RE.test(data.guestId)) {
          writeLocalGuestId(data.guestId);
          await writeIdbGuestId(data.guestId);
          return data.guestId;
        }
      }
    } catch {
      /* offline or transient */
    }
    return candidate;
  })();
  return serverSyncPromise;
}

if (typeof window !== 'undefined') {
  void syncGuestIdentity();
}

export function detectClientPlatform(): 'web' | 'pwa' | 'eitaa' {
  if (typeof window === 'undefined') return 'web';
  if (
    window.location.pathname === '/eitaa' ||
    window.location.pathname.startsWith('/eitaa/') ||
    Boolean(document.querySelector('meta[name="khime-eitaa-mode"][content="1"]'))
  ) {
    return 'eitaa';
  }
  try {
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as { standalone?: boolean }).standalone) {
      return 'pwa';
    }
  } catch {
    /* ignore */
  }
  return 'web';
}

export function withGuestHeader(init?: RequestInit): RequestInit {
  const guestId = getOrCreateGuestId();
  const headers = new Headers(init?.headers || undefined);
  if (guestId && !headers.has('X-Khime-Guest-Id')) {
    headers.set('X-Khime-Guest-Id', guestId);
  }
  if (!headers.has('X-Khime-Client')) {
    headers.set('X-Khime-Client', detectClientPlatform());
  }
  return {
    ...init,
    headers,
  };
}

export function trackBehaviorEvent(event: ClientBehaviorEvent): void {
  if (typeof window === 'undefined') return;
  const guestId = getOrCreateGuestId();
  const payload = JSON.stringify({
    ...event,
    guestId: guestId || undefined,
    platform: detectClientPlatform(),
    telemetry: collectClientTelemetry(),
    storageLayers: getStorageLayersSnapshot(),
  });
  try {
    void fetch('/api/behavior/event', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'X-Khime-Client': detectClientPlatform(),
        ...(guestId ? { 'X-Khime-Guest-Id': guestId } : {}),
      },
      body: payload,
    })
      .then(async (res) => {
        if (res.ok) {
          const data = (await res.json()) as { guestId?: string };
          if (data?.guestId && GUEST_ID_RE.test(data.guestId) && data.guestId !== memoryGuestId) {
            writeLocalGuestId(data.guestId);
            void writeIdbGuestId(data.guestId);
          }
        }
      })
      .catch(() => undefined);
  } catch {
    /* non-blocking */
  }
}
