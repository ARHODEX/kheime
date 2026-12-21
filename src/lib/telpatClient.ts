import { io, type Socket } from 'socket.io-client';

export type TelpatConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type TelpatAckResponse<T = Record<string, unknown>> = T & {
  ok?: boolean;
  error?: string;
  message?: string;
  code?: string;
  activeRoomId?: string;
};

/**
 * Creates a same-origin Socket.IO client configured for Khime Telpat.
 * Starts with HTTP long-polling and upgrades to WebSocket so strict reverse proxies succeed cleanly.
 */
export function createTelpatSocket(): Socket {
  return io({
    path: '/socket.io',
    withCredentials: true,
    transports: ['polling', 'websocket'],
    tryAllTransports: true,
    upgrade: true,
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1_200,
    reconnectionDelayMax: 10_000,
    timeout: 20_000,
  });
}

/**
 * Emits a Socket.IO event with an acknowledgment timeout so UI actions never hang silently.
 */
export function emitTelpatAck<T = Record<string, unknown>>(
  socket: Socket | null,
  event: string,
  payload: unknown = {},
  timeoutMs = 8_000,
): Promise<TelpatAckResponse<T>> {
  return new Promise((resolve, reject) => {
    if (!socket || !socket.connected) {
      reject(new Error('اتصال زنده به سرور برقرار نیست.'));
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('پاسخ سرور در زمان مقرر دریافت نشد.'));
    }, timeoutMs);

    try {
      socket.emit(event, payload, (response: TelpatAckResponse<T>) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(response || ({ ok: false, error: 'پاسخ نامعتبر از سرور' } as TelpatAckResponse<T>));
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('ارسال فرمان با خطا مواجه شد.'));
      }
    }
  });
}
