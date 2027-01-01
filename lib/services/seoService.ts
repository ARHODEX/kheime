import type { Request } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildTrackSeoSlug,
  isPhoneLikeHandle,
  matchTrackBySlugOrRef,
  safeSeoHandle,
  trackPublicRef,
  type SeoTrackLike,
} from '../../src/shared/seoSlug';
import {
  getArtistProfile,
  getArtistVerification,
  isArtistUser,
  isProfilePublic,
  publicStageName,
} from './namayehStore';
import { resolveArtistUsername, splitArtistCredits } from './artistIndex';
import { resolveUserRowByIdentifier, safePublicUsername } from './usernameService';
import { resolvePlaylistShortLink } from './playlistShortLinks';
import { getIntegrationsConfig } from './platformIntegrations';
import {
  ensureTrackShareCode,
  getAndroidPackageName,
  getTrackShareCodeSync,
  isShareCodeFormat,
  loadUniversalShareMap,
  warmUniversalShareCache,
  type UniversalShareRecord,
} from './universalShare';
import {
  ensureCompleteVersionLabel,
  extractPlainLyricsFromEntry,
  loadFocusLyricSeoDoc,
  lookupFocusLyricSync,
} from './focusLyricSeo';

export interface SeoSettingsDoc {
  version: 1;
  updatedAt: number;
  siteName: string;
  siteUrl: string;
  defaultTitle: string;
  defaultDescription: string;
  defaultKeywords: string;
  defaultOgImage: string;
  titleTemplate: string;
  lyricsTitleTemplate: string;
  lyricsDescriptionTemplate: string;
  trackTitleTemplate: string;
  trackDescriptionTemplate: string;
  artistTitleTemplate: string;
  artistDescriptionTemplate: string;
  robotsDisallowPaths: string[];
  googleSiteVerification: string;
  bingSiteVerification: string;
  yandexSiteVerification: string;
  indexTracksInSitemap: boolean;
  indexArtistsInSitemap: boolean;
  indexLyricsInSitemap: boolean;
}

export const SEO_SETTINGS_DOC_ID = 'seo_settings';

export const DEFAULT_SEO_SETTINGS: SeoSettingsDoc = {
  version: 1,
  updatedAt: 0,
  siteName: 'خیمه',
  siteUrl: '',
  defaultTitle: 'خیمه | شنیدن آنلاین نوحه، مداحی، مناجات و متن نواها',
  defaultDescription:
    'رسانه خیمه — مرجع پخش آنلاین و دانلود نوحه، مرثیه، مناجات، نمایه و متن کامل نواهای مذهبی با کیفیت بالا و جستجوی هوشمند.',
  defaultKeywords: 'خیمه, نوحه, مداحی, مناجات, متن نوحه, لیریکس مداحی, دانلود نوحه, نمایه',
  defaultOgImage: '/khime.png',
  titleTemplate: '{title} | {siteName}',
  lyricsTitleTemplate: 'متن نوحه {trackName} — {artistName} | {siteName}',
  lyricsDescriptionTemplate:
    'متن کامل و پخش آنلاین نوای «{trackName}» با صدای {artistName} در رسانه مذهبی {siteName}. {snippet}',
  trackTitleTemplate: 'شنیدن و دانلود {trackName} — {artistName} | {siteName}',
  trackDescriptionTemplate:
    'پخش آنلاین، دانلود و متن نوای «{trackName}» از {artistName} در {siteName}. {snippet}',
  artistTitleTemplate: '{artistName} (@{handle}) — آثار و نواها | {siteName}',
  artistDescriptionTemplate:
    'صفحه رسمی {artistName} در {siteName} — شنیدن {trackCount} اثر منتشر شده، نمایه و متن کامل نواها.',
  robotsDisallowPaths: ['/admin', '/api/', '/files', '/manager', '/login', '/register'],
  googleSiteVerification: '',
  bingSiteVerification: '',
  yandexSiteVerification: '',
  indexTracksInSitemap: true,
  indexArtistsInSitemap: true,
  indexLyricsInSitemap: true,
};

let seoSettingsCache: { doc: SeoSettingsDoc; expiresAt: number } | null = null;
const SEO_CACHE_MS = 30_000;

// Bounded LRU cache for SSR SEO meta objects (slashes repeat crawler load to <1ms)
const ssrMetaCache = new Map<string, { meta: SsrSeoMeta; expiresAt: number }>();
const SSR_META_CACHE_MAX = 1500;
const SSR_META_CACHE_TTL_MS = 5 * 60 * 1000;

export function invalidateSeoSettingsCache(): void {
  seoSettingsCache = null;
  ssrMetaCache.clear();
}

export function invalidateSsrMetaCache(): void {
  ssrMetaCache.clear();
}

function getCachedSsrMeta(key: string): SsrSeoMeta | null {
  const hit = ssrMetaCache.get(key);
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    ssrMetaCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  ssrMetaCache.delete(key);
  ssrMetaCache.set(key, hit);
  return hit.meta;
}

function setCachedSsrMeta(key: string, meta: SsrSeoMeta): void {
  if (ssrMetaCache.size >= SSR_META_CACHE_MAX) {
    const oldest = ssrMetaCache.keys().next().value;
    if (oldest) ssrMetaCache.delete(oldest);
  }
  ssrMetaCache.set(key, { meta, expiresAt: Date.now() + SSR_META_CACHE_TTL_MS });
}

export async function loadSeoSettings(store: MontiboxDataStore): Promise<SeoSettingsDoc> {
  const now = Date.now();
  if (seoSettingsCache && now < seoSettingsCache.expiresAt) {
    return seoSettingsCache.doc;
  }
  const raw = await store.loadAppDocument<Partial<SeoSettingsDoc> | null>(SEO_SETTINGS_DOC_ID).catch(() => null);
  const integrations = await getIntegrationsConfig(store).catch(() => null);
  const merged: SeoSettingsDoc = {
    ...DEFAULT_SEO_SETTINGS,
    ...(raw && typeof raw === 'object' ? raw : {}),
    version: 1,
    siteName: String(raw?.siteName || integrations?.siteName || DEFAULT_SEO_SETTINGS.siteName).trim() || 'خیمه',
    siteUrl: String(raw?.siteUrl || integrations?.siteUrl || '').trim().replace(/\/+$/, ''),
    googleSiteVerification: String(
      raw?.googleSiteVerification || integrations?.googleSiteVerification || '',
    ).trim(),
    bingSiteVerification: String(
      raw?.bingSiteVerification || integrations?.bingSiteVerification || '',
    ).trim(),
    yandexSiteVerification: String(
      raw?.yandexSiteVerification || integrations?.yandexSiteVerification || '',
    ).trim(),
    robotsDisallowPaths: Array.isArray(raw?.robotsDisallowPaths)
      ? raw.robotsDisallowPaths.map((p) => String(p || '').trim()).filter(Boolean)
      : DEFAULT_SEO_SETTINGS.robotsDisallowPaths,
  };
  seoSettingsCache = { doc: merged, expiresAt: now + SEO_CACHE_MS };
  return merged;
}

export async function saveSeoSettings(
  store: MontiboxDataStore,
  patch: Partial<SeoSettingsDoc>,
): Promise<SeoSettingsDoc> {
  const current = await loadSeoSettings(store);
  const next: SeoSettingsDoc = {
    ...current,
    ...patch,
    version: 1,
    updatedAt: Date.now(),
    siteUrl: String(patch.siteUrl ?? current.siteUrl ?? '').trim().replace(/\/+$/, ''),
    siteName: String(patch.siteName ?? current.siteName ?? 'خیمه').trim() || 'خیمه',
    robotsDisallowPaths: Array.isArray(patch.robotsDisallowPaths)
      ? patch.robotsDisallowPaths.map((p) => String(p || '').trim()).filter(Boolean)
      : current.robotsDisallowPaths,
  };
  await store.saveAppDocument(SEO_SETTINGS_DOC_ID, next);
  seoSettingsCache = { doc: next, expiresAt: Date.now() + SEO_CACHE_MS };
  return next;
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeAttr(raw: unknown): string {
  return escapeHtml(raw).replace(/`/g, '&#96;');
}

export function escapeCssUrl(raw: unknown): string {
  return String(raw ?? '')
    .replace(/['"\\()<>]/g, '')
    .replace(/[\r\n]/g, '')
    .trim();
}

export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function applySeoTemplate(
  template: string,
  vars: Record<string, string | number | undefined | null>,
): string {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    const val = String(v ?? '').trim();
    out = out.split(`{${k}}`).join(val);
  }
  return out.replace(/\s{2,}/g, ' ').replace(/\.\s*$/, '').trim();
}

export function resolveSiteOrigin(req?: Request | null, settings?: Partial<SeoSettingsDoc> | null): string {
  const configured = String(settings?.siteUrl || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (req) {
    const xfProtoRaw = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const proto = xfProtoRaw === 'http' || xfProtoRaw === 'https' ? xfProtoRaw : req.protocol || 'https';
    const xfHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const host = xfHost || String(req.get('host') || '').trim();
    if (host && !host.startsWith('127.0.0.1:') && !host.startsWith('localhost:')) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  const envUrl = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
  return 'https://web.khime.app';
}

export function makeAbsoluteUrl(origin: string, maybeRelative: string): string {
  const val = String(maybeRelative || '').trim();
  if (!val) return `${origin}/khime.png`;
  if (/^https?:\/\//i.test(val)) return val;
  if (val.startsWith('/')) return `${origin}${val}`;
  return `${origin}/${val}`;
}

export function buildLyricsSnippet(lyricsText: string, maxLen = 150): string {
  const lines = String(lyricsText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const joined = lines.slice(0, 4).join(' / ');
  if (joined.length <= maxLen) return joined;
  return `${joined.slice(0, maxLen).trim()}…`;
}

function normalizeOpaqueProfileParam(rawParam: string): string {
  const p = String(rawParam || '').trim();
  if (!p || isPhoneLikeHandle(p) || /[/?#\\]/.test(p)) return '';
  return p;
}

export interface SsrSeoMeta {
  title: string;
  description: string;
  keywords: string;
  canonicalUrl: string;
  robots: string;
  ogType: string;
  ogImage: string;
  ogImageAlt?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  storyCardUrl?: string;
  siteName: string;
  googleSiteVerification?: string;
  bingSiteVerification?: string;
  yandexSiteVerification?: string;
  appLinks?: {
    androidUrl?: string;
    androidPackage?: string;
    androidAppName?: string;
    webUrl?: string;
  };
  jsonLd: Record<string, unknown>[];
}

export interface ResolveSsrSeoDeps {
  store: MontiboxDataStore;
  getMusicIndex: () => Array<SeoTrackLike & Record<string, unknown>>;
  loadLyricsDoc: () => Promise<{ entries: Record<string, { text?: string; updatedAt?: number }> }>;
}

const NOINDEX_PREFIXES = ['/admin', '/files', '/manager', '/login', '/register', '/api'];

export async function resolveSsrSeoMeta(
  req: Request,
  deps: ResolveSsrSeoDeps,
): Promise<SsrSeoMeta> {
  const settings = await loadSeoSettings(deps.store);
  const origin = resolveSiteOrigin(req, settings);
  const pathname = (req.path || '/').replace(/\/{2,}/g, '/');
  const siteName = settings.siteName || 'خیمه';
  const defaultOg = makeAbsoluteUrl(origin, settings.defaultOgImage || '/khime.png');

  const metaCacheKey = `${origin}|${pathname}|${settings.updatedAt}`;
  const cachedMeta = getCachedSsrMeta(metaCacheKey);
  if (cachedMeta) return cachedMeta;

  const isNoIndex = NOINDEX_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );

  if (isNoIndex) {
    return {
      title: `مدیریت و حساب کاربری | ${siteName}`,
      description: settings.defaultDescription,
      keywords: settings.defaultKeywords,
      canonicalUrl: `${origin}${pathname}`,
      robots: 'noindex, nofollow',
      ogType: 'website',
      ogImage: defaultOg,
      siteName,
      googleSiteVerification: settings.googleSiteVerification || undefined,
      bingSiteVerification: settings.bingSiteVerification || undefined,
      yandexSiteVerification: settings.yandexSiteVerification || undefined,
      jsonLd: [],
    };
  }

  // 0. Universal Share Short Link (/s/:ref)
  let sharedCodeRecord: UniversalShareRecord | null = null;
  let sharedMatchedTrack: (SeoTrackLike & Record<string, unknown>) | null = null;
  if (pathname.startsWith('/s/')) {
    const rawRef = pathname.slice('/s/'.length).split('/').filter(Boolean)[0] || '';
    const tracks = deps.getMusicIndex() || [];
    if (isShareCodeFormat(rawRef)) {
      const shareMap = await loadUniversalShareMap(deps.store).catch(() => ({} as Record<string, UniversalShareRecord>));
      sharedCodeRecord = shareMap[rawRef.toUpperCase()] || null;
      if (sharedCodeRecord?.kind === 'track') {
        const candidate = sharedCodeRecord.trackId || sharedCodeRecord.trackPath || sharedCodeRecord.slug || '';
        sharedMatchedTrack = matchTrackBySlugOrRef(tracks, candidate, { allowRawPath: true });
      }
    }
    if (!sharedCodeRecord && rawRef) {
      sharedMatchedTrack = matchTrackBySlugOrRef(tracks, rawRef);
    }

    if (sharedCodeRecord && (sharedCodeRecord.kind !== 'track' || !sharedMatchedTrack)) {
      const titleLabel = String(sharedCodeRecord.title || siteName).trim();
      const subtitleLabel = String(sharedCodeRecord.subtitle || '').trim();
      const fullTitle = subtitleLabel ? `${titleLabel} — ${subtitleLabel} | ${siteName}` : `${titleLabel} | ${siteName}`;
      const countPart =
        typeof sharedCodeRecord.trackCount === 'number' && sharedCodeRecord.trackCount > 0
          ? ` (${sharedCodeRecord.trackCount} نوا)`
          : '';
      const desc =
        sharedCodeRecord.kind === 'track'
          ? `شنیدن آنلاین نوای «${titleLabel}»${subtitleLabel ? ` با صدای ${subtitleLabel}` : ''} در ${siteName}`
          : `مشاهده و پخش آنلاین «${titleLabel}»${countPart} در ${siteName}`;
      const codeEncoded = encodeURIComponent(sharedCodeRecord.code);
      const ogCover = `${origin}/api/share/og/${codeEncoded}.png?v=4`;
      const storyCardUrl = `${origin}/api/share/story/${codeEncoded}.png?v=4`;
      return {
        title: fullTitle,
        description: desc,
        keywords: `${titleLabel}, ${settings.defaultKeywords}`,
        canonicalUrl: `${origin}${pathname}`,
        robots: 'noindex, follow, max-image-preview:large',
        ogType:
          sharedCodeRecord.kind === 'playlist' || sharedCodeRecord.kind === 'album'
            ? 'music.playlist'
            : sharedCodeRecord.kind === 'track'
              ? 'music.song'
              : 'website',
        ogImage: ogCover,
        ogImageAlt: `${titleLabel} | ${siteName}`,
        ogImageWidth: 1920,
        ogImageHeight: 1080,
        storyCardUrl,
        siteName,
        googleSiteVerification: settings.googleSiteVerification || undefined,
        bingSiteVerification: settings.bingSiteVerification || undefined,
        yandexSiteVerification: settings.yandexSiteVerification || undefined,
        appLinks: {
          androidUrl: `khime://share/${encodeURIComponent(sharedCodeRecord.code)}`,
          androidPackage: getAndroidPackageName(),
          androidAppName: siteName,
          webUrl: `${origin}${pathname}`,
        },
        jsonLd: [],
      };
    }
  }

  // 1. Track / Lyrics / Share Track / Music route (including /s/<trackRef>[/<lyricSlug>] and /track/<slug>[/<lyricSlug>])
  if (
    sharedMatchedTrack ||
    pathname.startsWith('/track/') ||
    pathname.startsWith('/music/') ||
    pathname.startsWith('/lyrics/') ||
    pathname.startsWith('/share/track/')
  ) {
    const isLyricsRoute = pathname.startsWith('/lyrics/');
    const rawSeg = pathname.startsWith('/track/')
      ? pathname.slice('/track/'.length)
      : pathname.startsWith('/music/')
        ? pathname.slice('/music/'.length)
        : pathname.startsWith('/lyrics/')
          ? pathname.slice('/lyrics/'.length)
          : pathname.startsWith('/share/track/')
            ? pathname.slice('/share/track/'.length)
            : pathname.slice('/s/'.length);
    const segParts = rawSeg.split('/').filter(Boolean);
    const ref = segParts[0] || '';
    const lyricSubSlug = segParts[1] ? decodeURIComponent(segParts[1]) : '';
    const tracks = deps.getMusicIndex() || [];
    const normalizedRefForMatch = isLyricsRoute ? ref.replace(/-lyrics$/i, '') : ref;
    const matched =
      sharedMatchedTrack ||
      matchTrackBySlugOrRef(tracks, ref) ||
      (isLyricsRoute ? matchTrackBySlugOrRef(tracks, normalizedRefForMatch) : null);

    if (matched) {
      const slug = buildTrackSeoSlug(matched);
      const safeRef = trackPublicRef(matched);
      await warmUniversalShareCache(deps.store).catch(() => null);
      const resolvedShareCode =
        sharedCodeRecord?.code ||
        getTrackShareCodeSync(matched) ||
        (await ensureTrackShareCode(deps.store, { ...matched, slug }).catch(() => safeRef));
      const trackName = String(matched.title || matched.name || 'نوا').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '');
      const rawArtistNames = [
        ...(Array.isArray(matched.artists)
          ? matched.artists.flatMap((a) => splitArtistCredits(String(a || '')))
          : []),
        ...splitArtistCredits(String(matched.artist || '')),
      ].filter(Boolean);
      const uniqueArtistNames = [...new Set(rawArtistNames)];
      const artistName = uniqueArtistNames.length ? uniqueArtistNames.join('، ') : String(matched.artist || 'مداح').trim();
      // Unified canonical URL across the entire Khime platform: /s/<shareCode>
      const canonicalUrl = `${origin}/s/${encodeURIComponent(resolvedShareCode)}`;
      const ogRef = resolvedShareCode || safeRef;
      const coverUrl = ogRef
        ? `${origin}/api/share/og/${encodeURIComponent(ogRef)}.png?v=4`
        : matched.hasCover
          ? `${origin}/api/share/cover/${encodeURIComponent(safeRef)}`
          : defaultOg;

      const lyricsDoc = await deps.loadLyricsDoc().catch(() => ({ entries: {} as Record<string, unknown> }));
      const lyricsEntry =
        lyricsDoc.entries?.[String(matched.path)] ||
        (matched.id ? lyricsDoc.entries?.[String(matched.id)] : undefined);
      const lyricsText = extractPlainLyricsFromEntry(lyricsEntry).lyricsText.trim();
      const snippet = buildLyricsSnippet(lyricsText, 140);

      const resolvedCredits: Array<{ name: string; url?: string }> = [];
      for (const aName of uniqueArtistNames.length ? uniqueArtistNames : [artistName]) {
        let aUrl: string | undefined;
        if (aName) {
          const resolvedArtist = await resolveArtistUsername(deps.store, aName).catch(() => null);
          if (resolvedArtist) {
            const h = safeSeoHandle(resolvedArtist);
            if (h) aUrl = `${origin}/artist/${encodeURIComponent(h)}`;
          }
        }
        resolvedCredits.push({ name: aName, ...(aUrl ? { url: aUrl } : {}) });
      }

      // Ensure O(1) Focus Lyric SEO lookup index is warmed
      await loadFocusLyricSeoDoc(deps.store).catch(() => null);
      const focusHit = lyricSubSlug
        ? lookupFocusLyricSync(resolvedShareCode, lyricSubSlug) ||
          lookupFocusLyricSync(slug, lyricSubSlug) ||
          (safeRef ? lookupFocusLyricSync(safeRef, lyricSubSlug) : null)
        : null;

      const customDesc = typeof matched.seoDescription === 'string' ? matched.seoDescription.trim() : '';
      let title = ensureCompleteVersionLabel(
        applySeoTemplate(isLyricsRoute ? settings.lyricsTitleTemplate : settings.trackTitleTemplate, {
          trackName,
          artistName,
          siteName,
        }),
      );
      let description =
        customDesc ||
        applySeoTemplate(isLyricsRoute ? settings.lyricsDescriptionTemplate : settings.trackDescriptionTemplate, {
          trackName,
          artistName,
          siteName,
          snippet: snippet ? `بخشی از متن: ${snippet}` : '',
        });
      let effectiveCanonical = canonicalUrl;
      let effectiveRobots = 'index, follow, max-image-preview:large';

      // Smart anti-duplicate-content canonical logic for deep lyric URLs (/s/<shareCode>/<فارسی-لیریکس>)
      if (lyricSubSlug) {
        if (focusHit && focusHit.entry.status === 'index_self') {
          title = ensureCompleteVersionLabel(focusHit.entry.seoTitle);
          description = focusHit.entry.seoDescription;
          effectiveCanonical = `${origin}/s/${encodeURIComponent(resolvedShareCode)}/${encodeURIComponent(focusHit.entry.lyricSlug)}`;
          effectiveRobots = 'index, follow, max-image-preview:large';
        } else if (focusHit && focusHit.entry.status === 'noindex') {
          title = ensureCompleteVersionLabel(focusHit.entry.seoTitle);
          description = focusHit.entry.seoDescription;
          effectiveCanonical = canonicalUrl;
          effectiveRobots = 'noindex, follow';
        } else {
          // Non-curated or canonical_parent lyric phrase: serve 200 OK with parent /s/<code> canonical to avoid duplicate penalty!
          effectiveCanonical = canonicalUrl;
          effectiveRobots = 'index, follow, max-image-preview:large';
        }
      }
      // description already computed above with Focus Lyric & template handling

      const primaryCredit = resolvedCredits[0];
      const artistUrl = primaryCredit?.url;
      const byArtistNodes = resolvedCredits.map((c) => ({
        '@type': 'Person',
        name: c.name,
        ...(c.url ? { url: c.url } : {}),
      }));
      const storyCardUrl = ogRef ? `${origin}/api/share/story/${encodeURIComponent(ogRef)}.png?v=4` : undefined;
      const squareCardUrl = ogRef ? `${origin}/api/share/story/${encodeURIComponent(ogRef)}.png?format=square&v=4` : undefined;
      const musicSchema: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': 'MusicRecording',
        name: trackName,
        url: canonicalUrl,
        thumbnailUrl: coverUrl,
        image: [
          { '@type': 'ImageObject', url: coverUrl, width: 1920, height: 1080, caption: `${trackName} — ${artistName}` },
          ...(squareCardUrl
            ? [{ '@type': 'ImageObject', url: squareCardUrl, width: 1080, height: 1080, caption: trackName }]
            : []),
          ...(storyCardUrl
            ? [{ '@type': 'ImageObject', url: storyCardUrl, width: 1080, height: 1920, caption: `کارت استوری ${trackName}` }]
            : []),
        ],
        byArtist: byArtistNodes.length === 1 ? byArtistNodes[0] : byArtistNodes,
        ...(matched.album ? { inAlbum: { '@type': 'MusicAlbum', name: String(matched.album) } } : {}),
        ...(lyricsText
          ? {
              lyrics: {
                '@type': 'CreativeWork',
                text: lyricsText,
                url: canonicalUrl,
              },
            }
          : {}),
      };
      const breadcrumbSchema: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: origin },
          ...(artistUrl
            ? [{ '@type': 'ListItem', position: 2, name: primaryCredit.name, item: artistUrl }]
            : []),
          {
            '@type': 'ListItem',
            position: artistUrl ? 3 : 2,
            name: trackName,
            item: canonicalUrl,
          },
        ],
      };

      const trackResult: SsrSeoMeta = {
        title,
        description,
        keywords: `${focusHit?.entry.phrase ? `${focusHit.entry.phrase}, ` : ''}${trackName}, ${uniqueArtistNames.join(', ') || artistName}, متن ${trackName}, ${settings.defaultKeywords}`,
        canonicalUrl: effectiveCanonical,
        robots: effectiveRobots,
        ogType: 'music.song',
        ogImage: coverUrl,
        ogImageAlt: `${trackName} — ${artistName} | ${siteName}`,
        ogImageWidth: ogRef ? 1920 : undefined,
        ogImageHeight: ogRef ? 1080 : undefined,
        storyCardUrl,
        siteName,
        googleSiteVerification: settings.googleSiteVerification || undefined,
        bingSiteVerification: settings.bingSiteVerification || undefined,
        appLinks: {
          androidUrl: sharedCodeRecord
            ? `khime://share/${encodeURIComponent(sharedCodeRecord.code)}`
            : `khime://track/${encodeURIComponent(safeRef)}`,
          androidPackage: getAndroidPackageName(),
          androidAppName: siteName,
          webUrl: `${origin}${pathname}`,
        },
        jsonLd: [
          musicSchema,
          {
            ...breadcrumbSchema,
            itemListElement: [
              ...(breadcrumbSchema.itemListElement as Array<Record<string, unknown>>),
              ...(focusHit
                ? [
                    {
                      '@type': 'ListItem',
                      position: (breadcrumbSchema.itemListElement as unknown[]).length + 1,
                      name: focusHit.entry.phrase.slice(0, 48),
                      item: effectiveCanonical,
                    },
                  ]
                : []),
            ],
          },
        ],
      };
      setCachedSsrMeta(metaCacheKey, trackResult);
      return trackResult;
    }
  }

  // 2. Artist / Creator profile route
  if (pathname.startsWith('/artist/') || pathname.startsWith('/creator/')) {
    const rawSeg = pathname.startsWith('/artist/')
      ? pathname.slice('/artist/'.length)
      : pathname.slice('/creator/'.length);
    const decodedSeg = (() => {
      const part = rawSeg.split('/').filter(Boolean)[0] || '';
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })();
    const candidate = normalizeOpaqueProfileParam(decodedSeg);
    let row = candidate ? await resolveUserRowByIdentifier(deps.store, candidate).catch(() => null) : null;
    if (!row && candidate) {
      const viaArtistIdx = await resolveArtistUsername(deps.store, candidate).catch(() => null);
      if (viaArtistIdx) {
        row = await resolveUserRowByIdentifier(deps.store, viaArtistIdx).catch(() => null);
      }
    }

    if (row) {
      const profile = (row.profile || {}) as Record<string, unknown>;
      const publicHandle = safePublicUsername(profile, row.username);
      const safeHandle = safeSeoHandle(publicHandle) || (row.id && !isPhoneLikeHandle(row.id) ? String(row.id) : 'artist');
      const stageName = publicStageName(profile, publicHandle);
      const ap = getArtistProfile(profile);
      const ver = getArtistVerification(profile);
      const canonicalUrl = `${origin}/artist/${encodeURIComponent(safeHandle)}`;

      const tracks = deps.getMusicIndex() || [];
      const targetLower = stageName.trim().toLowerCase();
      const artistTracks = tracks.filter((t) => {
        if (String(t.artist || '').trim().toLowerCase() === targetLower) return true;
        if (Array.isArray(t.artists)) {
          return t.artists.some((a) => String(a || '').trim().toLowerCase() === targetLower);
        }
        return false;
      });
      const trackCount = artistTracks.length;
      const picUrl =
        typeof profile.profilePic === 'string' && profile.profilePic
          ? makeAbsoluteUrl(origin, profile.profilePic)
          : defaultOg;

      const bio = String(ap.bio || profile.bio || '').trim();
      const title = applySeoTemplate(settings.artistTitleTemplate, {
        artistName: stageName,
        handle: safeHandle,
        siteName,
      });
      const description =
        bio ||
        applySeoTemplate(settings.artistDescriptionTemplate, {
          artistName: stageName,
          handle: safeHandle,
          trackCount,
          siteName,
        });

      const artistOgUrl = `${origin}/api/share/og/${encodeURIComponent(`artist:${safeHandle}`)}.png?v=4`;
      const artistStoryUrl = `${origin}/api/share/story/${encodeURIComponent(`artist:${safeHandle}`)}.png?v=4`;
      const artistSquareUrl = `${origin}/api/share/story/${encodeURIComponent(`artist:${safeHandle}`)}.png?format=square&v=4`;

      const personSchema: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': 'Person',
        name: stageName,
        alternateName: `@${safeHandle}`,
        url: canonicalUrl,
        thumbnailUrl: artistOgUrl,
        image: [
          { '@type': 'ImageObject', url: artistOgUrl, width: 1920, height: 1080, caption: stageName },
          { '@type': 'ImageObject', url: artistSquareUrl, width: 1080, height: 1080, caption: stageName },
          ...(picUrl !== defaultOg ? [picUrl] : []),
        ],
        ...(bio ? { description: bio } : {}),
        ...(ver ? { additionalType: 'VerifiedArtist' } : {}),
      };
      const breadcrumbSchema: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: origin },
          { '@type': 'ListItem', position: 2, name: stageName, item: canonicalUrl },
        ],
      };

      return {
        title,
        description,
        keywords: `${stageName}, @${safeHandle}, مداحی ${stageName}, نوحه ${stageName}, ${settings.defaultKeywords}`,
        canonicalUrl,
        robots: isArtistUser(profile) || trackCount > 0 ? 'index, follow, max-image-preview:large' : 'noindex, nofollow',
        ogType: 'profile',
        ogImage: artistOgUrl,
        ogImageAlt: `${stageName} | ${siteName}`,
        ogImageWidth: 1920,
        ogImageHeight: 1080,
        storyCardUrl: artistStoryUrl,
        siteName,
        googleSiteVerification: settings.googleSiteVerification || undefined,
        bingSiteVerification: settings.bingSiteVerification || undefined,
        jsonLd: [personSchema, breadcrumbSchema],
      };
    }

    // Catalog-only artist label fallback
    if (candidate) {
      const tracks = deps.getMusicIndex() || [];
      const candLower = candidate.trim().toLowerCase();
      const matches = tracks.filter((t) => {
        if (String(t.artist || '').trim().toLowerCase() === candLower) return true;
        if (Array.isArray(t.artists)) {
          return t.artists.some((a) => String(a || '').trim().toLowerCase() === candLower);
        }
        return false;
      });
      if (matches.length > 0) {
        const canonicalUrl = `${origin}/artist/${encodeURIComponent(candidate)}`;
        const artistOgRef = encodeURIComponent(`artist:${candidate}`);
        const artistOgUrl = `${origin}/api/share/og/${artistOgRef}.png?v=4`;
        const artistStoryUrl = `${origin}/api/share/story/${artistOgRef}.png?v=4`;
        return {
          title: `${candidate} — آثار و نواها | ${siteName}`,
          description: `مجموعه ${matches.length} اثر منتشر شده از ${candidate} در ${siteName}`,
          keywords: `${candidate}, نوحه ${candidate}, ${settings.defaultKeywords}`,
          canonicalUrl,
          robots: 'index, follow, max-image-preview:large',
          ogType: 'music.musician',
          ogImage: artistOgUrl,
          ogImageAlt: `${candidate} | ${siteName}`,
          ogImageWidth: 1920,
          ogImageHeight: 1080,
          storyCardUrl: artistStoryUrl,
          siteName,
          googleSiteVerification: settings.googleSiteVerification || undefined,
          bingSiteVerification: settings.bingSiteVerification || undefined,
          jsonLd: [
            {
              '@context': 'https://schema.org',
              '@type': 'MusicGroup',
              name: candidate,
              url: canonicalUrl,
              thumbnailUrl: artistOgUrl,
              image: [
                { '@type': 'ImageObject', url: artistOgUrl, width: 1920, height: 1080, caption: candidate },
                { '@type': 'ImageObject', url: artistStoryUrl, width: 1080, height: 1920, caption: candidate },
              ],
            },
          ],
        };
      }
    }
  }

  // 3. Public User Profile route (/u/:handle or legacy /user/:token)
  if (pathname.startsWith('/u/') || pathname.startsWith('/user/')) {
    const rawSeg = pathname.startsWith('/u/') ? pathname.slice('/u/'.length) : pathname.slice('/user/'.length);
    const decodedSeg = (() => {
      const part = rawSeg.split('/').filter(Boolean)[0] || '';
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })();
    const candidate = normalizeOpaqueProfileParam(decodedSeg);
    const row = candidate ? await resolveUserRowByIdentifier(deps.store, candidate).catch(() => null) : null;
    if (row) {
      const profile = (row.profile || {}) as Record<string, unknown>;
      const publicEnabled = isProfilePublic(profile, row.username);
      const publicHandle = safePublicUsername(profile, row.username);
      const safeHandle = safeSeoHandle(publicHandle) || (row.id && !isPhoneLikeHandle(row.id) ? String(row.id) : 'user');
      if (!publicEnabled) {
        return {
          title: `پروفایل کاربری | ${siteName}`,
          description: settings.defaultDescription,
          keywords: settings.defaultKeywords,
          canonicalUrl: `${origin}/u/${encodeURIComponent(safeHandle)}`,
          robots: 'noindex, nofollow',
          ogType: 'profile',
          ogImage: defaultOg,
          siteName,
          jsonLd: [],
        };
      }
      const displayName = String(profile.displayName || safeHandle);
      const canonicalUrl = `${origin}/u/${encodeURIComponent(safeHandle)}`;
      const picUrl =
        typeof profile.profilePic === 'string' && profile.profilePic
          ? makeAbsoluteUrl(origin, profile.profilePic)
          : defaultOg;
      const bio = String(profile.bio || '').trim();
      return {
        title: `${displayName} (@${safeHandle}) | ${siteName}`,
        description: bio || `پروفایل و پلی‌لیست‌های عمومی ${displayName} در ${siteName}`,
        keywords: `${displayName}, ${safeHandle}, ${settings.defaultKeywords}`,
        canonicalUrl,
        robots: 'index, follow',
        ogType: 'profile',
        ogImage: picUrl,
        siteName,
        googleSiteVerification: settings.googleSiteVerification || undefined,
        bingSiteVerification: settings.bingSiteVerification || undefined,
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            mainEntity: {
              '@type': 'Person',
              name: displayName,
              alternateName: `@${safeHandle}`,
              url: canonicalUrl,
              image: picUrl,
            },
          },
        ],
      };
    }
  }

  // 4. Playlist / Short-link / Album routes
  if (
    pathname.startsWith('/p/') ||
    pathname.startsWith('/playlist/') ||
    pathname.startsWith('/share/playlist/') ||
    pathname.startsWith('/album/')
  ) {
    let plTitle = 'پلی‌لیست';
    let visualRef = '';
    const canonicalUrl = `${origin}${pathname}`;
    if (pathname.startsWith('/p/')) {
      const shortId = pathname.slice('/p/'.length).split('/').filter(Boolean)[0] || '';
      const target = await resolvePlaylistShortLink(deps.store, shortId).catch(() => null);
      if (target) {
        visualRef = `playlist:${target.owner}:${target.id}`;
        const ownerRow = await resolveUserRowByIdentifier(deps.store, target.owner).catch(() => null);
        const foundPl = (ownerRow?.playlists as Array<Record<string, unknown>> | undefined)?.find(
          (p) => String(p.id || '') === target.id || String(p.name || '') === target.id,
        );
        if (foundPl && foundPl.isPublic !== false) {
          plTitle = String(foundPl.name || target.id);
        }
      }
    } else if (pathname.startsWith('/album/')) {
      const albSeg = pathname.slice('/album/'.length).split('/').filter(Boolean).pop() || '';
      try {
        plTitle = decodeURIComponent(albSeg);
      } catch {
        plTitle = albSeg || 'آلبوم';
      }
      if (plTitle) visualRef = `album:${plTitle}`;
    } else {
      const segs = pathname.split('/').filter(Boolean);
      const lastSeg = segs[segs.length - 1] || '';
      const ownerSeg = segs.length >= 3 ? segs[segs.length - 2] : 'public';
      try {
        plTitle = decodeURIComponent(lastSeg);
        const decodedOwner = decodeURIComponent(ownerSeg);
        if (plTitle) visualRef = `playlist:${decodedOwner}:${plTitle}`;
      } catch {
        plTitle = lastSeg || 'پلی‌لیست';
      }
    }

    const plOgUrl = visualRef ? `${origin}/api/share/og/${encodeURIComponent(visualRef)}.png?v=4` : defaultOg;
    const plStoryUrl = visualRef ? `${origin}/api/share/story/${encodeURIComponent(visualRef)}.png?v=4` : undefined;
    const plSquareUrl = visualRef ? `${origin}/api/share/story/${encodeURIComponent(visualRef)}.png?format=square&v=4` : undefined;

    return {
      title: `${plTitle} | ${siteName}`,
      description: `شنیدن آنلاین و اشتراک‌گذاری «${plTitle}» در رسانه مذهبی ${siteName}`,
      keywords: `${plTitle}, پلی‌لیست نوحه, ${settings.defaultKeywords}`,
      canonicalUrl,
      robots: 'index, follow, max-image-preview:large',
      ogType: 'music.playlist',
      ogImage: plOgUrl,
      ogImageAlt: `${plTitle} | ${siteName}`,
      ogImageWidth: visualRef ? 1920 : undefined,
      ogImageHeight: visualRef ? 1080 : undefined,
      storyCardUrl: plStoryUrl,
      siteName,
      googleSiteVerification: settings.googleSiteVerification || undefined,
      bingSiteVerification: settings.bingSiteVerification || undefined,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'MusicPlaylist',
          name: plTitle,
          url: canonicalUrl,
          thumbnailUrl: plOgUrl,
          ...(visualRef
            ? {
                image: [
                  { '@type': 'ImageObject', url: plOgUrl, width: 1920, height: 1080, caption: plTitle },
                  ...(plSquareUrl
                    ? [{ '@type': 'ImageObject', url: plSquareUrl, width: 1080, height: 1080, caption: plTitle }]
                    : []),
                  ...(plStoryUrl
                    ? [{ '@type': 'ImageObject', url: plStoryUrl, width: 1080, height: 1920, caption: plTitle }]
                    : []),
                ],
              }
            : {}),
        },
      ],
    };
  }

  // 5. Explore page
  if (pathname === '/explore') {
    const canonicalUrl = `${origin}/explore`;
    return {
      title: `کاوش نواها، مداحان و سبک‌ها | ${siteName}`,
      description: `مرور و کشف آثار منتخب، مداحان تایید شده و سبک‌های نوحه و مناجات در ${siteName}`,
      keywords: `کاوش نوحه, مداحان تایید شده, سبک‌های مداحی, ${settings.defaultKeywords}`,
      canonicalUrl,
      robots: 'index, follow, max-image-preview:large',
      ogType: 'website',
      ogImage: defaultOg,
      siteName,
      googleSiteVerification: settings.googleSiteVerification || undefined,
      bingSiteVerification: settings.bingSiteVerification || undefined,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `کاوش در ${siteName}`,
          url: canonicalUrl,
        },
      ],
    };
  }

  // 6. Default Home / Generic public route
  const canonicalUrl = pathname === '/' ? `${origin}/` : `${origin}${pathname}`;
  const webSiteSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteName,
    url: origin,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${origin}/explore?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  return {
    title: settings.defaultTitle,
    description: settings.defaultDescription,
    keywords: settings.defaultKeywords,
    canonicalUrl,
    robots: 'index, follow, max-image-preview:large',
    ogType: 'website',
    ogImage: defaultOg,
    siteName,
    googleSiteVerification: settings.googleSiteVerification || undefined,
    bingSiteVerification: settings.bingSiteVerification || undefined,
    yandexSiteVerification: settings.yandexSiteVerification || undefined,
    jsonLd: [webSiteSchema],
  };
}

export function injectSeoIntoHtml(html: string, meta: SsrSeoMeta): string {
  // Strip any existing/stale SEO, OpenGraph, Twitter, canonical, and JSON-LD tags to prevent duplicates
  let out = html
    .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
    .replace(
      /<meta\b[^>]*\bname\s*=\s*["'](?:description|keywords|robots|google-site-verification|msvalidate\.01|yandex-verification|twitter:[^"']+)["'][^>]*>\s*/gi,
      '',
    )
    .replace(/<meta\b[^>]*\bproperty\s*=\s*["'](?:og|al):[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');

  const tags: string[] = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeAttr(meta.description)}" />`,
    `<meta name="keywords" content="${escapeAttr(meta.keywords)}" />`,
    `<meta name="robots" content="${escapeAttr(meta.robots)}" />`,
    `<link rel="canonical" href="${escapeAttr(meta.canonicalUrl)}" />`,
    ...(meta.storyCardUrl
      ? [`<link rel="alternate" type="image/png" title="${escapeAttr(`کارت استوری ${meta.siteName}`)}" href="${escapeAttr(meta.storyCardUrl)}" />`]
      : []),
    `<meta property="og:site_name" content="${escapeAttr(meta.siteName)}" />`,
    `<meta property="og:type" content="${escapeAttr(meta.ogType)}" />`,
    `<meta property="og:title" content="${escapeAttr(meta.title)}" />`,
    `<meta property="og:description" content="${escapeAttr(meta.description)}" />`,
    `<meta property="og:url" content="${escapeAttr(meta.canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeAttr(meta.ogImage)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    ...(meta.ogImageWidth ? [`<meta property="og:image:width" content="${meta.ogImageWidth}" />`] : []),
    ...(meta.ogImageHeight ? [`<meta property="og:image:height" content="${meta.ogImageHeight}" />`] : []),
    ...(meta.ogImageAlt ? [`<meta property="og:image:alt" content="${escapeAttr(meta.ogImageAlt)}" />`] : []),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeAttr(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeAttr(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeAttr(meta.ogImage)}" />`,
    ...(meta.ogImageAlt ? [`<meta name="twitter:image:alt" content="${escapeAttr(meta.ogImageAlt)}" />`] : []),
  ];

  if (meta.appLinks?.androidUrl) {
    tags.push(`<meta property="al:android:url" content="${escapeAttr(meta.appLinks.androidUrl)}" />`);
  }
  if (meta.appLinks?.androidPackage) {
    tags.push(`<meta property="al:android:package" content="${escapeAttr(meta.appLinks.androidPackage)}" />`);
  }
  if (meta.appLinks?.androidAppName) {
    tags.push(`<meta property="al:android:app_name" content="${escapeAttr(meta.appLinks.androidAppName)}" />`);
  }
  if (meta.appLinks?.webUrl) {
    tags.push(`<meta property="al:web:url" content="${escapeAttr(meta.appLinks.webUrl)}" />`);
  }

  if (meta.googleSiteVerification) {
    tags.push(
      `<meta name="google-site-verification" content="${escapeAttr(meta.googleSiteVerification)}" />`,
    );
  }
  if (meta.bingSiteVerification) {
    tags.push(`<meta name="msvalidate.01" content="${escapeAttr(meta.bingSiteVerification)}" />`);
  }
  if (meta.yandexSiteVerification) {
    tags.push(`<meta name="yandex-verification" content="${escapeAttr(meta.yandexSiteVerification)}" />`);
  }
  for (const schema of meta.jsonLd) {
    tags.push(`<script type="application/ld+json">\n${safeJsonLd(schema)}\n</script>`);
  }

  const injection = `    ${tags.join('\n    ')}\n  </head>`;
  return out.replace(/<\/head>/i, injection);
}
