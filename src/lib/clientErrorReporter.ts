/**
 * Privacy-safe client runtime telemetry for fatal JS errors, chunk preload failures,
 * unhandled rejections, error boundaries, and audio errors.
 * Strips all query params/tokens/PII and enforces strict client-side rate limits.
 */

import { isChunkLoadError } from './chunkRecovery';

export type ClientErrorKind =
  | 'js_error'
  | 'unhandled_rejection'
  | 'chunk_error'
  | 'audio_error'
  | 'boundary_error';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 5;
const DEDUPE_MS = 60_000;

const sentTimestamps: number[] = [];
const dedupeMap = new Map<string, number>();
let installed = false;

function currentSafePath(): string {
  if (typeof window === 'undefined') return '/';
  try {
    return (window.location.pathname || '/').slice(0, 120);
  } catch {
    return '/';
  }
}

function sanitizeCode(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, 32);
  return s || 'unknown';
}

export function reportClientError(opts: {
  kind: ClientErrorKind;
  path?: string;
  code?: string;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    while (sentTimestamps.length > 0 && now - sentTimestamps[0] > WINDOW_MS) {
      sentTimestamps.shift();
    }
    if (sentTimestamps.length >= MAX_PER_WINDOW) return;

    const path = (opts.path || currentSafePath()).split('?')[0].split('#')[0].slice(0, 120) || '/';
    const code = sanitizeCode(opts.code);
    const key = `${opts.kind}:${path}:${code}`;
    const last = dedupeMap.get(key);
    if (last && now - last < DEDUPE_MS) return;

    if (dedupeMap.size > 50) dedupeMap.clear();
    dedupeMap.set(key, now);
    sentTimestamps.push(now);

    const payload = JSON.stringify({ kind: opts.kind, path, code });
    const endpoint = '/api/analytics/client-error';

    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(endpoint, blob)) return;
    }

    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
      credentials: 'same-origin',
    }).catch(() => undefined);
  } catch {
    /* telemetry must never throw */
  }
}

export function installClientErrorTelemetry(): void {
  if (typeof window === 'undefined' || installed) return;
  installed = true;

  window.addEventListener(
    'vite:preloadError',
    (ev) => {
      const reason = (ev as unknown as { payload?: unknown })?.payload;
      const code = reason instanceof Error ? reason.name : 'VitePreloadError';
      reportClientError({ kind: 'chunk_error', code });
    },
    true,
  );

  window.addEventListener(
    'error',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target && target !== (window as unknown as HTMLElement) && target.tagName === 'AUDIO') {
        if (target.isConnected) {
          reportClientError({ kind: 'audio_error', code: 'AudioElementError' });
        }
        return;
      }
      const err = (ev as ErrorEvent).error;
      const msg = (ev as ErrorEvent).message || (err instanceof Error ? err.message : '');
      if (isChunkLoadError(err || msg)) {
        reportClientError({ kind: 'chunk_error', code: err instanceof Error ? err.name : 'ChunkLoadError' });
        return;
      }
      if (!msg && !err) return;
      reportClientError({
        kind: 'js_error',
        code: err instanceof Error ? err.name : 'Error',
      });
    },
    true,
  );

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = (ev as PromiseRejectionEvent).reason;
    if (isChunkLoadError(reason)) {
      reportClientError({
        kind: 'chunk_error',
        code: reason instanceof Error ? reason.name : 'ChunkLoadError',
      });
      return;
    }
    const code = reason instanceof Error ? reason.name : typeof reason === 'string' ? reason.slice(0, 24) : 'UnhandledRejection';
    reportClientError({ kind: 'unhandled_rejection', code });
  });
}
