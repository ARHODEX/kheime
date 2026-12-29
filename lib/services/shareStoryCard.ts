import fs from 'fs';
import path from 'path';
import sharp, { type OverlayOptions } from 'sharp';
import { loadKhimeLogoBuffer, renderKhimeQrPng, type KhimeCardThemeId } from './khimeQrCode';

export type ShareStoryCardFormat = 'story' | 'square' | 'landscape';

export interface ShareStoryCardOptions {
  cacheKey: string;
  format?: ShareStoryCardFormat;
  theme?: KhimeCardThemeId;
  title: string;
  subtitle: string;
  shareUrl: string;
  siteName?: string;
  includeQr?: boolean;
  lyricLines?: string[];
  coverBuffer?: Buffer | null;
  coverFullPath?: string | null;
}

type ThemePalette = {
  bgRgb: { r: number; g: number; b: number };
  bgHex: string;
  glowA: string;
  glowB: string;
  accent: string;
  overlayTop: string;
  overlayBottom: string;
};

const THEME_PALETTES: Record<KhimeCardThemeId, ThemePalette> = {
  emerald: {
    bgRgb: { r: 5, g: 12, b: 13 },
    bgHex: '#050c0d',
    glowA: 'rgba(45, 212, 191, 0.28)',
    glowB: 'rgba(13, 148, 136, 0.16)',
    accent: '#5eead4',
    overlayTop: 'rgba(4, 10, 11, 0.36)',
    overlayBottom: 'rgba(3, 8, 9, 0.82)',
  },
  obsidian: {
    bgRgb: { r: 8, g: 8, b: 10 },
    bgHex: '#08080a',
    glowA: 'rgba(255, 255, 255, 0.10)',
    glowB: 'rgba(148, 163, 184, 0.08)',
    accent: '#f1f5f9',
    overlayTop: 'rgba(6, 6, 8, 0.46)',
    overlayBottom: 'rgba(4, 4, 6, 0.88)',
  },
  gold: {
    bgRgb: { r: 13, g: 9, b: 5 },
    bgHex: '#0d0905',
    glowA: 'rgba(245, 190, 96, 0.26)',
    glowB: 'rgba(180, 110, 32, 0.16)',
    accent: '#fcd385',
    overlayTop: 'rgba(12, 8, 4, 0.38)',
    overlayBottom: 'rgba(7, 5, 2, 0.86)',
  },
};

const STORY_CACHE_MAX = 80;
const STORY_CACHE_TTL_MS = 15 * 60 * 1000;
const storyCache = new Map<string, { buf: Buffer; at: number }>();

const FONT_FAMILY = "'Noto Sans Arabic', 'Vazir', 'DejaVu Sans', sans-serif";
const MONO_FAMILY = "'DejaVu Sans Mono', monospace";

export function normalizeStoryFormat(raw: unknown): ShareStoryCardFormat {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'square' || v === '1:1' || v === 'post') return 'square';
  if (v === 'landscape' || v === '16:9' || v === 'wide') return 'landscape';
  return 'story';
}

function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapEditorialLines(raw: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = String(raw || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxCharsPerLine) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      if (lines.length >= maxLines - 1) {
        const tail = w.length > maxCharsPerLine ? `${w.slice(0, Math.max(1, maxCharsPerLine - 1))}…` : `${w}…`;
        lines.push(tail);
        return lines;
      }
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function readCoverBytes(coverBuffer?: Buffer | null, coverFullPath?: string | null): Buffer | null {
  if (coverBuffer && coverBuffer.length > 0) return coverBuffer;
  if (coverFullPath && fs.existsSync(coverFullPath)) {
    try {
      const ext = path.extname(coverFullPath).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'].includes(ext)) {
        return fs.readFileSync(coverFullPath);
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function buildHeroCoverComposite(
  size: number,
  radius: number,
  coverBytes: Buffer | null,
  logoBuf: Buffer | null,
  glowA: string,
): Promise<Buffer> {
  const maskSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#ffffff"/>
    </svg>`,
  );

  if (coverBytes) {
    try {
      const rawSquare = await sharp(coverBytes)
        .resize(size, size, { fit: 'cover', position: 'center' })
        .png()
        .toBuffer();
      return await sharp(rawSquare)
        .composite([{ input: maskSvg, blend: 'dest-in' }])
        .png()
        .toBuffer();
    } catch {
      /* fallback below */
    }
  }

  const fallbackSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#122123"/>
          <stop offset="100%" stop-color="#091112"/>
        </linearGradient>
        <radialGradient id="orb" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${glowA}"/>
          <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
        </radialGradient>
      </defs>
      <rect width="${size}" height="${size}" rx="${radius}" fill="url(#fg)"/>
      <rect width="${size}" height="${size}" rx="${radius}" fill="url(#orb)"/>
    </svg>`,
  );

  const layers: OverlayOptions[] = [{ input: fallbackSvg, top: 0, left: 0 }];
  if (logoBuf) {
    const lSize = Math.round(size * 0.34);
    const resizedLogo = await sharp(logoBuf)
      .resize(lSize, lSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    layers.push({
      input: resizedLogo,
      top: Math.round((size - lSize) / 2),
      left: Math.round((size - lSize) / 2),
    });
  }

  const base = await sharp({
    create: { width: size, height: size, channels: 4, background: { r: 9, g: 17, b: 18, alpha: 1 } },
  })
    .png()
    .toBuffer();

  return await sharp(base)
    .composite(layers)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

/**
 * Generates server-rendered 9:16 Story / 1:1 Square / 16:9 Landscape editorial share cards
 * matching the client StoryShareModal layout & exact QR placement, complete with the
 * Khime-branded QR code with center logo.
 */
export async function renderShareStoryCardPng(opts: ShareStoryCardOptions): Promise<Buffer> {
  const format = opts.format || 'story';
  const theme: KhimeCardThemeId = opts.theme || 'emerald';
  const includeQr = opts.includeQr !== false;
  const fullKey = `${opts.cacheKey}:${format}:${theme}:qr=${includeQr ? 1 : 0}`;
  const hit = storyCache.get(fullKey);
  if (hit && Date.now() - hit.at < STORY_CACHE_TTL_MS) {
    return hit.buf;
  }

  const palette = THEME_PALETTES[theme];
  const W = format === 'landscape' ? 1920 : 1080;
  const H = format === 'story' ? 1920 : 1080;

  const siteName = String(opts.siteName || 'خیمه').trim() || 'خیمه';
  const title = String(opts.title || siteName).trim();
  const subtitle = String(opts.subtitle || siteName).trim();
  const displayHost = String(opts.shareUrl || 'https://web.khime.app')
    .replace(/^https?:\/\//i, '')
    .split('?')[0]
    .slice(0, 34);

  const coverBytes = readCoverBytes(opts.coverBuffer, opts.coverFullPath);
  const logoBuf = await loadKhimeLogoBuffer();

  // Base blurred ambient canvas
  let baseBuffer: Buffer;
  if (coverBytes) {
    try {
      baseBuffer = await sharp(coverBytes)
        .resize(W, H, { fit: 'cover', position: 'center' })
        .blur(54)
        .modulate({ brightness: 0.42, saturation: 1.3 })
        .png()
        .toBuffer();
    } catch {
      baseBuffer = await sharp({
        create: { width: W, height: H, channels: 4, background: { ...palette.bgRgb, alpha: 1 } },
      })
        .png()
        .toBuffer();
    }
  } else {
    baseBuffer = await sharp({
      create: { width: W, height: H, channels: 4, background: { ...palette.bgRgb, alpha: 1 } },
    })
      .png()
      .toBuffer();
  }

  const composites: OverlayOptions[] = [];

  if (format === 'story') {
    const lyricLines = Array.isArray(opts.lyricLines)
      ? opts.lyricLines.map((l) => l.trim()).filter(Boolean).slice(0, 2)
      : [];
    const hasLyric = lyricLines.length > 0;
    const artSize = hasLyric ? 760 : 840;
    const artX = Math.round((W - artSize) / 2);
    const artY = hasLyric ? 220 : 285;

    const titleTop = artY + artSize + (hasLyric ? 72 : 88);
    const titleLines = wrapEditorialLines(title, 24, 2);
    const artistY = titleTop + titleLines.length * 86 + 18;
    const subLines = wrapEditorialLines(subtitle, 34, 1);

    // Same exact dock position & QR box placement as StoryShareModal.tsx
    const dockW = 840;
    const dockH = includeQr ? 168 : 112;
    const dockX = Math.round((W - dockW) / 2);
    const dockY = H - dockH - 118;
    const qrBoxSize = 124;
    const qrX = dockX + 24;
    const qrY = Math.round(dockY + (dockH - qrBoxSize) / 2);

    const logoTopSz = 48;
    const topY = hasLyric ? 124 : 162;

    let lyricSvg = '';
    if (hasLyric) {
      const qY = artistY + 76;
      const qW = 860;
      const qH = 188;
      const qX = Math.round((W - qW) / 2);
      const l1 = wrapEditorialLines(lyricLines[0] || '', 40, 1)[0] || '';
      const l2 = lyricLines[1] ? wrapEditorialLines(lyricLines[1], 40, 1)[0] || '' : '';
      lyricSvg = `
        <rect x="${qX}" y="${qY}" width="${qW}" height="${qH}" rx="30" fill="rgba(255,255,255,0.065)" stroke="rgba(255,255,255,0.12)" stroke-width="1.5"/>
        ${
          l2
            ? `<text x="${W / 2}" y="${Math.round(qY + qH * 0.4)}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="30" font-weight="600" fill="rgba(241,245,249,0.95)">${escapeXml(l1)}</text>
               <text x="${W / 2}" y="${Math.round(qY + qH * 0.72)}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="30" font-weight="600" fill="rgba(241,245,249,0.95)">${escapeXml(l2)}</text>`
            : `<text x="${W / 2}" y="${Math.round(qY + qH * 0.56)}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="30" font-weight="600" fill="rgba(241,245,249,0.95)">${escapeXml(l1)}</text>`
        }`;
    }

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="gA" cx="78%" cy="20%" r="65%">
            <stop offset="0%" stop-color="${palette.glowA}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="20%" cy="82%" r="60%">
            <stop offset="0%" stop-color="${palette.glowB}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="50%" stop-color="rgba(0,0,0,0.18)"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="36" stdDeviation="44" flood-color="#000000" flood-opacity="0.65"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <text x="${W / 2 - (logoBuf ? 26 : 0)}" y="${topY + 10}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="rgba(248,250,252,0.92)">${escapeXml(siteName)}</text>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="44" fill="#0d1314" filter="url(#heroShadow)"/>
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${W / 2}" y="${titleTop + 56 + idx * 86}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="60" font-weight="900" fill="#ffffff">${escapeXml(line)}</text>`,
          )
          .join('')}
        ${
          subLines[0]
            ? `<text x="${W / 2}" y="${artistY + 34}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="36" font-weight="700" fill="${palette.accent}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        ${lyricSvg}
        <rect x="${dockX}" y="${dockY}" width="${dockW}" height="${dockH}" rx="34" fill="rgba(6,12,13,0.66)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
        ${
          includeQr
            ? `<rect x="${qrX}" y="${qrY}" width="${qrBoxSize}" height="${qrBoxSize}" rx="18" fill="#ffffff"/>
               <text x="${dockX + dockW - 38}" y="${Math.round(dockY + dockH * 0.42)}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="29" font-weight="800" fill="#f8fafc">${escapeXml(`شنیدن در ${siteName}`)}</text>
               <text x="${dockX + dockW - 38}" y="${Math.round(dockY + dockH * 0.72)}" text-anchor="end" font-family="${MONO_FAMILY}" font-size="22" font-weight="600" fill="${palette.accent}">${escapeXml(displayHost)}</text>`
            : `<text x="${dockX + dockW - 40}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="28" font-weight="800" fill="#f8fafc">${escapeXml(`پخش آنلاین در ${siteName}`)}</text>
               <text x="${dockX + 40}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="start" font-family="${MONO_FAMILY}" font-size="22" font-weight="600" fill="${palette.accent}">${escapeXml(displayHost)}</text>`
        }
      </svg>`,
    );

    const [heroCover, hairlineSvg, topLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, 44, coverBytes, logoBuf, palette.glowA),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="44" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
          </svg>`,
        ),
      ),
      logoBuf
        ? sharp(logoBuf)
            .resize(logoTopSz, logoTopSz, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer()
        : Promise.resolve(null),
      includeQr
        ? renderKhimeQrPng({ url: opts.shareUrl, size: 224, theme, withFrame: false })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    if (topLogoResized) {
      composites.push({
        input: topLogoResized,
        top: Math.round(topY - logoTopSz / 2),
        left: Math.round(W / 2 + 54),
      });
    }
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (qrPng && includeQr) {
      const qrInner = qrBoxSize - 16;
      const qrResized = await sharp(qrPng).resize(qrInner, qrInner).png().toBuffer();
      composites.push({ input: qrResized, top: qrY + 8, left: qrX + 8 });
    }
  } else if (format === 'square') {
    const artSize = 600;
    const artX = Math.round((W - artSize) / 2);
    const artY = 92;

    const titleLines = wrapEditorialLines(title, 30, 1);
    const subLines = wrapEditorialLines(subtitle, 40, 1);

    // Same exact dock position & QR box placement as StoryShareModal.tsx square
    const dockX = 76;
    const dockW = W - dockX * 2;
    const dockH = includeQr ? 118 : 84;
    const dockY = H - dockH - 64;
    const qrBoxSize = 90;
    const qrX = dockX + 14;
    const qrY = Math.round(dockY + (dockH - qrBoxSize) / 2);
    const textX = dockX + dockW - (logoBuf ? 94 : 34);

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="gA" cx="78%" cy="20%" r="65%">
            <stop offset="0%" stop-color="${palette.glowA}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="20%" cy="82%" r="60%">
            <stop offset="0%" stop-color="${palette.glowB}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="50%" stop-color="rgba(0,0,0,0.18)"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="26" stdDeviation="32" flood-color="#000000" flood-opacity="0.62"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="36" fill="#0d1314" filter="url(#heroShadow)"/>
        ${
          titleLines[0]
            ? `<text x="${W / 2}" y="${artY + artSize + 92}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="46" font-weight="900" fill="#ffffff">${escapeXml(titleLines[0])}</text>`
            : ''
        }
        ${
          subLines[0]
            ? `<text x="${W / 2}" y="${artY + artSize + 148}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" font-size="28" font-weight="700" fill="${palette.accent}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        <rect x="${dockX}" y="${dockY}" width="${dockW}" height="${dockH}" rx="26" fill="rgba(6,12,13,0.66)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
        <text x="${textX}" y="${Math.round(dockY + dockH * 0.42)}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="25" font-weight="800" fill="#f8fafc">${escapeXml(siteName)}</text>
        <text x="${textX}" y="${Math.round(dockY + dockH * 0.74)}" text-anchor="end" font-family="${MONO_FAMILY}" font-size="19" font-weight="600" fill="${palette.accent}">${escapeXml(displayHost)}</text>
        ${includeQr ? `<rect x="${qrX}" y="${qrY}" width="${qrBoxSize}" height="${qrBoxSize}" rx="14" fill="#ffffff"/>` : ''}
      </svg>`,
    );

    const [heroCover, hairlineSvg, dockLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, 36, coverBytes, logoBuf, palette.glowA),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="36" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
          </svg>`,
        ),
      ),
      logoBuf
        ? sharp(logoBuf)
            .resize(46, 46, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer()
        : Promise.resolve(null),
      includeQr
        ? renderKhimeQrPng({ url: opts.shareUrl, size: 196, theme, withFrame: false })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (dockLogoResized) {
      composites.push({
        input: dockLogoResized,
        top: Math.round(dockY + (dockH - 46) / 2),
        left: dockX + dockW - 76,
      });
    }
    if (qrPng && includeQr) {
      const qrInner = qrBoxSize - 12;
      const qrResized = await sharp(qrPng).resize(qrInner, qrInner).png().toBuffer();
      composites.push({ input: qrResized, top: qrY + 6, left: qrX + 6 });
    }
  } else {
    // ── 16:9 LANDSCAPE (1920 × 1080) ────────────────────────────────
    const artSize = 740;
    const artX = W - artSize - 126;
    const artY = Math.round((H - artSize) / 2);
    const colRight = artX - 96;

    const titleLines = wrapEditorialLines(title, 20, 2);
    const artistY = 316 + titleLines.length * 96 + 24;
    const subLines = wrapEditorialLines(subtitle, 30, 1);
    const lyricLines = Array.isArray(opts.lyricLines)
      ? opts.lyricLines.map((l) => l.trim()).filter(Boolean).slice(0, 2)
      : [];

    const footY = artY + artSize - (includeQr ? 128 : 60);
    const qrBoxSize = 126;
    const qrX = 116;
    const qrY = artY + artSize - qrBoxSize;

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="gA" cx="78%" cy="20%" r="65%">
            <stop offset="0%" stop-color="${palette.glowA}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="20%" cy="82%" r="60%">
            <stop offset="0%" stop-color="${palette.glowB}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="50%" stop-color="rgba(0,0,0,0.18)"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="30" stdDeviation="36" flood-color="#000000" flood-opacity="0.64"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="42" fill="#0d1314" filter="url(#heroShadow)"/>
        <text x="${colRight - (logoBuf ? 70 : 0)}" y="204" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="rgba(248,250,252,0.92)">${escapeXml(siteName)}</text>
        <rect x="${colRight - 88}" y="260" width="88" height="5" rx="3" fill="${palette.accent}"/>
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${colRight}" y="${378 + idx * 96}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="66" font-weight="900" fill="#ffffff">${escapeXml(line)}</text>`,
          )
          .join('')}
        ${
          subLines[0]
            ? `<text x="${colRight}" y="${artistY + 40}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="40" font-weight="700" fill="${palette.accent}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        ${lyricLines
          .map(
            (l, idx) =>
              `<text x="${colRight}" y="${artistY + 114 + idx * 48}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="28" font-weight="500" fill="rgba(226,232,240,0.88)">${escapeXml(wrapEditorialLines(l, 42, 1)[0] || '')}</text>`,
          )
          .join('')}
        <line x1="116" y1="${footY - 28}" x2="${colRight}" y2="${footY - 28}" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
        <text x="${colRight}" y="${footY + (includeQr ? 44 : 10)}" text-anchor="end" direction="rtl" font-family="${FONT_FAMILY}" font-size="27" font-weight="700" fill="rgba(241,245,249,0.92)">پخش آنلاین و باکیفیت</text>
        <text x="${colRight}" y="${footY + (includeQr ? 88 : 48)}" text-anchor="end" font-family="${MONO_FAMILY}" font-size="23" font-weight="600" fill="${palette.accent}">${escapeXml(displayHost)}</text>
        ${includeQr ? `<rect x="${qrX}" y="${qrY}" width="${qrBoxSize}" height="${qrBoxSize}" rx="20" fill="#ffffff"/>` : ''}
      </svg>`,
    );

    const [heroCover, hairlineSvg, topLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, 42, coverBytes, logoBuf, palette.glowA),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="42" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
          </svg>`,
        ),
      ),
      logoBuf
        ? sharp(logoBuf)
            .resize(52, 52, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer()
        : Promise.resolve(null),
      includeQr
        ? renderKhimeQrPng({ url: opts.shareUrl, size: 224, theme, withFrame: false })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    if (topLogoResized) {
      composites.push({ input: topLogoResized, top: 168, left: colRight - 52 });
    }
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (qrPng && includeQr) {
      const qrInner = qrBoxSize - 16;
      const qrResized = await sharp(qrPng).resize(qrInner, qrInner).png().toBuffer();
      composites.push({ input: qrResized, top: qrY + 8, left: qrX + 8 });
    }
  }

  const out = await sharp(baseBuffer).composite(composites).png({ compressionLevel: 8 }).toBuffer();

  if (storyCache.size >= STORY_CACHE_MAX) {
    const oldest = storyCache.keys().next().value;
    if (oldest) storyCache.delete(oldest);
  }
  storyCache.set(fullKey, { buf: out, at: Date.now() });
  return out;
}
