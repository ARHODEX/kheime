import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  QrCode,
  Quote,
  Share2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Playlist, Track } from '../../../features/khime/types';
import { BRAND_NAME } from '../../../lib/brand';
import { createUniversalShareLink } from '../../../lib/shareClient';
import { fetchLyricsForPath, lyricsDisplayText } from '../../../lib/lyricsApi';
import { buildTrackSeoSlug } from '../../../shared/seoSlug';
import {
  buildKhimeBrandedQrSvg,
  type KhimeCardThemeId,
  type KhimeQrSurface,
} from '../../../shared/khimeQrSvg';

export type StoryShareTarget =
  | { kind: 'track'; track: Track }
  | { kind: 'playlist'; playlist: Playlist; tracksCount?: number };

type StudioTab = 'card' | 'qr';
type CardFormat = 'story' | 'square' | 'landscape';
type CardStyle = 'cover' | 'quote';
type ThemeId = KhimeCardThemeId;

type ThemePreset = {
  id: ThemeId;
  label: string;
  swatchClass: string;
  isLight: boolean;
  bgBase: string;
  coverBlurAlpha: number;
  coverSaturation: number;
  overlayTop: string;
  overlayMid: string;
  overlayBottom: string;
  ambientWash: string;
  ambientSecondary: string;
  titleColor: string;
  subtitleColor: string;
  brandColor: string;
  lyricColor: string;
  hostColor: string;
  accentBar: string;
  hairline: string;
  artRim: string;
  artShadowColor: string;
  dockBg: string;
  dockBorder: string;
  qrSurface: KhimeQrSurface;
  fallbackCardStart: string;
  fallbackCardEnd: string;
};

const THEMES: ThemePreset[] = [
  {
    id: 'emerald',
    label: 'زمردی خیمه',
    swatchClass: 'bg-teal-300',
    isLight: false,
    bgBase: '#060e0e',
    coverBlurAlpha: 0.34,
    coverSaturation: 1.15,
    overlayTop: 'rgba(5, 12, 12, 0.56)',
    overlayMid: 'rgba(5, 12, 12, 0.28)',
    overlayBottom: 'rgba(4, 10, 10, 0.86)',
    ambientWash: 'rgba(20, 148, 134, 0.22)',
    ambientSecondary: 'rgba(10, 62, 60, 0.28)',
    titleColor: '#F8FAFA',
    subtitleColor: '#7CE4D6',
    brandColor: 'rgba(241, 247, 246, 0.90)',
    lyricColor: 'rgba(232, 240, 239, 0.92)',
    hostColor: '#7CE4D6',
    accentBar: '#5EEAD4',
    hairline: 'rgba(255, 255, 255, 0.14)',
    artRim: 'rgba(255, 255, 255, 0.16)',
    artShadowColor: 'rgba(0, 0, 0, 0.58)',
    dockBg: 'rgba(8, 18, 18, 0.54)',
    dockBorder: 'rgba(255, 255, 255, 0.12)',
    qrSurface: 'light',
    fallbackCardStart: '#122424',
    fallbackCardEnd: '#091212',
  },
  {
    id: 'obsidian',
    label: 'مشکی مخملی',
    swatchClass: 'bg-slate-200',
    isLight: false,
    bgBase: '#0a0b0d',
    coverBlurAlpha: 0.22,
    coverSaturation: 0.55,
    overlayTop: 'rgba(8, 9, 11, 0.62)',
    overlayMid: 'rgba(8, 9, 11, 0.36)',
    overlayBottom: 'rgba(7, 8, 10, 0.90)',
    ambientWash: 'rgba(255, 255, 255, 0.06)',
    ambientSecondary: 'rgba(100, 116, 139, 0.10)',
    titleColor: '#FFFFFF',
    subtitleColor: '#CBD5E1',
    brandColor: 'rgba(244, 246, 248, 0.88)',
    lyricColor: 'rgba(229, 234, 240, 0.92)',
    hostColor: '#E2E8F0',
    accentBar: '#E2E8F0',
    hairline: 'rgba(255, 255, 255, 0.13)',
    artRim: 'rgba(255, 255, 255, 0.14)',
    artShadowColor: 'rgba(0, 0, 0, 0.64)',
    dockBg: 'rgba(14, 16, 20, 0.58)',
    dockBorder: 'rgba(255, 255, 255, 0.11)',
    qrSurface: 'light',
    fallbackCardStart: '#1C1F26',
    fallbackCardEnd: '#0D0F13',
  },
  {
    id: 'gold',
    label: 'طلایی حرم',
    swatchClass: 'bg-amber-300',
    isLight: false,
    bgBase: '#100b06',
    coverBlurAlpha: 0.32,
    coverSaturation: 1.05,
    overlayTop: 'rgba(14, 9, 5, 0.56)',
    overlayMid: 'rgba(14, 9, 5, 0.28)',
    overlayBottom: 'rgba(10, 6, 3, 0.88)',
    ambientWash: 'rgba(217, 155, 68, 0.20)',
    ambientSecondary: 'rgba(120, 74, 26, 0.22)',
    titleColor: '#FFFBF2',
    subtitleColor: '#ECC784',
    brandColor: 'rgba(255, 246, 228, 0.90)',
    lyricColor: 'rgba(247, 236, 214, 0.92)',
    hostColor: '#ECC784',
    accentBar: '#E8B85B',
    hairline: 'rgba(255, 232, 192, 0.16)',
    artRim: 'rgba(255, 236, 204, 0.18)',
    artShadowColor: 'rgba(0, 0, 0, 0.62)',
    dockBg: 'rgba(20, 14, 8, 0.58)',
    dockBorder: 'rgba(245, 200, 120, 0.16)',
    qrSurface: 'light',
    fallbackCardStart: '#2A1E11',
    fallbackCardEnd: '#120C06',
  },
  {
    id: 'pearl',
    label: 'روشن مرواریدی',
    swatchClass: 'bg-white border border-slate-300',
    isLight: true,
    bgBase: '#f5f6f4',
    coverBlurAlpha: 0.18,
    coverSaturation: 0.45,
    overlayTop: 'rgba(248, 249, 247, 0.84)',
    overlayMid: 'rgba(245, 246, 244, 0.74)',
    overlayBottom: 'rgba(242, 244, 241, 0.94)',
    ambientWash: 'rgba(15, 118, 110, 0.08)',
    ambientSecondary: 'rgba(20, 83, 76, 0.05)',
    titleColor: '#0E1C1B',
    subtitleColor: '#0F766E',
    brandColor: '#1E3331',
    lyricColor: '#233533',
    hostColor: '#0F766E',
    accentBar: '#0F766E',
    hairline: 'rgba(14, 28, 27, 0.12)',
    artRim: 'rgba(14, 28, 27, 0.09)',
    artShadowColor: 'rgba(11, 29, 27, 0.22)',
    dockBg: 'rgba(255, 255, 255, 0.78)',
    dockBorder: 'rgba(14, 28, 27, 0.09)',
    qrSurface: 'light',
    fallbackCardStart: '#E2EBE9',
    fallbackCardEnd: '#D3E0DD',
  },
];

const FORMAT_OPTIONS: Array<{ id: CardFormat; label: string; ratio: string }> = [
  { id: 'story', label: 'استوری', ratio: '۹:۱۶' },
  { id: 'square', label: 'مربعی', ratio: '۱:۱' },
  { id: 'landscape', label: 'افقی', ratio: '۱۶:۹' },
];

const QR_SURFACE_OPTIONS: Array<{ id: KhimeQrSurface; label: string }> = [
  { id: 'light', label: 'روشن' },
  { id: 'dark', label: 'تیره' },
  { id: 'transparent', label: 'شفاف' },
];

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length >= maxLines - 1) {
        let rest = word;
        while (ctx.measureText(`${rest}…`).width > maxWidth && rest.length > 1) {
          rest = rest.slice(0, -1);
        }
        lines.push(`${rest}…`);
        return lines;
      }
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function extractCouplets(raw: string): string[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim())
    .filter((l) => l.length > 3 && l.length < 96);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const pair = lines[i + 1] ? `${lines[i]}\n${lines[i + 1]}` : lines[i];
    out.push(pair);
    if (out.length >= 16) break;
  }
  return out;
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function loadDataUrlAsImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

let fontsLoadedPromise: Promise<void> | null = null;

function ensureVazirmatnLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  if (!fontsLoadedPromise) {
    fontsLoadedPromise = Promise.allSettled([
      document.fonts.load('400 28px Vazirmatn'),
      document.fonts.load('500 28px Vazirmatn'),
      document.fonts.load('600 32px Vazirmatn'),
      document.fonts.load('700 32px Vazirmatn'),
      document.fonts.load('800 42px Vazirmatn'),
      document.fonts.load('900 64px Vazirmatn'),
      document.fonts.ready,
    ]).then(() => undefined);
  }
  return fontsLoadedPromise;
}

let cachedClientLogoDataUri: string | null = null;

async function getClientKhimeLogoDataUri(): Promise<string | null> {
  if (cachedClientLogoDataUri) return cachedClientLogoDataUri;
  const img = await loadImageSafe('/khime.png?v=0.4.6');
  if (!img || typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(img, 0, 0, 160, 160);
    cachedClientLogoDataUri = c.toDataURL('image/png');
    return cachedClientLogoDataUri;
  } catch {
    return null;
  }
}

function drawAmbientBackdrop(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  coverImg: HTMLImageElement | null,
  theme: ThemePreset,
) {
  ctx.fillStyle = theme.bgBase;
  ctx.fillRect(0, 0, W, H);

  if (coverImg) {
    ctx.save();
    ctx.globalAlpha = theme.coverBlurAlpha;
    ctx.filter = `blur(96px) saturate(${theme.coverSaturation})`;
    const scale = Math.max(W / coverImg.width, H / coverImg.height) * 1.24;
    const dw = coverImg.width * scale;
    const dh = coverImg.height * scale;
    ctx.drawImage(coverImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  const gA = ctx.createRadialGradient(W * 0.8, H * 0.18, 20, W * 0.8, H * 0.18, Math.max(W, H) * 0.68);
  gA.addColorStop(0, theme.ambientWash);
  gA.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gA;
  ctx.fillRect(0, 0, W, H);

  const gB = ctx.createRadialGradient(W * 0.18, H * 0.84, 20, W * 0.18, H * 0.84, Math.max(W, H) * 0.62);
  gB.addColorStop(0, theme.ambientSecondary);
  gB.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gB;
  ctx.fillRect(0, 0, W, H);

  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, theme.overlayTop);
  shade.addColorStop(0.46, theme.overlayMid);
  shade.addColorStop(1, theme.overlayBottom);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
}

function drawHeroCover(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  radius: number,
  coverImg: HTMLImageElement | null,
  logoImg: HTMLImageElement | null,
  theme: ThemePreset,
) {
  ctx.save();
  ctx.shadowColor = theme.artShadowColor;
  ctx.shadowBlur = Math.round(size * 0.13);
  ctx.shadowOffsetY = Math.round(size * 0.042);
  roundedRectPath(ctx, x, y, size, size, radius);
  ctx.fillStyle = theme.bgBase;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, x, y, size, size, radius);
  ctx.clip();
  if (coverImg) {
    const s = Math.max(size / coverImg.width, size / coverImg.height);
    const iw = coverImg.width * s;
    const ih = coverImg.height * s;
    ctx.drawImage(coverImg, x + (size - iw) / 2, y + (size - ih) / 2, iw, ih);
  } else {
    const fg = ctx.createLinearGradient(x, y, x + size, y + size);
    fg.addColorStop(0, theme.fallbackCardStart);
    fg.addColorStop(1, theme.fallbackCardEnd);
    ctx.fillStyle = fg;
    ctx.fillRect(x, y, size, size);

    const orb = ctx.createRadialGradient(x + size / 2, y + size * 0.48, 10, x + size / 2, y + size * 0.48, size * 0.52);
    orb.addColorStop(0, theme.ambientWash);
    orb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = orb;
    ctx.fillRect(x, y, size, size);

    if (logoImg) {
      const lSize = Math.round(size * 0.34);
      ctx.drawImage(logoImg, x + (size - lSize) / 2, y + (size - lSize) / 2, lSize, lSize);
    }
  }
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, x + 0.75, y + 0.75, size - 1.5, size - 1.5, radius);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.artRim;
  ctx.stroke();
  ctx.restore();
}

export interface StoryShareModalProps {
  target: StoryShareTarget | null;
  onClose: () => void;
}

export const StoryShareModal: React.FC<StoryShareModalProps> = ({ target, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>('card');
  const [format, setFormat] = useState<CardFormat>('story');
  const [cardStyle, setCardStyle] = useState<CardStyle>('cover');
  const [themeId, setThemeId] = useState<ThemeId>('emerald');
  const [includeQr, setIncludeQr] = useState(true);
  const [includeLyric, setIncludeLyric] = useState(false);
  const [couplets, setCouplets] = useState<string[]>([]);
  const [coupletIdx, setCoupletIdx] = useState(0);
  const [qrWithFrame, setQrWithFrame] = useState(true);
  const [qrSurface, setQrSurface] = useState<KhimeQrSurface>('light');
  const [shareUrl, setShareUrl] = useState('');
  const [shareText, setShareText] = useState('');
  const [cardQrDataUrl, setCardQrDataUrl] = useState<string | null>(null);
  const [standaloneQrSvg, setStandaloneQrSvg] = useState<string | null>(null);
  const [standaloneQrUrl, setStandaloneQrUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const canShareFiles = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
    try {
      const probe = new File([''], 'card.png', { type: 'image/png' });
      return navigator.canShare({ files: [probe] });
    } catch {
      return false;
    }
  }, []);

  const meta = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'track') {
      const t = target.track;
      return {
        title: String(t.title || t.name || 'نوا').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '').trim(),
        subtitle: String(t.artist || 'مداح اهل‌بیت').trim(),
        coverUrl: t.path ? `/api/cover?file=${encodeURIComponent(t.path)}` : null,
      };
    }
    const p = target.playlist;
    const count = target.tracksCount ?? p.tracks?.length ?? 0;
    return {
      title: String(p.name || 'گلچین نوا').trim(),
      subtitle: count > 0 ? `${count.toLocaleString('fa-IR')} نوا · ${BRAND_NAME}` : `گلچین منتخب ${BRAND_NAME}`,
      coverUrl: p.cover || null,
    };
  }, [target]);

  const theme = useMemo(
    () => THEMES.find((t) => t.id === themeId) || THEMES[0],
    [themeId],
  );

  const displayHost = useMemo(
    () =>
      (shareUrl || (typeof window !== 'undefined' ? window.location.origin : 'web.khime.app'))
        .replace(/^https?:\/\//i, '')
        .split('?')[0]
        .slice(0, 32),
    [shareUrl],
  );

  // Load lyrics couplets when a track is selected
  useEffect(() => {
    if (!target) return;
    setActiveTab('card');
    setCardStyle('cover');
    setCouplets([]);
    setCoupletIdx(0);
    setIncludeLyric(false);
    setCopiedLink(false);

    let cancelled = false;
    if (target.kind === 'track' && target.track.path) {
      void fetchLyricsForPath(target.track.path)
        .then((res) => {
          if (cancelled || !res) return;
          const text = lyricsDisplayText(res);
          const pairs = extractCouplets(text);
          if (pairs.length > 0) setCouplets(pairs);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [target]);

  // Generate clean opaque short link
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    void (async () => {
      try {
        const res =
          target.kind === 'track'
            ? await createUniversalShareLink({
                kind: 'track',
                trackId: target.track.trackId,
                path: target.track.path,
                slug: buildTrackSeoSlug(target.track),
                title: target.track.title || target.track.name,
                artist: target.track.artist,
                autoplay: true,
              })
            : await createUniversalShareLink({
                kind: 'playlist',
                owner: target.playlist.owner || 'public',
                id: target.playlist.id || target.playlist.name,
                name: target.playlist.name,
                scope:
                  target.playlist.owner === 'public-album'
                    ? 'album'
                    : target.playlist.owner === 'public'
                      ? 'public'
                      : 'user',
              });
        if (!cancelled) {
          setShareUrl(res.shareUrl);
          setShareText(res.shareText);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target]);

  // Embedded crisp high-contrast QR for Story Cards
  useEffect(() => {
    if (!shareUrl) {
      setCardQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void getClientKhimeLogoDataUri().then((logoUri) => {
      if (cancelled) return;
      try {
        const svg = buildKhimeBrandedQrSvg({
          url: shareUrl,
          size: 320,
          theme: themeId,
          centerLogoDataUri: logoUri,
          withFrame: false,
          surface: theme.qrSurface,
        });
        setCardQrDataUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      } catch {
        setCardQrDataUrl(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [shareUrl, themeId, theme.qrSurface]);

  // Standalone QR preview (supports Framed Card vs Minimal Standalone + Light/Dark/Transparent)
  useEffect(() => {
    if (!shareUrl) {
      setStandaloneQrSvg(null);
      setStandaloneQrUrl(null);
      return;
    }
    let cancelled = false;
    void getClientKhimeLogoDataUri().then((logoUri) => {
      if (cancelled) return;
      try {
        const showCaption = qrWithFrame && qrSurface !== 'transparent';
        const svg = buildKhimeBrandedQrSvg({
          url: shareUrl,
          size: 640,
          theme: themeId,
          centerLogoDataUri: logoUri,
          withFrame: qrWithFrame,
          surface: qrSurface,
          caption: showCaption ? `${BRAND_NAME} · اسکن برای شنیدن` : null,
          subcaption: showCaption ? displayHost : null,
          captionFontFamily: "'Vazirmatn', system-ui, sans-serif",
        });
        setStandaloneQrSvg(svg);
        setStandaloneQrUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      } catch {
        setStandaloneQrSvg(null);
        setStandaloneQrUrl(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [shareUrl, themeId, qrWithFrame, qrSurface, displayHost]);

  const effectiveCardStyle: CardStyle =
    cardStyle === 'quote' && couplets.length > 0 ? 'quote' : 'cover';

  const activeLyric = useMemo(() => {
    if (couplets.length === 0) return '';
    if (effectiveCardStyle === 'quote' || includeLyric) {
      return couplets[coupletIdx % couplets.length] || '';
    }
    return '';
  }, [effectiveCardStyle, includeLyric, couplets, coupletIdx]);

  // Studio-grade editorial Canvas renderer with authentic Vazirmatn typography
  useEffect(() => {
    if (!target || !meta) return;
    let cancelled = false;
    setRendering(true);

    void (async () => {
      try {
        await ensureVazirmatnLoaded();
        const [coverImg, logoImg, qrImg] = await Promise.all([
          meta.coverUrl ? loadImageSafe(meta.coverUrl) : Promise.resolve(null),
          loadImageSafe('/khime.png?v=0.4.6'),
          includeQr && cardQrDataUrl ? loadDataUrlAsImage(cardQrDataUrl) : Promise.resolve(null),
        ]);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const W = format === 'landscape' ? 1920 : 1080;
        const H = format === 'story' ? 1920 : 1080;
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        drawAmbientBackdrop(ctx, W, H, coverImg, theme);

        if (effectiveCardStyle === 'quote' && activeLyric) {
          // Dedicated Editorial Lyric Quote Card (کارت استوری شعر) across 9:16, 1:1, and 16:9
          const padX = format === 'landscape' ? 128 : 92;
          const dockW = W - padX * 2;
          const dockH = format === 'story' ? (qrImg ? 168 : 108) : (qrImg ? 132 : 90);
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
          const headerTextMaxW = headerTextRight - padX;

          drawHeroCover(ctx, thumbX, headerY, thumbSize, thumbRadius, coverImg, logoImg, theme);

          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = theme.titleColor;
          ctx.font = `900 ${format === 'story' ? 38 : 32}px Vazirmatn, sans-serif`;
          const headerTitle = wrapTextLines(ctx, meta.title, headerTextMaxW, 1)[0] || meta.title;
          ctx.fillText(headerTitle, headerTextRight, headerY + Math.round(thumbSize * 0.34));

          ctx.fillStyle = theme.subtitleColor;
          ctx.font = `600 ${format === 'story' ? 27 : 23}px Vazirmatn, sans-serif`;
          const headerSub = wrapTextLines(ctx, meta.subtitle, headerTextMaxW, 1)[0] || meta.subtitle;
          ctx.fillText(headerSub, headerTextRight, headerY + Math.round(thumbSize * 0.72));

          // Wrapped lyric centerpiece
          const maxQuoteW = W - padX * 2 - 36;
          const baseQuoteFontSize = format === 'story' ? 54 : format === 'square' ? 46 : 50;
          ctx.font = `700 ${baseQuoteFontSize}px Vazirmatn, sans-serif`;
          const rawParts = activeLyric.split('\n').map((s) => s.trim()).filter(Boolean);
          const expandedQuoteLines: string[] = [];
          for (const rawLine of rawParts) {
            const wrapped = wrapTextLines(ctx, rawLine, maxQuoteW, 2);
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
          const firstQuoteY = Math.round(quoteMidY - totalQuoteH / 2);
          const quoteFramePad = format === 'story' ? 78 : 52;
          const topRuleY = Math.max(quoteRegionTop + 10, firstQuoteY - qFontSize * 0.55 - quoteFramePad);
          const botRuleY = Math.min(quoteRegionBottom - 10, firstQuoteY + totalQuoteH + qFontSize * 0.55 + quoteFramePad);

          ctx.fillStyle = theme.accentBar;
          roundedRectPath(ctx, Math.round(W / 2 - 44), Math.round(topRuleY), 88, 4, 2);
          ctx.fill();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = theme.titleColor;
          ctx.font = `700 ${qFontSize}px Vazirmatn, sans-serif`;
          expandedQuoteLines.forEach((ql, idx) => {
            ctx.fillText(ql, Math.round(W / 2), firstQuoteY + idx * qLineStep);
          });

          ctx.strokeStyle = theme.hairline;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(Math.round(W / 2 - 84), Math.round(botRuleY));
          ctx.lineTo(Math.round(W / 2 + 84), Math.round(botRuleY));
          ctx.stroke();
          ctx.restore();

          ctx.save();
          roundedRectPath(ctx, dockX, dockY, dockW, dockH, 26);
          ctx.fillStyle = theme.dockBg;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = theme.dockBorder;
          ctx.stroke();
          ctx.restore();

          if (qrImg) {
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrBoxSize, qrBoxSize, 16);
            ctx.clip();
            ctx.drawImage(qrImg, qrX, qrY, qrBoxSize, qrBoxSize);
            ctx.restore();

            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = theme.titleColor;
            ctx.font = `700 ${format === 'story' ? 30 : 25}px Vazirmatn, sans-serif`;
            ctx.fillText(`شنیدن در ${BRAND_NAME}`, dockX + dockW - 36, dockY + dockH * 0.38);

            ctx.direction = 'ltr';
            ctx.fillStyle = theme.hostColor;
            ctx.font = `500 ${format === 'story' ? 22 : 19}px Vazirmatn, sans-serif`;
            ctx.fillText(displayHost, dockX + dockW - 36, dockY + dockH * 0.69);
            ctx.restore();
          } else {
            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = theme.titleColor;
            ctx.font = `700 ${format === 'story' ? 28 : 24}px Vazirmatn, sans-serif`;
            ctx.fillText(`پخش آنلاین در ${BRAND_NAME}`, dockX + dockW - 36, dockY + dockH / 2);

            ctx.direction = 'ltr';
            ctx.textAlign = 'left';
            ctx.fillStyle = theme.hostColor;
            ctx.font = `500 ${format === 'story' ? 22 : 19}px Vazirmatn, sans-serif`;
            ctx.fillText(displayHost, dockX + 36, dockY + dockH / 2);
            ctx.restore();
          }
        } else if (format === 'story') {
          const hasLyric = Boolean(activeLyric);
          const artSize = hasLyric ? 760 : 840;
          const artX = (W - artSize) / 2;
          const artY = hasLyric ? 226 : 292;
          const artRadius = 38;

          // Subtle centered brand lockup
          ctx.save();
          ctx.direction = 'rtl';
          const topY = hasLyric ? 132 : 168;
          const logoSz = 42;
          ctx.font = '700 31px Vazirmatn, sans-serif';
          const brandW = ctx.measureText(BRAND_NAME).width;
          const groupW = brandW + (logoImg ? logoSz + 12 : 0);
          const gx = (W - groupW) / 2;
          if (logoImg) {
            ctx.drawImage(logoImg, gx + brandW + 12, topY - logoSz / 2, logoSz, logoSz);
          }
          ctx.fillStyle = theme.brandColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(BRAND_NAME, gx, topY + 2);
          ctx.restore();

          drawHeroCover(ctx, artX, artY, artSize, artRadius, coverImg, logoImg, theme);

          // Title & artist in authentic multi-weight Vazirmatn
          const titleTop = artY + artSize + (hasLyric ? 78 : 96);
          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';

          ctx.font = '900 66px Vazirmatn, sans-serif';
          let titleLines = wrapTextLines(ctx, meta.title, 880, 2);
          if (titleLines.length > 1) {
            ctx.font = '900 58px Vazirmatn, sans-serif';
            titleLines = wrapTextLines(ctx, meta.title, 880, 2);
          }
          const titleLineH = titleLines.length > 1 ? 82 : 88;
          ctx.fillStyle = theme.titleColor;
          titleLines.forEach((line, i) => {
            ctx.fillText(line, W / 2, titleTop + i * titleLineH);
          });

          const artistY = titleTop + titleLines.length * titleLineH + 22;
          ctx.fillStyle = theme.subtitleColor;
          ctx.font = '600 36px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, 820, 1);
          if (subLines[0]) ctx.fillText(subLines[0], W / 2, artistY);

          // Minimal hairline-framed lyric couplet (no boxy card-inside-card)
          if (hasLyric) {
            const qCenterY = artistY + 148;
            const ruleW = 140;
            ctx.strokeStyle = theme.hairline;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(W / 2 - ruleW / 2, qCenterY - 78);
            ctx.lineTo(W / 2 + ruleW / 2, qCenterY - 78);
            ctx.moveTo(W / 2 - ruleW / 2, qCenterY + 78);
            ctx.lineTo(W / 2 + ruleW / 2, qCenterY + 78);
            ctx.stroke();

            ctx.fillStyle = theme.lyricColor;
            ctx.font = '500 31px Vazirmatn, sans-serif';
            ctx.textBaseline = 'middle';
            const parts = activeLyric.split('\n').slice(0, 2);
            if (parts.length === 2) {
              ctx.fillText(wrapTextLines(ctx, parts[0], 820, 1)[0] || '', W / 2, qCenterY - 24);
              ctx.fillText(wrapTextLines(ctx, parts[1], 820, 1)[0] || '', W / 2, qCenterY + 28);
            } else {
              ctx.fillText(wrapTextLines(ctx, parts[0], 820, 1)[0] || '', W / 2, qCenterY);
            }
          }
          ctx.restore();

          // Quiet minimalist bottom dock
          const dockW = 860;
          const dockH = qrImg ? 168 : 108;
          const dockX = (W - dockW) / 2;
          const dockY = H - dockH - 112;

          ctx.save();
          roundedRectPath(ctx, dockX, dockY, dockW, dockH, 28);
          ctx.fillStyle = theme.dockBg;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = theme.dockBorder;
          ctx.stroke();
          ctx.restore();

          if (qrImg) {
            const qrSize = 128;
            const qrX = dockX + 20;
            const qrY = dockY + (dockH - qrSize) / 2;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 18);
            ctx.clip();
            ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
            ctx.restore();

            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = theme.titleColor;
            ctx.font = '700 30px Vazirmatn, sans-serif';
            ctx.fillText(`شنیدن در ${BRAND_NAME}`, dockX + dockW - 36, dockY + dockH * 0.38);

            ctx.direction = 'ltr';
            ctx.fillStyle = theme.hostColor;
            ctx.font = '500 22px Vazirmatn, sans-serif';
            ctx.fillText(displayHost, dockX + dockW - 36, dockY + dockH * 0.68);
            ctx.restore();
          } else {
            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = theme.titleColor;
            ctx.font = '700 28px Vazirmatn, sans-serif';
            ctx.fillText(`پخش آنلاین در ${BRAND_NAME}`, dockX + dockW - 36, dockY + dockH / 2);

            ctx.direction = 'ltr';
            ctx.textAlign = 'left';
            ctx.fillStyle = theme.hostColor;
            ctx.font = '500 22px Vazirmatn, sans-serif';
            ctx.fillText(displayHost, dockX + 36, dockY + dockH / 2);
            ctx.restore();
          }
        } else if (format === 'square') {
          const artSize = 588;
          const artX = (W - artSize) / 2;
          const artY = 92;
          drawHeroCover(ctx, artX, artY, artSize, 32, coverImg, logoImg, theme);

          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = theme.titleColor;
          ctx.font = '900 46px Vazirmatn, sans-serif';
          const titleLines = wrapTextLines(ctx, meta.title, 900, 1);
          if (titleLines[0]) ctx.fillText(titleLines[0], W / 2, artY + artSize + 44);

          ctx.fillStyle = theme.subtitleColor;
          ctx.font = '600 28px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, 820, 1);
          if (subLines[0]) ctx.fillText(subLines[0], W / 2, artY + artSize + 114);
          ctx.restore();

          const dockX = 78;
          const dockW = W - dockX * 2;
          const dockH = qrImg ? 124 : 86;
          const dockY = H - dockH - 64;

          ctx.save();
          roundedRectPath(ctx, dockX, dockY, dockW, dockH, 24);
          ctx.fillStyle = theme.dockBg;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = theme.dockBorder;
          ctx.stroke();
          ctx.restore();

          if (logoImg) {
            ctx.drawImage(logoImg, dockX + dockW - 72, dockY + (dockH - 44) / 2, 44, 44);
          }

          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          const textX = dockX + dockW - (logoImg ? 92 : 32);
          ctx.fillStyle = theme.titleColor;
          ctx.font = '700 25px Vazirmatn, sans-serif';
          ctx.fillText(BRAND_NAME, textX, dockY + dockH * 0.37);

          ctx.direction = 'ltr';
          ctx.fillStyle = theme.hostColor;
          ctx.font = '500 19px Vazirmatn, sans-serif';
          ctx.fillText(displayHost, textX, dockY + dockH * 0.69);
          ctx.restore();

          if (qrImg) {
            const qrSize = 96;
            const qrX = dockX + 14;
            const qrY = dockY + (dockH - qrSize) / 2;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 14);
            ctx.clip();
            ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
            ctx.restore();
          }
        } else {
          // 16:9 LANDSCAPE (1920 × 1080)
          const artSize = 740;
          const artX = W - artSize - 124;
          const artY = Math.round((H - artSize) / 2);
          drawHeroCover(ctx, artX, artY, artSize, 38, coverImg, logoImg, theme);

          const colRight = artX - 96;
          const colMaxW = colRight - 116;

          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          if (logoImg) {
            ctx.drawImage(logoImg, colRight - 50, 168, 50, 50);
          }
          ctx.fillStyle = theme.brandColor;
          ctx.font = '700 33px Vazirmatn, sans-serif';
          ctx.fillText(BRAND_NAME, colRight - (logoImg ? 66 : 0), 196);

          ctx.fillStyle = theme.accentBar;
          roundedRectPath(ctx, colRight - 72, 258, 72, 4, 2);
          ctx.fill();

          ctx.textBaseline = 'top';
          ctx.fillStyle = theme.titleColor;
          ctx.font = '900 74px Vazirmatn, sans-serif';
          let titleLines = wrapTextLines(ctx, meta.title, colMaxW, 2);
          if (titleLines.length > 1) {
            ctx.font = '900 64px Vazirmatn, sans-serif';
            titleLines = wrapTextLines(ctx, meta.title, colMaxW, 2);
          }
          titleLines.forEach((line, i) => {
            ctx.fillText(line, colRight, 318 + i * 96);
          });

          const artistY = 318 + titleLines.length * 96 + 22;
          ctx.fillStyle = theme.subtitleColor;
          ctx.font = '600 40px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, colMaxW, 1);
          if (subLines[0]) ctx.fillText(subLines[0], colRight, artistY);

          if (activeLyric) {
            ctx.fillStyle = theme.lyricColor;
            ctx.font = '400 29px Vazirmatn, sans-serif';
            const parts = activeLyric.split('\n').slice(0, 2);
            parts.forEach((line, idx) => {
              const wrapped = wrapTextLines(ctx, line, colMaxW, 1);
              if (wrapped[0]) ctx.fillText(wrapped[0], colRight, artistY + 88 + idx * 50);
            });
          }

          const footY = artY + artSize - (qrImg ? 132 : 58);
          ctx.strokeStyle = theme.hairline;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(116, footY - 30);
          ctx.lineTo(colRight, footY - 30);
          ctx.stroke();

          ctx.textBaseline = 'middle';
          ctx.fillStyle = theme.titleColor;
          ctx.font = '700 27px Vazirmatn, sans-serif';
          ctx.fillText(`شنیدن آنلاین در ${BRAND_NAME}`, colRight, footY + (qrImg ? 40 : 4));

          ctx.direction = 'ltr';
          ctx.fillStyle = theme.hostColor;
          ctx.font = '500 23px Vazirmatn, sans-serif';
          ctx.fillText(displayHost, colRight, footY + (qrImg ? 84 : 44));
          ctx.restore();

          if (qrImg) {
            const qrSize = 132;
            const qrX = 116;
            const qrY = artY + artSize - qrSize;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 18);
            ctx.clip();
            ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
            ctx.restore();
          }
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [target, meta, format, effectiveCardStyle, theme, activeLyric, displayHost, includeQr, cardQrDataUrl]);

  const exportBlob = useCallback(async (): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 0.96);
    });
  }, []);

  const handleDownloadCard = async () => {
    const blob = await exportBlob();
    if (!blob || !meta) {
      toast.error('آماده‌سازی تصویر با خطا مواجه شد');
      return;
    }
    const safeName = meta.title.replace(/[^\u0600-\u06FF\w-]+/g, '-').slice(0, 40) || 'khime';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `khime-${effectiveCardStyle}-${format}-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('کارت تصویر با کیفیت اصلی ذخیره شد');
  };

  const handleDownloadQrPng = async () => {
    if (!shareUrl || !meta) return;
    const safeName = meta.title.replace(/[^\u0600-\u06FF\w-]+/g, '-').slice(0, 32) || 'khime';
    try {
      await ensureVazirmatnLoaded();
      const logoUri = await getClientKhimeLogoDataUri();
      const showCaption = qrWithFrame && qrSurface !== 'transparent';
      const svg = buildKhimeBrandedQrSvg({
        url: shareUrl,
        size: 1024,
        theme: themeId,
        centerLogoDataUri: logoUri,
        withFrame: qrWithFrame,
        surface: qrSurface,
        caption: showCaption ? `${BRAND_NAME} · اسکن برای شنیدن` : null,
        subcaption: showCaption ? displayHost : null,
        captionFontFamily: "'Vazirmatn', system-ui, sans-serif",
      });
      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const img = await loadDataUrlAsImage(svgUrl);
      if (img) {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 1024;
        c.height = img.naturalHeight || 1024;
        const g = c.getContext('2d');
        if (g) {
          g.drawImage(img, 0, 0, c.width, c.height);
          const pngBlob = await new Promise<Blob | null>((resolve) =>
            c.toBlob((blob) => resolve(blob), 'image/png', 1),
          );
          if (pngBlob) {
            const url = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `khime-qr-${qrWithFrame ? 'card' : 'clean'}-${safeName}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            toast.success('کد کیوآر با کیفیت بالا ذخیره شد');
            return;
          }
        }
      }
    } catch {
      /* fallback below */
    }
    handleDownloadQrSvg();
  };

  const handleDownloadQrSvg = () => {
    if (!standaloneQrSvg || !meta) return;
    const safeName = meta.title.replace(/[^\u0600-\u06FF\w-]+/g, '-').slice(0, 32) || 'khime';
    const blob = new Blob([standaloneQrSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `khime-qr-${qrWithFrame ? 'card' : 'clean'}-${safeName}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('فایل برداری کد کیوآر (SVG) ذخیره شد');
  };

  const handleNativeFileShare = async () => {
    const blob = await exportBlob();
    if (!blob || !meta) return;
    const file = new File([blob], `khime-${format}.png`, { type: 'image/png' });
    if (canShareFiles && typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          files: [file],
          title: meta.title,
          text: shareText || `${meta.title} · ${BRAND_NAME}\n${shareUrl}`,
        });
        return;
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return;
      }
    }
    await handleDownloadCard();
  };

  const handleCopyLink = async () => {
    const targetUrl = shareUrl || (typeof window !== 'undefined' ? window.location.href : '');
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedLink(true);
      toast.success('لینک کوتاه اشتراک‌گذاری کپی شد');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error('کپی لینک ممکن نشد');
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {target && meta ? (
        <motion.div
          key="story-share-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-[220] bg-black/84 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-3 overflow-y-auto"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="اشتراک‌گذاری خیمه"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 18 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-t-3xl sm:rounded-2xl border border-white/10 bg-[#0d1212] shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.07] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-teal-500/12 border border-teal-400/20 text-teal-300 flex items-center justify-center shrink-0">
                  <Share2 size={17} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    اشتراک‌گذاری «{meta.title}»
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    کارت تصویر و کد کیوآر اختصاصی
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن"
                className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Clean Segmented Tabs */}
            <div className="px-4 pt-3 shrink-0">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.04]">
                <button
                  type="button"
                  onClick={() => setActiveTab('card')}
                  className={`min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'card' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ImageIcon size={14} />
                  <span>کارت تصویر</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('qr')}
                  className={`min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'qr' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <QrCode size={14} />
                  <span>کد کیوآر</span>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-3.5 sm:p-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-4 items-start">
                {/* Live Canvas Preview */}
                <div
                  className={`flex flex-col items-center justify-center rounded-2xl bg-black/45 p-1.5 relative w-fit mx-auto ${
                    activeTab === 'qr' ? 'hidden md:flex' : ''
                  }`}
                >
                  <canvas
                    ref={canvasRef}
                    className={`rounded-xl shadow-2xl border border-white/10 transition-all block ${
                      format === 'story'
                        ? 'w-[216px] sm:w-[228px] aspect-[9/16]'
                        : format === 'square'
                          ? 'w-[244px] sm:w-[260px] aspect-square'
                          : 'w-full max-w-[292px] aspect-video'
                    }`}
                  />
                  {rendering ? (
                    <div className="absolute inset-0 bg-black/55 backdrop-blur-xs rounded-2xl flex flex-col items-center justify-center gap-2 text-xs text-teal-300 font-bold">
                      <Loader2 size={20} className="animate-spin" />
                      <span>در حال طراحی...</span>
                    </div>
                  ) : null}
                </div>

                {/* Controls Column */}
                <div className="space-y-4">
                  {activeTab === 'card' ? (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-semibold text-slate-300 mb-2">ابعاد کارت</p>
                        <div className="grid grid-cols-3 gap-2">
                          {FORMAT_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setFormat(opt.id)}
                              className={`min-h-[48px] px-2 py-2 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                                format === opt.id
                                  ? 'border-teal-400 bg-teal-400/12 text-white'
                                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                              }`}
                            >
                              <span className="text-xs font-bold">{opt.label}</span>
                              <span className="text-[10px] text-slate-400">{opt.ratio}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-semibold text-slate-300 mb-2">رنگ و فضا</p>
                        <div className="grid grid-cols-2 gap-2">
                          {THEMES.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setThemeId(t.id)}
                              className={`min-h-[42px] px-3 py-2 rounded-xl border text-[11.5px] font-bold transition-all cursor-pointer flex items-center gap-2 ${
                                themeId === t.id
                                  ? 'border-teal-400 bg-teal-500/12 text-white'
                                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                              }`}
                            >
                              <span className={`w-3 h-3 rounded-full shrink-0 ${t.swatchClass}`} />
                              <span className="truncate">{t.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {couplets.length > 0 ? (
                        <div>
                          <p className="text-xs font-semibold text-slate-300 mb-2">سبک کارت</p>
                          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/[0.04]">
                            <button
                              type="button"
                              onClick={() => setCardStyle('cover')}
                              className={`min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                effectiveCardStyle === 'cover'
                                  ? 'bg-white/12 text-white'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              <ImageIcon size={14} />
                              <span>کارت کاور</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCardStyle('quote');
                                setIncludeLyric(true);
                              }}
                              className={`min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                effectiveCardStyle === 'quote'
                                  ? 'bg-teal-400 text-[#051412]'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              <Quote size={14} />
                              <span>کارت شعر</span>
                            </button>
                          </div>
                        </div>
                      ) : null}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setIncludeQr((v) => !v)}
                          className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                            includeQr
                              ? 'border-teal-400/50 bg-teal-500/12 text-teal-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
                          }`}
                        >
                          <QrCode size={14} />
                          <span>کد کیوآر: {includeQr ? 'فعال' : 'خاموش'}</span>
                        </button>

                        {couplets.length > 0 && effectiveCardStyle === 'cover' && format !== 'square' ? (
                          <button
                            type="button"
                            onClick={() => setIncludeLyric((v) => !v)}
                            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              includeLyric
                                ? 'border-teal-400/50 bg-teal-500/12 text-teal-200'
                                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
                            }`}
                          >
                            <Quote size={14} />
                            <span>بیت شعر: {includeLyric ? 'فعال' : 'خاموش'}</span>
                          </button>
                        ) : null}
                      </div>

                      {couplets.length > 0 && (effectiveCardStyle === 'quote' || (includeLyric && format !== 'square')) ? (
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <p className="text-xs font-semibold text-slate-300">انتخاب بیت شعر</p>
                            <span className="text-[11px] text-slate-400">
                              {((coupletIdx % couplets.length) + 1).toLocaleString('fa-IR')} از {couplets.length.toLocaleString('fa-IR')}
                            </span>
                          </div>
                          <div className="max-h-[156px] overflow-y-auto space-y-1.5 pe-1">
                            {couplets.map((pair, idx) => {
                              const selected = coupletIdx % couplets.length === idx;
                              const lines = pair.split('\n');
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    setCoupletIdx(idx);
                                    setIncludeLyric(true);
                                  }}
                                  className={`w-full text-start px-3 py-2 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                                    selected
                                      ? 'border-teal-400 bg-teal-500/12 text-white'
                                      : 'border-white/8 bg-white/[0.025] text-slate-300 hover:bg-white/[0.06]'
                                  }`}
                                >
                                  <span
                                    className={`w-5 h-5 rounded-md text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                                      selected ? 'bg-teal-400 text-[#051412]' : 'bg-white/10 text-slate-400'
                                    }`}
                                  >
                                    {(idx + 1).toLocaleString('fa-IR')}
                                  </span>
                                  <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed font-medium">
                                    <span className="block truncate">{lines[0]}</span>
                                    {lines[1] ? <span className="block truncate opacity-80">{lines[1]}</span> : null}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      <div
                        className={`rounded-2xl p-5 flex flex-col items-center justify-center ${
                          qrSurface === 'transparent'
                            ? 'bg-[repeating-conic-gradient(#1f2937_0%_25%,#111827_0%_50%)] bg-[length:18px_18px]'
                            : qrSurface === 'dark'
                              ? 'bg-[#070c0c]'
                              : 'bg-[#eef1f0]'
                        }`}
                      >
                        {standaloneQrUrl ? (
                          <img
                            src={standaloneQrUrl}
                            alt="کد کیوآر اختصاصی خیمه"
                            className="w-48 sm:w-52 h-auto object-contain rounded-xl shadow-lg block"
                          />
                        ) : (
                          <div className="w-48 h-48 rounded-xl bg-white/10 flex items-center justify-center">
                            <Loader2 size={24} className="animate-spin text-teal-400" />
                          </div>
                        )}
                      </div>

                      {/* Standalone vs Framed Toggle */}
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.04]">
                        <button
                          type="button"
                          onClick={() => setQrWithFrame(true)}
                          className={`min-h-[38px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            qrWithFrame ? 'bg-white/12 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          با قاب خیمه
                        </button>
                        <button
                          type="button"
                          onClick={() => setQrWithFrame(false)}
                          className={`min-h-[38px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            !qrWithFrame ? 'bg-white/12 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          تکی بدون قاب
                        </button>
                      </div>

                      {/* Surface & Color Theme */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {QR_SURFACE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setQrSurface(opt.id)}
                            className={`min-h-[38px] rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                              qrSurface === opt.id
                                ? 'border-teal-400 bg-teal-500/12 text-white'
                                : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        {THEMES.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setThemeId(t.id)}
                            className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-2 ${
                              themeId === t.id
                                ? 'border-teal-400 bg-teal-500/12 text-white'
                                : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                            }`}
                          >
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${t.swatchClass}`} />
                            <span className="truncate">{t.label}</span>
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDownloadQrPng()}
                          disabled={!standaloneQrUrl}
                          className="min-h-[42px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Download size={14} />
                          <span>دانلود PNG</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadQrSvg}
                          disabled={!standaloneQrSvg}
                          className="min-h-[42px] px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 disabled:opacity-50 text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Download size={14} />
                          <span>دانلود SVG</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Short Link + Primary Actions */}
                  <div className="space-y-2.5 pt-3 border-t border-white/[0.07]">
                    {shareUrl ? (
                      <div dir="ltr" className="rounded-xl bg-black/45 px-3 py-2.5 text-xs font-medium text-teal-300 truncate text-center">
                        {shareUrl}
                      </div>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="w-full min-h-[46px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] text-[#051412] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      {copiedLink ? <Check size={17} /> : <Copy size={16} />}
                      <span>{copiedLink ? 'لینک کپی شد' : 'کپی لینک کوتاه'}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleDownloadCard()}
                        className="min-h-[42px] px-3 rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download size={15} />
                        <span>ذخیره کارت</span>
                      </button>
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleNativeFileShare()}
                        className="min-h-[42px] px-3 rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Share2 size={15} />
                        <span>{canShareFiles ? 'اشتراک تصویر' : 'دانلود کارت'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
};
