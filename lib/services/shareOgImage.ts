import sharp, { type OverlayOptions } from 'sharp';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';

export interface ShareOgOptions {
  title: string;
  artist: string;
  shareUrl: string;
  siteName?: string;
  coverFullPath?: string | null;
  clipStartSec?: number | null;
  clipEndSec?: number | null;
}

const OG_CACHE_MAX = 80;
const OG_CACHE_TTL_MS = 15 * 60 * 1000;
const ogCache = new Map<string, { buf: Buffer; at: number }>();

function escapeXml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(input: string, maxLen: number): string {
  const s = String(input || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function parseClipWindow(query: Record<string, unknown>): { start: number | null; end: number | null } {
  const rawStart = query.t ?? query.start;
  const rawEnd = query.end;
  const start = rawStart != null && rawStart !== '' ? Number(rawStart) : NaN;
  const end = rawEnd != null && rawEnd !== '' ? Number(rawEnd) : NaN;
  if (!Number.isFinite(start) || start < 0 || start > 14400) {
    return { start: null, end: null };
  }
  const safeStart = Math.round(start);
  if (Number.isFinite(end) && end > safeStart && end <= 14400 && end - safeStart <= 300) {
    return { start: safeStart, end: Math.round(end) };
  }
  return { start: safeStart, end: null };
}

export async function renderShareOgPng(opts: ShareOgOptions): Promise<Buffer> {
  const cacheKey = [
    opts.shareUrl,
    opts.title,
    opts.artist,
    opts.clipStartSec ?? '',
    opts.clipEndSec ?? '',
    opts.coverFullPath ?? '',
  ].join('|');

  const hit = ogCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OG_CACHE_TTL_MS) {
    return hit.buf;
  }

  const W = 1200;
  const H = 630;
  const safeTitle = escapeXml(truncateText(opts.title || 'نوای خیمه', 42));
  const safeArtist = escapeXml(truncateText(opts.artist || 'مداح اهل‌بیت', 36));
  const safeBrand = escapeXml(truncateText(opts.siteName || 'خیمه', 20));
  const shortHost = escapeXml(
    opts.shareUrl.replace(/^https?:\/\//i, '').split('?')[0].slice(0, 42),
  );

  const hasClip = opts.clipStartSec != null && opts.clipStartSec >= 0;
  const clipLabel = hasClip
    ? escapeXml(
        opts.clipEndSec != null && opts.clipEndSec > opts.clipStartSec!
          ? `کات ویژه  ${formatSec(opts.clipStartSec!)} تا ${formatSec(opts.clipEndSec)}`
          : `شروع از  ${formatSec(opts.clipStartSec!)}`,
      )
    : '';

  // Base background (blurred cover if available, otherwise rich obsidian-teal gradient)
  let baseBuffer: Buffer;
  let coverSquareBuf: Buffer | null = null;

  if (opts.coverFullPath && fs.existsSync(opts.coverFullPath)) {
    try {
      const ext = path.extname(opts.coverFullPath).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp', '.avif'].includes(ext)) {
        const blurredBg = await sharp(opts.coverFullPath)
          .resize(W, H, { fit: 'cover' })
          .blur(36)
          .modulate({ brightness: 0.34, saturation: 1.25 })
          .toBuffer();
        baseBuffer = blurredBg;
        const rawSquare = await sharp(opts.coverFullPath)
          .resize(340, 340, { fit: 'cover' })
          .png()
          .toBuffer();
        const maskSvg = Buffer.from(
          `<svg width="340" height="340" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="340" height="340" rx="28" ry="28" fill="#fff"/></svg>`,
        );
        coverSquareBuf = await sharp(rawSquare)
          .composite([{ input: maskSvg, blend: 'dest-in' }])
          .png()
          .toBuffer();
      } else {
        throw new Error('non_image');
      }
    } catch {
      baseBuffer = await sharp({
        create: { width: W, height: H, channels: 4, background: { r: 7, g: 18, b: 19, alpha: 1 } },
      })
        .png()
        .toBuffer();
    }
  } else {
    baseBuffer = await sharp({
      create: { width: W, height: H, channels: 4, background: { r: 7, g: 18, b: 19, alpha: 1 } },
    })
      .png()
      .toBuffer();
  }

  // Generate crisp QR code PNG
  let qrBuf: Buffer | null = null;
  try {
    qrBuf = await QRCode.toBuffer(opts.shareUrl, {
      type: 'png',
      width: 118,
      margin: 1,
      color: { dark: '#051412', light: '#ffffff' },
    });
  } catch {
    qrBuf = null;
  }

  // Decorative waveform bars SVG
  const bars = [14, 24, 38, 22, 46, 30, 52, 26, 40, 20, 32, 16, 28, 36, 18];
  const barsSvg = bars
    .map((bh, i) => {
      const bx = 70 + i * 16;
      const by = 528 - bh / 2;
      const fill = i % 3 === 0 ? '#2dd4bf' : 'rgba(45,212,191,0.34)';
      return `<rect x="${bx}" y="${by}" width="8" height="${bh}" rx="4" fill="${fill}" />`;
    })
    .join('');

  const clipPillSvg = hasClip
    ? `<g>
         <rect x="440" y="132" width="290" height="44" rx="22" fill="rgba(45,212,191,0.18)" stroke="rgba(45,212,191,0.55)" stroke-width="1.5"/>
         <text x="585" y="160" text-anchor="middle" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="20" font-weight="700" fill="#5eead4">${clipLabel}</text>
       </g>`
    : `<g>
         <rect x="540" y="132" width="190" height="40" rx="20" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" stroke-width="1"/>
         <text x="635" y="158" text-anchor="middle" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="18" font-weight="700" fill="#cbd5e1">نوا و مداحی</text>
       </g>`;

  const fallbackArtSvg = !coverSquareBuf
    ? `<rect x="810" y="145" width="340" height="340" rx="28" fill="#112224" stroke="rgba(45,212,191,0.35)" stroke-width="2"/>
       <text x="980" y="348" text-anchor="middle" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="128" font-weight="900" fill="#2dd4bf">${escapeXml(
         (opts.title || 'خ').trim().charAt(0) || 'خ',
       )}</text>`
    : `<rect x="810" y="145" width="340" height="340" rx="28" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="2"/>`;

  const overlaySvg = Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bgShade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="rgba(5,12,13,0.82)"/>
          <stop offset="55%" stop-color="rgba(6,16,17,0.68)"/>
          <stop offset="100%" stop-color="rgba(4,10,11,0.88)"/>
        </linearGradient>
        <radialGradient id="glow" cx="84%" cy="18%" r="55%">
          <stop offset="0%" stop-color="rgba(20,184,166,0.32)"/>
          <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
        </radialGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#bgShade)"/>
      <rect width="${W}" height="${H}" fill="url(#glow)"/>
      <rect x="28" y="28" width="${W - 56}" height="${H - 56}" rx="34" fill="rgba(12,20,21,0.52)" stroke="rgba(45,212,191,0.26)" stroke-width="2"/>

      <!-- Brand -->
      <text x="1140" y="92" text-anchor="end" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="30" font-weight="900" fill="#f8fafc">${safeBrand}</text>
      <text x="72" y="88" text-anchor="start" font-family="monospace" font-size="18" font-weight="700" fill="#5eead4">${shortHost}</text>

      ${clipPillSvg}

      <!-- Title & Artist -->
      <text x="730" y="275" text-anchor="end" direction="rtl" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="50" font-weight="900" fill="#ffffff">${safeTitle}</text>
      <text x="730" y="340" text-anchor="end" direction="rtl" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="32" font-weight="700" fill="#2dd4bf">${safeArtist}</text>
      <text x="730" y="405" text-anchor="end" direction="rtl" font-family="Vazirmatn, DejaVu Sans, sans-serif" font-size="22" font-weight="500" fill="#94a3b8">پخش آنلاین و باکیفیت در ${safeBrand}</text>

      ${barsSvg}
      ${fallbackArtSvg}
      ${qrBuf ? `<rect x="64" y="382" width="134" height="134" rx="16" fill="#ffffff"/>` : ''}
    </svg>`,
  );

  const composites: OverlayOptions[] = [{ input: overlaySvg, top: 0, left: 0 }];
  if (coverSquareBuf) {
    composites.push({ input: coverSquareBuf, top: 145, left: 810 });
  }
  if (qrBuf) {
    composites.push({ input: qrBuf, top: 390, left: 72 });
  }

  const out = await sharp(baseBuffer).composite(composites).png({ compressionLevel: 8 }).toBuffer();

  if (ogCache.size >= OG_CACHE_MAX) {
    const oldestKey = ogCache.keys().next().value;
    if (oldestKey) ogCache.delete(oldestKey);
  }
  ogCache.set(cacheKey, { buf: out, at: Date.now() });
  return out;
}
