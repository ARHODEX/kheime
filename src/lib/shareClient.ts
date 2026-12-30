import { buildTrackSeoSlug, trackPublicRef } from '../shared/seoSlug';
import { BRAND_NAME } from './brand';
import { isEitaaWebAppPresent, openEitaaShareLink } from './eitaaSdk';

export type ShareRequestInput =
  | {
      kind: 'track';
      trackId?: string;
      path?: string;
      slug?: string;
      title?: string;
      artist?: string;
      autoplay?: boolean;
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
  storyCardUrl?: string;
  storyCardSquareUrl?: string;
  storyCardLandscapeUrl?: string;
  qrCodeUrl?: string;
  ogImageUrl?: string;
};

function fallbackShareUrl(input: ShareRequestInput): UniversalShareResult {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (input.kind === 'track') {
    const ref =
      input.trackId ||
      buildTrackSeoSlug({
        path: input.path || '',
        title: input.title,
        artist: input.artist,
        trackId: input.trackId,
      }) ||
      trackPublicRef({ path: input.path || '', trackId: input.trackId });
    const url = input.trackId
      ? `${origin}/s/${encodeURIComponent(input.trackId)}`
      : `${origin}/track/${encodeURIComponent(ref)}`;
    const headline = input.title && input.artist ? `${input.title} · ${input.artist}` : input.title || BRAND_NAME;
    return {
      shareUrl: url,
      canonicalUrl: url,
      title: headline,
      shareText: `${headline}\nشنیدن در ${BRAND_NAME}:\n${url}`,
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
    return {
      shareUrl: url,
      canonicalUrl: url,
      title: `${title} · ${BRAND_NAME}`,
      shareText: `${title} در ${BRAND_NAME}:\n${url}`,
    };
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
      return {
        shareCode: data.shareCode || data.code,
        shareUrl: String(data.shareUrl),
        canonicalUrl: String(data.canonicalUrl || data.shareUrl),
        shareText: String(data.shareText || fb.shareText),
        title: String(data.preview?.title || fb.title),
        ...(data.storyCardUrl ? { storyCardUrl: String(data.storyCardUrl) } : {}),
        ...(data.storyCardSquareUrl ? { storyCardSquareUrl: String(data.storyCardSquareUrl) } : {}),
        ...(data.storyCardLandscapeUrl ? { storyCardLandscapeUrl: String(data.storyCardLandscapeUrl) } : {}),
        ...(data.qrCodeUrl ? { qrCodeUrl: String(data.qrCodeUrl) } : {}),
        ...(data.ogImageUrl ? { ogImageUrl: String(data.ogImageUrl) } : {}),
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
  if (isEitaaWebAppPresent()) {
    if (openEitaaShareLink(result.shareUrl, result.shareText || result.title)) {
      return;
    }
  }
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
