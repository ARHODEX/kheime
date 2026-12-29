import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { buildKhimeBrandedQrSvg, type KhimeCardThemeId } from '../../src/shared/khimeQrSvg';

export type { KhimeCardThemeId };

let cachedLogoDataUri: string | null | undefined;
let cachedLogoPngBuf: Buffer | null | undefined;

const QR_CACHE_MAX = 240;
const QR_CACHE_TTL_MS = 30 * 60 * 1000;
const qrPngCache = new Map<string, { buf: Buffer; at: number }>();

export function normalizeCardTheme(raw: unknown): KhimeCardThemeId {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'obsidian' || v === 'dark' || v === 'black') return 'obsidian';
  if (v === 'gold' || v === 'haram') return 'gold';
  return 'emerald';
}

export function clampQrSize(raw: unknown, fallback = 512): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(160, Math.min(1024, Math.round(n)));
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
      .resize(140, 140, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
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

export async function renderKhimeQrSvg(opts: {
  url: string;
  size?: number;
  theme?: KhimeCardThemeId;
  withFrame?: boolean;
}): Promise<string> {
  const logoUri = await loadKhimeLogoDataUri();
  return buildKhimeBrandedQrSvg({
    url: opts.url,
    size: clampQrSize(opts.size, 512),
    theme: opts.theme || 'emerald',
    centerLogoDataUri: logoUri,
    withFrame: opts.withFrame !== false,
  });
}

export async function renderKhimeQrPng(opts: {
  url: string;
  size?: number;
  theme?: KhimeCardThemeId;
  withFrame?: boolean;
}): Promise<Buffer> {
  const size = clampQrSize(opts.size, 512);
  const theme = opts.theme || 'emerald';
  const withFrame = opts.withFrame !== false;
  const cacheKey = `${theme}:${size}:${withFrame ? 1 : 0}:${opts.url}`;

  const hit = qrPngCache.get(cacheKey);
  if (hit && Date.now() - hit.at < QR_CACHE_TTL_MS) {
    return hit.buf;
  }

  const svg = await renderKhimeQrSvg({ url: opts.url, size, theme, withFrame });
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 8 }).toBuffer();

  if (qrPngCache.size >= QR_CACHE_MAX) {
    const oldest = qrPngCache.keys().next().value;
    if (oldest) qrPngCache.delete(oldest);
  }
  qrPngCache.set(cacheKey, { buf: png, at: Date.now() });
  return png;
}
