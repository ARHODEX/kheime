import type { ServerOptions } from 'socket.io';

/**
 * Socket.IO tuned for a single 2-core / 8GB node with tens of thousands of connections.
 * - WebSocket first (no forced long-polling)
 * - Longer ping interval → fewer CPU wakeups
 * - Compression off → saves CPU on small payloads
 */
export function buildSocketServerOptions(): Partial<ServerOptions> {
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
      origin: true,
      credentials: true,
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
