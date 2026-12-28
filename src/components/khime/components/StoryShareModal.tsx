import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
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

export type StoryShareTarget =
  | { kind: 'track'; track: Track }
  | { kind: 'playlist'; playlist: Playlist; tracksCount?: number };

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

function extractLyricCouplets(raw: string): string[] {
  const lines = raw
    .split('\n')
    .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim())
    .filter((l) => l.length >= 4 && !/^\[.*\]$/.test(l));
  const couplets: string[] = [];
  for (let i = 0; i < lines.length && couplets.length < 6; i += 2) {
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
  const [format, setFormat] = useState<CardFormat>('story');
  const [themeId, setThemeId] = useState<ThemeId>('teal');
  const [includeLyric, setIncludeLyric] = useState(true);
  const [couplets, setCouplets] = useState<string[]>([]);
  const [coupletIdx, setCoupletIdx] = useState(0);
  const [shareUrl, setShareUrl] = useState('');
  const [shareText, setShareText] = useState('');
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
      return {
        kind: 'track' as const,
        kicker: album ? `نوا · ${album}` : 'نوا و مداحی',
        title,
        subtitle,
        coverUrl,
        trackPath: t.path,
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
    };
  }, [target]);

  // Mint short share link and load track lyrics snippet when modal opens
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setCouplets([]);
    setCoupletIdx(0);
    setCopiedLink(false);

    void (async () => {
      try {
        if (target.kind === 'track') {
          const t = target.track;
          const res = await createUniversalShareLink({
            kind: 'track',
            trackId: t.trackId,
            path: t.path,
            slug: t.slug || buildTrackSeoSlug(t),
            title: t.title || t.name,
            artist: t.artist,
          });
          if (!cancelled) {
            setShareUrl(res.shareUrl);
            setShareText(res.shareText);
          }
          if (t.path) {
            const lyr = await fetchLyricsForPath(t.path);
            if (!cancelled) {
              const text = lyricsDisplayText(lyr);
              setCouplets(text ? extractLyricCouplets(text) : []);
            }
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
          }
        }
      } catch {
        /* fallback handled silently */
      }
    })();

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
    };
  }, [target]);

  const theme = useMemo(
    () => THEMES.find((t) => t.id === themeId) || THEMES[0],
    [themeId],
  );

  const activeLyric = useMemo(() => {
    if (!includeLyric || couplets.length === 0) return '';
    return couplets[coupletIdx % couplets.length] || '';
  }, [includeLyric, couplets, coupletIdx]);

  // Render high-res canvas card (1080x1920 or 1080x1080)
  useEffect(() => {
    if (!target || !meta) return;
    let cancelled = false;
    setRendering(true);

    void (async () => {
      try {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready;
        }
        const [coverImg, logoImg] = await Promise.all([
          meta.coverUrl ? loadImageSafe(meta.coverUrl) : Promise.resolve(null),
          loadImageSafe('/khime.png?v=0.4.6'),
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

        // Subtle vignette for guaranteed legibility
        const vignette = ctx.createLinearGradient(0, 0, 0, H);
        vignette.addColorStop(0, 'rgba(4,8,8,0.38)');
        vignette.addColorStop(0.5, 'rgba(4,8,8,0.22)');
        vignette.addColorStop(1, 'rgba(4,8,8,0.72)');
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
        ctx.fillText(meta.kicker, padX + 52, headerY);
        ctx.restore();

        // 5. Artwork Cover Box
        const artSize = format === 'story' ? 680 : 420;
        const artX = (W - artSize) / 2;
        const artY = format === 'story' ? padY + 148 : padY + 124;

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

        // Crisp border around artwork
        ctx.save();
        roundedRectPath(ctx, artX, artY, artSize, artSize, 36);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.stroke();
        ctx.restore();

        // 6. Track / Album Typography (RTL centered)
        const textTop = artY + artSize + (format === 'story' ? 68 : 42);
        const textMaxW = cardW - 104;

        ctx.save();
        ctx.direction = 'rtl';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        ctx.fillStyle = '#ffffff';
        ctx.font = format === 'story' ? '900 54px Vazirmatn, sans-serif' : '900 44px Vazirmatn, sans-serif';
        const titleLines = wrapTextLines(ctx, meta.title, textMaxW, 2);
        const titleLineHeight = format === 'story' ? 72 : 58;
        titleLines.forEach((line, i) => {
          ctx.fillText(line, W / 2, textTop + i * titleLineHeight);
        });

        const subtitleY = textTop + titleLines.length * titleLineHeight + 14;
        ctx.fillStyle = theme.accent;
        ctx.font = format === 'story' ? '700 34px Vazirmatn, sans-serif' : '700 28px Vazirmatn, sans-serif';
        const subLines = wrapTextLines(ctx, meta.subtitle, textMaxW, 1);
        if (subLines[0]) {
          ctx.fillText(subLines[0], W / 2, subtitleY);
        }

        // 7. Optional Lyric Couplet Box (Story format or when short enough in Square)
        let cursorY = subtitleY + (format === 'story' ? 68 : 52);
        if (activeLyric && format === 'story') {
          const lyricParts = activeLyric.split('\n').slice(0, 2);
          const boxH = 186;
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
          ctx.font = '600 30px Vazirmatn, sans-serif';
          lyricParts.forEach((l, idx) => {
            const wrapped = wrapTextLines(ctx, l, boxW - 64, 1);
            if (wrapped[0]) {
              ctx.fillText(wrapped[0], W / 2, cursorY + 42 + idx * 52);
            }
          });
        }
        ctx.restore();

        // 8. Decorative Waveform Bars + Footer Link Strip
        const footerY = padY + cardH - 84;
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

        const displayHost = (shareUrl || (typeof window !== 'undefined' ? window.location.origin : 'khime.ir'))
          .replace(/^https?:\/\//i, '')
          .slice(0, 44);

        ctx.save();
        ctx.direction = 'rtl';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
        ctx.font = '700 24px Vazirmatn, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`شنیدن آنلاین در ${BRAND_NAME}`, W - padX - 52, footerY);

        ctx.direction = 'ltr';
        ctx.fillStyle = theme.accent;
        ctx.font = '700 23px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(displayHost, padX + 52, footerY);
        ctx.restore();
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [target, meta, format, theme, activeLyric, shareUrl]);

  const exportBlob = useCallback(async (): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 0.96);
    });
  }, []);

  const handleDownload = async () => {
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
    await handleDownload();
  };

  const handleCopyLink = async () => {
    const targetUrl = shareUrl || (typeof window !== 'undefined' ? window.location.href : '');
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedLink(true);
      toast.success('لینک اشتراک‌گذاری کپی شد');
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
          className="fixed inset-0 z-[220] bg-black/82 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="ساخت کارت استوری اینستاگرام"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl border border-white/12 bg-[#101515] shadow-2xl overflow-hidden my-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
                  <ImageIcon size={18} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-white truncate">
                    ساخت کارت استوری و اشتراک‌گذاری
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    آماده برای استوری اینستاگرام، تلگرام و واتس‌اپ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Studio Content */}
            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[minmax(0,240px)_1fr] gap-5 items-start">
              {/* Live Canvas Preview */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-black/50 p-3 relative min-h-[280px]">
                <canvas
                  ref={canvasRef}
                  className={`rounded-xl shadow-2xl border border-white/10 transition-all ${
                    format === 'story' ? 'w-full max-w-[200px] aspect-[9/16]' : 'w-full max-w-[220px] aspect-square'
                  }`}
                />
                {rendering ? (
                  <div className="absolute inset-0 bg-black/55 backdrop-blur-xs rounded-2xl flex flex-col items-center justify-center gap-2 text-xs text-teal-300 font-bold">
                    <Loader2 size={22} className="animate-spin" />
                    <span>در حال طراحی کارت...</span>
                  </div>
                ) : null}
              </div>

              {/* Controls */}
              <div className="space-y-4">
                {/* Format Toggle */}
                <div>
                  <p className="text-xs font-bold text-slate-300 mb-2">ابعاد کارت</p>
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-white/[0.04] border border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => setFormat('story')}
                      className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        format === 'story'
                          ? 'bg-teal-400 text-[#051412]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      استوری (۹:۱۶)
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('square')}
                      className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        format === 'square'
                          ? 'bg-teal-400 text-[#051412]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      پست مربعی (۱:۱)
                    </button>
                  </div>
                </div>

                {/* Theme Selector */}
                <div>
                  <p className="text-xs font-bold text-slate-300 mb-2">تم رنگی</p>
                  <div className="grid grid-cols-3 gap-2">
                    {THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setThemeId(t.id)}
                        className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          themeId === t.id
                            ? 'border-teal-400 bg-teal-500/15 text-white'
                            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: t.accent }}
                          aria-hidden
                        />
                        <span className="truncate">{t.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Lyric Snippet Switcher */}
                {format === 'story' && couplets.length > 0 ? (
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-200">
                        <Quote size={14} className="text-teal-300" />
                        بیت شعر روی کارت
                      </span>
                      <div className="flex items-center gap-2">
                        {includeLyric && couplets.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => setCoupletIdx((i) => (i + 1) % couplets.length)}
                            className="text-[11px] font-bold text-teal-300 hover:text-teal-200 cursor-pointer"
                          >
                            بیت بعدی
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setIncludeLyric((v) => !v)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            includeLyric
                              ? 'bg-teal-400/20 text-teal-200'
                              : 'bg-white/10 text-slate-400'
                          }`}
                        >
                          {includeLyric ? 'فعال' : 'خاموش'}
                        </button>
                      </div>
                    </div>
                    {includeLyric ? (
                      <p className="text-[11.5px] text-slate-300 leading-relaxed whitespace-pre-line line-clamp-2">
                        {activeLyric}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* Primary Actions */}
                <div className="pt-1 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={rendering}
                      onClick={() => void handleDownload()}
                      className="min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] disabled:opacity-50 text-[#051412] text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <Download size={17} />
                      <span>دانلود تصویر استوری</span>
                    </button>

                    <button
                      type="button"
                      disabled={rendering}
                      onClick={() => void handleNativeFileShare()}
                      className="min-h-[46px] px-4 py-2.5 rounded-xl border border-white/15 bg-white/[0.07] hover:bg-white/[0.12] active:scale-[0.98] disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <Share2 size={16} />
                      <span>{canShareFiles ? 'اشتراک‌گذاری مستقیم' : 'ذخیره و اشتراک‌گذاری'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check size={15} className="text-teal-300" />
                        <span className="text-teal-300">لینک کوتاه کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy size={15} className="text-slate-400" />
                        <span>کپی لینک کوتاه همراه استوری</span>
                      </>
                    )}
                  </button>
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
