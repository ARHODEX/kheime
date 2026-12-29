import QRCode from 'qrcode';

export type KhimeCardThemeId = 'emerald' | 'obsidian' | 'gold' | 'pearl';
export type KhimeQrSurface = 'light' | 'dark' | 'transparent';

export interface KhimeQrSvgOptions {
  url: string;
  size?: number;
  theme?: KhimeCardThemeId;
  /** Safe base64 data URI (e.g. data:image/png;base64,...) of the Khime center logo. */
  centerLogoDataUri?: string | null;
  /** When true, wraps the QR in a refined architectural card frame. Defaults to true. */
  withFrame?: boolean;
  /** Visual surface palette: 'light' (best scannability/print), 'dark' (matte dark), or 'transparent'. */
  surface?: KhimeQrSurface;
  /** Optional short Persian/brand label rendered beneath the QR inside a framed standalone card. */
  caption?: string | null;
  /** Optional short domain/URL line rendered subtly inside a framed standalone card. */
  subcaption?: string | null;
  /** Optional embedded Vazirmatn font CSS (used on server-side Sharp/librsvg rendering). */
  embeddedFontCss?: string | null;
  /** Font family name for the optional framed caption text. */
  captionFontFamily?: string;
}

type ThemeQrTokens = {
  lightInk: string;
  lightFinderRing: string;
  lightFinderPupil: string;
  lightBg: string;
  lightBorder: string;
  lightCaption: string;
  lightSubcaption: string;
  lightBadgeBg: string;
  lightBadgeBorder: string;
  lightLogoTint: string;
  darkBg: string;
  darkBgInner: string;
  darkBorder: string;
  darkInk: string;
  darkFinderRing: string;
  darkFinderPupil: string;
  darkCaption: string;
  darkSubcaption: string;
  darkBadgeBg: string;
  darkBadgeBorder: string;
  darkLogoTint: string;
};

const QR_THEME_TOKENS: Record<KhimeCardThemeId, ThemeQrTokens> = {
  emerald: {
    lightInk: '#0A2C2A',
    lightFinderRing: '#0A2C2A',
    lightFinderPupil: '#0F766E',
    lightBg: '#FFFFFF',
    lightBorder: '#DCE7E5',
    lightCaption: '#0D2624',
    lightSubcaption: '#4E6B68',
    lightBadgeBg: '#FFFFFF',
    lightBadgeBorder: '#D5E6E3',
    lightLogoTint: '#0D9488',
    darkBg: '#091314',
    darkBgInner: '#0D1C1E',
    darkBorder: 'rgba(94, 234, 212, 0.24)',
    darkInk: '#ECFDF9',
    darkFinderRing: '#F0FDFA',
    darkFinderPupil: '#2DD4BF',
    darkCaption: '#F0FDFA',
    darkSubcaption: '#8ECDC5',
    darkBadgeBg: '#0B181A',
    darkBadgeBorder: 'rgba(94, 234, 212, 0.28)',
    darkLogoTint: '#5EEAD4',
  },
  obsidian: {
    lightInk: '#111318',
    lightFinderRing: '#111318',
    lightFinderPupil: '#334155',
    lightBg: '#FFFFFF',
    lightBorder: '#E4E7EC',
    lightCaption: '#111318',
    lightSubcaption: '#667085',
    lightBadgeBg: '#FFFFFF',
    lightBadgeBorder: '#E4E7EC',
    lightLogoTint: '#111318',
    darkBg: '#0B0C0F',
    darkBgInner: '#13151A',
    darkBorder: 'rgba(255, 255, 255, 0.16)',
    darkInk: '#F4F6F8',
    darkFinderRing: '#FFFFFF',
    darkFinderPupil: '#CBD5E1',
    darkCaption: '#F8FAFC',
    darkSubcaption: '#94A3B8',
    darkBadgeBg: '#0E1014',
    darkBadgeBorder: 'rgba(255, 255, 255, 0.20)',
    darkLogoTint: '#F1F5F9',
  },
  gold: {
    lightInk: '#24180B',
    lightFinderRing: '#24180B',
    lightFinderPupil: '#B45309',
    lightBg: '#FFFDFA',
    lightBorder: '#EAE0CE',
    lightCaption: '#24180B',
    lightSubcaption: '#7A6346',
    lightBadgeBg: '#FFFDFA',
    lightBadgeBorder: '#E8DAC2',
    lightLogoTint: '#B45309',
    darkBg: '#120D07',
    darkBgInner: '#1C140B',
    darkBorder: 'rgba(245, 190, 96, 0.26)',
    darkInk: '#FFF8EA',
    darkFinderRing: '#FFF8EA',
    darkFinderPupil: '#E8B85B',
    darkCaption: '#FFF7E6',
    darkSubcaption: '#C8A878',
    darkBadgeBg: '#161009',
    darkBadgeBorder: 'rgba(245, 190, 96, 0.30)',
    darkLogoTint: '#F6C96E',
  },
  pearl: {
    lightInk: '#14201F',
    lightFinderRing: '#14201F',
    lightFinderPupil: '#0F766E',
    lightBg: '#FFFFFF',
    lightBorder: '#E2E8E7',
    lightCaption: '#14201F',
    lightSubcaption: '#5E7270',
    lightBadgeBg: '#FFFFFF',
    lightBadgeBorder: '#DCE6E4',
    lightLogoTint: '#0D9488',
    darkBg: '#111818',
    darkBgInner: '#192323',
    darkBorder: 'rgba(255, 255, 255, 0.16)',
    darkInk: '#F4F7F7',
    darkFinderRing: '#FFFFFF',
    darkFinderPupil: '#5EEAD4',
    darkCaption: '#F4F7F7',
    darkSubcaption: '#9EB3B0',
    darkBadgeBg: '#131C1C',
    darkBadgeBorder: 'rgba(255, 255, 255, 0.22)',
    darkLogoTint: '#5EEAD4',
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

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isInFinderPattern(row: number, col: number, size: number): boolean {
  const inTopLeft = row < 7 && col < 7;
  const inTopRight = row < 7 && col >= size - 7;
  const inBottomLeft = row >= size - 7 && col < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

function roundedCornerRectPath(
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

function buildFallbackEmblemPath(color: string, cx: number, cy: number, badgeInnerSize: number): string {
  const s = badgeInnerSize / 100;
  return `<g transform="translate(${cx.toFixed(2)}, ${cy.toFixed(2)}) scale(${s.toFixed(4)}) translate(-50, -51)" fill="${color}">
    <path d="M50 8 C50 8 53 6 57 7.5 C61 9 64 12 69 11 C66 15 62 17 57 16.5 C53.5 16 51.5 17 50 18.5 L50 28 C58 40 78 52 84 74 C85.5 80 84 87 80 92 C80 82 77 73 70 65 C62 56 54 50 50 42 C46 50 38 56 30 65 C23 73 20 82 20 92 C16 87 14.5 80 16 74 C22 52 42 40 50 28 L50 6 Z"/>
    <circle cx="50" cy="6" r="2.6"/>
    <rect x="48.2" y="54" width="3.6" height="34" rx="1.8"/>
    <rect x="40.5" y="61" width="3.4" height="22" rx="1.7"/>
    <rect x="56.1" y="61" width="3.4" height="22" rx="1.7"/>
    <rect x="33" y="66" width="3.2" height="13" rx="1.6"/>
    <rect x="63.8" y="66" width="3.2" height="13" rx="1.6"/>
  </g>`;
}

/**
 * Generates an editorial, razor-sharp, effortlessly scannable Khime-branded QR SVG (EC-H 30%):
 * - Zero garish neon glows or muddy blur filters
 * - Crisp connected squircle data modules with precision optical spacing
 * - Sculpted two-tone finder eyes for immediate brand recognition
 * - Clean centered geometric Khime emblem cradle with EC-H safe margin
 * - Distinct standalone (no-card) and framed card modes across light, dark, and transparent surfaces
 */
export function buildKhimeBrandedQrSvg(opts: KhimeQrSvgOptions): string {
  const target = String(opts.url || '').trim() || 'https://web.khime.app';
  const width = Math.max(128, Math.min(1024, Math.round(opts.size || 512)));
  const theme: KhimeCardThemeId = opts.theme && opts.theme in QR_THEME_TOKENS ? opts.theme : 'emerald';
  const surface: KhimeQrSurface =
    opts.surface === 'dark' || opts.surface === 'transparent' ? opts.surface : 'light';
  const withFrame = opts.withFrame !== false;
  const caption = withFrame && opts.caption ? String(opts.caption).trim() : '';
  const subcaption = withFrame && opts.subcaption ? String(opts.subcaption).trim() : '';
  const hasFooter = Boolean(caption || subcaption);
  const t = QR_THEME_TOKENS[theme];

  const isDarkSurface = surface === 'dark';
  const ink = isDarkSurface ? t.darkInk : t.lightInk;
  const finderRing = isDarkSurface ? t.darkFinderRing : t.lightFinderRing;
  const finderPupil = isDarkSurface ? t.darkFinderPupil : t.lightFinderPupil;
  const bg = isDarkSurface ? t.darkBg : t.lightBg;
  const border = isDarkSurface ? t.darkBorder : t.lightBorder;
  const captionColor = isDarkSurface ? t.darkCaption : t.lightCaption;
  const subcaptionColor = isDarkSurface ? t.darkSubcaption : t.lightSubcaption;
  const badgeBg = isDarkSurface ? t.darkBadgeBg : t.lightBadgeBg;
  const badgeBorder = isDarkSurface ? t.darkBadgeBorder : t.lightBadgeBorder;
  const fallbackTint = isDarkSurface ? t.darkLogoTint : t.lightLogoTint;

  // Compute clean canvas geometry; framed cards with a caption grow slightly vertically for balanced proportions
  const outerPad = withFrame ? Math.round(width * 0.055) : 0;
  const footerH = hasFooter ? Math.round(width * (subcaption ? 0.145 : 0.105)) : 0;
  const height = width + footerH;
  const qrBoxSize = width - outerPad * 2;

  const qr = QRCode.create(target, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const modules = qr.modules;

  // Reliable quiet zone for fast phone camera lock-on
  const quietModules = withFrame ? 2.4 : surface === 'transparent' ? 1.4 : 2.2;
  const unit = qrBoxSize / (n + quietModules * 2);
  const originX = outerPad + quietModules * unit;
  const originY = outerPad + quietModules * unit;

  // Clean square/squircle center emblem cavity safely within EC-H 30% tolerance (~22% side)
  const centerIdx = n / 2;
  const halfCutoutModules = Math.max(2.9, Math.min(n * 0.125, 4.6));
  const cutoutKeepClear = halfCutoutModules + 0.55;

  const isDataOn = (r: number, c: number): boolean => {
    if (r < 0 || c < 0 || r >= n || c >= n) return false;
    if (isInFinderPattern(r, c, n)) return false;
    if (!modules.get(r, c)) return false;
    const dr = Math.abs(r + 0.5 - centerIdx);
    const dc = Math.abs(c + 0.5 - centerIdx);
    // Keep a crisp squircle clearance around the centered logo badge
    if (dr < cutoutKeepClear && dc < cutoutKeepClear) {
      const cornerExcess = Math.max(0, dr - (cutoutKeepClear - 1.1)) ** 2 + Math.max(0, dc - (cutoutKeepClear - 1.1)) ** 2;
      if (cornerExcess < 1.1 * 1.1) return false;
    }
    return true;
  };

  // Precision rounded-connected module geometry (crisp & geometric, zero muddy fillets)
  const gap = unit * 0.055;
  const cellSpan = unit - gap * 2;
  const outerRad = Math.min(cellSpan * 0.44, unit * 0.34);
  const bridgeEps = Math.max(0.15, unit * 0.02);
  const bridgeSpan = gap * 2 + bridgeEps * 2;

  const parts: string[] = [];

  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!isDataOn(r, c)) continue;

      const up = isDataOn(r - 1, c);
      const right = isDataOn(r, c + 1);
      const down = isDataOn(r + 1, c);
      const left = isDataOn(r, c - 1);

      const x0 = originX + c * unit + gap;
      const y0 = originY + r * unit + gap;

      const tl = !up && !left ? outerRad : 0;
      const tr = !up && !right ? outerRad : 0;
      const br = !down && !right ? outerRad : 0;
      const bl = !down && !left ? outerRad : 0;

      parts.push(roundedCornerRectPath(x0, y0, cellSpan, cellSpan, tl, tr, br, bl));

      if (right) {
        const bx = +(x0 + cellSpan - bridgeEps).toFixed(2);
        const by = +y0.toFixed(2);
        parts.push(`M ${bx} ${by} h ${bridgeSpan.toFixed(2)} v ${cellSpan.toFixed(2)} h -${bridgeSpan.toFixed(2)} Z`);
      }

      if (down) {
        const bx = +x0.toFixed(2);
        const by = +(y0 + cellSpan - bridgeEps).toFixed(2);
        parts.push(`M ${bx} ${by} h ${cellSpan.toFixed(2)} v ${bridgeSpan.toFixed(2)} h -${cellSpan.toFixed(2)} Z`);
      }

      if (right && down && isDataOn(r + 1, c + 1)) {
        const jx = +(x0 + cellSpan - bridgeEps).toFixed(2);
        const jy = +(y0 + cellSpan - bridgeEps).toFixed(2);
        parts.push(`M ${jx} ${jy} h ${bridgeSpan.toFixed(2)} v ${bridgeSpan.toFixed(2)} h -${bridgeSpan.toFixed(2)} Z`);
      }
    }
  }

  // Sculpted geometric finder eyes (clean 2-tone outer ring + rounded pupil)
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];
  const finderSvg = finderOrigins
    .map(([fr, fc]) => {
      const fx = originX + fc * unit;
      const fy = originY + fr * unit;
      const outerSize = 7 * unit;
      const ringStroke = unit * 1.02;
      const ringInset = ringStroke / 2;
      const outerRx = +(unit * 1.9).toFixed(2);
      const pupilSize = 3.04 * unit;
      const pupilX = +(fx + (outerSize - pupilSize) / 2).toFixed(2);
      const pupilY = +(fy + (outerSize - pupilSize) / 2).toFixed(2);
      const pupilRx = +(unit * 0.88).toFixed(2);
      return [
        `<rect x="${(fx + ringInset).toFixed(2)}" y="${(fy + ringInset).toFixed(2)}" width="${(outerSize - ringStroke).toFixed(2)}" height="${(outerSize - ringStroke).toFixed(2)}" rx="${outerRx}" fill="none" stroke="${finderRing}" stroke-width="${ringStroke.toFixed(2)}"/>`,
        `<rect x="${pupilX}" y="${pupilY}" width="${pupilSize.toFixed(2)}" height="${pupilSize.toFixed(2)}" rx="${pupilRx}" fill="${finderPupil}"/>`,
      ].join('');
    })
    .join('');

  // Clean centered emblem badge (no muddy glow filter)
  const cx = originX + (n * unit) / 2;
  const cy = originY + (n * unit) / 2;
  const badgeSize = +(halfCutoutModules * 2 * unit).toFixed(2);
  const badgeX = +(cx - badgeSize / 2).toFixed(2);
  const badgeY = +(cy - badgeSize / 2).toFixed(2);
  const badgeRx = +(badgeSize * 0.28).toFixed(2);
  const badgeStrokeW = +Math.max(1, width * 0.0028).toFixed(2);
  const logoUri = sanitizeLogoDataUri(opts.centerLogoDataUri);

  let badgeMarkup = '';
  if (surface !== 'transparent') {
    badgeMarkup = `<rect x="${badgeX}" y="${badgeY}" width="${badgeSize}" height="${badgeSize}" rx="${badgeRx}" fill="${badgeBg}" stroke="${badgeBorder}" stroke-width="${badgeStrokeW}"/>`;
  }

  let centerLogoMarkup: string;
  if (logoUri) {
    const imgSize = +(badgeSize * 0.72).toFixed(2);
    const imgX = +(cx - imgSize / 2).toFixed(2);
    const imgY = +(cy - imgSize / 2).toFixed(2);
    // Tint light-mode logo smoothly? The real Khime logo is crisp vibrant teal, which looks great on white AND dark!
    centerLogoMarkup = `<image href="${escapeXml(logoUri)}" x="${imgX}" y="${imgY}" width="${imgSize}" height="${imgSize}" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    centerLogoMarkup = buildFallbackEmblemPath(fallbackTint, cx, cy, badgeSize * 0.76);
  }

  const cardRx = +(width * (withFrame ? 0.085 : 0.06)).toFixed(2);
  const borderStrokeW = +Math.max(1.2, width * 0.0032).toFixed(2);
  const fontFamily = opts.captionFontFamily || "'Vazirmatn', system-ui, -apple-system, sans-serif";
  const fontStyleBlock = opts.embeddedFontCss ? opts.embeddedFontCss : '';

  let backgroundMarkup = '';
  if (surface !== 'transparent') {
    if (isDarkSurface && withFrame) {
      backgroundMarkup = `
        <rect width="${width}" height="${height}" rx="${cardRx}" fill="${bg}"/>
        <rect x="${borderStrokeW / 2}" y="${borderStrokeW / 2}" width="${(width - borderStrokeW).toFixed(2)}" height="${(height - borderStrokeW).toFixed(2)}" rx="${(cardRx - borderStrokeW / 2).toFixed(2)}" fill="none" stroke="${border}" stroke-width="${borderStrokeW}"/>`;
    } else if (withFrame) {
      backgroundMarkup = `
        <rect width="${width}" height="${height}" rx="${cardRx}" fill="${bg}"/>
        <rect x="${borderStrokeW / 2}" y="${borderStrokeW / 2}" width="${(width - borderStrokeW).toFixed(2)}" height="${(height - borderStrokeW).toFixed(2)}" rx="${(cardRx - borderStrokeW / 2).toFixed(2)}" fill="none" stroke="${border}" stroke-width="${borderStrokeW}"/>`;
    } else {
      backgroundMarkup = `<rect width="${width}" height="${height}" rx="${cardRx}" fill="${bg}"/>`;
    }
  }

  // Optional clean hairline + editorial caption inside framed standalone cards
  let footerMarkup = '';
  if (hasFooter) {
    const divY = width - Math.round(outerPad * 0.45);
    const lineInset = Math.round(width * 0.11);
    const capY = subcaption ? divY + Math.round(footerH * 0.41) : divY + Math.round(footerH * 0.54);
    const subY = divY + Math.round(footerH * 0.74);
    const capSize = Math.round(width * 0.044);
    const subSize = Math.round(width * 0.028);

    footerMarkup = `
      <line x1="${lineInset}" y1="${divY}" x2="${width - lineInset}" y2="${divY}" stroke="${border}" stroke-width="${Math.max(1, borderStrokeW * 0.85).toFixed(2)}"/>
      ${
        caption
          ? `<text x="${(width / 2).toFixed(2)}" y="${capY}" text-anchor="middle" dominant-baseline="middle" direction="rtl" font-family="${fontFamily}" font-size="${capSize}" font-weight="700" fill="${captionColor}">${escapeXml(caption)}</text>`
          : ''
      }
      ${
        subcaption
          ? `<text x="${(width / 2).toFixed(2)}" y="${subY}" text-anchor="middle" dominant-baseline="middle" direction="ltr" font-family="${fontFamily}" font-size="${subSize}" font-weight="500" fill="${subcaptionColor}">${escapeXml(subcaption)}</text>`
          : ''
      }`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="geometricPrecision">
  ${fontStyleBlock}
  ${backgroundMarkup}
  <path d="${parts.join(' ')}" fill="${ink}"/>
  ${finderSvg}
  ${badgeMarkup}
  ${centerLogoMarkup}
  ${footerMarkup}
</svg>`;
}
