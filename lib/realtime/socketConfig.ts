import type { ServerOptions } from 'socket.io';

function normalizeHost(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
}

/**
 * Checks whether a Socket.IO Origin header is allowed by host allowlist or same-origin rules.
 */
export function isAllowedSocketOrigin(
  origin: string | undefined,
  allowedHosts: string[] = [],
): boolean {
  // Non-browser / same-origin requests without Origin header are allowed; session auth still runs.
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const hostname = normalizeHost(parsed.hostname);
  const allowSet = new Set(allowedHosts.map(normalizeHost).filter(Boolean));
  if (allowSet.has(hostname)) return true;
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  if (process.env.NODE_ENV !== 'production') {
    // Allow AI Studio preview subdomains in development.
    if (hostname.endsWith('.run.app')) return true;
  }
  // Allow configured canonical app URL host if present.
  const appUrl = process.env.APP_URL || process.env.PUBLIC_URL || '';
  if (appUrl) {
    try {
      const appHost = normalizeHost(new URL(appUrl).hostname);
      if (appHost && appHost === hostname) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }
  return false;
}

/**
 * Socket.IO tuned for a single 2-core / 8GB node with strict CORS origin validation.
 */
export function buildSocketServerOptions(allowedHosts: string[] = []): Partial<ServerOptions> {
  const pingInterval = Number(process.env.SOCKET_PING_INTERVAL_MS || 25_000);
  const pingTimeout = Number(process.env.SOCKET_PING_TIMEOUT_MS || 20_000);

  return {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    allowUpgrades: true,
    pingInterval,
    pingTimeout,
    connectTimeout: 20_000,
    maxHttpBufferSize: 512 * 1024,
    perMessageDeflate: false,
    cors: {
      credentials: true,
      origin: (origin, callback) => {
        if (isAllowedSocketOrigin(origin, allowedHosts)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by Socket.IO CORS policy'));
      },
    },
  };
}

/** Min ms between identical socket events from one connection. */
export function createSocketRateLimiter(defaultMs = 800) {
  const last = new Map<string, number>();
  return (socketId: string, eventKey: string, minMs = defaultMs): boolean => {
    const k = `${socketId}:${eventKey}`;
    const now = Date.now();
    const prev = last.get(k) || 0;
    if (now - prev < minMs) return false;
    last.set(k, now);
    if (last.size > 50_000) {
      const cutoff = now - 120_000;
      for (const [key, t] of last) {
        if (t < cutoff) last.delete(key);
      }
    }
    return true;
  };
}
