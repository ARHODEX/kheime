import { useEffect, useState } from 'react';

export interface CoverAccentPalette {
  /** Vibrant mid-dark top gradient color */
  top: string;
  /** Deeper mid transition color */
  mid: string;
  /** Opaque tinted surface for floating mini player */
  miniSurface: string;
  /** Rich tinted background for Spotify-style lyrics card */
  lyricsCard: string;
}

const DEFAULT_PALETTE: CoverAccentPalette = {
  top: 'rgb(19, 78, 74)',
  mid: 'rgb(15, 34, 34)',
  miniSurface: 'rgb(20, 42, 40)',
  lyricsCard: 'rgb(18, 62, 58)',
};

const paletteCache = new Map<string, CoverAccentPalette>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = clamp(l * 255, 0, 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clamp(hue2rgb(p, q, h + 1 / 3) * 255, 0, 255),
    clamp(hue2rgb(p, q, h) * 255, 0, 255),
    clamp(hue2rgb(p, q, h - 1 / 3) * 255, 0, 255),
  ];
}

function buildPalette(r: number, g: number, b: number): CoverAccentPalette {
  const [h, rawS, rawL] = rgbToHsl(r, g, b);
  // Keep saturation tasteful and ensure WCAG-friendly dark luminance behind white text
  const s = Math.max(0.18, Math.min(0.62, rawS));
  const topL = Math.max(0.22, Math.min(0.36, rawL * 0.72));
  const midL = Math.max(0.11, topL * 0.52);
  const miniL = Math.max(0.14, Math.min(0.22, topL * 0.66));
  const lyricsL = Math.max(0.24, Math.min(0.34, topL * 0.96));

  const [tr, tg, tb] = hslToRgb(h, s, topL);
  const [mr, mg, mb] = hslToRgb(h, s * 0.85, midL);
  const [nr, ng, nb] = hslToRgb(h, Math.min(0.55, s * 0.9), miniL);
  const [lr, lg, lb] = hslToRgb(h, Math.min(0.58, s * 1.05), lyricsL);

  return {
    top: `rgb(${tr}, ${tg}, ${tb})`,
    mid: `rgb(${mr}, ${mg}, ${mb})`,
    miniSurface: `rgb(${nr}, ${ng}, ${nb})`,
    lyricsCard: `rgb(${lr}, ${lg}, ${lb})`,
  };
}

/**
 * Extracts a cached, dark-mode-safe ambient color palette from a track cover URL.
 * Works purely client-side via a tiny 12×12 canvas with zero external dependencies.
 */
export function useCoverAccentColor(trackPath: string | null | undefined): CoverAccentPalette {
  const [palette, setPalette] = useState<CoverAccentPalette>(() => {
    if (!trackPath) return DEFAULT_PALETTE;
    return paletteCache.get(trackPath) || DEFAULT_PALETTE;
  });

  useEffect(() => {
    if (!trackPath) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    const cached = paletteCache.get(trackPath);
    if (cached) {
      setPalette(cached);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = `/api/cover?file=${encodeURIComponent(trackPath)}`;

    img.onload = () => {
      if (cancelled) return;
      try {
        const size = 12;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let totalWeight = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3;
          // Favor colorful mid-tone pixels over pure black/white borders
          if (lum < 22 || lum > 242) continue;
          const weight = 1 + sat * 2.6;
          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight <= 0) {
          paletteCache.set(trackPath, DEFAULT_PALETTE);
          setPalette(DEFAULT_PALETTE);
          return;
        }

        const next = buildPalette(sumR / totalWeight, sumG / totalWeight, sumB / totalWeight);
        paletteCache.set(trackPath, next);
        setPalette(next);
      } catch {
        // Canvas tainted or unavailable — keep calm fallback
        paletteCache.set(trackPath, DEFAULT_PALETTE);
        setPalette(DEFAULT_PALETTE);
      }
    };

    img.onerror = () => {
      if (cancelled) return;
      paletteCache.set(trackPath, DEFAULT_PALETTE);
      setPalette(DEFAULT_PALETTE);
    };

    return () => {
      cancelled = true;
    };
  }, [trackPath]);

  return palette;
}
