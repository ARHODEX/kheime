import sharp, { type OverlayOptions } from 'sharp';
import fs from 'fs';
import path from 'path';

export interface ShareOgOptions {
  cacheKey: string;
  coverBuffer?: Buffer | null;
  coverFullPath?: string | null;
  logoFullPath?: string | null;
}

const OG_CACHE_MAX = 120;
const OG_CACHE_TTL_MS = 20 * 60 * 1000;
const ogCache = new Map<string, { buf: Buffer; at: number }>();

let cachedLogoBuf: Buffer | null | undefined;

function loadBrandLogo(logoFullPath?: string | null): Buffer | null {
  if (cachedLogoBuf !== undefined && !logoFullPath) return cachedLogoBuf;
  const candidates = [
    logoFullPath,
    path.resolve(process.cwd(), 'public/khime.png'),
    path.resolve(process.cwd(), 'dist/khime.png'),
    path.resolve(process.cwd(), 'khime.png'),
  ].filter(Boolean) as string[];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        const buf = fs.readFileSync(p);
        if (!logoFullPath) cachedLogoBuf = buf;
        return buf;
      }
    } catch {
      /* ignore */
    }
  }
  if (!logoFullPath) cachedLogoBuf = null;
  return null;
}

/**
 * Generates an ultra-clean, Apple-Music / Spotify-grade 1200×630 OpenGraph preview PNG.
 * Pure raster artwork + ambient blurred backdrop + subtle brand emblem — intentionally free
 * of fragile SVG Persian font shaping or floating QR clutter so Telegram, Instagram, WhatsApp,
 * and X always display a razor-sharp, luxurious cover card right above the OG title & artist.
 */
export async function renderShareOgPng(opts: ShareOgOptions): Promise<Buffer> {
  const key = opts.cacheKey;
  const hit = ogCache.get(key);
  if (hit && Date.now() - hit.at < OG_CACHE_TTL_MS) {
    return hit.buf;
  }

  const W = 1200;
  const H = 630;
  const COVER_SIZE = 486;
  const COVER_RADIUS = 30;
  const coverLeft = Math.round((W - COVER_SIZE) / 2);
  const coverTop = Math.round((H - COVER_SIZE) / 2);

  // Resolve source cover bytes from either in-memory buffer (ID3) or disk path
  let sourceCover: Buffer | null = opts.coverBuffer && opts.coverBuffer.length > 0 ? opts.coverBuffer : null;
  if (!sourceCover && opts.coverFullPath && fs.existsSync(opts.coverFullPath)) {
    try {
      const ext = path.extname(opts.coverFullPath).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'].includes(ext)) {
        sourceCover = fs.readFileSync(opts.coverFullPath);
      }
    } catch {
      sourceCover = null;
    }
  }

  const logoRaw = loadBrandLogo(opts.logoFullPath);

  let baseBuffer: Buffer;
  const composites: OverlayOptions[] = [];

  if (sourceCover) {
    try {
      // 1. Lush, deeply saturated full-bleed ambient cover backdrop
      baseBuffer = await sharp(sourceCover)
        .resize(W, H, { fit: 'cover', position: 'center' })
        .blur(48)
        .modulate({ brightness: 0.42, saturation: 1.28 })
        .png()
        .toBuffer();

      // 2. Soft dark editorial vignette + subtle teal atmospheric sheen
      const vignetteSvg = Buffer.from(
        `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="vig" cx="50%" cy="48%" r="72%">
              <stop offset="0%" stop-color="rgba(0,0,0,0.06)"/>
              <stop offset="68%" stop-color="rgba(4,9,10,0.44)"/>
              <stop offset="100%" stop-color="rgba(3,7,8,0.78)"/>
            </radialGradient>
            <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="rgba(0,0,0,0.22)"/>
              <stop offset="50%" stop-color="rgba(0,0,0,0)"/>
              <stop offset="100%" stop-color="rgba(0,0,0,0.42)"/>
            </linearGradient>
            <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="26" stdDeviation="30" flood-color="#000000" flood-opacity="0.62"/>
            </filter>
          </defs>
          <rect width="${W}" height="${H}" fill="url(#vig)"/>
          <rect width="${W}" height="${H}" fill="url(#edge)"/>
          <rect x="${coverLeft}" y="${coverTop}" width="${COVER_SIZE}" height="${COVER_SIZE}" rx="${COVER_RADIUS}" fill="#0a0f0f" filter="url(#drop)"/>
        </svg>`,
      );
      composites.push({ input: vignetteSvg, top: 0, left: 0 });

      // 3. Razor-sharp rounded square hero cover
      const rawSquare = await sharp(sourceCover)
        .resize(COVER_SIZE, COVER_SIZE, { fit: 'cover', position: 'center' })
        .png()
        .toBuffer();
      const maskSvg = Buffer.from(
        `<svg width="${COVER_SIZE}" height="${COVER_SIZE}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${COVER_SIZE}" height="${COVER_SIZE}" rx="${COVER_RADIUS}" ry="${COVER_RADIUS}" fill="#ffffff"/>
        </svg>`,
      );
      const roundedCover = await sharp(rawSquare)
        .composite([{ input: maskSvg, blend: 'dest-in' }])
        .png()
        .toBuffer();
      composites.push({ input: roundedCover, top: coverTop, left: coverLeft });

      // 4. Ultra-thin specular inner hairline frame on the cover for luxury finish
      const hairlineSvg = Buffer.from(
        `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
          <rect x="${coverLeft + 0.75}" y="${coverTop + 0.75}" width="${COVER_SIZE - 1.5}" height="${COVER_SIZE - 1.5}" rx="${COVER_RADIUS}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
        </svg>`,
      );
      composites.push({ input: hairlineSvg, top: 0, left: 0 });

      // 5. Minimal discreet brand mark badge in bottom-right corner
      if (logoRaw) {
        try {
          const badgeSize = 54;
          const logoResized = await sharp(logoRaw)
            .resize(badgeSize, badgeSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer();
          const pillSvg = Buffer.from(
            `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
              <rect x="${W - 104}" y="${H - 104}" width="72" height="72" rx="20" fill="rgba(8,14,15,0.58)" stroke="rgba(255,255,255,0.18)" stroke-width="1.2"/>
            </svg>`,
          );
          composites.push({ input: pillSvg, top: 0, left: 0 });
          composites.push({ input: logoResized, top: H - 95, left: W - 95 });
        } catch {
          /* ignore */
        }
      }
    } catch {
      sourceCover = null;
      baseBuffer = Buffer.alloc(0);
    }
  } else {
    baseBuffer = Buffer.alloc(0);
  }

  // Fallback when track truly has no cover art anywhere: luxurious obsidian+teal brand canvas
  if (!sourceCover || baseBuffer.length === 0) {
    baseBuffer = await sharp({
      create: { width: W, height: H, channels: 4, background: { r: 7, g: 13, b: 14, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const bgSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="g1" cx="50%" cy="46%" r="54%">
            <stop offset="0%" stop-color="rgba(20,184,166,0.34)"/>
            <stop offset="55%" stop-color="rgba(13,148,136,0.08)"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="g2" cx="20%" cy="85%" r="48%">
            <stop offset="0%" stop-color="rgba(251,191,36,0.10)"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
        </defs>
        <rect width="${W}" height="${H}" fill="#070d0e"/>
        <rect width="${W}" height="${H}" fill="url(#g1)"/>
        <rect width="${W}" height="${H}" fill="url(#g2)"/>
        <circle cx="${W / 2}" cy="${H / 2}" r="168" fill="rgba(255,255,255,0.035)" stroke="rgba(45,212,191,0.32)" stroke-width="1.5"/>
        <circle cx="${W / 2}" cy="${H / 2}" r="228" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>
        <circle cx="${W / 2}" cy="${H / 2}" r="290" fill="none" stroke="rgba(255,255,255,0.03)" stroke-width="1"/>
      </svg>`,
    );
    composites.length = 0;
    composites.push({ input: bgSvg, top: 0, left: 0 });
    if (logoRaw) {
      try {
        const logoBig = await sharp(logoRaw)
          .resize(196, 196, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png()
          .toBuffer();
        composites.push({ input: logoBig, top: Math.round((H - 196) / 2), left: Math.round((W - 196) / 2) });
      } catch {
        /* ignore */
      }
    }
  }

  const out = await sharp(baseBuffer).composite(composites).png({ compressionLevel: 8 }).toBuffer();

  if (ogCache.size >= OG_CACHE_MAX) {
    const oldestKey = ogCache.keys().next().value;
    if (oldestKey) ogCache.delete(oldestKey);
  }
  ogCache.set(key, { buf: out, at: Date.now() });
  return out;
}
