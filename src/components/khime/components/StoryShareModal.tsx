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
import { buildKhimeBrandedQrSvg, type KhimeCardThemeId } from '../../../shared/khimeQrSvg';

export type StoryShareTarget =
  | { kind: 'track'; track: Track }
  | { kind: 'playlist'; playlist: Playlist; tracksCount?: number };

type StudioTab = 'card' | 'qr';
type CardFormat = 'story' | 'square' | 'landscape';
type ThemeId = 'emerald' | 'obsidian' | 'gold';

type ThemePreset = {
  id: ThemeId;
  label: string;
  bgBase: string;
  glowA: string;
  glowB: string;
  accent: string;
  overlayTop: string;
  overlayBottom: string;
  coverBlurAlpha: number;
};

const THEMES: ThemePreset[] = [
  {
    id: 'emerald',
    label: 'زمردی خیمه',
    bgBase: '#050c0d',
    glowA: 'rgba(45, 212, 191, 0.28)',
    glowB: 'rgba(13, 148, 136, 0.16)',
    accent: '#5eead4',
    overlayTop: 'rgba(4, 10, 11, 0.36)',
    overlayBottom: 'rgba(3, 8, 9, 0.80)',
    coverBlurAlpha: 0.44,
  },
  {
    id: 'obsidian',
    label: 'مشکی مخملی',
    bgBase: '#08080a',
    glowA: 'rgba(255, 255, 255, 0.10)',
    glowB: 'rgba(148, 163, 184, 0.08)',
    accent: '#f1f5f9',
    overlayTop: 'rgba(6, 6, 8, 0.46)',
    overlayBottom: 'rgba(4, 4, 6, 0.86)',
    coverBlurAlpha: 0.26,
  },
  {
    id: 'gold',
    label: 'طلایی حرم',
    bgBase: '#0d0905',
    glowA: 'rgba(245, 190, 96, 0.26)',
    glowB: 'rgba(180, 110, 32, 0.16)',
    accent: '#fcd385',
    overlayTop: 'rgba(12, 8, 4, 0.38)',
    overlayBottom: 'rgba(7, 5, 2, 0.84)',
    coverBlurAlpha: 0.38,
  },
];

const FORMAT_OPTIONS: Array<{ id: CardFormat; label: string; ratio: string }> = [
  { id: 'story', label: 'استوری', ratio: '۹:۱۶' },
  { id: 'square', label: 'مربعی', ratio: '۱:۱' },
  { id: 'landscape', label: 'افقی', ratio: '۱۶:۹' },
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
    .filter((l) => l.length > 3 && l.length < 90);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const pair = lines[i + 1] ? `${lines[i]}\n${lines[i + 1]}` : lines[i];
    out.push(pair);
    if (out.length >= 12) break;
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

let cachedClientLogoDataUri: string | null = null;

async function getClientKhimeLogoDataUri(): Promise<string | null> {
  if (cachedClientLogoDataUri) return cachedClientLogoDataUri;
  const img = await loadImageSafe('/khime.png?v=0.4.6');
  if (!img || typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas');
    c.width = 140;
    c.height = 140;
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(img, 0, 0, 140, 140);
    cachedClientLogoDataUri = c.toDataURL('image/png');
    return cachedClientLogoDataUri;
  } catch {
    return null;
  }
}

async function loadKhimeQrDataUrl(
  text: string,
  size = 512,
  theme: KhimeCardThemeId = 'emerald',
): Promise<string | null> {
  try {
    const logoUri = await getClientKhimeLogoDataUri();
    const svg = buildKhimeBrandedQrSvg({
      url: text,
      size,
      theme,
      centerLogoDataUri: logoUri,
      withFrame: false,
    });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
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
    ctx.filter = 'blur(90px) saturate(1.35)';
    const scale = Math.max(W / coverImg.width, H / coverImg.height) * 1.24;
    const dw = coverImg.width * scale;
    const dh = coverImg.height * scale;
    ctx.drawImage(coverImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  const gA = ctx.createRadialGradient(W * 0.78, H * 0.2, 20, W * 0.78, H * 0.2, Math.max(W, H) * 0.68);
  gA.addColorStop(0, theme.glowA);
  gA.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gA;
  ctx.fillRect(0, 0, W, H);

  const gB = ctx.createRadialGradient(W * 0.2, H * 0.82, 20, W * 0.2, H * 0.82, Math.max(W, H) * 0.62);
  gB.addColorStop(0, theme.glowB);
  gB.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gB;
  ctx.fillRect(0, 0, W, H);

  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, theme.overlayTop);
  shade.addColorStop(0.5, 'rgba(0,0,0,0.16)');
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
  // Multi-layer soft luxury elevation shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.62)';
  ctx.shadowBlur = Math.round(size * 0.14);
  ctx.shadowOffsetY = Math.round(size * 0.045);
  roundedRectPath(ctx, x, y, size, size, radius);
  ctx.fillStyle = '#0d1314';
  ctx.fill();
  ctx.restore();

  // Artwork fill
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
    fg.addColorStop(0, '#122123');
    fg.addColorStop(1, '#091112');
    ctx.fillStyle = fg;
    ctx.fillRect(x, y, size, size);

    const orb = ctx.createRadialGradient(x + size / 2, y + size / 2, 10, x + size / 2, y + size / 2, size * 0.5);
    orb.addColorStop(0, theme.glowA);
    orb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = orb;
    ctx.fillRect(x, y, size, size);

    if (logoImg) {
      const lSize = Math.round(size * 0.34);
      ctx.drawImage(logoImg, x + (size - lSize) / 2, y + (size - lSize) / 2, lSize, lSize);
    }
  }
  ctx.restore();

  // Subtle glass edge hairline highlight
  ctx.save();
  roundedRectPath(ctx, x + 0.75, y + 0.75, size - 1.5, size - 1.5, radius);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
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
  const [themeId, setThemeId] = useState<ThemeId>('emerald');
  const [includeQr, setIncludeQr] = useState(true);
  const [includeLyric, setIncludeLyric] = useState(false);
  const [couplets, setCouplets] = useState<string[]>([]);
  const [coupletIdx, setCoupletIdx] = useState(0);
  const [shareUrl, setShareUrl] = useState('');
  const [shareText, setShareText] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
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

  // Load lyrics couplets when a track is selected
  useEffect(() => {
    if (!target) return;
    setActiveTab('card');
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

  // Render Khime-branded QR with center Khime logo matching the active theme
  useEffect(() => {
    if (!shareUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void loadKhimeQrDataUrl(shareUrl, 512, themeId).then((qr) => {
      if (!cancelled) setQrDataUrl(qr);
    });
    return () => {
      cancelled = true;
    };
  }, [shareUrl, themeId]);

  const theme = useMemo(
    () => THEMES.find((t) => t.id === themeId) || THEMES[0],
    [themeId],
  );

  const activeLyric = useMemo(() => {
    if (!includeLyric || couplets.length === 0) return '';
    return couplets[coupletIdx % couplets.length] || '';
  }, [includeLyric, couplets, coupletIdx]);

  // High-resolution luxury editorial canvas renderer (9:16, 1:1, 16:9)
  useEffect(() => {
    if (!target || !meta) return;
    let cancelled = false;
    setRendering(true);

    void (async () => {
      try {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready;
        }
        const [coverImg, logoImg, qrImg] = await Promise.all([
          meta.coverUrl ? loadImageSafe(meta.coverUrl) : Promise.resolve(null),
          loadImageSafe('/khime.png?v=0.4.6'),
          includeQr && qrDataUrl ? loadDataUrlAsImage(qrDataUrl) : Promise.resolve(null),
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

        // 1. Seamless full-bleed ambient cover backdrop
        drawAmbientBackdrop(ctx, W, H, coverImg, theme);

        const displayHost = (shareUrl || (typeof window !== 'undefined' ? window.location.origin : 'khime.ir'))
          .replace(/^https?:\/\//i, '')
          .split('?')[0]
          .slice(0, 34);

        if (format === 'story') {
          // ── 9:16 STORY (1080 × 1920) ────────────────────────────────────
          const hasLyric = Boolean(activeLyric);
          const artSize = hasLyric ? 760 : 840;
          const artX = (W - artSize) / 2;
          const artY = hasLyric ? 220 : 285;

          // Subtle top wordmark centered
          ctx.save();
          ctx.direction = 'rtl';
          const topY = hasLyric ? 124 : 162;
          const logoSz = 48;
          ctx.font = '800 32px Vazirmatn, sans-serif';
          const brandW = ctx.measureText(BRAND_NAME).width;
          const groupW = brandW + (logoImg ? logoSz + 14 : 0);
          const gx = (W - groupW) / 2;
          if (logoImg) {
            ctx.drawImage(logoImg, gx + brandW + 14, topY - logoSz / 2, logoSz, logoSz);
          }
          ctx.fillStyle = 'rgba(248,250,252,0.92)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(BRAND_NAME, gx, topY + 2);
          ctx.restore();

          // Hero Cover
          drawHeroCover(ctx, artX, artY, artSize, 44, coverImg, logoImg, theme);

          // Bold Typography anchored cleanly beneath artwork
          const titleTop = artY + artSize + (hasLyric ? 76 : 92);
          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';

          ctx.fillStyle = '#ffffff';
          ctx.font = '900 66px Vazirmatn, sans-serif';
          const titleLines = wrapTextLines(ctx, meta.title, 880, 2);
          titleLines.forEach((line, i) => {
            ctx.fillText(line, W / 2, titleTop + i * 86);
          });

          const artistY = titleTop + titleLines.length * 86 + 18;
          ctx.fillStyle = theme.accent;
          ctx.font = '700 38px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, 820, 1);
          if (subLines[0]) ctx.fillText(subLines[0], W / 2, artistY);

          // Optional translucent lyric quote
          if (hasLyric) {
            const qY = artistY + 86;
            const qW = 860;
            const qH = 188;
            const qX = (W - qW) / 2;
            roundedRectPath(ctx, qX, qY, qW, qH, 30);
            ctx.fillStyle = 'rgba(255,255,255,0.065)';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(255,255,255,0.12)';
            ctx.stroke();

            ctx.fillStyle = 'rgba(241,245,249,0.95)';
            ctx.font = '600 32px Vazirmatn, sans-serif';
            ctx.textBaseline = 'middle';
            const parts = activeLyric.split('\n').slice(0, 2);
            if (parts.length === 2) {
              ctx.fillText(wrapTextLines(ctx, parts[0], qW - 72, 1)[0] || '', W / 2, qY + qH * 0.36);
              ctx.fillText(wrapTextLines(ctx, parts[1], qW - 72, 1)[0] || '', W / 2, qY + qH * 0.68);
            } else {
              ctx.fillText(wrapTextLines(ctx, parts[0], qW - 72, 1)[0] || '', W / 2, qY + qH / 2);
            }
          }
          ctx.restore();

          // Sleek floating bottom dock (no dead empty space)
          const dockW = 840;
          const dockH = qrImg ? 168 : 112;
          const dockX = (W - dockW) / 2;
          const dockY = H - dockH - 118;

          ctx.save();
          roundedRectPath(ctx, dockX, dockY, dockW, dockH, 34);
          ctx.fillStyle = 'rgba(6,12,13,0.62)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.stroke();
          ctx.restore();

          if (qrImg) {
            const qrSize = 124;
            const qrX = dockX + 24;
            const qrY = dockY + (dockH - qrSize) / 2;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 18);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.drawImage(qrImg, qrX + 8, qrY + 8, qrSize - 16, qrSize - 16);
            ctx.restore();

            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#f8fafc';
            ctx.font = '800 30px Vazirmatn, sans-serif';
            ctx.fillText(`شنیدن در ${BRAND_NAME}`, dockX + dockW - 38, dockY + dockH * 0.36);

            ctx.direction = 'ltr';
            ctx.fillStyle = theme.accent;
            ctx.font = '600 24px monospace';
            ctx.fillText(displayHost, dockX + dockW - 38, dockY + dockH * 0.68);
            ctx.restore();
          } else {
            ctx.save();
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#f8fafc';
            ctx.font = '800 28px Vazirmatn, sans-serif';
            ctx.fillText(`پخش آنلاین در ${BRAND_NAME}`, dockX + dockW - 40, dockY + dockH / 2);

            ctx.direction = 'ltr';
            ctx.textAlign = 'left';
            ctx.fillStyle = theme.accent;
            ctx.font = '600 23px monospace';
            ctx.fillText(displayHost, dockX + 40, dockY + dockH / 2);
            ctx.restore();
          }
        } else if (format === 'square') {
          // ── 1:1 SQUARE POST (1080 × 1080) ───────────────────────────────
          const artSize = 600;
          const artX = (W - artSize) / 2;
          const artY = 92;
          drawHeroCover(ctx, artX, artY, artSize, 36, coverImg, logoImg, theme);

          // Title & artist tight beneath cover
          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = '#ffffff';
          ctx.font = '900 50px Vazirmatn, sans-serif';
          const titleLines = wrapTextLines(ctx, meta.title, 900, 1);
          if (titleLines[0]) ctx.fillText(titleLines[0], W / 2, artY + artSize + 44);

          ctx.fillStyle = theme.accent;
          ctx.font = '700 30px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, 820, 1);
          if (subLines[0]) ctx.fillText(subLines[0], W / 2, artY + artSize + 114);
          ctx.restore();

          // Sleek edge-balanced bottom bar
          const dockX = 76;
          const dockW = W - dockX * 2;
          const dockH = qrImg ? 118 : 84;
          const dockY = H - dockH - 64;

          ctx.save();
          roundedRectPath(ctx, dockX, dockY, dockW, dockH, 26);
          ctx.fillStyle = 'rgba(6,12,13,0.62)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.stroke();
          ctx.restore();

          if (logoImg) {
            ctx.drawImage(logoImg, dockX + dockW - 76, dockY + (dockH - 46) / 2, 46, 46);
          }

          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          const textX = dockX + dockW - (logoImg ? 94 : 34);
          ctx.fillStyle = '#f8fafc';
          ctx.font = '800 26px Vazirmatn, sans-serif';
          ctx.fillText(BRAND_NAME, textX, dockY + dockH * 0.36);

          ctx.direction = 'ltr';
          ctx.fillStyle = theme.accent;
          ctx.font = '600 20px monospace';
          ctx.fillText(displayHost, textX, dockY + dockH * 0.69);
          ctx.restore();

          if (qrImg) {
            const qrSize = 90;
            const qrX = dockX + 14;
            const qrY = dockY + (dockH - qrSize) / 2;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 14);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.drawImage(qrImg, qrX + 6, qrY + 6, qrSize - 12, qrSize - 12);
            ctx.restore();
          }
        } else {
          // ── 16:9 LANDSCAPE (1920 × 1080) ────────────────────────────────
          const artSize = 740;
          const artX = W - artSize - 126;
          const artY = Math.round((H - artSize) / 2);
          drawHeroCover(ctx, artX, artY, artSize, 42, coverImg, logoImg, theme);

          // Left editorial typography column (right-aligned RTL facing cover)
          const colRight = artX - 96;
          const colMaxW = colRight - 110;

          // Brand eyebrow
          ctx.save();
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          if (logoImg) {
            ctx.drawImage(logoImg, colRight - 52, 168, 52, 52);
          }
          ctx.fillStyle = 'rgba(248,250,252,0.92)';
          ctx.font = '800 34px Vazirmatn, sans-serif';
          ctx.fillText(BRAND_NAME, colRight - (logoImg ? 70 : 0), 196);

          // Hairline accent rule
          ctx.fillStyle = theme.accent;
          roundedRectPath(ctx, colRight - 88, 260, 88, 5, 3);
          ctx.fill();

          // Hero Title
          ctx.textBaseline = 'top';
          ctx.fillStyle = '#ffffff';
          ctx.font = '900 74px Vazirmatn, sans-serif';
          const titleLines = wrapTextLines(ctx, meta.title, colMaxW, 2);
          titleLines.forEach((line, i) => {
            ctx.fillText(line, colRight, 316 + i * 96);
          });

          // Artist
          const artistY = 316 + titleLines.length * 96 + 24;
          ctx.fillStyle = theme.accent;
          ctx.font = '700 42px Vazirmatn, sans-serif';
          const subLines = wrapTextLines(ctx, meta.subtitle, colMaxW, 1);
          if (subLines[0]) ctx.fillText(subLines[0], colRight, artistY);

          // Optional single lyric couplet
          if (activeLyric) {
            ctx.fillStyle = 'rgba(226,232,240,0.88)';
            ctx.font = '500 30px Vazirmatn, sans-serif';
            const parts = activeLyric.split('\n').slice(0, 2);
            parts.forEach((line, idx) => {
              const wrapped = wrapTextLines(ctx, line, colMaxW, 1);
              if (wrapped[0]) ctx.fillText(wrapped[0], colRight, artistY + 88 + idx * 48);
            });
          }

          // Subtle footer bar aligned to left column bottom
          const footY = artY + artSize - (qrImg ? 128 : 60);
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(116, footY - 28);
          ctx.lineTo(colRight, footY - 28);
          ctx.stroke();

          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(241,245,249,0.92)';
          ctx.font = '700 28px Vazirmatn, sans-serif';
          ctx.fillText('پخش آنلاین و باکیفیت', colRight, footY + (qrImg ? 38 : 2));

          ctx.direction = 'ltr';
          ctx.fillStyle = theme.accent;
          ctx.font = '600 25px monospace';
          ctx.fillText(displayHost, colRight, footY + (qrImg ? 84 : 42));
          ctx.restore();

          if (qrImg) {
            const qrSize = 126;
            const qrX = 116;
            const qrY = artY + artSize - qrSize;
            ctx.save();
            roundedRectPath(ctx, qrX, qrY, qrSize, qrSize, 20);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.drawImage(qrImg, qrX + 8, qrY + 8, qrSize - 16, qrSize - 16);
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
  }, [target, meta, format, theme, activeLyric, shareUrl, includeQr, qrDataUrl]);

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
    a.download = `khime-${format}-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('کارت تصویر با کیفیت اصلی ذخیره شد');
  };

  const handleDownloadQr = async () => {
    if (!shareUrl || !meta) return;
    const safeName = meta.title.replace(/[^\u0600-\u06FF\w-]+/g, '-').slice(0, 32) || 'khime';
    try {
      const logoUri = await getClientKhimeLogoDataUri();
      const svg = buildKhimeBrandedQrSvg({
        url: shareUrl,
        size: 1024,
        theme: themeId,
        centerLogoDataUri: logoUri,
        withFrame: true,
      });
      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const img = await loadDataUrlAsImage(svgUrl);
      if (img) {
        const c = document.createElement('canvas');
        c.width = 1024;
        c.height = 1024;
        const g = c.getContext('2d');
        if (g) {
          g.drawImage(img, 0, 0, 1024, 1024);
          const pngBlob = await new Promise<Blob | null>((resolve) =>
            c.toBlob((blob) => resolve(blob), 'image/png', 1),
          );
          if (pngBlob) {
            const url = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `khime-qr-${safeName}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            toast.success('کد کیوآر اختصاصی خیمه دانلود شد');
            return;
          }
        }
      }
    } catch {
      /* fallback below */
    }
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `khime-qr-${safeName}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success('کد کیوآر دانلود شد');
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
          className="fixed inset-0 z-[220] bg-black/84 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto"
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
            className="w-full max-w-3xl rounded-t-3xl sm:rounded-2xl border border-white/12 bg-[#0d1212] shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
                  <Share2 size={17} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-white truncate">
                    اشتراک‌گذاری «{meta.title}»
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    کارت استوری، مربعی، افقی و کد کیوآر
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

            {/* 2 Clean Tabs */}
            <div className="px-4 sm:px-5 pt-3 shrink-0">
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setActiveTab('card')}
                  className={`min-h-[42px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    activeTab === 'card' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ImageIcon size={14} />
                  <span>کارت تصویر</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('qr')}
                  className={`min-h-[42px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    activeTab === 'qr' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <QrCode size={14} />
                  <span>کد کیوآر</span>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,256px)_1fr] gap-5 items-start">
                {/* Live Canvas Preview */}
                <div
                  className={`flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-black/55 p-3 relative min-h-[220px] ${
                    activeTab === 'qr' ? 'hidden md:flex' : ''
                  }`}
                >
                  <canvas
                    ref={canvasRef}
                    className={`rounded-xl shadow-2xl border border-white/10 transition-all ${
                      format === 'story'
                        ? 'w-full max-w-[186px] aspect-[9/16]'
                        : format === 'square'
                          ? 'w-full max-w-[224px] aspect-square'
                          : 'w-full max-w-[238px] aspect-video'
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
                        <p className="text-xs font-bold text-slate-300 mb-2">ابعاد کارت</p>
                        <div className="grid grid-cols-3 gap-2">
                          {FORMAT_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setFormat(opt.id)}
                              className={`min-h-[48px] px-2 py-2 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                                format === opt.id
                                  ? 'border-teal-400 bg-teal-400/15 text-white'
                                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                              }`}
                            >
                              <span className="text-xs font-bold">{opt.label}</span>
                              <span className="text-[10px] text-slate-400">{opt.ratio}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-bold text-slate-300 mb-2">حس و حال رنگ</p>
                        <div className="grid grid-cols-3 gap-2">
                          {THEMES.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setThemeId(t.id)}
                              className={`min-h-[44px] px-2 py-2 rounded-xl border text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                                themeId === t.id
                                  ? 'border-teal-400 bg-teal-500/15 text-white'
                                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                              }`}
                            >
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: t.accent }} />
                              <span className="truncate">{t.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setIncludeQr((v) => !v)}
                          className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                            includeQr
                              ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
                          }`}
                        >
                          <QrCode size={14} />
                          <span>کد کیوآر: {includeQr ? 'فعال' : 'خاموش'}</span>
                        </button>

                        {couplets.length > 0 && format !== 'square' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setIncludeLyric((v) => !v)}
                              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                includeLyric
                                  ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                                  : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
                              }`}
                            >
                              <Quote size={14} />
                              <span>بیت شعر: {includeLyric ? 'فعال' : 'خاموش'}</span>
                            </button>
                            {includeLyric && couplets.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => setCoupletIdx((i) => (i + 1) % couplets.length)}
                                className="min-h-[42px] px-3 rounded-xl text-xs font-bold border border-white/10 bg-white/[0.04] hover:bg-white/[0.1] text-slate-200 cursor-pointer"
                              >
                                بیت بعدی
                              </button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5 flex flex-col items-center gap-3 text-center">
                      {qrDataUrl ? (
                        <div className="p-3 bg-white rounded-2xl shadow-xl ring-1 ring-teal-400/30">
                          <img src={qrDataUrl} alt="کد کیوآر اختصاصی خیمه" className="w-44 h-44 object-contain rounded-xl" />
                        </div>
                      ) : (
                        <div className="w-44 h-44 rounded-2xl bg-white/5 flex items-center justify-center">
                          <Loader2 size={24} className="animate-spin text-teal-400" />
                        </div>
                      )}
                      <p className="text-xs text-slate-300">
                        کد کیوآر اختصاصی خیمه — برای باز کردن سریع در موبایل اسکن کنید
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleDownloadQr()}
                        disabled={!qrDataUrl}
                        className="min-h-[44px] px-5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Download size={15} />
                        <span>دانلود تصویر کد کیوآر</span>
                      </button>
                    </div>
                  )}

                  {/* Short Link + Primary Actions (No Telegram Button) */}
                  <div className="space-y-2.5 pt-3 border-t border-white/[0.07]">
                    {shareUrl ? (
                      <div dir="ltr" className="rounded-xl bg-black/45 border border-white/[0.08] px-3 py-2.5 text-[11.5px] font-mono text-teal-300 truncate text-center">
                        {shareUrl}
                      </div>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="w-full min-h-[48px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] text-[#051412] text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      {copiedLink ? <Check size={17} /> : <Copy size={16} />}
                      <span>{copiedLink ? 'لینک کپی شد' : 'کپی لینک کوتاه'}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleDownloadCard()}
                        className="min-h-[44px] px-3 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download size={15} />
                        <span>ذخیره تصویر</span>
                      </button>
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleNativeFileShare()}
                        className="min-h-[44px] px-3 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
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
