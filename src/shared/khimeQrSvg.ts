import QRCode from 'qrcode';

export type KhimeCardThemeId = 'emerald' | 'obsidian' | 'gold';

export interface KhimeQrSvgOptions {
  url: string;
  size?: number;
  theme?: KhimeCardThemeId;
  /** Safe base64 data URI (e.g. data:image/png;base64,...) of the Khime center logo. */
  centerLogoDataUri?: string | null;
  /** Optional rounded outer frame padding & background. Defaults to true. */
  withFrame?: boolean;
}

type QrPalette = {
  bg: string;
  frameStroke: string;
  gradStart: string;
  gradEnd: string;
  finderFrame: string;
  finderPupil: string;
  medallionBg: string;
  medallionRing: string;
  fallbackLogoFill: string;
};

const QR_PALETTES: Record<KhimeCardThemeId, QrPalette> = {
  emerald: {
    bg: '#ffffff',
    frameStroke: '#99f6e4',
    gradStart: '#042f2e',
    gradEnd: '#0f766e',
    finderFrame: '#042f2e',
    finderPupil: '#0d9488',
    medallionBg: '#061617',
    medallionRing: '#2dd4bf',
    fallbackLogoFill: '#2fffe1',
  },
  obsidian: {
    bg: '#ffffff',
    frameStroke: '#cbd5e1',
    gradStart: '#090d14',
    gradEnd: '#334155',
    finderFrame: '#090d14',
    finderPupil: '#0d9488',
    medallionBg: '#0a0d12',
    medallionRing: '#5eead4',
    fallbackLogoFill: '#5eead4',
  },
  gold: {
    bg: '#ffffff',
    frameStroke: '#fde68a',
    gradStart: '#271503',
    gradEnd: '#854d0e',
    finderFrame: '#291704',
    finderPupil: '#d97706',
    medallionBg: '#140c03',
    medallionRing: '#fbbf24',
    fallbackLogoFill: '#fcd34d',
  },
};

function sanitizeLogoDataUri(raw: string | null | undefined): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[a-zA-Z0-9+/=]+$/i.test(s)) {
    return s;
  }
  return null;
}

function escapeXmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isInFinderPattern(row: number, col: number, size: number): boolean {
  const inTopLeft = row < 7 && col < 7;
  const inTopRight = row < 7 && col >= size - 7;
  const inBottomLeft = row >= size - 7 && col < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

/**
 * Generates an editorial, scannable Khime-branded QR SVG with Error Correction H (30%),
 * custom rounded Khime gradient modules, sculpted finder eyes, and the Khime emblem in
 * the exact dead center. Works identically in browser canvas and Node sharp pipelines.
 */
export function buildKhimeBrandedQrSvg(opts: KhimeQrSvgOptions): string {
  const target = String(opts.url || '').trim() || 'https://web.khime.app';
  const size = Math.max(128, Math.min(1024, Math.round(opts.size || 512)));
  const theme: KhimeCardThemeId = opts.theme && opts.theme in QR_PALETTES ? opts.theme : 'emerald';
  const palette = QR_PALETTES[theme];
  const withFrame = opts.withFrame !== false;

  const qr = QRCode.create(target, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const modules = qr.modules;

  // Quiet zone of ~1.75 modules on each side so scanners detect bounds effortlessly
  const quietModules = 1.6;
  const unit = size / (n + quietModules * 2);
  const offset = quietModules * unit;

  // Safe center knockout zone strictly well inside EC-H 30% tolerance (~15% radius from center)
  const centerIdx = n / 2;
  const cutoutHalfModules = Math.max(3.2, n * 0.145);

  const rects: string[] = [];
  const modSize = unit * 0.86;
  const modPad = (unit - modSize) / 2;
  const modRx = +(modSize * 0.34).toFixed(2);

  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!modules.get(r, c)) continue;
      if (isInFinderPattern(r, c, n)) continue;

      const distR = Math.abs(r + 0.5 - centerIdx);
      const distC = Math.abs(c + 0.5 - centerIdx);
      if (distR * distR + distC * distC < cutoutHalfModules * cutoutHalfModules) {
        continue;
      }

      const x = +(offset + c * unit + modPad).toFixed(2);
      const y = +(offset + r * unit + modPad).toFixed(2);
      rects.push(`<rect x="${x}" y="${y}" width="${modSize.toFixed(2)}" height="${modSize.toFixed(2)}" rx="${modRx}"/>`);
    }
  }

  // Sculpted Khime finder eyes at top-left, top-right, bottom-left
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];
  const finderSvg = finderOrigins
    .map(([fr, fc]) => {
      const fx = offset + fc * unit;
      const fy = offset + fr * unit;
      const outerSize = 7 * unit;
      const ringStroke = unit;
      const ringInset = ringStroke / 2;
      const outerRx = +(unit * 1.85).toFixed(2);
      const pupilSize = 3 * unit;
      const pupilX = +(fx + 2 * unit).toFixed(2);
      const pupilY = +(fy + 2 * unit).toFixed(2);
      const pupilRx = +(unit * 0.88).toFixed(2);
      return [
        `<rect x="${(fx + ringInset).toFixed(2)}" y="${(fy + ringInset).toFixed(2)}" width="${(outerSize - ringStroke).toFixed(2)}" height="${(outerSize - ringStroke).toFixed(2)}" rx="${outerRx}" fill="none" stroke="${palette.finderFrame}" stroke-width="${ringStroke.toFixed(2)}"/>`,
        `<rect x="${pupilX}" y="${pupilY}" width="${pupilSize.toFixed(2)}" height="${pupilSize.toFixed(2)}" rx="${pupilRx}" fill="${palette.finderPupil}"/>`,
      ].join('');
    })
    .join('');

  // Center Khime emblem medallion
  const cx = +(size / 2).toFixed(2);
  const cy = +(size / 2).toFixed(2);
  const medallionR = +(cutoutHalfModules * unit * 0.84).toFixed(2);
  const haloR = +(medallionR + Math.max(3, size * 0.012)).toFixed(2);
  const logoUri = sanitizeLogoDataUri(opts.centerLogoDataUri);

  let centerLogoMarkup: string;
  if (logoUri) {
    const imgSize = +(medallionR * 1.48).toFixed(2);
    const imgX = +(cx - imgSize / 2).toFixed(2);
    const imgY = +(cy - imgSize / 2).toFixed(2);
    centerLogoMarkup = `<image href="${escapeXmlAttr(logoUri)}" x="${imgX}" y="${imgY}" width="${imgSize}" height="${imgSize}" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    // Crisp vector Khime tent + flag + equalizer fallback when no raster URI is passed
    const s = medallionR * 0.0155;
    centerLogoMarkup = `<g transform="translate(${cx}, ${cy}) scale(${s.toFixed(4)}) translate(-50, -52)" fill="url(#khimeLogoGrad)">
      <path d="M50 8 C50 8 53 6 57 7.5 C61 9 64 12 69 11 C66 15 62 17 57 16.5 C53.5 16 51.5 17 50 18.5 L50 28 C58 40 78 52 84 74 C85.5 80 84 87 80 92 C80 82 77 73 70 65 C62 56 54 50 50 42 C46 50 38 56 30 65 C23 73 20 82 20 92 C16 87 14.5 80 16 74 C22 52 42 40 50 28 L50 6 Z"/>
      <circle cx="50" cy="6" r="2.6"/>
      <rect x="48.2" y="54" width="3.6" height="34" rx="1.8"/>
      <rect x="40.5" y="61" width="3.4" height="22" rx="1.7"/>
      <rect x="56.1" y="61" width="3.4" height="22" rx="1.7"/>
      <rect x="33" y="66" width="3.2" height="13" rx="1.6"/>
      <rect x="63.8" y="66" width="3.2" height="13" rx="1.6"/>
    </g>`;
  }

  const cardRx = withFrame ? +(size * 0.075).toFixed(2) : 0;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="geometricPrecision">
  <defs>
    <linearGradient id="khimeQrModGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.gradStart}"/>
      <stop offset="100%" stop-color="${palette.gradEnd}"/>
    </linearGradient>
    <linearGradient id="khimeLogoGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#7efce8"/>
      <stop offset="100%" stop-color="${palette.fallbackLogoFill}"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${cardRx}" fill="${palette.bg}"/>
  ${withFrame ? `<rect x="1.5" y="1.5" width="${size - 3}" height="${size - 3}" rx="${Math.max(0, cardRx - 1.5)}" fill="none" stroke="${palette.frameStroke}" stroke-width="2"/>` : ''}
  <g fill="url(#khimeQrModGrad)">${rects.join('')}</g>
  ${finderSvg}
  <circle cx="${cx}" cy="${cy}" r="${haloR}" fill="${palette.bg}"/>
  <circle cx="${cx}" cy="${cy}" r="${medallionR}" fill="${palette.medallionBg}" stroke="${palette.medallionRing}" stroke-width="${Math.max(1.5, size * 0.006).toFixed(2)}"/>
  ${centerLogoMarkup}
</svg>`;
}
