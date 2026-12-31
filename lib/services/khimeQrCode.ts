import '../utils/initFontConfig';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import {
  buildKhimeBrandedQrSvg,
  type KhimeCardThemeId,
  type KhimeQrSurface,
} from '../../src/shared/khimeQrSvg';
import { BoundedBufferCache, configureSharpMemoryLimits } from '../utils/sharpConfig';

configureSharpMemoryLimits();

export type { KhimeCardThemeId, KhimeQrSurface };

let cachedLogoDataUri: string | null | undefined;
let cachedLogoPngBuf: Buffer | null | undefined;
let cachedQrFontCss: string | null = null;

const qrPngCache = new BoundedBufferCache({
  maxItems: 48,
  maxBytes: 4 * 1024 * 1024,
  ttlMs: 15 * 60 * 1000,
});

export function normalizeCardTheme(raw: unknown): KhimeCardThemeId {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'obsidian' || v === 'dark' || v === 'black') return 'obsidian';
  if (v === 'gold' || v === 'haram') return 'gold';
  if (v === 'pearl' || v === 'light' || v === 'white') return 'pearl';
  return 'emerald';
}

export function normalizeQrSurface(raw: unknown, fallback: KhimeQrSurface = 'light'): KhimeQrSurface {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'dark' || v === 'night') return 'dark';
  if (v === 'transparent' || v === 'clear' || v === 'none') return 'transparent';
  if (v === 'light' || v === 'white' || v === 'pearl') return 'light';
  return fallback;
}

export function clampQrSize(raw: unknown, fallback = 512): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(160, Math.min(1024, Math.round(n)));
}

function getEmbeddedQrVazirmatnCss(): string {
  if (cachedQrFontCss !== null) return cachedQrFontCss;
  const weights: Array<[number, string, string]> = [
    [500, 'KhimeQrVazir', 'Vazirmatn-Medium.ttf'],
    [700, 'KhimeQrVazir', 'Vazirmatn-Bold.ttf'],
  ];
  const rules: string[] = [];
  for (const [weight, family, fileName] of weights) {
    const candidates = [
      path.resolve(process.cwd(), 'public', 'fonts', fileName),
      path.resolve(process.cwd(), 'assets', fileName),
    ];
    for (const fp of candidates) {
      try {
        if (fs.existsSync(fp)) {
          const b64 = fs.readFileSync(fp).toString('base64');
          rules.push(
            `@font-face { font-family: '${family}'; src: url('data:font/ttf;base64,${b64}') format('truetype'); font-weight: ${weight}; font-style: normal; }`,
          );
          break;
        }
      } catch {
        /* ignore */
      }
    }
  }
  cachedQrFontCss = rules.length > 0 ? `<style>${rules.join('\n')}</style>` : '';
  return cachedQrFontCss;
}

function findKhimeLogoPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'public/khime.png'),
    path.resolve(process.cwd(), 'dist/khime.png'),
    path.resolve(process.cwd(), 'khime.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export async function loadKhimeLogoBuffer(): Promise<Buffer | null> {
  if (cachedLogoPngBuf !== undefined) return cachedLogoPngBuf;
  const p = findKhimeLogoPath();
  if (!p) {
    cachedLogoPngBuf = null;
    return null;
  }
  try {
    const raw = fs.readFileSync(p);
    cachedLogoPngBuf = await sharp(raw)
      .resize(160, 160, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return cachedLogoPngBuf;
  } catch {
    cachedLogoPngBuf = null;
    return null;
  }
}

export async function loadKhimeLogoDataUri(): Promise<string | null> {
  if (cachedLogoDataUri !== undefined) return cachedLogoDataUri;
  const buf = await loadKhimeLogoBuffer();
  cachedLogoDataUri = buf ? `data:image/png;base64,${buf.toString('base64')}` : null;
  return cachedLogoDataUri;
}

export interface RenderKhimeQrOptions {
  url: string;
  size?: number;
  theme?: KhimeCardThemeId;
  withFrame?: boolean;
  surface?: KhimeQrSurface;
  caption?: string | null;
  subcaption?: string | null;
}

export async function renderKhimeQrSvg(
  opts: RenderKhimeQrOptions,
  internal?: { forRasterPng?: boolean },
): Promise<string> {
  const logoUri = await loadKhimeLogoDataUri();
  const hasCaption = Boolean(opts.withFrame !== false && (opts.caption || opts.subcaption));
  const useEmbeddedCss = hasCaption && !internal?.forRasterPng;
  const embeddedFontCss = useEmbeddedCss ? getEmbeddedQrVazirmatnCss() : null;
  const captionFontFamily = embeddedFontCss ? 'KhimeQrVazir' : 'Vazirmatn, sans-serif';

  return buildKhimeBrandedQrSvg({
    url: opts.url,
    size: clampQrSize(opts.size, 512),
    theme: opts.theme || 'emerald',
    centerLogoDataUri: logoUri,
    withFrame: opts.withFrame !== false,
    surface: opts.surface || 'light',
    caption: opts.caption || null,
    subcaption: opts.subcaption || null,
    embeddedFontCss,
    captionFontFamily,
  });
}

export async function renderKhimeQrPng(opts: RenderKhimeQrOptions): Promise<Buffer> {
  const size = clampQrSize(opts.size, 512);
  const theme = opts.theme || 'emerald';
  const withFrame = opts.withFrame !== false;
  const surface = opts.surface || 'light';
  const caption = withFrame && opts.caption ? String(opts.caption).trim() : '';
  const subcaption = withFrame && opts.subcaption ? String(opts.subcaption).trim() : '';
  const cacheKey = `fc-v2:${theme}:${surface}:${size}:${withFrame ? 1 : 0}:${caption}:${subcaption}:${opts.url}`;

  const hit = qrPngCache.get(cacheKey);
  if (hit) return hit;

  const svg = await renderKhimeQrSvg(
    { url: opts.url, size, theme, withFrame, surface, caption, subcaption },
    { forRasterPng: true },
  );
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 8 }).toBuffer();

  qrPngCache.set(cacheKey, png);
  return png;
}
