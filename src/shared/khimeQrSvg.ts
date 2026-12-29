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
  bgEdgeTint: string;
  frameStroke: string;
  frameGlow: string;
  modGradStart: string;
  modGradMid: string;
  modGradEnd: string;
  finderOuterStart: string;
  finderOuterEnd: string;
  finderPupilStart: string;
  finderPupilEnd: string;
  centerAura: string;
  fallbackLogoTop: string;
  fallbackLogoBottom: string;
};

const QR_PALETTES: Record<KhimeCardThemeId, QrPalette> = {
  emerald: {
    bg: '#03090a',
    bgEdgeTint: 'rgba(13, 148, 136, 0.22)',
    frameStroke: '#2fffe1',
    frameGlow: '#14f1d9',
    modGradStart: '#3effea',
    modGradMid: '#18e6cc',
    modGradEnd: '#06c4ad',
    finderOuterStart: '#38ffe6',
    finderOuterEnd: '#0ad1b8',
    finderPupilStart: '#2effe1',
    finderPupilEnd: '#0bbca6',
    centerAura: 'rgba(22, 240, 214, 0.16)',
    fallbackLogoTop: '#6effef',
    fallbackLogoBottom: '#07cbb4',
  },
  obsidian: {
    bg: '#06070a',
    bgEdgeTint: 'rgba(148, 163, 184, 0.16)',
    frameStroke: '#e2e8f0',
    frameGlow: '#94a3b8',
    modGradStart: '#f8fafc',
    modGradMid: '#cbd5e1',
    modGradEnd: '#94a3b8',
    finderOuterStart: '#ffffff',
    finderOuterEnd: '#cbd5e1',
    finderPupilStart: '#f1f5f9',
    finderPupilEnd: '#5eead4',
    centerAura: 'rgba(94, 234, 212, 0.14)',
    fallbackLogoTop: '#7fffe9',
    fallbackLogoBottom: '#14b8a6',
  },
  gold: {
    bg: '#0b0703',
    bgEdgeTint: 'rgba(245, 158, 11, 0.20)',
    frameStroke: '#fcd34d',
    frameGlow: '#f59e0b',
    modGradStart: '#fef08a',
    modGradMid: '#fbbf24',
    modGradEnd: '#d97706',
    finderOuterStart: '#fde68a',
    finderOuterEnd: '#f59e0b',
    finderPupilStart: '#fde047',
    finderPupilEnd: '#d97706',
    centerAura: 'rgba(251, 191, 36, 0.18)',
    fallbackLogoTop: '#fef08a',
    fallbackLogoBottom: '#d97706',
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

function buildRoundedCornerRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr: number,
  br: number,
  bl: number,
): string {
  const x2 = +(x + w).toFixed(2);
  const y2 = +(y + h).toFixed(2);
  const sx = +x.toFixed(2);
  const sy = +y.toFixed(2);

  const d: string[] = [];
  d.push(`M ${(x + tl).toFixed(2)} ${sy}`);
  d.push(`L ${(x2 - tr).toFixed(2)} ${sy}`);
  if (tr > 0) d.push(`A ${tr.toFixed(2)} ${tr.toFixed(2)} 0 0 1 ${x2} ${(y + tr).toFixed(2)}`);
  d.push(`L ${x2} ${(y2 - br).toFixed(2)}`);
  if (br > 0) d.push(`A ${br.toFixed(2)} ${br.toFixed(2)} 0 0 1 ${(x2 - br).toFixed(2)} ${y2}`);
  d.push(`L ${(x + bl).toFixed(2)} ${y2}`);
  if (bl > 0) d.push(`A ${bl.toFixed(2)} ${bl.toFixed(2)} 0 0 1 ${sx} ${(y2 - bl).toFixed(2)}`);
  d.push(`L ${sx} ${(y + tl).toFixed(2)}`);
  if (tl > 0) d.push(`A ${tl.toFixed(2)} ${tl.toFixed(2)} 0 0 1 ${(x + tl).toFixed(2)} ${sy}`);
  d.push('Z');
  return d.join(' ');
}

/**
 * Generates an organic, scannable Khime-branded QR SVG with Error Correction H (30%):
 * - Deep obsidian dark card with glowing Khime border
 * - Smooth liquid-connected luminous modules with exposed corner rounding & inner L-fillets
 * - Sculpted rounded finder eyes
 * - Clean centered Khime emblem resting directly inside the dark cavity (no white circle)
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

  // Generous quiet zone inside the glowing border so scanners isolate dark/cyan contrast reliably
  const quietModules = withFrame ? 2.6 : 1.75;
  const unit = size / (n + quietModules * 2);
  const offset = quietModules * unit;

  // Safe center cavity strictly inside EC-H 30% tolerance (~15% radius from center)
  const centerIdx = n / 2;
  const cutoutRadius = Math.max(3.4, n * 0.155);
  const cutoutR2 = cutoutRadius * cutoutRadius;

  const isDataOn = (r: number, c: number): boolean => {
    if (r < 0 || c < 0 || r >= n || c >= n) return false;
    if (isInFinderPattern(r, c, n)) return false;
    if (!modules.get(r, c)) return false;
    const dr = r + 0.5 - centerIdx;
    const dc = c + 0.5 - centerIdx;
    return dr * dr + dc * dc >= cutoutR2;
  };

  // Liquid connected module geometry:
  // Unconnected sides leave a clean dark channel (2 * gap); connected sides bridge seamlessly
  // plus subtle quadratic concave fillets inside inner L-turns.
  const gap = unit * 0.085;
  const cellSpan = unit - gap * 2;
  const rad = Math.min(cellSpan * 0.45, unit * 0.35);
  const bridgeEps = Math.max(0.18, unit * 0.025);
  const bridgeSpan = gap * 2 + bridgeEps * 2;
  const filletR = gap * 1.15;

  const parts: string[] = [];

  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!isDataOn(r, c)) continue;

      const up = isDataOn(r - 1, c);
      const right = isDataOn(r, c + 1);
      const down = isDataOn(r + 1, c);
      const left = isDataOn(r, c - 1);

      const x0 = offset + c * unit + gap;
      const y0 = offset + r * unit + gap;

      const tl = !up && !left ? rad : 0;
      const tr = !up && !right ? rad : 0;
      const br = !down && !right ? rad : 0;
      const bl = !down && !left ? rad : 0;

      parts.push(buildRoundedCornerRectPath(x0, y0, cellSpan, cellSpan, tl, tr, br, bl));

      // Horizontal bridge to right neighbor
      if (right) {
        const bx = +(x0 + cellSpan - bridgeEps).toFixed(2);
        const by = +y0.toFixed(2);
        parts.push(
          `M ${bx} ${by} h ${bridgeSpan.toFixed(2)} v ${cellSpan.toFixed(2)} h -${bridgeSpan.toFixed(2)} Z`,
        );
      }

      // Vertical bridge to bottom neighbor
      if (down) {
        const bx = +x0.toFixed(2);
        const by = +(y0 + cellSpan - bridgeEps).toFixed(2);
        parts.push(
          `M ${bx} ${by} h ${cellSpan.toFixed(2)} v ${bridgeSpan.toFixed(2)} h -${cellSpan.toFixed(2)} Z`,
        );
      }

      // 2x2 solid block intersection fill
      if (right && down && isDataOn(r + 1, c + 1)) {
        const jx = +(x0 + cellSpan - bridgeEps).toFixed(2);
        const jy = +(y0 + cellSpan - bridgeEps).toFixed(2);
        parts.push(
          `M ${jx} ${jy} h ${bridgeSpan.toFixed(2)} v ${bridgeSpan.toFixed(2)} h -${bridgeSpan.toFixed(2)} Z`,
        );
      }

      // Subtle inner concave fillets at L-junctions
      const vxR = x0 + cellSpan;
      const vxL = x0;
      const vyT = y0;
      const vyB = y0 + cellSpan;
      if (up && right && !isDataOn(r - 1, c + 1)) {
        parts.push(
          `M ${vxR.toFixed(2)} ${(vyT - filletR).toFixed(2)} Q ${vxR.toFixed(2)} ${vyT.toFixed(2)} ${(vxR + filletR).toFixed(2)} ${vyT.toFixed(2)} L ${vxR.toFixed(2)} ${vyT.toFixed(2)} Z`,
        );
      }
      if (right && down && !isDataOn(r + 1, c + 1)) {
        parts.push(
          `M ${(vxR + filletR).toFixed(2)} ${vyB.toFixed(2)} Q ${vxR.toFixed(2)} ${vyB.toFixed(2)} ${vxR.toFixed(2)} ${(vyB + filletR).toFixed(2)} L ${vxR.toFixed(2)} ${vyB.toFixed(2)} Z`,
        );
      }
      if (down && left && !isDataOn(r + 1, c - 1)) {
        parts.push(
          `M ${vxL.toFixed(2)} ${(vyB + filletR).toFixed(2)} Q ${vxL.toFixed(2)} ${vyB.toFixed(2)} ${(vxL - filletR).toFixed(2)} ${vyB.toFixed(2)} L ${vxL.toFixed(2)} ${vyB.toFixed(2)} Z`,
        );
      }
      if (left && up && !isDataOn(r - 1, c - 1)) {
        parts.push(
          `M ${(vxL - filletR).toFixed(2)} ${vyT.toFixed(2)} Q ${vxL.toFixed(2)} ${vyT.toFixed(2)} ${vxL.toFixed(2)} ${(vyT - filletR).toFixed(2)} L ${vxL.toFixed(2)} ${vyT.toFixed(2)} Z`,
        );
      }
    }
  }

  // Sculpted rounded Khime finder eyes at top-left, top-right, bottom-left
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
      const ringStroke = unit * 1.04;
      const ringInset = ringStroke / 2;
      const outerRx = +(unit * 2.02).toFixed(2);
      const pupilSize = 3.06 * unit;
      const pupilX = +(fx + (outerSize - pupilSize) / 2).toFixed(2);
      const pupilY = +(fy + (outerSize - pupilSize) / 2).toFixed(2);
      const pupilRx = +(unit * 0.92).toFixed(2);
      return [
        `<rect x="${(fx + ringInset).toFixed(2)}" y="${(fy + ringInset).toFixed(2)}" width="${(outerSize - ringStroke).toFixed(2)}" height="${(outerSize - ringStroke).toFixed(2)}" rx="${outerRx}" fill="none" stroke="url(#khimeQrFinderGrad)" stroke-width="${ringStroke.toFixed(2)}"/>`,
        `<rect x="${pupilX}" y="${pupilY}" width="${pupilSize.toFixed(2)}" height="${pupilSize.toFixed(2)}" rx="${pupilRx}" fill="url(#khimeQrPupilGrad)"/>`,
      ].join('');
    })
    .join('');

  // Clean direct center Khime emblem (no white halo circle)
  const cx = +(size / 2).toFixed(2);
  const cy = +(size / 2).toFixed(2);
  const cavityR = +(cutoutRadius * unit * 0.96).toFixed(2);
  const auraR = +(cavityR * 1.05).toFixed(2);
  const logoUri = sanitizeLogoDataUri(opts.centerLogoDataUri);

  let centerLogoMarkup: string;
  if (logoUri) {
    const imgSize = +(cavityR * 1.62).toFixed(2);
    const imgX = +(cx - imgSize / 2).toFixed(2);
    const imgY = +(cy - imgSize / 2).toFixed(2);
    centerLogoMarkup = `<image href="${escapeXmlAttr(logoUri)}" x="${imgX}" y="${imgY}" width="${imgSize}" height="${imgSize}" preserveAspectRatio="xMidYMid meet" filter="url(#khimeGlowSoft)"/>`;
  } else {
    const s = cavityR * 0.0175;
    centerLogoMarkup = `<g transform="translate(${cx}, ${cy}) scale(${s.toFixed(4)}) translate(-50, -51)" fill="url(#khimeLogoGrad)" filter="url(#khimeGlowSoft)">
      <path d="M50 8 C50 8 53 6 57 7.5 C61 9 64 12 69 11 C66 15 62 17 57 16.5 C53.5 16 51.5 17 50 18.5 L50 28 C58 40 78 52 84 74 C85.5 80 84 87 80 92 C80 82 77 73 70 65 C62 56 54 50 50 42 C46 50 38 56 30 65 C23 73 20 82 20 92 C16 87 14.5 80 16 74 C22 52 42 40 50 28 L50 6 Z"/>
      <circle cx="50" cy="6" r="2.6"/>
      <rect x="48.2" y="54" width="3.6" height="34" rx="1.8"/>
      <rect x="40.5" y="61" width="3.4" height="22" rx="1.7"/>
      <rect x="56.1" y="61" width="3.4" height="22" rx="1.7"/>
      <rect x="33" y="66" width="3.2" height="13" rx="1.6"/>
      <rect x="63.8" y="66" width="3.2" height="13" rx="1.6"/>
    </g>`;
  }

  const cardRx = +(size * 0.092).toFixed(2);
  const frameInset = +(size * 0.028).toFixed(2);
  const frameW = +(size - frameInset * 2).toFixed(2);
  const frameRx = +Math.max(4, cardRx - frameInset * 0.65).toFixed(2);
  const frameStrokeW = +Math.max(1.8, size * 0.0062).toFixed(2);
  const blurStd = +Math.max(1.2, size * 0.008).toFixed(2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="geometricPrecision">
  <defs>
    <radialGradient id="khimeQrBgOrb" cx="50%" cy="50%" r="72%">
      <stop offset="0%" stop-color="${palette.bg}"/>
      <stop offset="76%" stop-color="${palette.bg}"/>
      <stop offset="100%" stop-color="${palette.bgEdgeTint}"/>
    </radialGradient>
    <radialGradient id="khimeCenterAura" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${palette.centerAura}"/>
      <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
    </radialGradient>
    <linearGradient id="khimeQrModGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.modGradStart}"/>
      <stop offset="52%" stop-color="${palette.modGradMid}"/>
      <stop offset="100%" stop-color="${palette.modGradEnd}"/>
    </linearGradient>
    <linearGradient id="khimeQrFinderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.finderOuterStart}"/>
      <stop offset="100%" stop-color="${palette.finderOuterEnd}"/>
    </linearGradient>
    <linearGradient id="khimeQrPupilGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.finderPupilStart}"/>
      <stop offset="100%" stop-color="${palette.finderPupilEnd}"/>
    </linearGradient>
    <linearGradient id="khimeLogoGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${palette.fallbackLogoTop}"/>
      <stop offset="100%" stop-color="${palette.fallbackLogoBottom}"/>
    </linearGradient>
    <filter id="khimeGlowSoft" x="-15%" y="-15%" width="130%" height="130%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="${(blurStd * 0.48).toFixed(2)}" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="khimeFrameGlow" x="-12%" y="-12%" width="124%" height="124%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="${blurStd.toFixed(2)}" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect width="${size}" height="${size}" rx="${cardRx}" fill="${palette.bg}"/>
  <rect width="${size}" height="${size}" rx="${cardRx}" fill="url(#khimeQrBgOrb)"/>
  ${
    withFrame
      ? `<rect x="${frameInset}" y="${frameInset}" width="${frameW}" height="${frameW}" rx="${frameRx}" fill="none" stroke="${palette.frameGlow}" stroke-opacity="0.55" stroke-width="${(frameStrokeW * 1.9).toFixed(2)}" filter="url(#khimeFrameGlow)"/>
         <rect x="${frameInset}" y="${frameInset}" width="${frameW}" height="${frameW}" rx="${frameRx}" fill="none" stroke="${palette.frameStroke}" stroke-width="${frameStrokeW}"/>`
      : ''
  }
  <path d="${parts.join(' ')}" fill="url(#khimeQrModGrad)"/>
  ${finderSvg}
  <circle cx="${cx}" cy="${cy}" r="${auraR}" fill="url(#khimeCenterAura)"/>
  ${centerLogoMarkup}
</svg>`;
}
