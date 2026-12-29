import { resolveArtistAccount } from '../../../lib/namayehApi';
import { isPhoneLikeHandle, safeSeoHandle } from '../../../shared/seoSlug';

// ── Opaque profile ids ──────────────────────────────────────────────────────
// Phone numbers must never appear in a profile URL — neither raw nor encoded
// with reversible Base64. Prefer a server-issued opaque id (UUID / usr_...) or
// a non-phone public handle.
const OPAQUE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

/** Return an opaque server id or safe non-phone handle for profile URLs (never encodes phone numbers). */
export function encodeProfileId(username: string, opaqueId?: string | null): string {
  const oid = String(opaqueId ?? '').trim();
  if (oid && !isPhoneLikeHandle(oid) && OPAQUE_ID_RE.test(oid)) {
    return oid;
  }
  const safe = safeSeoHandle(username);
  if (safe) return safe;
  return '';
}

/** Pass through opaque ids and handles without reversible Base64 decoding of phone numbers. */
export function decodeProfileId(param: string): string {
  const p = String(param ?? '').trim();
  if (!p || isPhoneLikeHandle(p)) return '';
  if (/[/?#\\]/.test(p)) return '';
  return p;
}

/** True when a URL param is already a safe non-phone opaque id or handle. */
export function isEncodedProfileId(param: string): boolean {
  const p = String(param ?? '').trim();
  return Boolean(p && !isPhoneLikeHandle(p) && OPAQUE_ID_RE.test(p));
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
