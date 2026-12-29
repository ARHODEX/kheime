import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  QrCode,
  Quote,
  Scissors,
  Send,
  Share2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Playlist, Track } from '../../../features/khime/types';
import { BRAND_NAME } from '../../../lib/brand';
import { createUniversalShareLink } from '../../../lib/shareClient';
import { fetchLyricsForPath, lyricsDisplayText } from '../../../lib/lyricsApi';
import { buildTrackSeoSlug } from '../../../shared/seoSlug';
import { trackStreamUrl } from '../../../lib/audioPreload';

export type StoryShareTarget =
  | { kind: 'track'; track: Track }
  | { kind: 'playlist'; playlist: Playlist; tracksCount?: number };

type StudioTab = 'clip' | 'card' | 'qr';
type CardFormat = 'story' | 'square';
type ThemeId = 'teal' | 'muharram' | 'haram';

type ThemePreset = {
  id: ThemeId;
  label: string;
  bgTop: string;
  bgBottom: string;
  glowPrimary: string;
  glowSecondary: string;
  accent: string;
  accentMuted: string;
  cardSurface: string;
  cardBorder: string;
};

const THEMES: ThemePreset[] = [
  {
    id: 'teal',
    label: 'فیروزه‌ای شبانه',
    bgTop: '#071516',
    bgBottom: '#0b0f10',
    glowPrimary: 'rgba(20, 184, 166, 0.34)',
    glowSecondary: 'rgba(56, 189, 248, 0.16)',
    accent: '#2dd4bf',
    accentMuted: 'rgba(45, 212, 191, 0.22)',
    cardSurface: 'rgba(14, 24, 25, 0.78)',
    cardBorder: 'rgba(45, 212, 191, 0.26)',
  },
  {
    id: 'muharram',
    label: 'مشکی محرم',
    bgTop: '#16090c',
    bgBottom: '#090809',
    glowPrimary: 'rgba(190, 24, 60, 0.32)',
    glowSecondary: 'rgba(245, 158, 11, 0.18)',
    accent: '#fbbf24',
    accentMuted: 'rgba(251, 191, 36, 0.22)',
    cardSurface: 'rgba(20, 12, 14, 0.8)',
    cardBorder: 'rgba(251, 191, 36, 0.26)',
  },
  {
    id: 'haram',
    label: 'سبز علوی',
    bgTop: '#071911',
    bgBottom: '#080e0b',
    glowPrimary: 'rgba(16, 185, 129, 0.32)',
    glowSecondary: 'rgba(250, 204, 21, 0.15)',
    accent: '#6ee7b7',
    accentMuted: 'rgba(110, 231, 183, 0.22)',
    cardSurface: 'rgba(10, 25, 18, 0.8)',
    cardBorder: 'rgba(110, 231, 183, 0.26)',
  },
];

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 2 ? `${last.slice(0, -1)}…` : `${last}…`;
  }
  return lines;
}

async function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    const objUrl = URL.createObjectURL(blob);
    return await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    });
  } catch {
    return null;
  }
}

async function loadQrDataUrl(text: string, size = 420): Promise<string | null> {
  if (!text) return null;
  try {
    const QRCode = await import('qrcode');
    return await QRCode.toDataURL(text, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#051412', light: '#ffffff' },
    });
  } catch {
    return null;
  }
}

async function loadDataUrlAsImage(dataUrl: string | null): Promise<HTMLImageElement | null> {
  if (!dataUrl) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function extractLyricCouplets(raw: string): string[] {
  const lines = raw
    .split('\n')
    .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim())
    .filter((l) => l.length >= 4 && !/^\[.*\]$/.test(l));
  const couplets: string[] = [];
  for (let i = 0; i < lines.length && couplets.length < 8; i += 2) {
    const pair = lines[i + 1] ? `${lines[i]}\n${lines[i + 1]}` : lines[i];
    couplets.push(pair);
  }
  return couplets;
}

type Props = {
  target: StoryShareTarget | null;
  onClose: () => void;
};

export const StoryShareModal: React.FC<Props> = ({ target, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>('clip');
  const [format, setFormat] = useState<CardFormat>('story');
  const [themeId, setThemeId] = useState<ThemeId>('teal');
  const [includeLyric, setIncludeLyric] = useState(true);
  const [includeQr, setIncludeQr] = useState(true);
  const [couplets, setCouplets] = useState<string[]>([]);
  const [coupletIdx, setCoupletIdx] = useState(0);

  // Special clip highlight cutter (for tracks)
  const [clipEnabled, setClipEnabled] = useState(false);
  const [clipStart, setClipStart] = useState(0);
  const [clipLen, setClipLen] = useState(30);
  const [trackDurSec, setTrackDurSec] = useState(180);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);

  const [shareUrl, setShareUrl] = useState('');
  const [shareText, setShareText] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [canShareFiles, setCanShareFiles] = useState(false);

  const meta = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'track') {
      const t = target.track;
      const title = (t.title || t.name || 'نوای خیمه').trim();
      const subtitle = (t.artist || 'مداح اهل‌بیت').trim();
      const album = (t.album || '').trim();
      const coverUrl = t.path ? `/api/cover?file=${encodeURIComponent(t.path)}` : '';
      const dur = Number(t.duration);
      return {
        kind: 'track' as const,
        kicker: album ? `نوا · ${album}` : 'نوا و مداحی',
        title,
        subtitle,
        coverUrl,
        trackPath: t.path,
        durationSec: Number.isFinite(dur) && dur > 15 ? Math.floor(dur) : 0,
      };
    }
    const pl = target.playlist;
    const isAlbum = pl.owner === 'public-album';
    const count = target.tracksCount ?? pl.tracks?.length ?? 0;
    const firstCover =
      (pl as { coverPath?: string | null }).coverPath ||
      (pl as { coverMosaic?: string[] | null }).coverMosaic?.[0] ||
      pl.tracks?.[0]?.path ||
      '';
    return {
      kind: 'playlist' as const,
      kicker: isAlbum ? 'آلبوم کامل' : 'لیست پخش منتخب',
      title: (pl.name || 'گلچین خیمه').trim(),
      subtitle: count > 0 ? `${count.toLocaleString('fa-IR')} نوا · آرشیو خیمه` : 'آرشیو خیمه',
      coverUrl: firstCover ? `/api/cover?file=${encodeURIComponent(firstCover)}` : '',
      trackPath: null,
      durationSec: 0,
    };
  }, [target]);

  const effectiveClipEnd = useMemo(
    () => Math.min(Math.max(trackDurSec, 30), clipStart + clipLen),
    [clipStart, clipLen, trackDurSec],
  );

  // Stop preview audio cleanly on close or target change
  const stopPreviewAudio = useCallback(() => {
    const a = previewAudioRef.current;
    if (a) {
      a.pause();
      setIsPreviewPlaying(false);
    }
  }, []);

  useEffect(() => {
    if (!target) {
      stopPreviewAudio();
      return;
    }
    let cancelled = false;
    setActiveTab(target.kind === 'track' ? 'clip' : 'card');
    setCouplets([]);
    setCoupletIdx(0);
    setCopiedLink(false);
    setClipEnabled(false);
    setClipStart(0);
    setClipLen(30);
    setTrackDurSec(meta?.durationSec || 180);
    stopPreviewAudio();

    if (target.kind === 'track' && target.track.path) {
      void fetchLyricsForPath(target.track.path)
        .then((lyr) => {
          if (!cancelled) {
            const text = lyricsDisplayText(lyr);
            setCouplets(text ? extractLyricCouplets(text) : []);
          }
        })
        .catch(() => undefined);
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
        const probe = new File([new Uint8Array([0])], 'probe.png', { type: 'image/png' });
        setCanShareFiles(Boolean(navigator.canShare({ files: [probe] })));
      }
    } catch {
      setCanShareFiles(false);
    }

    return () => {
      cancelled = true;
      stopPreviewAudio();
    };
  }, [target, meta?.durationSec, stopPreviewAudio]);

  // Mint/refresh share URL (including optional clipStart / clipEnd) and QR code
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (target.kind === 'track') {
            const t = target.track;
            const res = await createUniversalShareLink({
              kind: 'track',
              trackId: t.trackId,
              slug: t.slug || buildTrackSeoSlug(t),
              title: t.title || t.name,
              artist: t.artist,
              ...(clipEnabled ? { clipStart, clipEnd: effectiveClipEnd } : {}),
            });
            if (!cancelled) {
              setShareUrl(res.shareUrl);
              setShareText(res.shareText);
              const qr = await loadQrDataUrl(res.shareUrl, 420);
              if (!cancelled) setQrDataUrl(qr);
            }
          } else {
            const pl = target.playlist;
            const owner = String(pl.owner || 'public');
            const stableId = String((pl as { curatorId?: string }).curatorId || pl.id || pl.name || '');
            const systemOwners = new Set(['public', 'montify', 'khime-system', 'khime-daily', 'montify-daily', 'khime']);
            const scope = owner === 'public-album' ? 'album' : systemOwners.has(owner) ? 'public' : 'user';
            const res = await createUniversalShareLink({
              kind: 'playlist',
              owner,
              id: stableId,
              name: pl.name || stableId,
              scope,
            });
            if (!cancelled) {
              setShareUrl(res.shareUrl);
              setShareText(res.shareText);
              const qr = await loadQrDataUrl(res.shareUrl, 420);
              if (!cancelled) setQrDataUrl(qr);
            }
          }
        } catch {
          /* ignore */
        }
      })();
    }, clipEnabled ? 180 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [target, clipEnabled, clipStart, effectiveClipEnd]);

  // Toggle live audio clip snippet preview
  const toggleClipPreview = useCallback(() => {
    if (!target || target.kind !== 'track' || !target.track.path) return;
    if (isPreviewPlaying) {
      stopPreviewAudio();
      return;
    }
    let audio = previewAudioRef.current;
    if (!audio) {
      audio = new Audio();
      audio.preload = 'metadata';
      previewAudioRef.current = audio;
    }
    const streamUrl = trackStreamUrl(target.track.path);
    if (audio.src !== new URL(streamUrl, window.location.origin).href) {
      audio.src = streamUrl;
    }
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio!.duration) && audio!.duration > 15) {
        setTrackDurSec(Math.floor(audio!.duration));
      }
      audio!.currentTime = clipStart;
      void audio!.play().then(() => setIsPreviewPlaying(true)).catch(() => setIsPreviewPlaying(false));
    };
    audio.ontimeupdate = () => {
      if (audio!.currentTime >= effectiveClipEnd) {
        audio!.pause();
        setIsPreviewPlaying(false);
      }
    };
    audio.onended = () => setIsPreviewPlaying(false);

    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
      if (Number.isFinite(audio.duration) && audio.duration > 15) {
        setTrackDurSec(Math.floor(audio.duration));
      }
      audio.currentTime = clipStart;
      void audio.play().then(() => setIsPreviewPlaying(true)).catch(() => setIsPreviewPlaying(false));
    } else {
      audio.load();
    }
  }, [target, isPreviewPlaying, stopPreviewAudio, clipStart, effectiveClipEnd]);

  const theme = useMemo(
    () => THEMES.find((t) => t.id === themeId) || THEMES[0],
    [themeId],
  );

  const activeLyric = useMemo(() => {
    if (!includeLyric || couplets.length === 0) return '';
    return couplets[coupletIdx % couplets.length] || '';
  }, [includeLyric, couplets, coupletIdx]);

  // Render high-res canvas card (1080x1920 or 1080x1080) with optional clip pill and QR code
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
        const W = 1080;
        const H = format === 'story' ? 1920 : 1080;
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // 1. Base gradient backdrop
        const bgGrad = ctx.createLinearGradient(0, 0, W * 0.2, H);
        bgGrad.addColorStop(0, theme.bgTop);
        bgGrad.addColorStop(1, theme.bgBottom);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // 2. Ambient blurred cover art or themed glows
        if (coverImg) {
          ctx.save();
          ctx.globalAlpha = 0.28;
          ctx.filter = 'blur(72px) saturate(1.25)';
          const scale = Math.max(W / coverImg.width, H / coverImg.height) * 1.15;
          const dw = coverImg.width * scale;
          const dh = coverImg.height * scale;
          ctx.drawImage(coverImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
          ctx.restore();
        }

        const glow1 = ctx.createRadialGradient(W * 0.82, H * 0.16, 40, W * 0.82, H * 0.16, W * 0.72);
        glow1.addColorStop(0, theme.glowPrimary);
        glow1.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow1;
        ctx.fillRect(0, 0, W, H);

        const glow2 = ctx.createRadialGradient(W * 0.18, H * 0.84, 30, W * 0.18, H * 0.84, W * 0.65);
        glow2.addColorStop(0, theme.glowSecondary);
        glow2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow2;
        ctx.fillRect(0, 0, W, H);

        const vignette = ctx.createLinearGradient(0, 0, 0, H);
        vignette.addColorStop(0, 'rgba(4,8,8,0.38)');
        vignette.addColorStop(0.5, 'rgba(4,8,8,0.22)');
        vignette.addColorStop(1, 'rgba(4,8,8,0.74)');
        ctx.fillStyle = vignette;
        ctx.fillRect(0, 0, W, H);

        // 3. Outer frame card
        const padX = format === 'story' ? 84 : 74;
        const padY = format === 'story' ? 140 : 66;
        const cardW = W - padX * 2;
        const cardH = H - padY * 2;

        ctx.save();
        roundedRectPath(ctx, padX, padY, cardW, cardH, 48);
        ctx.fillStyle = theme.cardSurface;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = theme.cardBorder;
        ctx.stroke();
        ctx.restore();

        // 4. Top Brand Header inside card (RTL)
        ctx.save();
        ctx.direction = 'rtl';
        const headerY = padY + 64;
        if (logoImg) {
          ctx.drawImage(logoImg, W - padX - 98, headerY - 28, 56, 56);
        }
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 32px Vazirmatn, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(BRAND_NAME, W - padX - (logoImg ? 116 : 52), headerY);

        ctx.fillStyle = theme.accent;
        ctx.font = '700 24px Vazirmatn, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(
          clipEnabled && target.kind === 'track'
            ? `کات ویژه · ${fmtTime(clipStart)} تا ${fmtTime(effectiveClipEnd)}`
            : meta.kicker,
          padX + 52,
          headerY,
        );
        ctx.restore();

        // 5. Artwork Cover Box
        const artSize = format === 'story' ? 650 : 390;
        const artX = (W - artSize) / 2;
        const artY = format === 'story' ? padY + 136 : padY + 118;

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 46;
        ctx.shadowOffsetY = 20;
        roundedRectPath(ctx, artX, artY, artSize, artSize, 36);
        ctx.fillStyle = '#141c1c';
        ctx.fill();
        ctx.restore();

        ctx.save();
        roundedRectPath(ctx, artX, artY, artSize, artSize, 36);
        ctx.clip();
        if (coverImg) {
          const s = Math.max(artSize / coverImg.width, artSize / coverImg.height);
          const iw = coverImg.width * s;
          const ih = coverImg.height * s;
          ctx.drawImage(coverImg, artX + (artSize - iw) / 2, artY + (artSize - ih) / 2, iw, ih);
        } else {
          const fallbackGrad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
          fallbackGrad.addColorStop(0, theme.bgTop);
          fallbackGrad.addColorStop(1, '#121818');
          ctx.fillStyle = fallbackGrad;
          ctx.fillRect(artX, artY, artSize, artSize);

          ctx.fillStyle = theme.accent;
          ctx.font = '900 130px Vazirmatn, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(meta.title.charAt(0) || 'خ', W / 2, artY + artSize / 2);
        }
        ctx.restore();

        ctx.save();
        roundedRectPath(ctx, artX, artY, artSize, artSize, 36);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.stroke();
        ctx.restore();

        // 6. Typography
        const textTop = artY + artSize + (format === 'story' ? 58 : 34);
        const textMaxW = cardW - 104;

        ctx.save();
        ctx.direction = 'rtl';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        ctx.fillStyle = '#ffffff';
        ctx.font = format === 'story' ? '900 52px Vazirmatn, sans-serif' : '900 42px Vazirmatn, sans-serif';
        const titleLines = wrapTextLines(ctx, meta.title, textMaxW, 2);
        const titleLineHeight = format === 'story' ? 70 : 54;
        titleLines.forEach((line, i) => {
          ctx.fillText(line, W / 2, textTop + i * titleLineHeight);
        });

        const subtitleY = textTop + titleLines.length * titleLineHeight + 12;
        ctx.fillStyle = theme.accent;
        ctx.font = format === 'story' ? '700 32px Vazirmatn, sans-serif' : '700 26px Vazirmatn, sans-serif';
        const subLines = wrapTextLines(ctx, meta.subtitle, textMaxW, 1);
        if (subLines[0]) ctx.fillText(subLines[0], W / 2, subtitleY);

        // 7. Optional Lyric Couplet Box (Story format)
        const cursorY = subtitleY + (format === 'story' ? 62 : 44);
        if (activeLyric && format === 'story') {
          const lyricParts = activeLyric.split('\n').slice(0, 2);
          const boxH = 176;
          const boxW = cardW - 108;
          const boxX = (W - boxW) / 2;

          ctx.save();
          roundedRectPath(ctx, boxX, cursorY, boxW, boxH, 24);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = 'rgba(241, 245, 249, 0.94)';
          ctx.font = '600 28px Vazirmatn, sans-serif';
          lyricParts.forEach((l, idx) => {
            const wrapped = wrapTextLines(ctx, l, boxW - 64, 1);
            if (wrapped[0]) ctx.fillText(wrapped[0], W / 2, cursorY + 38 + idx * 50);
          });
        }
        ctx.restore();

        // 8. Footer Strip with Scannable QR Code + Waveform
        const footerY = padY + cardH - (qrImg ? 112 : 84);
        if (qrImg) {
          const qrBox = format === 'story' ? 148 : 112;
          const qrX = padX + 48;
          const qrY = padY + cardH - qrBox - 46;
          ctx.save();
          roundedRectPath(ctx, qrX - 8, qrY - 8, qrBox + 16, qrBox + 16, 20);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.drawImage(qrImg, qrX, qrY, qrBox, qrBox);
          ctx.restore();
        } else {
          const bars = [14, 24, 38, 22, 46, 30, 52, 26, 40, 20, 32, 16];
          const barW = 8;
          const barGap = 10;
          const totalBarsW = bars.length * barW + (bars.length - 1) * barGap;
          const barsStartX = (W - totalBarsW) / 2;
          const barsBaseY = footerY - 54;
          ctx.save();
          bars.forEach((bh, i) => {
            const scaledH = format === 'story' ? bh : Math.round(bh * 0.72);
            ctx.fillStyle = i % 3 === 0 ? theme.accent : theme.accentMuted;
            roundedRectPath(ctx, barsStartX + i * (barW + barGap), barsBaseY - scaledH / 2, barW, scaledH, 4);
            ctx.fill();
          });
          ctx.restore();
        }

        const displayHost = (shareUrl || (typeof window !== 'undefined' ? window.location.origin : 'khime.ir'))
          .replace(/^https?:\/\//i, '')
          .split('?')[0]
          .slice(0, 38);

        ctx.save();
        ctx.direction = 'rtl';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
        ctx.font = format === 'story' ? '800 26px Vazirmatn, sans-serif' : '800 22px Vazirmatn, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(qrImg ? 'اسکن کنید یا لمس کنید' : `شنیدن آنلاین در ${BRAND_NAME}`, W - padX - 52, footerY - 14);

        ctx.direction = 'ltr';
        ctx.fillStyle = theme.accent;
        ctx.font = format === 'story' ? '700 22px monospace' : '700 19px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(displayHost, W - padX - 52, footerY + 24);
        ctx.restore();
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [target, meta, format, theme, activeLyric, shareUrl, includeQr, qrDataUrl, clipEnabled, clipStart, effectiveClipEnd]);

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
    toast.success('کارت تصویر با موفقیت دانلود شد');
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl || !meta) return;
    const safeName = meta.title.replace(/[^\u0600-\u06FF\w-]+/g, '-').slice(0, 32) || 'khime';
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `khime-qr-${safeName}.png`;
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
      toast.success(clipEnabled ? 'لینک کات ویژه کپی شد' : 'لینک امن اشتراک‌گذاری کپی شد');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error('کپی لینک ممکن نشد');
    }
  };

  const handleTelegramShare = () => {
    if (!shareUrl || !meta) return;
    const text = shareText || `${meta.title} · ${BRAND_NAME}`;
    const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text.replace(shareUrl, '').trim())}`;
    const a = document.createElement('a');
    a.href = tgUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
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
          onClick={() => {
            stopPreviewAudio();
            onClose();
          }}
          className="fixed inset-0 z-[220] bg-black/84 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="استودیوی اشتراک‌گذاری ویژه خیمه"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 18 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-t-3xl sm:rounded-2xl border border-white/12 bg-[#0f1414] shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
                  <Share2 size={17} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-white truncate">
                    اشتراک‌گذاری ویژه «{meta.title}»
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    کات لحظه برگزیده، کارت استوری، کد کیوآر و پیش‌نمایش غنی تلگرام
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopPreviewAudio();
                  onClose();
                }}
                aria-label="بستن"
                className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-4 sm:px-5 pt-3 shrink-0">
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                {target.kind === 'track' ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('clip')}
                    className={`min-h-[42px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      activeTab === 'clip' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Scissors size={14} />
                    <span>کات ویژه</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setActiveTab('card')}
                  className={`min-h-[42px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    activeTab === 'card' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                  } ${target.kind !== 'track' ? 'col-span-2' : ''}`}
                >
                  <ImageIcon size={14} />
                  <span>کارت استوری</span>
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
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,220px)_1fr] gap-5 items-start">
                {/* Live Preview Column (Canvas kept mounted for instant export) */}
                <div className={`flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-black/50 p-3 relative min-h-[240px] ${activeTab === 'qr' ? 'hidden md:flex' : ''}`}>
                  <canvas
                    ref={canvasRef}
                    className={`rounded-xl shadow-2xl border border-white/10 transition-all ${
                      format === 'story' ? 'w-full max-w-[188px] aspect-[9/16]' : 'w-full max-w-[200px] aspect-square'
                    }`}
                  />
                  {rendering ? (
                    <div className="absolute inset-0 bg-black/55 backdrop-blur-xs rounded-2xl flex flex-col items-center justify-center gap-2 text-xs text-teal-300 font-bold">
                      <Loader2 size={20} className="animate-spin" />
                      <span>در حال آماده‌سازی...</span>
                    </div>
                  ) : null}
                </div>

                {/* Controls Column */}
                <div className="space-y-4">
                  {/* TAB 1: Special Audio Clip Cutter */}
                  {activeTab === 'clip' && target.kind === 'track' ? (
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-teal-500/20 bg-teal-500/[0.06] p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-black text-white">برش لحظه برگزیده نوا</p>
                            <p className="text-[11px] text-slate-300">
                              شنونده با باز کردن لینک دقیقاً از همین ثانیه می‌شنود
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setClipEnabled((v) => !v)}
                            className={`min-h-[36px] px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                              clipEnabled ? 'bg-teal-400 text-[#051412]' : 'bg-white/10 text-slate-200'
                            }`}
                          >
                            {clipEnabled ? 'کات فعال' : 'کل نوا'}
                          </button>
                        </div>

                        {clipEnabled ? (
                          <div className="space-y-3 pt-1">
                            <div className="flex items-center justify-between text-xs font-bold text-teal-200 tabular-nums">
                              <span>شروع: {fmtTime(clipStart)}</span>
                              <span>مدت: {clipLen} ثانیه</span>
                              <span>پایان: {fmtTime(effectiveClipEnd)}</span>
                            </div>

                            <div className="space-y-1.5">
                              <label className="text-[11px] text-slate-400 block">نقطه شروع برش</label>
                              <input
                                type="range"
                                min={0}
                                max={Math.max(15, trackDurSec - 15)}
                                step={1}
                                value={clipStart}
                                onChange={(e) => {
                                  const nextStart = Number(e.target.value);
                                  setClipStart(nextStart);
                                }}
                                className="w-full accent-teal-400 cursor-pointer h-7"
                              />
                            </div>

                            <div className="grid grid-cols-4 gap-2">
                              {[15, 30, 45, 60].map((len) => (
                                <button
                                  key={len}
                                  type="button"
                                  onClick={() => setClipLen(len)}
                                  className={`min-h-[40px] rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                                    clipLen === len
                                      ? 'border-teal-400 bg-teal-400/20 text-teal-200'
                                      : 'border-white/10 bg-white/[0.04] text-slate-300'
                                  }`}
                                >
                                  {len} ثانیه
                                </button>
                              ))}
                            </div>

                            <button
                              type="button"
                              onClick={toggleClipPreview}
                              className="w-full min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                            >
                              {isPreviewPlaying ? <Pause size={15} /> : <Play size={15} />}
                              <span>{isPreviewPlaying ? 'توقف پیش‌نمایش کات' : `پخش آزمایشی (${fmtTime(clipStart)} تا ${fmtTime(effectiveClipEnd)})`}</span>
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {couplets.length > 0 ? (
                        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-200">
                              <Quote size={14} className="text-teal-300" />
                              بیت منتخب روی کارت
                            </span>
                            <button
                              type="button"
                              onClick={() => setCoupletIdx((i) => (i + 1) % couplets.length)}
                              className="text-[11px] font-bold text-teal-300 hover:text-teal-200 cursor-pointer"
                            >
                              بیت بعدی
                            </button>
                          </div>
                          <p className="text-[11.5px] text-slate-300 leading-relaxed whitespace-pre-line">
                            {couplets[coupletIdx % couplets.length]}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* TAB 2: Story / Square Card Designer */}
                  {activeTab === 'card' ? (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-bold text-slate-300 mb-2">ابعاد کارت</p>
                        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-white/[0.04] border border-white/[0.07]">
                          <button
                            type="button"
                            onClick={() => setFormat('story')}
                            className={`min-h-[42px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                              format === 'story' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            استوری (۹:۱۶)
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormat('square')}
                            className={`min-h-[42px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                              format === 'square' ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            پست مربعی (۱:۱)
                          </button>
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-bold text-slate-300 mb-2">تم رنگی</p>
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
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                            includeQr
                              ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-400'
                          }`}
                        >
                          <QrCode size={14} />
                          کد کیوآر روی کارت: {includeQr ? 'فعال' : 'خاموش'}
                        </button>
                        {format === 'story' && couplets.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setIncludeLyric((v) => !v)}
                            className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                              includeLyric
                                ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                                : 'border-white/10 bg-white/[0.03] text-slate-400'
                            }`}
                          >
                            <Quote size={14} />
                            بیت شعر: {includeLyric ? 'فعال' : 'خاموش'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {/* TAB 3: Large QR Code & Direct Links */}
                  {activeTab === 'qr' ? (
                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 flex flex-col items-center gap-3 text-center">
                      {qrDataUrl ? (
                        <div className="p-3 bg-white rounded-2xl shadow-xl">
                          <img src={qrDataUrl} alt="کد کیوآر اشتراک‌گذاری" className="w-44 h-44 object-contain" />
                        </div>
                      ) : (
                        <div className="w-44 h-44 rounded-2xl bg-white/5 flex items-center justify-center">
                          <Loader2 size={24} className="animate-spin text-teal-400" />
                        </div>
                      )}
                      <p className="text-xs text-slate-300">
                        {clipEnabled ? `اسکن برای پخش مستقیم کات ویژه (${fmtTime(clipStart)} تا ${fmtTime(effectiveClipEnd)})` : 'برای باز کردن فوری نوا در موبایل اسکن کنید'}
                      </p>
                      <button
                        type="button"
                        onClick={handleDownloadQr}
                        disabled={!qrDataUrl}
                        className="min-h-[44px] px-5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Download size={15} />
                        دانلود تصویر کد کیوآر
                      </button>
                    </div>
                  ) : null}

                  {/* Common Link Box + Primary Action Buttons */}
                  <div className="space-y-2.5 pt-1 border-t border-white/[0.07]">
                    {shareUrl ? (
                      <div dir="ltr" className="rounded-xl bg-black/40 border border-white/[0.08] px-3 py-2 text-[11px] font-mono text-teal-300 truncate">
                        {shareUrl}
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        className="min-h-[48px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] text-[#051412] text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        {copiedLink ? <Check size={17} /> : <Copy size={16} />}
                        <span>{copiedLink ? 'لینک کپی شد' : clipEnabled ? 'کپی لینک کات ویژه' : 'کپی لینک کوتاه'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleTelegramShare}
                        className="min-h-[48px] px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <Send size={15} />
                        <span>ارسال به تلگرام</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleDownloadCard()}
                        className="min-h-[44px] px-3 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download size={15} />
                        <span>دانلود کارت استوری</span>
                      </button>
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => void handleNativeFileShare()}
                        className="min-h-[44px] px-3 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Share2 size={15} />
                        <span>{canShareFiles ? 'اشتراک تصویر' : 'ذخیره تصویر'}</span>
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
