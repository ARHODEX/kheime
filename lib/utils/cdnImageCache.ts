import type { Request, Response } from 'express';

export type ImageCacheKind =
  | 'mutable'
  | 'derived_thumbnail'
  | 'static_image';

export interface MediaCachePolicy {
  version: 1;
  updatedAt: number;
  splitEnabled: boolean;
  imageBrowserMaxAgeSec: number;
  imageEdgeMaxAgeSec: number;
  thumbnailEdgeMaxAgeSec: number;
  swrSec: number;
  streamCacheMode: 'bypass_cdn' | 'private_no_store';
  streamRangeEnabled: boolean;
  sendCdnHeaders: boolean;
}

export const MEDIA_CACHE_POLICY_DOC_ID = 'media_cache_policy';

export const DEFAULT_MEDIA_CACHE_POLICY: MediaCachePolicy = {
  version: 1,
  updatedAt: 0,
  splitEnabled: true,
  imageBrowserMaxAgeSec: 3600,
  imageEdgeMaxAgeSec: 86400,
  thumbnailEdgeMaxAgeSec: 604800,
  swrSec: 604800,
  streamCacheMode: 'private_no_store',
  streamRangeEnabled: true,
  sendCdnHeaders: true,
};

let runtimePolicy: MediaCachePolicy = { ...DEFAULT_MEDIA_CACHE_POLICY };

export function normalizeMediaCachePolicy(raw: unknown): MediaCachePolicy {
  const src = raw && typeof raw === 'object' ? (raw as Partial<MediaCachePolicy>) : {};
  const clamp = (v: unknown, fallback: number, min: number, max: number) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  return {
    version: 1,
    updatedAt: Number(src.updatedAt || Date.now()),
    splitEnabled: src.splitEnabled !== false,
    imageBrowserMaxAgeSec: clamp(src.imageBrowserMaxAgeSec, DEFAULT_MEDIA_CACHE_POLICY.imageBrowserMaxAgeSec, 60, 2592000),
    imageEdgeMaxAgeSec: clamp(src.imageEdgeMaxAgeSec, DEFAULT_MEDIA_CACHE_POLICY.imageEdgeMaxAgeSec, 300, 31536000),
    thumbnailEdgeMaxAgeSec: clamp(src.thumbnailEdgeMaxAgeSec, DEFAULT_MEDIA_CACHE_POLICY.thumbnailEdgeMaxAgeSec, 600, 31536000),
    swrSec: clamp(src.swrSec, DEFAULT_MEDIA_CACHE_POLICY.swrSec, 60, 2592000),
    streamCacheMode: src.streamCacheMode === 'bypass_cdn' ? 'bypass_cdn' : 'private_no_store',
    streamRangeEnabled: src.streamRangeEnabled !== false,
    sendCdnHeaders: src.sendCdnHeaders !== false,
  };
}

export function getRuntimeMediaCachePolicy(): MediaCachePolicy {
  return runtimePolicy;
}

export function applyRuntimeMediaCachePolicy(policy: Partial<MediaCachePolicy> | null | undefined): MediaCachePolicy {
  runtimePolicy = normalizeMediaCachePolicy(policy);
  return runtimePolicy;
}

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
 */
export function applyImageCdnCacheHeaders(
  req: Request,
  res: Response,
  kind: ImageCacheKind = 'mutable',
): void {
  const p = runtimePolicy;
  // Never leak session/cookie variance onto public CDN-cached image responses
  res.removeHeader('Set-Cookie');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');

  if (p.sendCdnHeaders) {
    res.setHeader('X-Khime-Cache-Tier', 'image-edge');
  }

  if (hasVersionQueryParam(req)) {
    const val = 'public, max-age=31536000, s-maxage=31536000, immutable';
    res.setHeader('Cache-Control', val);
    if (p.sendCdnHeaders && p.splitEnabled) {
      res.setHeader('CDN-Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Surrogate-Control', 'max-age=31536000');
    }
    return;
  }

  if (kind === 'derived_thumbnail' || kind === 'static_image') {
    const edgeMax = p.splitEnabled ? p.thumbnailEdgeMaxAgeSec : p.imageEdgeMaxAgeSec;
    const swr = Math.max(p.swrSec, 2592000);
    res.setHeader(
      'Cache-Control',
      `public, max-age=${Math.min(edgeMax, 86400)}, s-maxage=${edgeMax}, stale-while-revalidate=${swr}`,
    );
    if (p.sendCdnHeaders && p.splitEnabled) {
      res.setHeader('CDN-Cache-Control', `public, max-age=${edgeMax}, stale-while-revalidate=${swr}`);
      res.setHeader('Surrogate-Control', `max-age=${edgeMax}`);
    }
    return;
  }

  // Mutable images (covers, sidecar covers, artist photos/banners, promo slides)
  res.setHeader(
    'Cache-Control',
    `public, max-age=${p.imageBrowserMaxAgeSec}, s-maxage=${p.imageEdgeMaxAgeSec}, stale-while-revalidate=${p.swrSec}`,
  );
  if (p.sendCdnHeaders && p.splitEnabled) {
    res.setHeader('CDN-Cache-Control', `public, max-age=${p.imageEdgeMaxAgeSec}, stale-while-revalidate=${p.swrSec}`);
    res.setHeader('Surrogate-Control', `max-age=${p.imageEdgeMaxAgeSec}`);
  }
}

/**
 * Sets origin pass-through headers for audio/video streaming responses (/api/stream)
 * so CDN proxy caches (e.g., ParsPack) separate heavy byte-range streams from image assets.
 */
export function applyStreamCacheHeaders(res: Response): void {
  const p = runtimePolicy;
  if (!p.splitEnabled) return;
  if (p.streamCacheMode === 'bypass_cdn') {
    res.setHeader('Cache-Control', 'public, max-age=0, no-transform');
  } else {
    res.setHeader('Cache-Control', 'private, no-store, no-transform');
  }
  if (p.streamRangeEnabled) {
    res.setHeader('Accept-Ranges', 'bytes');
  }
  if (p.sendCdnHeaders) {
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Surrogate-Control', 'no-store');
    res.setHeader('X-Khime-Cache-Tier', 'stream-origin');
  }
}

/** Checks whether a file path is a raster/vector image safe for CDN edge caching (never audio/video). */
export function isCdnCacheableImagePath(filePath: string): boolean {
  return /\.(?:png|webp|jpe?g|gif|svg|avif|ico)$/i.test(filePath);
}
