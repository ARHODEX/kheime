import fs from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import sharp, { type JpegOptions, type OverlayOptions, type WebpOptions } from 'sharp';
import { configureSharpMemoryLimits } from './sharpConfig';

configureSharpMemoryLimits();

export type OptimizedImageResult = {
  buffer: Buffer;
  format: 'webp' | 'jpeg';
  width: number;
  height: number;
  bytesBefore: number;
  bytesAfter: number;
};

export type OptimizedTrackCoverResult = {
  webpBuffer: Buffer;
  embedJpegBuffer: Buffer;
  width: number;
  height: number;
  bytesBefore: number;
  bytesAfterWebp: number;
  bytesAfterJpeg: number;
};

export type OptimizedProfilePhotoResult = {
  full: Buffer;
  thumb: Buffer;
  bytesBefore: number;
  bytesAfterFull: number;
  bytesAfterThumb: number;
};

const MAX_TRACK_COVER_DIM = 1400;
const MAX_COLLECTION_COVER_DIM = 1400;
const MAX_PROMO_BANNER_W = 1920;
const MAX_PROMO_BANNER_H = 1080;
const PROFILE_BANNER_W = 1800;
const PROFILE_BANNER_H = 600;
const PROFILE_FULL_DIM = 720;
const PROFILE_THUMB_DIM = 160;

const WEBP_VISUALLY_LOSSLESS: WebpOptions = {
  quality: 91,
  alphaQuality: 100,
  effort: 6,
  smartSubsample: true,
};

const WEBP_THUMB_OPTIONS: WebpOptions = {
  quality: 88,
  alphaQuality: 100,
  effort: 6,
  smartSubsample: true,
};

const JPEG_EMBED_OPTIONS: JpegOptions = {
  quality: 92,
  mozjpeg: true,
  progressive: false, // baseline MozJPEG ensures universal ID3/MP4 car & mobile hardware compatibility
  chromaSubsampling: '4:4:4',
};

function readInputBuffer(input: string | Buffer): Buffer {
  return Buffer.isBuffer(input) ? input : fs.readFileSync(input);
}

/**
 * Compress & normalize any artwork buffer/file to visually-lossless WebP
 * (reducing file size dramatically without perceptual quality loss or chroma bleeding).
 * If the source is already an appropriately sized WebP and re-encoding wouldn't shrink it,
 * the normalized/smaller buffer is kept so files never bloat.
 */
async function encodeVisuallyLosslessWebp(
  sourceBuf: Buffer,
  opts: {
    maxWidth: number;
    maxHeight: number;
    fit: 'inside' | 'cover';
    quality?: number;
    effort?: number;
  },
): Promise<OptimizedImageResult> {
  const bytesBefore = sourceBuf.byteLength;
  const basePipeline = sharp(sourceBuf, { failOn: 'none' }).rotate();
  const meta = await basePipeline.metadata().catch(() => null);

  const webpOpts: WebpOptions = {
    ...WEBP_VISUALLY_LOSSLESS,
    ...(opts.quality != null ? { quality: opts.quality } : {}),
    ...(opts.effort != null ? { effort: opts.effort } : {}),
  };

  const out = await basePipeline
    .clone()
    .toColorspace('srgb')
    .resize(opts.maxWidth, opts.maxHeight, {
      fit: opts.fit,
      position: 'centre',
      withoutEnlargement: true,
    })
    .webp(webpOpts)
    .toBuffer({ resolveWithObject: true });

  // Never bloat an already-compact WebP of equal or smaller pixel dimensions when fit='inside'
  const isAlreadyFittingWebp =
    opts.fit === 'inside' &&
    meta?.format === 'webp' &&
    (meta.orientation == null || meta.orientation === 1) &&
    (meta.width ?? 0) > 0 &&
    (meta.width ?? 0) <= opts.maxWidth &&
    (meta.height ?? 0) <= opts.maxHeight &&
    bytesBefore > 0 &&
    bytesBefore <= out.data.byteLength;

  if (isAlreadyFittingWebp && meta?.width && meta?.height) {
    return {
      buffer: sourceBuf,
      format: 'webp',
      width: meta.width,
      height: meta.height,
      bytesBefore,
      bytesAfter: bytesBefore,
    };
  }

  return {
    buffer: out.data,
    format: 'webp',
    width: out.info.width,
    height: out.info.height,
    bytesBefore,
    bytesAfter: out.data.byteLength,
  };
}

/** Optimize cover art for uploaded or edited music tracks (.cover.webp sidecar + MozJPEG embed buffer). */
export async function optimizeTrackCover(input: string | Buffer): Promise<OptimizedTrackCoverResult> {
  const sourceBuf = readInputBuffer(input);
  const bytesBefore = sourceBuf.byteLength;

  const [webpRes, jpegRes] = await Promise.all([
    encodeVisuallyLosslessWebp(sourceBuf, {
      maxWidth: MAX_TRACK_COVER_DIM,
      maxHeight: MAX_TRACK_COVER_DIM,
      fit: 'inside',
    }),
    sharp(sourceBuf, { failOn: 'none' })
      .rotate()
      .toColorspace('srgb')
      .resize(MAX_TRACK_COVER_DIM, MAX_TRACK_COVER_DIM, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: { r: 16, g: 16, b: 16 } })
      .jpeg(JPEG_EMBED_OPTIONS)
      .toBuffer(),
  ]);

  return {
    webpBuffer: webpRes.buffer,
    embedJpegBuffer: jpegRes,
    width: webpRes.width,
    height: webpRes.height,
    bytesBefore,
    bytesAfterWebp: webpRes.bytesAfter,
    bytesAfterJpeg: jpegRes.byteLength,
  };
}

/** Optimize cover art for Playlists, Curated Collections (گلچین‌ها), Albums, and Catalog Artists. */
export async function optimizeCollectionCover(
  input: string | Buffer,
  options?: { maxSize?: number; fit?: 'inside' | 'cover' },
): Promise<OptimizedImageResult> {
  const sourceBuf = readInputBuffer(input);
  const maxSize = options?.maxSize ?? MAX_COLLECTION_COVER_DIM;
  const fit = options?.fit ?? 'inside';
  return encodeVisuallyLosslessWebp(sourceBuf, {
    maxWidth: maxSize,
    maxHeight: maxSize,
    fit,
  });
}

/** Optimize wide promotional or profile banners with full visual clarity. */
export async function optimizeBannerImage(
  input: string | Buffer,
  preset: 'profile_banner' | 'promo_slide' = 'profile_banner',
): Promise<OptimizedImageResult> {
  const sourceBuf = readInputBuffer(input);
  if (preset === 'promo_slide') {
    return encodeVisuallyLosslessWebp(sourceBuf, {
      maxWidth: MAX_PROMO_BANNER_W,
      maxHeight: MAX_PROMO_BANNER_H,
      fit: 'inside',
    });
  }
  return encodeVisuallyLosslessWebp(sourceBuf, {
    maxWidth: PROFILE_BANNER_W,
    maxHeight: PROFILE_BANNER_H,
    fit: 'cover',
    quality: 90,
  });
}

/** Optimize user, artist, and manager profile photos (720px retina full + 160px thumb). */
export async function optimizeProfilePhoto(input: string | Buffer): Promise<OptimizedProfilePhotoResult> {
  const sourceBuf = readInputBuffer(input);
  const bytesBefore = sourceBuf.byteLength;
  const [full, thumb] = await Promise.all([
    encodeVisuallyLosslessWebp(sourceBuf, {
      maxWidth: PROFILE_FULL_DIM,
      maxHeight: PROFILE_FULL_DIM,
      fit: 'cover',
      quality: 91,
    }),
    encodeVisuallyLosslessWebp(sourceBuf, {
      maxWidth: PROFILE_THUMB_DIM,
      maxHeight: PROFILE_THUMB_DIM,
      fit: 'cover',
      quality: WEBP_THUMB_OPTIONS.quality,
    }),
  ]);
  return {
    full: full.buffer,
    thumb: thumb.buffer,
    bytesBefore,
    bytesAfterFull: full.bytesAfter,
    bytesAfterThumb: thumb.bytesAfter,
  };
}

/** Generate optimized thumbnail file at destination using consistent high-clarity WebP settings. */
export async function writeOptimizedThumbnail(
  input: string | Buffer,
  destPath: string,
  targetSize: number,
): Promise<void> {
  const sourceBuf = readInputBuffer(input);
  const res = await encodeVisuallyLosslessWebp(sourceBuf, {
    maxWidth: targetSize,
    maxHeight: targetSize,
    fit: 'cover',
    quality: 90,
    effort: 5,
  });
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, res.buffer);
}

/** Optimize 4-tile playlist mosaic image as MozJPEG buffer. */
export async function encodePlaylistMosaicJpeg(
  composite: OverlayOptions[],
  size = 800,
): Promise<Buffer> {
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 1 },
    },
  })
    .composite(composite)
    .jpeg({ quality: 92, mozjpeg: true, progressive: true })
    .toBuffer();
}

/**
 * Remove stale non-webp sidecar extensions (or all sidecars) cleanly when writing a new `.cover.webp`.
 */
export function removeTrackSidecarCovers(audioFullPath: string, opts?: { keepWebp?: boolean }): void {
  const dir = path.dirname(audioFullPath);
  const base = path.basename(audioFullPath, path.extname(audioFullPath));
  const exts = opts?.keepWebp
    ? ['.cover.jpg', '.cover.jpeg', '.cover.png']
    : ['.cover.webp', '.cover.jpg', '.cover.jpeg', '.cover.png'];
  for (const ext of exts) {
    const candidate = path.join(dir, `${base}${ext}`);
    try {
      if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Write an optimized `.cover.webp` sidecar for an audio file from an image file or buffer,
 * cleaning up redundant uncompressed `.cover.{jpg,png}` sidecars next to the track.
 */
export async function writeOptimizedTrackSidecar(
  audioFullPath: string,
  coverInput: string | Buffer,
): Promise<{ sidecarPath: string; result: OptimizedTrackCoverResult }> {
  const result = await optimizeTrackCover(coverInput);
  const dir = path.dirname(audioFullPath);
  const base = path.basename(audioFullPath, path.extname(audioFullPath));
  const sidecarPath = path.join(dir, `${base}.cover.webp`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(sidecarPath, result.webpBuffer);
  removeTrackSidecarCovers(audioFullPath, { keepWebp: true });
  return { sidecarPath, result };
}

/**
 * If an uploaded audio track already contains embedded artwork (e.g. multi-MB PNG/BMP/JPEG inside ID3/MP4),
 * extract and optimize it to a lightweight `.cover.webp` sidecar so /api/cover & /api/thumbnail
 * serve compressed lossless-visual WebP immediately without decoding huge embedded artwork.
 */
export async function ensureOptimizedTrackSidecarFromAudio(
  audioFullPath: string,
): Promise<boolean> {
  if (!fs.existsSync(audioFullPath)) return false;
  const dir = path.dirname(audioFullPath);
  const base = path.basename(audioFullPath, path.extname(audioFullPath));
  const webpSidecar = path.join(dir, `${base}.cover.webp`);
  if (fs.existsSync(webpSidecar)) return true;

  // If a legacy .cover.{jpg,jpeg,png} exists without .cover.webp, convert it cleanly
  for (const legacyExt of ['.cover.jpg', '.cover.jpeg', '.cover.png']) {
    const legacyPath = path.join(dir, `${base}${legacyExt}`);
    if (fs.existsSync(legacyPath)) {
      try {
        await writeOptimizedTrackSidecar(audioFullPath, legacyPath);
        return true;
      } catch {
        /* try embedded fallback */
      }
    }
  }

  try {
    const meta = await parseFile(audioFullPath);
    const pic = meta.common.picture?.[0];
    if (!pic?.data?.length) return false;
    await writeOptimizedTrackSidecar(audioFullPath, Buffer.from(pic.data));
    return true;
  } catch {
    return false;
  }
}

/** Decode and optimize a `data:image/...;base64,...` custom cover to visually-lossless WebP. */
export async function optimizeDataUrlCover(dataUrl: string, maxSize = 1000): Promise<Buffer | null> {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const rawBuf = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
  if (!rawBuf.length) return null;
  const res = await optimizeCollectionCover(rawBuf, { maxSize, fit: 'inside' });
  return res.buffer;
}
