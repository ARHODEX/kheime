import type { Request, Response } from 'express';

export type ImageCacheKind =
  | 'mutable'
  | 'derived_thumbnail'
  | 'static_image';

function hasVersionQueryParam(req: Request): boolean {
  const q = req.query;
  if (!q || typeof q !== 'object') return false;
  const keys = ['v', 't', 'bust', 'cb', 'ver', 'hash'];
  for (const key of keys) {
    const val = (q as Record<string, unknown>)[key];
    if (typeof val === 'string' && val.trim().length > 0) return true;
    if (typeof val === 'number' && Number.isFinite(val)) return true;
  }
  return false;
}

/**
 * Sets CDN-friendly (Parspack proxy cache) HTTP caching headers for image, cover,
 * banner, avatar, and promo slider responses ONLY. Do NOT use for audio/video streams.
 *
 * - Versioned URLs (`?v=...`, `?t=...`, `?bust=...`) are cached aggressively as immutable.
 * - Mutable images without a version token cache for 1h in browser and 24h at CDN edge,
 *   with 7d stale-while-revalidate while keeping ETag/Last-Modified 304 validation active.
 * - Derived thumbnails cache for 24h in browser and 7d at CDN edge with 30d SWR.
 */
export function applyImageCdnCacheHeaders(
  req: Request,
  res: Response,
  kind: ImageCacheKind = 'mutable',
): void {
  // Never leak session/cookie variance onto public CDN-cached image responses
  res.removeHeader('Set-Cookie');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');

  if (hasVersionQueryParam(req)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    return;
  }

  if (kind === 'derived_thumbnail') {
    res.setHeader(
      'Cache-Control',
      'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000',
    );
    return;
  }

  if (kind === 'static_image') {
    res.setHeader(
      'Cache-Control',
      'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000',
    );
    return;
  }

  // Mutable images (covers, sidecar covers, artist photos/banners, promo slides)
  res.setHeader(
    'Cache-Control',
    'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
  );
}

/** Checks whether a file path is a raster/vector image safe for CDN edge caching (never audio/video). */
export function isCdnCacheableImagePath(filePath: string): boolean {
  return /\.(?:png|webp|jpe?g|gif|svg|avif|ico)$/i.test(filePath);
}
