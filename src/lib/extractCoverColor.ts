/**
 * Samples dominant dark-compatible RGB accent from a same-origin track cover image
 * for ambient fullscreen gradients without CORS issues.
 */

export type CoverColorPalette = {
  rgb: string; // "r, g, b"
  topGradient: string;
  bottomGradient: string;
};

const DEFAULT_RGB = '17, 94, 89'; // Rich dark teal fallback
const paletteCache = new Map<string, CoverColorPalette>();

function buildPalette(rgb: string): CoverColorPalette {
  return {
    rgb,
    topGradient: `radial-gradient(ellipse 85% 65% at 50% 28%, rgba(${rgb}, 0.58) 0%, rgba(${rgb}, 0.22) 55%, rgba(8, 12, 12, 0.96) 100%)`,
    bottomGradient: `linear-gradient(180deg, rgba(${rgb}, 0.28) 0%, rgba(10, 14, 14, 0.94) 48%, #070a0a 100%)`,
  };
}

export const DEFAULT_COVER_PALETTE = buildPalette(DEFAULT_RGB);

export async function extractCoverAccentColor(
  imageUrl: string | null | undefined,
): Promise<CoverColorPalette> {
  if (!imageUrl || typeof window === 'undefined') {
    return DEFAULT_COVER_PALETTE;
  }
  const cached = paletteCache.get(imageUrl);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const finish = (palette: CoverColorPalette) => {
      if (settled) return;
      settled = true;
      paletteCache.set(imageUrl, palette);
      resolve(palette);
    };

    const timer = window.setTimeout(() => finish(DEFAULT_COVER_PALETTE), 1600);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const size = 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finish(DEFAULT_COVER_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 120) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const saturation = max === 0 ? 0 : (max - min) / max;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

          // Favor vibrant mid-tone pixels, avoid washed-out white or pure black
          if (lum < 0.08 || lum > 0.92) continue;
          const weight = 0.35 + saturation * 1.65;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum <= 0) {
          finish(DEFAULT_COVER_PALETTE);
          return;
        }

        let r = Math.round(rSum / weightSum);
        let g = Math.round(gSum / weightSum);
        let b = Math.round(bSum / weightSum);

        // Clamp brightness so white text & controls maintain crisp >= 4.5:1 contrast
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 145) {
          const scale = 145 / lum;
          r = Math.round(r * scale);
          g = Math.round(g * scale);
          b = Math.round(b * scale);
        } else if (lum < 38 && lum > 0) {
          const boost = Math.min(1.6, 52 / lum);
          r = Math.min(165, Math.round(r * boost));
          g = Math.min(165, Math.round(g * boost));
          b = Math.min(165, Math.round(b * boost));
        }

        finish(buildPalette(`${r}, ${g}, ${b}`));
      } catch {
        finish(DEFAULT_COVER_PALETTE);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(DEFAULT_COVER_PALETTE);
    };

    img.src = imageUrl;
  });
}
