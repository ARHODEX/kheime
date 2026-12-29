import { buildTrackSeoSlug, trackPublicRef } from '../shared/seoSlug';
import { BRAND_NAME } from './brand';

export type ShareRequestInput =
  | {
      kind: 'track';
      trackId?: string;
      path?: string;
      slug?: string;
      title?: string;
      artist?: string;
      autoplay?: boolean;
      clipStart?: number;
      clipEnd?: number;
    }
  | {
      kind: 'playlist';
      owner?: string;
      id?: string;
      name?: string;
      scope?: 'public' | 'album' | 'user';
    }
  | {
      kind: 'album';
      album: string;
    }
  | {
      kind: 'artist';
      username: string;
      displayName?: string;
    }
  | {
      kind: 'namayeh';
      namayehId: string;
      title?: string;
    };

export type UniversalShareResult = {
  shareCode?: string;
  shareUrl: string;
  canonicalUrl: string;
  shareText: string;
  title: string;
};

function appendClipQuery(rawUrl: string, start?: number, end?: number): string {
  if (start == null || !Number.isFinite(start) || start < 0) return rawUrl;
  const safeStart = Math.round(start);
  const safeEnd =
    end != null && Number.isFinite(end) && end > safeStart && end - safeStart <= 300
      ? Math.round(end)
      : undefined;
  try {
    const u = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://web.khime.app');
    u.searchParams.set('t', String(safeStart));
    if (safeEnd != null) u.searchParams.set('end', String(safeEnd));
    return rawUrl.startsWith('http') ? u.toString() : `${u.pathname}${u.search}`;
  } catch {
    const sep = rawUrl.includes('?') ? '&' : '?';
    return `${rawUrl}${sep}t=${safeStart}${safeEnd != null ? `&end=${safeEnd}` : ''}`;
  }
}

function fmtClipSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fallbackShareUrl(input: ShareRequestInput): UniversalShareResult {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (input.kind === 'track') {
    const ref = input.trackId || buildTrackSeoSlug({ path: input.path || '', title: input.title, artist: input.artist, trackId: input.trackId }) || trackPublicRef({ path: input.path || '', trackId: input.trackId });
    const baseUrl = input.trackId ? `${origin}/s/${encodeURIComponent(input.trackId)}` : `${origin}/track/${encodeURIComponent(ref)}`;
    const url = appendClipQuery(baseUrl, input.clipStart, input.clipEnd);
    const headline = input.title && input.artist ? `${input.title} · ${input.artist}` : input.title || BRAND_NAME;
    const clipTag =
      input.clipStart != null && Number.isFinite(input.clipStart)
        ? input.clipEnd != null && Number.isFinite(input.clipEnd)
          ? ` (کات ویژه ${fmtClipSec(input.clipStart)} تا ${fmtClipSec(input.clipEnd)})`
          : ` (شروع از ${fmtClipSec(input.clipStart)})`
        : '';
    return {
      shareUrl: url,
      canonicalUrl: url,
      title: headline,
      shareText: `${headline}${clipTag}\nشنیدن در ${BRAND_NAME}:\n${url}`,
    };
  }
  if (input.kind === 'playlist') {
    const owner = input.owner || 'public';
    const id = input.id || input.name || '';
    const url = `${origin}/playlist/${encodeURIComponent(owner)}/${encodeURIComponent(id)}`;
    const title = input.name || id || BRAND_NAME;
    return { shareUrl: url, canonicalUrl: url, title, shareText: `${title}\n${url}` };
  }
  if (input.kind === 'album') {
    const url = `${origin}/album/${encodeURIComponent(input.album)}`;
    return { shareUrl: url, canonicalUrl: url, title: input.album, shareText: `${input.album}\n${url}` };
  }
  if (input.kind === 'artist') {
    const url = `${origin}/artist/${encodeURIComponent(input.username)}`;
    const title = input.displayName || input.username;
    return { shareUrl: url, canonicalUrl: url, title: `${title} · ${BRAND_NAME}`, shareText: `${title} در ${BRAND_NAME}:\n${url}` };
  }
  const url = `${origin}/namayeh?v=${encodeURIComponent(input.namayehId)}`;
  const title = input.title || BRAND_NAME;
  return { shareUrl: url, canonicalUrl: url, title, shareText: `${title}\n${url}` };
}

/**
 * Calls POST /api/share to mint/retrieve a secure opaque cross-platform link (/s/<code>),
 * falling back gracefully to safe non-MP3 URLs if offline.
 */
export async function createUniversalShareLink(input: ShareRequestInput): Promise<UniversalShareResult> {
  const fb = fallbackShareUrl(input);
  try {
    const safeSlug =
      input.kind === 'track'
        ? input.slug ||
          (input.path
            ? buildTrackSeoSlug({
                path: input.path,
                title: input.title,
                artist: input.artist,
                trackId: input.trackId,
              })
            : undefined)
        : undefined;
    const body =
      input.kind === 'track'
        ? {
            kind: 'track',
            ...(input.trackId ? { trackId: input.trackId } : {}),
            ...(safeSlug ? { slug: safeSlug } : {}),
            ...(input.trackId || safeSlug ? { ref: input.trackId || safeSlug } : {}),
            ...(input.autoplay ? { autoplay: true } : {}),
            platform: 'web',
          }
        : {
            ...input,
            platform: 'web',
          };

    const res = await fetch('/api/share', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Khime-Client': 'web',
      },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (!res.ok) return fb;
    const data = await res.json();
    if (data?.shareUrl) {
      const clipStart = input.kind === 'track' ? input.clipStart : undefined;
      const clipEnd = input.kind === 'track' ? input.clipEnd : undefined;
      const shareUrl = appendClipQuery(String(data.shareUrl), clipStart, clipEnd);
      const canonicalUrl = appendClipQuery(String(data.canonicalUrl || data.shareUrl), clipStart, clipEnd);
      const rawText = String(data.shareText || fb.shareText);
      const shareText = clipStart != null ? rawText.replace(String(data.shareUrl), shareUrl) : rawText;
      return {
        shareCode: data.shareCode || data.code,
        shareUrl,
        canonicalUrl,
        shareText,
        title: String(data.preview?.title || fb.title),
      };
    }
    return fb;
  } catch {
    return fb;
  }
}

export async function triggerNativeOrClipboardShare(
  result: UniversalShareResult,
  onCopied?: () => void,
  onCopyFailed?: () => void,
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({
        title: result.title,
        text: result.shareText,
        url: result.shareUrl,
      });
      return;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(result.shareUrl);
    onCopied?.();
  } catch {
    onCopyFailed?.();
  }
}
