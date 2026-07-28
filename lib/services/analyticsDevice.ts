import type { Request } from 'express';

export type ClientDevice = 'web' | 'ios' | 'android' | 'unknown';

export const CLIENT_DEVICES: ClientDevice[] = ['web', 'ios', 'android', 'unknown'];

export type DeviceCounters = Record<ClientDevice, number>;

export function emptyDeviceCounters(): DeviceCounters {
  return { web: 0, ios: 0, android: 0, unknown: 0 };
}

export function parseClientDevice(raw: unknown): ClientDevice {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'web' || s === 'browser') return 'web';
  if (s === 'ios' || s === 'iphone' || s === 'ipad') return 'ios';
  if (s === 'android') return 'android';
  return 'unknown';
}

/** Prefer explicit X-Khime-Client / body.device; fall back to User-Agent. */
export function detectClientDevice(req: Request, bodyDevice?: unknown): ClientDevice {
  const header =
    req.headers['x-khime-client'] ||
    req.headers['x-client-platform'] ||
    req.headers['x-platform'];
  const fromHeader = parseClientDevice(Array.isArray(header) ? header[0] : header);
  if (fromHeader !== 'unknown') return fromHeader;

  const fromBody = parseClientDevice(bodyDevice);
  if (fromBody !== 'unknown') return fromBody;

  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  if (!ua) return 'unknown';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ios')) return 'ios';
  if (ua.includes('android')) return 'android';
  // Flutter / Dart often still send a browser-like UA; treat as unknown unless header set
  if (ua.includes('mozilla') || ua.includes('chrome') || ua.includes('safari') || ua.includes('firefox')) {
    return 'web';
  }
  return 'unknown';
}

export function bumpDeviceCounter(map: DeviceCounters | undefined, device: ClientDevice, amount = 1): DeviceCounters {
  const next = { ...(map || emptyDeviceCounters()) };
  const d = CLIENT_DEVICES.includes(device) ? device : 'unknown';
  next[d] = Number(next[d] || 0) + Math.max(0, Math.floor(amount));
  return next;
}

export function sumDeviceCounters(a: DeviceCounters, b: DeviceCounters): DeviceCounters {
  return {
    web: (a.web || 0) + (b.web || 0),
    ios: (a.ios || 0) + (b.ios || 0),
    android: (a.android || 0) + (b.android || 0),
    unknown: (a.unknown || 0) + (b.unknown || 0),
  };
}

export function pickDeviceCount(map: DeviceCounters | undefined, device: ClientDevice | 'all'): number {
  if (!map) return 0;
  if (device === 'all') return (map.web || 0) + (map.ios || 0) + (map.android || 0) + (map.unknown || 0);
  return Number(map[device] || 0);
}
