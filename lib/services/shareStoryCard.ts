import fs from 'fs';
import path from 'path';
import sharp, { type OverlayOptions } from 'sharp';
import { loadKhimeLogoBuffer, renderKhimeQrPng, type KhimeCardThemeId } from './khimeQrCode';
import { BoundedBufferCache, configureSharpMemoryLimits } from '../utils/sharpConfig';

configureSharpMemoryLimits();

export type ShareStoryCardFormat = 'story' | 'square' | 'landscape';
export type ShareStoryCardStyle = 'cover' | 'quote';

export interface ShareStoryCardOptions {
  cacheKey: string;
  format?: ShareStoryCardFormat;
  cardStyle?: ShareStoryCardStyle;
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
  isLight: boolean;
  bgRgb: { r: number; g: number; b: number };
  bgHex: string;
  coverBlurBrightness: number;
  coverBlurSaturation: number;
  overlayTop: string;
  overlayMid: string;
  overlayBottom: string;
  ambientWash: string;
  ambientSecondary: string;
  titleColor: string;
  subtitleColor: string;
  brandColor: string;
  lyricColor: string;
  mutedColor: string;
  hostColor: string;
  accentBar: string;
  hairline: string;
  artRim: string;
  artShadowColor: string;
  artShadowOpacity: number;
  dockBg: string;
  dockBorder: string;
  qrSurface: 'light' | 'dark';
  fallbackCardStart: string;
  fallbackCardEnd: string;
};

const THEME_PALETTES: Record<KhimeCardThemeId, ThemePalette> = {
  emerald: {
    isLight: false,
    bgRgb: { r: 6, g: 14, b: 14 },
    bgHex: '#060e0e',
    coverBlurBrightness: 0.34,
    coverBlurSaturation: 1.15,
    overlayTop: 'rgba(5, 12, 12, 0.56)',
    overlayMid: 'rgba(5, 12, 12, 0.28)',
    overlayBottom: 'rgba(4, 10, 10, 0.86)',
    ambientWash: 'rgba(20, 148, 134, 0.22)',
    ambientSecondary: 'rgba(10, 62, 60, 0.28)',
    titleColor: '#F8FAFA',
    subtitleColor: '#7CE4D6',
    brandColor: 'rgba(241, 247, 246, 0.90)',
    lyricColor: 'rgba(232, 240, 239, 0.92)',
    mutedColor: 'rgba(182, 204, 201, 0.78)',
    hostColor: '#7CE4D6',
    accentBar: '#5EEAD4',
    hairline: 'rgba(255, 255, 255, 0.14)',
    artRim: 'rgba(255, 255, 255, 0.16)',
    artShadowColor: '#000000',
    artShadowOpacity: 0.58,
    dockBg: 'rgba(8, 18, 18, 0.54)',
    dockBorder: 'rgba(255, 255, 255, 0.12)',
    qrSurface: 'light',
    fallbackCardStart: '#122424',
    fallbackCardEnd: '#091212',
  },
  obsidian: {
    isLight: false,
    bgRgb: { r: 10, g: 11, b: 13 },
    bgHex: '#0a0b0d',
    coverBlurBrightness: 0.22,
    coverBlurSaturation: 0.55,
    overlayTop: 'rgba(8, 9, 11, 0.62)',
    overlayMid: 'rgba(8, 9, 11, 0.36)',
    overlayBottom: 'rgba(7, 8, 10, 0.90)',
    ambientWash: 'rgba(255, 255, 255, 0.06)',
    ambientSecondary: 'rgba(100, 116, 139, 0.10)',
    titleColor: '#FFFFFF',
    subtitleColor: '#CBD5E1',
    brandColor: 'rgba(244, 246, 248, 0.88)',
    lyricColor: 'rgba(229, 234, 240, 0.92)',
    mutedColor: 'rgba(168, 178, 192, 0.78)',
    hostColor: '#E2E8F0',
    accentBar: '#E2E8F0',
    hairline: 'rgba(255, 255, 255, 0.13)',
    artRim: 'rgba(255, 255, 255, 0.14)',
    artShadowColor: '#000000',
    artShadowOpacity: 0.64,
    dockBg: 'rgba(14, 16, 20, 0.58)',
    dockBorder: 'rgba(255, 255, 255, 0.11)',
    qrSurface: 'light',
    fallbackCardStart: '#1C1F26',
    fallbackCardEnd: '#0D0F13',
  },
  gold: {
    isLight: false,
    bgRgb: { r: 16, g: 11, b: 6 },
    bgHex: '#100b06',
    coverBlurBrightness: 0.32,
    coverBlurSaturation: 1.05,
    overlayTop: 'rgba(14, 9, 5, 0.56)',
    overlayMid: 'rgba(14, 9, 5, 0.28)',
    overlayBottom: 'rgba(10, 6, 3, 0.88)',
    ambientWash: 'rgba(217, 155, 68, 0.20)',
    ambientSecondary: 'rgba(120, 74, 26, 0.22)',
    titleColor: '#FFFBF2',
    subtitleColor: '#ECC784',
    brandColor: 'rgba(255, 246, 228, 0.90)',
    lyricColor: 'rgba(247, 236, 214, 0.92)',
    mutedColor: 'rgba(208, 186, 150, 0.80)',
    hostColor: '#ECC784',
    accentBar: '#E8B85B',
    hairline: 'rgba(255, 232, 192, 0.16)',
    artRim: 'rgba(255, 236, 204, 0.18)',
    artShadowColor: '#000000',
    artShadowOpacity: 0.62,
    dockBg: 'rgba(20, 14, 8, 0.58)',
    dockBorder: 'rgba(245, 200, 120, 0.16)',
    qrSurface: 'light',
    fallbackCardStart: '#2A1E11',
    fallbackCardEnd: '#120C06',
  },
  pearl: {
    isLight: true,
    bgRgb: { r: 245, g: 246, b: 244 },
    bgHex: '#f5f6f4',
    coverBlurBrightness: 1.15,
    coverBlurSaturation: 0.35,
    overlayTop: 'rgba(248, 249, 247, 0.86)',
    overlayMid: 'rgba(245, 246, 244, 0.78)',
    overlayBottom: 'rgba(242, 244, 241, 0.94)',
    ambientWash: 'rgba(15, 118, 110, 0.08)',
    ambientSecondary: 'rgba(20, 83, 76, 0.05)',
    titleColor: '#0E1C1B',
    subtitleColor: '#0F766E',
    brandColor: '#1E3331',
    lyricColor: '#233533',
    mutedColor: '#566C69',
    hostColor: '#0F766E',
    accentBar: '#0F766E',
    hairline: 'rgba(14, 28, 27, 0.12)',
    artRim: 'rgba(14, 28, 27, 0.09)',
    artShadowColor: '#0B1D1B',
    artShadowOpacity: 0.18,
    dockBg: 'rgba(255, 255, 255, 0.78)',
    dockBorder: 'rgba(14, 28, 27, 0.09)',
    qrSurface: 'light',
    fallbackCardStart: '#E2EBE9',
    fallbackCardEnd: '#D3E0DD',
  },
};

export interface StoryFormatPreset {
  id: ShareStoryCardFormat;
  label: string;
  ratio: string;
  width: number;
  height: number;
}

export interface StoryThemePreset {
  id: KhimeCardThemeId;
  label: string;
  bgHex: string;
  accentHex: string;
  glowHex: string;
}

export const STORY_FORMAT_PRESETS: StoryFormatPreset[] = [
  { id: 'story', label: 'استوری', ratio: '۹:۱۶', width: 1080, height: 1920 },
  { id: 'square', label: 'مربعی', ratio: '۱:۱', width: 1080, height: 1080 },
  { id: 'landscape', label: 'افقی', ratio: '۱۶:۹', width: 1920, height: 1080 },
];

export const STORY_THEME_PRESETS: StoryThemePreset[] = [
  { id: 'emerald', label: 'زمردی خیمه', bgHex: '#060e0e', accentHex: '#5eead4', glowHex: '#149486' },
  { id: 'obsidian', label: 'مشکی مخملی', bgHex: '#0a0b0d', accentHex: '#e2e8f0', glowHex: '#64748b' },
  { id: 'gold', label: 'طلایی حرم', bgHex: '#100b06', accentHex: '#e8b85b', glowHex: '#d99b44' },
  { id: 'pearl', label: 'روشن مرواریدی', bgHex: '#f5f6f4', accentHex: '#0f766e', glowHex: '#0d9488' },
];

const storyCache = new BoundedBufferCache({
  maxItems: 16,
  maxBytes: 18 * 1024 * 1024,
  ttlMs: 8 * 60 * 1000,
});

/**
 * librsvg collapses multiple @font-face rules with the same family into just Regular/Bold.
 * Registering each used static Vazirmatn TTF under its own family alias guarantees genuine
 * 400 / 500 / 600 / 700 / 900 weight hierarchy on server-rendered PNG cards while minimizing memory.
 */
const FONT_WEIGHT_FILES: Array<[number, string, string]> = [
  [400, 'KhimeVazir400', 'Vazirmatn-Regular.ttf'],
  [500, 'KhimeVazir500', 'Vazirmatn-Medium.ttf'],
  [600, 'KhimeVazir600', 'Vazirmatn-SemiBold.ttf'],
  [700, 'KhimeVazir700', 'Vazirmatn-Bold.ttf'],
  [900, 'KhimeVazir900', 'Vazirmatn-Black.ttf'],
];

let cachedEmbeddedFontCss: string | null = null;
let loadedWeightAliases: Set<number> = new Set();

function getEmbeddedVazirmatnCss(): string {
  if (cachedEmbeddedFontCss !== null) return cachedEmbeddedFontCss;
  const rules: string[] = [];
  const loaded = new Set<number>();

  for (const [weight, family, fileName] of FONT_WEIGHT_FILES) {
    const candidates = [
      path.resolve(process.cwd(), 'public', 'fonts', fileName),
      path.resolve(process.cwd(), 'dist', 'fonts', fileName),
      path.resolve(process.cwd(), 'assets', fileName),
    ];
    for (const fp of candidates) {
      try {
        if (fs.existsSync(fp)) {
          const b64 = fs.readFileSync(fp).toString('base64');
          rules.push(
            `@font-face { font-family: '${family}'; src: url('data:font/ttf;base64,${b64}') format('truetype'); font-weight: ${weight}; font-style: normal; }`,
          );
          loaded.add(weight);
          break;
        }
      } catch {
        /* try next candidate */
      }
    }
  }

  loadedWeightAliases = loaded;
  cachedEmbeddedFontCss = rules.length > 0 ? `<style>${rules.join('\n')}</style>` : '';
  return cachedEmbeddedFontCss;
}

function vazirFontAttrs(weight: 400 | 500 | 600 | 700 | 800 | 900): string {
  if (loadedWeightAliases.has(weight)) {
    return `font-family="KhimeVazir${weight}" font-weight="${weight}"`;
  }
  return `font-family="Vazirmatn, sans-serif" font-weight="${weight}"`;
}

function cleanDisplayText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export function normalizeStoryFormat(raw: unknown): ShareStoryCardFormat {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'square' || v === '1:1' || v === 'post') return 'square';
  if (v === 'landscape' || v === '16:9' || v === 'wide') return 'landscape';
  return 'story';
}

export function normalizeStoryCardStyle(raw: unknown): ShareStoryCardStyle {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'quote' || v === 'lyric' || v === 'lyrics' || v === 'poem') return 'quote';
  return 'cover';
}

function escapeXml(raw: unknown): string {
  return cleanDisplayText(raw)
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
  palette: ThemePalette,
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
          <stop offset="0%" stop-color="${palette.fallbackCardStart}"/>
          <stop offset="100%" stop-color="${palette.fallbackCardEnd}"/>
        </linearGradient>
        <radialGradient id="orb" cx="50%" cy="48%" r="52%">
          <stop offset="0%" stop-color="${palette.ambientWash}"/>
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
    create: { width: size, height: size, channels: 4, background: { ...palette.bgRgb, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const unmasked = await sharp(base).composite(layers).png().toBuffer();

  return await sharp(unmasked)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

async function roundPngBuffer(input: Buffer, size: number, radius: number): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#ffffff"/>
    </svg>`,
  );
  const resized = await sharp(input).resize(size, size).png().toBuffer();
  return sharp(resized).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

/**
 * Generates server-rendered 9:16 Story / 1:1 Square / 16:9 Landscape editorial share cards
 * with authentic multi-weight Persian Vazirmatn typography, calm tonal atmosphere,
 * balanced spacing, and crisp scannable Khime QR codes.
 */
export async function renderShareStoryCardPng(opts: ShareStoryCardOptions): Promise<Buffer> {
  const format = opts.format || 'story';
  const theme: KhimeCardThemeId = opts.theme && opts.theme in THEME_PALETTES ? opts.theme : 'emerald';
  const includeQr = opts.includeQr !== false;
  const requestedStyle: ShareStoryCardStyle = opts.cardStyle === 'quote' ? 'quote' : 'cover';
  const normalizedLyrics = Array.isArray(opts.lyricLines)
    ? opts.lyricLines.map((l) => cleanDisplayText(l)).filter(Boolean).slice(0, requestedStyle === 'quote' ? 4 : 2)
    : [];
  const cardStyle: ShareStoryCardStyle = requestedStyle === 'quote' && normalizedLyrics.length > 0 ? 'quote' : 'cover';
  const fullKey = `v4:${opts.cacheKey}:${cardStyle}:${format}:${theme}:qr=${includeQr ? 1 : 0}:lyric=${normalizedLyrics.join('|')}`;
  const hit = storyCache.get(fullKey);
  if (hit) return hit;

  const embeddedFontStyle = getEmbeddedVazirmatnCss();
  const palette = THEME_PALETTES[theme];
  const W = format === 'landscape' ? 1920 : 1080;
  const H = format === 'story' ? 1920 : 1080;

  const siteName = cleanDisplayText(opts.siteName || 'خیمه') || 'خیمه';
  const title = cleanDisplayText(opts.title || siteName) || siteName;
  const subtitle = cleanDisplayText(opts.subtitle || siteName) || siteName;
  const displayHost = String(opts.shareUrl || 'https://web.khime.app')
    .replace(/^https?:\/\//i, '')
    .split('?')[0]
    .slice(0, 32);

  const coverBytes = readCoverBytes(opts.coverBuffer, opts.coverFullPath);
  const logoBuf = await loadKhimeLogoBuffer();

  // Calm full-bleed ambient canvas derived gently from cover artwork
  let baseBuffer: Buffer;
  if (coverBytes) {
    try {
      baseBuffer = await sharp(coverBytes)
        .resize(W, H, { fit: 'cover', position: 'center' })
        .blur(72)
        .modulate({ brightness: palette.coverBlurBrightness, saturation: palette.coverBlurSaturation })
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

  if (cardStyle === 'quote') {
    // Dedicated Editorial Lyric Quote Card (کارت استوری شعر) across 9:16, 1:1, and 16:9
    const padX = format === 'landscape' ? 128 : 92;
    const dockW = W - padX * 2;
    const dockH = format === 'story' ? (includeQr ? 168 : 108) : (includeQr ? 132 : 90);
    const dockX = padX;
    const dockY = H - dockH - (format === 'story' ? 104 : 68);
    const qrBoxSize = format === 'story' ? 128 : 100;
    const qrX = dockX + 18;
    const qrY = Math.round(dockY + (dockH - qrBoxSize) / 2);

    const thumbSize = format === 'story' ? 148 : 118;
    const thumbRadius = 24;
    const headerY = format === 'story' ? 176 : format === 'square' ? 96 : 104;
    const thumbX = W - padX - thumbSize;
    const headerTextRight = thumbX - 30;
    const maxHeaderChars = format === 'landscape' ? 40 : 22;
    const headerTitle = wrapEditorialLines(title, maxHeaderChars, 1)[0] || title;
    const headerSub = wrapEditorialLines(subtitle, maxHeaderChars + 6, 1)[0] || subtitle;

    const maxQuoteChars = format === 'landscape' ? 38 : 24;
    const expandedQuoteLines: string[] = [];
    for (const rawLine of normalizedLyrics) {
      const wrapped = wrapEditorialLines(rawLine, maxQuoteChars, 2);
      for (const wl of wrapped) {
        expandedQuoteLines.push(wl);
        if (expandedQuoteLines.length >= 4) break;
      }
      if (expandedQuoteLines.length >= 4) break;
    }

    const qCount = Math.max(1, expandedQuoteLines.length);
    const qFontSize =
      format === 'story'
        ? qCount <= 2 ? 58 : 48
        : format === 'square'
          ? qCount <= 2 ? 48 : 40
          : qCount <= 2 ? 52 : 44;
    const qLineStep = Math.round(qFontSize * 1.62);
    const quoteRegionTop = headerY + thumbSize + (format === 'story' ? 76 : 48);
    const quoteRegionBottom = dockY - (format === 'story' ? 70 : 44);
    const quoteMidY = Math.round((quoteRegionTop + quoteRegionBottom) / 2);
    const totalQuoteH = (qCount - 1) * qLineStep;
    const firstQuoteY = Math.round(quoteMidY - totalQuoteH / 2 + qFontSize * 0.34);
    const quoteFramePad = format === 'story' ? 90 : 62;
    const topRuleY = Math.max(quoteRegionTop + 10, firstQuoteY - qFontSize - quoteFramePad * 0.6);
    const botRuleY = Math.min(quoteRegionBottom - 10, firstQuoteY + totalQuoteH + quoteFramePad * 0.85);

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        ${embeddedFontStyle}
        <defs>
          <radialGradient id="gA" cx="80%" cy="18%" r="68%">
            <stop offset="0%" stop-color="${palette.ambientWash}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="18%" cy="84%" r="62%">
            <stop offset="0%" stop-color="${palette.ambientSecondary}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="46%" stop-color="${palette.overlayMid}"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <rect x="${thumbX}" y="${headerY}" width="${thumbSize}" height="${thumbSize}" rx="${thumbRadius}" fill="${palette.bgHex}" stroke="${palette.artRim}" stroke-width="1.5"/>
        <text x="${headerTextRight}" y="${headerY + Math.round(thumbSize * 0.36)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(900)} font-size="${format === 'story' ? 38 : 32}" fill="${palette.titleColor}">${escapeXml(headerTitle)}</text>
        <text x="${headerTextRight}" y="${headerY + Math.round(thumbSize * 0.74)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(600)} font-size="${format === 'story' ? 27 : 23}" fill="${palette.subtitleColor}">${escapeXml(headerSub)}</text>
        <rect x="${Math.round(W / 2 - 44)}" y="${Math.round(topRuleY)}" width="88" height="4" rx="2" fill="${palette.accentBar}"/>
        ${expandedQuoteLines
          .map(
            (ql, idx) =>
              `<text x="${Math.round(W / 2)}" y="${firstQuoteY + idx * qLineStep}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(700)} font-size="${qFontSize}" fill="${palette.titleColor}">${escapeXml(ql)}</text>`,
          )
          .join('')}
        <line x1="${Math.round(W / 2 - 84)}" y1="${Math.round(botRuleY)}" x2="${Math.round(W / 2 + 84)}" y2="${Math.round(botRuleY)}" stroke="${palette.hairline}" stroke-width="1.5"/>
        <rect x="${dockX}" y="${dockY}" width="${dockW}" height="${dockH}" rx="26" fill="${palette.dockBg}" stroke="${palette.dockBorder}" stroke-width="1.5"/>
        ${
          includeQr
            ? `<text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.42)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="${format === 'story' ? 30 : 25}" fill="${palette.titleColor}">${escapeXml(`شنیدن در ${siteName}`)}</text>
               <text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.72)}" text-anchor="end" direction="ltr" ${vazirFontAttrs(500)} font-size="${format === 'story' ? 22 : 19}" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>`
            : `<text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="${format === 'story' ? 28 : 24}" fill="${palette.titleColor}">${escapeXml(`پخش آنلاین در ${siteName}`)}</text>
               <text x="${dockX + 36}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="start" direction="ltr" ${vazirFontAttrs(500)} font-size="${format === 'story' ? 22 : 19}" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>`
        }
      </svg>`,
    );

    const [miniCover, qrPng] = await Promise.all([
      buildHeroCoverComposite(thumbSize, thumbRadius, coverBytes, logoBuf, palette),
      includeQr
        ? renderKhimeQrPng({
            url: opts.shareUrl,
            size: 280,
            theme,
            withFrame: false,
            surface: palette.qrSurface,
          })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    composites.push({ input: miniCover, top: headerY, left: thumbX });
    if (qrPng && includeQr) {
      const qrRounded = await roundPngBuffer(qrPng, qrBoxSize, 16);
      composites.push({ input: qrRounded, top: qrY, left: qrX });
    }
  } else if (format === 'story') {
    const hasLyric = normalizedLyrics.length > 0;
    const artSize = hasLyric ? 760 : 840;
    const artX = Math.round((W - artSize) / 2);
    const artY = hasLyric ? 226 : 292;
    const artRadius = 38;

    const titleLines = wrapEditorialLines(title, 22, 2);
    const titleSize = titleLines.length > 1 ? 58 : 66;
    const titleLineH = titleLines.length > 1 ? 82 : 88;
    const titleTop = artY + artSize + (hasLyric ? 78 : 96);
    const artistY = titleTop + titleLines.length * titleLineH + 22;
    const subLines = wrapEditorialLines(subtitle, 34, 1);

    const dockW = 860;
    const dockH = includeQr ? 168 : 108;
    const dockX = Math.round((W - dockW) / 2);
    const dockY = H - dockH - 112;
    const qrBoxSize = 128;
    const qrX = dockX + 20;
    const qrY = Math.round(dockY + (dockH - qrBoxSize) / 2);

    const logoTopSz = 42;
    const topY = hasLyric ? 132 : 168;

    let lyricSvg = '';
    if (hasLyric) {
      const qCenterY = artistY + 148;
      const lineW = 140;
      const l1 = wrapEditorialLines(normalizedLyrics[0] || '', 38, 1)[0] || '';
      const l2 = normalizedLyrics[1] ? wrapEditorialLines(normalizedLyrics[1], 38, 1)[0] || '' : '';
      lyricSvg = `
        <line x1="${W / 2 - lineW / 2}" y1="${qCenterY - 78}" x2="${W / 2 + lineW / 2}" y2="${qCenterY - 78}" stroke="${palette.hairline}" stroke-width="1.5"/>
        ${
          l2
            ? `<text x="${W / 2}" y="${qCenterY - 22}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(500)} font-size="31" fill="${palette.lyricColor}">${escapeXml(l1)}</text>
               <text x="${W / 2}" y="${qCenterY + 30}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(500)} font-size="31" fill="${palette.lyricColor}">${escapeXml(l2)}</text>`
            : `<text x="${W / 2}" y="${qCenterY + 4}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(500)} font-size="32" fill="${palette.lyricColor}">${escapeXml(l1)}</text>`
        }
        <line x1="${W / 2 - lineW / 2}" y1="${qCenterY + 78}" x2="${W / 2 + lineW / 2}" y2="${qCenterY + 78}" stroke="${palette.hairline}" stroke-width="1.5"/>`;
    }

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        ${embeddedFontStyle}
        <defs>
          <radialGradient id="gA" cx="80%" cy="18%" r="68%">
            <stop offset="0%" stop-color="${palette.ambientWash}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="18%" cy="84%" r="62%">
            <stop offset="0%" stop-color="${palette.ambientSecondary}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="46%" stop-color="${palette.overlayMid}"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-22%" y="-22%" width="144%" height="144%">
            <feDropShadow dx="0" dy="30" stdDeviation="38" flood-color="${palette.artShadowColor}" flood-opacity="${palette.artShadowOpacity}"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <text x="${W / 2 - (logoBuf ? 2 : 0)}" y="${topY + 11}" text-anchor="${logoBuf ? 'start' : 'middle'}" direction="rtl" ${vazirFontAttrs(700)} font-size="31" fill="${palette.brandColor}">${escapeXml(siteName)}</text>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="${artRadius}" fill="${palette.bgHex}" filter="url(#heroShadow)"/>
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${W / 2}" y="${titleTop + 56 + idx * titleLineH}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(900)} font-size="${titleSize}" fill="${palette.titleColor}">${escapeXml(line)}</text>`,
          )
          .join('')}
        ${
          subLines[0]
            ? `<text x="${W / 2}" y="${artistY + 34}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(600)} font-size="36" fill="${palette.subtitleColor}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        ${lyricSvg}
        <rect x="${dockX}" y="${dockY}" width="${dockW}" height="${dockH}" rx="28" fill="${palette.dockBg}" stroke="${palette.dockBorder}" stroke-width="1.5"/>
        ${
          includeQr
            ? `<text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.42)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="30" fill="${palette.titleColor}">${escapeXml(`شنیدن در ${siteName}`)}</text>
               <text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.72)}" text-anchor="end" direction="ltr" ${vazirFontAttrs(500)} font-size="22" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>`
            : `<text x="${dockX + dockW - 36}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="28" fill="${palette.titleColor}">${escapeXml(`پخش آنلاین در ${siteName}`)}</text>
               <text x="${dockX + 36}" y="${Math.round(dockY + dockH * 0.56)}" text-anchor="start" direction="ltr" ${vazirFontAttrs(500)} font-size="22" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>`
        }
      </svg>`,
    );

    const [heroCover, hairlineSvg, topLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, artRadius, coverBytes, logoBuf, palette),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="${artRadius}" fill="none" stroke="${palette.artRim}" stroke-width="1.5"/>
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
        ? renderKhimeQrPng({
            url: opts.shareUrl,
            size: 280,
            theme,
            withFrame: false,
            surface: palette.qrSurface,
          })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    if (topLogoResized) {
      composites.push({
        input: topLogoResized,
        top: Math.round(topY - logoTopSz / 2),
        left: Math.round(W / 2 + 16),
      });
    }
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (qrPng && includeQr) {
      const qrRounded = await roundPngBuffer(qrPng, qrBoxSize, 18);
      composites.push({ input: qrRounded, top: qrY, left: qrX });
    }
  } else if (format === 'square') {
    const artSize = 588;
    const artX = Math.round((W - artSize) / 2);
    const artY = 92;
    const artRadius = 32;

    const titleLines = wrapEditorialLines(title, 28, 1);
    const subLines = wrapEditorialLines(subtitle, 38, 1);

    const dockX = 78;
    const dockW = W - dockX * 2;
    const dockH = includeQr ? 124 : 86;
    const dockY = H - dockH - 64;
    const qrBoxSize = 96;
    const qrX = dockX + 14;
    const qrY = Math.round(dockY + (dockH - qrBoxSize) / 2);
    const textX = dockX + dockW - (logoBuf ? 92 : 32);

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        ${embeddedFontStyle}
        <defs>
          <radialGradient id="gA" cx="80%" cy="18%" r="68%">
            <stop offset="0%" stop-color="${palette.ambientWash}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="18%" cy="84%" r="62%">
            <stop offset="0%" stop-color="${palette.ambientSecondary}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="46%" stop-color="${palette.overlayMid}"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-22%" y="-22%" width="144%" height="144%">
            <feDropShadow dx="0" dy="24" stdDeviation="30" flood-color="${palette.artShadowColor}" flood-opacity="${palette.artShadowOpacity}"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="${artRadius}" fill="${palette.bgHex}" filter="url(#heroShadow)"/>
        ${
          titleLines[0]
            ? `<text x="${W / 2}" y="${artY + artSize + 92}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(900)} font-size="46" fill="${palette.titleColor}">${escapeXml(titleLines[0])}</text>`
            : ''
        }
        ${
          subLines[0]
            ? `<text x="${W / 2}" y="${artY + artSize + 148}" text-anchor="middle" direction="rtl" ${vazirFontAttrs(600)} font-size="28" fill="${palette.subtitleColor}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        <rect x="${dockX}" y="${dockY}" width="${dockW}" height="${dockH}" rx="24" fill="${palette.dockBg}" stroke="${palette.dockBorder}" stroke-width="1.5"/>
        <text x="${textX}" y="${Math.round(dockY + dockH * 0.43)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="25" fill="${palette.titleColor}">${escapeXml(siteName)}</text>
        <text x="${textX}" y="${Math.round(dockY + dockH * 0.74)}" text-anchor="end" direction="ltr" ${vazirFontAttrs(500)} font-size="19" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>
      </svg>`,
    );

    const [heroCover, hairlineSvg, dockLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, artRadius, coverBytes, logoBuf, palette),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="${artRadius}" fill="none" stroke="${palette.artRim}" stroke-width="1.5"/>
          </svg>`,
        ),
      ),
      logoBuf
        ? sharp(logoBuf)
            .resize(44, 44, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer()
        : Promise.resolve(null),
      includeQr
        ? renderKhimeQrPng({
            url: opts.shareUrl,
            size: 240,
            theme,
            withFrame: false,
            surface: palette.qrSurface,
          })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (dockLogoResized) {
      composites.push({
        input: dockLogoResized,
        top: Math.round(dockY + (dockH - 44) / 2),
        left: dockX + dockW - 72,
      });
    }
    if (qrPng && includeQr) {
      const qrRounded = await roundPngBuffer(qrPng, qrBoxSize, 14);
      composites.push({ input: qrRounded, top: qrY, left: qrX });
    }
  } else {
    // ── 16:9 LANDSCAPE (1920 × 1080) ────────────────────────────────
    const artSize = 740;
    const artX = W - artSize - 124;
    const artY = Math.round((H - artSize) / 2);
    const artRadius = 38;
    const colRight = artX - 96;

    const titleLines = wrapEditorialLines(title, 20, 2);
    const titleSize = titleLines.length > 1 ? 64 : 74;
    const artistY = 318 + titleLines.length * 96 + 22;
    const subLines = wrapEditorialLines(subtitle, 30, 1);

    const footY = artY + artSize - (includeQr ? 132 : 58);
    const qrBoxSize = 132;
    const qrX = 116;
    const qrY = artY + artSize - qrBoxSize;

    const bgAndTextSvg = Buffer.from(
      `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
        ${embeddedFontStyle}
        <defs>
          <radialGradient id="gA" cx="80%" cy="18%" r="68%">
            <stop offset="0%" stop-color="${palette.ambientWash}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <radialGradient id="gB" cx="18%" cy="84%" r="62%">
            <stop offset="0%" stop-color="${palette.ambientSecondary}"/>
            <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
          </radialGradient>
          <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.overlayTop}"/>
            <stop offset="46%" stop-color="${palette.overlayMid}"/>
            <stop offset="100%" stop-color="${palette.overlayBottom}"/>
          </linearGradient>
          <filter id="heroShadow" x="-22%" y="-22%" width="144%" height="144%">
            <feDropShadow dx="0" dy="28" stdDeviation="34" flood-color="${palette.artShadowColor}" flood-opacity="${palette.artShadowOpacity}"/>
          </filter>
        </defs>
        <rect width="${W}" height="${H}" fill="url(#gA)"/>
        <rect width="${W}" height="${H}" fill="url(#gB)"/>
        <rect width="${W}" height="${H}" fill="url(#shade)"/>
        <rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="${artRadius}" fill="${palette.bgHex}" filter="url(#heroShadow)"/>
        <text x="${colRight - (logoBuf ? 66 : 0)}" y="204" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="33" fill="${palette.brandColor}">${escapeXml(siteName)}</text>
        <rect x="${colRight - 72}" y="258" width="72" height="4" rx="2" fill="${palette.accentBar}"/>
        ${titleLines
          .map(
            (line, idx) =>
              `<text x="${colRight}" y="${378 + idx * 96}" text-anchor="start" direction="rtl" ${vazirFontAttrs(900)} font-size="${titleSize}" fill="${palette.titleColor}">${escapeXml(line)}</text>`,
          )
          .join('')}
        ${
          subLines[0]
            ? `<text x="${colRight}" y="${artistY + 40}" text-anchor="start" direction="rtl" ${vazirFontAttrs(600)} font-size="40" fill="${palette.subtitleColor}">${escapeXml(subLines[0])}</text>`
            : ''
        }
        ${normalizedLyrics
          .map(
            (l, idx) =>
              `<text x="${colRight}" y="${artistY + 116 + idx * 50}" text-anchor="start" direction="rtl" ${vazirFontAttrs(400)} font-size="29" fill="${palette.lyricColor}">${escapeXml(wrapEditorialLines(l, 42, 1)[0] || '')}</text>`,
          )
          .join('')}
        <line x1="116" y1="${footY - 30}" x2="${colRight}" y2="${footY - 30}" stroke="${palette.hairline}" stroke-width="1.5"/>
        <text x="${colRight}" y="${footY + (includeQr ? 44 : 10)}" text-anchor="start" direction="rtl" ${vazirFontAttrs(700)} font-size="27" fill="${palette.titleColor}">شنیدن آنلاین در ${escapeXml(siteName)}</text>
        <text x="${colRight}" y="${footY + (includeQr ? 88 : 50)}" text-anchor="end" direction="ltr" ${vazirFontAttrs(500)} font-size="23" fill="${palette.hostColor}">${escapeXml(displayHost)}</text>
      </svg>`,
    );

    const [heroCover, hairlineSvg, topLogoResized, qrPng] = await Promise.all([
      buildHeroCoverComposite(artSize, artRadius, coverBytes, logoBuf, palette),
      Promise.resolve(
        Buffer.from(
          `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
            <rect x="${artX + 0.75}" y="${artY + 0.75}" width="${artSize - 1.5}" height="${artSize - 1.5}" rx="${artRadius}" fill="none" stroke="${palette.artRim}" stroke-width="1.5"/>
          </svg>`,
        ),
      ),
      logoBuf
        ? sharp(logoBuf)
            .resize(50, 50, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer()
        : Promise.resolve(null),
      includeQr
        ? renderKhimeQrPng({
            url: opts.shareUrl,
            size: 280,
            theme,
            withFrame: false,
            surface: palette.qrSurface,
          })
        : Promise.resolve(null),
    ]);

    composites.push({ input: bgAndTextSvg, top: 0, left: 0 });
    if (topLogoResized) {
      composites.push({ input: topLogoResized, top: 168, left: colRight - 50 });
    }
    composites.push({ input: heroCover, top: artY, left: artX });
    composites.push({ input: hairlineSvg, top: 0, left: 0 });
    if (qrPng && includeQr) {
      const qrRounded = await roundPngBuffer(qrPng, qrBoxSize, 18);
      composites.push({ input: qrRounded, top: qrY, left: qrX });
    }
  }

  const out = await sharp(baseBuffer).composite(composites).png({ compressionLevel: 8 }).toBuffer();

  storyCache.set(fullKey, out);
  return out;
}
