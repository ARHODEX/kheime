import { resolveArtistAccount } from '../../../lib/namayehApi';

// ── Opaque profile ids ──────────────────────────────────────────────────────
// Usernames are frequently phone numbers, which must never appear in a profile
// URL. We show an opaque, reversible token in the address bar instead, while all
// API calls keep using the real username (so no backend endpoint changes).
const CREATOR_ID_PREFIX = 'u_';

/** Encode a username into the opaque token shown in `/creator/…` and `/user/…` URLs. */
export function encodeProfileId(username: string): string {
  const u = String(username ?? '').trim();
  if (!u) return u;
  try {
    const b64 = btoa(unescape(encodeURIComponent(u)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    return CREATOR_ID_PREFIX + b64;
  } catch {
    return u;
  }
}

/** Decode an opaque token back to the username. Legacy raw usernames pass through. */
export function decodeProfileId(param: string): string {
  const p = String(param ?? '').trim();
  if (!p.startsWith(CREATOR_ID_PREFIX)) return p; // legacy raw username (already decoded by caller)
  try {
    let b64 = p.slice(CREATOR_ID_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return decodeURIComponent(escape(atob(b64)));
  } catch {
    return p;
  }
}

/** True when a URL param is already an opaque token (not a raw username). */
export function isEncodedProfileId(param: string): boolean {
  return String(param ?? '').trim().startsWith(CREATOR_ID_PREFIX);
}

/** First path segment after a prefix, e.g. `/creator/foo` + `/creator/` → `foo`. */
export function pathnameRouteParam(pathname: string, prefix: string): string {
  if (!pathname.startsWith(prefix)) return '';
  const rest = pathname.slice(prefix.length);
  const seg = rest.split('/').filter(Boolean)[0] || '';
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

/** True when a string is safe to use as an artist browse label or URL segment. */
export function isNavigableArtistName(name: unknown): name is string {
  const a = String(name ?? '').trim();
  if (!a) return false;
  const low = a.toLowerCase();
  return low !== 'undefined' && low !== 'null' && low !== 'unknown artist' && low !== 'unknown';
}

/** Resolve stage name to verified artist username; returns null if no verified artist account. */
export async function resolveVerifiedArtistUsername(artistName: string): Promise<string | null> {
  if (!isNavigableArtistName(artistName)) return null;
  try {
    const hit = await resolveArtistAccount(artistName);
    if (!hit?.verified || !hit.username?.trim()) return null;
    return hit.username.trim();
  } catch {
    return null;
  }
}

/** @deprecated Use resolveVerifiedArtistUsername */
export async function resolveArtistUsername(artistName: string): Promise<string | null> {
  return resolveVerifiedArtistUsername(artistName);
}
