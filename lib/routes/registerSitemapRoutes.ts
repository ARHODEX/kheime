import crypto from 'node:crypto';
import fs from 'fs/promises';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { buildLyricsSeoSlug, buildTrackSeoSlug, safeSeoHandle, type SeoTrackLike } from '../../src/shared/seoSlug';
import { escapeHtml, loadSeoSettings, resolveSiteOrigin } from '../services/seoService';
import { isArtistUser, isProfilePublic } from '../services/namayehStore';
import { safePublicUsername } from '../services/usernameService';
import { loadFocusLyricSeoDoc } from '../services/focusLyricSeo';
import {
  deterministicShareCodeForTrack,
  getTrackShareCodeSync,
  warmUniversalShareCache,
} from '../services/universalShare';

export interface SitemapRoutesDeps {
  store: MontiboxDataStore;
  getMusicIndex: () => Array<SeoTrackLike & Record<string, unknown>>;
  loadLyricsDoc: () => Promise<{ entries: Record<string, { text?: string; updatedAt?: number }> }>;
}

interface CachedXml {
  xml: string;
  etag: string;
  expiresAt: number;
}

const sitemapCache = new Map<string, CachedXml>();
const CACHE_DURATION_MS = 30 * 60 * 1000;
const PHRASE_SHARD_SIZE = 10_000;

export function invalidateSitemapCache(): void {
  sitemapCache.clear();
}

function getCached(key: string): CachedXml | null {
  const hit = sitemapCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit;
  return null;
}

function setCached(key: string, xml: string): CachedXml {
  const etag = `"${crypto.createHash('sha1').update(xml).digest('hex').slice(0, 16)}"`;
  const entry: CachedXml = { xml, etag, expiresAt: Date.now() + CACHE_DURATION_MS };
  sitemapCache.set(key, entry);
  return entry;
}

function sendCachedXml(req: Request, res: Response, entry: CachedXml): void {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('ETag', entry.etag);
  res.setHeader('Cache-Control', 'public, max-age=1800, stale-while-revalidate=86400');
  if (String(req.headers['if-none-match'] || '').trim() === entry.etag) {
    res.status(304).end();
    return;
  }
  res.send(entry.xml);
}

function formatW3cDate(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms)) return new Date().toISOString().slice(0, 10);
  return new Date(ms).toISOString().slice(0, 10);
}

export function registerSitemapRoutes(app: Express, deps: SitemapRoutesDeps) {
  const { store, getMusicIndex, loadLyricsDoc } = deps;

  app.get('/robots.txt', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const baseDisallows = settings.robotsDisallowPaths.length
        ? settings.robotsDisallowPaths
        : ['/admin', '/api/', '/files', '/manager', '/login', '/register'];
      const disallows = [...new Set([...baseDisallows, '/api/stream', '/api/share/stream'])];

      const lines = [
        'User-agent: *',
        'Allow: /',
        ...disallows.map((p) => `Disallow: ${p.startsWith('/') ? p : `/${p}`}`),
        '',
        `Sitemap: ${origin}/sitemap.xml`,
      ];

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(`${lines.join('\n')}\n`);
    } catch (err) {
      console.error('[robots.txt] error:', err);
      res.type('text/plain').send('User-agent: *\nAllow: /\n');
    }
  });

  app.get('/sitemap.xml', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const cacheKey = `index:${origin}`;
      const cached = getCached(cacheKey);
      if (cached) {
        sendCachedXml(req, res, cached);
        return;
      }

      const today = formatW3cDate(Date.now());
      const parts: string[] = [
        `  <sitemap>\n    <loc>${escapeHtml(origin)}/sitemap-core.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
      ];
      if (settings.indexLyricsInSitemap !== false) {
        parts.push(
          `  <sitemap>\n    <loc>${escapeHtml(origin)}/sitemap-lyrics.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
          `  <sitemap>\n    <loc>${escapeHtml(origin)}/sitemap-lyric-phrases.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        );
      }
      if (settings.indexTracksInSitemap !== false) {
        parts.push(
          `  <sitemap>\n    <loc>${escapeHtml(origin)}/sitemap-tracks.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        );
      }
      if (settings.indexArtistsInSitemap !== false) {
        parts.push(
          `  <sitemap>\n    <loc>${escapeHtml(origin)}/sitemap-artists.xml</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
        );
      }

      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${parts.join('\n')}\n</sitemapindex>`;
      sendCachedXml(req, res, setCached(cacheKey, xml));
    } catch (error) {
      console.error('[sitemap.xml] error:', error);
      res.status(500).end();
    }
  });

  app.get('/sitemap-core.xml', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const today = formatW3cDate(Date.now());
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${escapeHtml(origin)}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${escapeHtml(origin)}/explore</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
</urlset>`;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.send(xml);
    } catch (error) {
      console.error('[sitemap-core.xml] error:', error);
      res.status(500).end();
    }
  });

  app.get('/sitemap-lyrics.xml', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const cacheKey = `lyrics:${origin}`;
      const cached = getCached(cacheKey);
      if (cached) {
        sendCachedXml(req, res, cached);
        return;
      }

      const tracks = getMusicIndex() || [];
      const trackByPath = new Map<string, SeoTrackLike & Record<string, unknown>>();
      for (const t of tracks) {
        if (t?.path) trackByPath.set(String(t.path), t);
      }

      const lyricsDoc = await loadLyricsDoc().catch(() => ({ entries: {} as Record<string, { text?: string; updatedAt?: number }> }));
      const urlItems: Array<{ slug: string; lastmod: string; ogRef: string; title: string }> = [];
      const seen = new Set<string>();

      for (const [trackPath, entry] of Object.entries(lyricsDoc.entries || {})) {
        if (!entry?.text || !String(entry.text).trim()) continue;
        const matched = trackByPath.get(trackPath) || { path: trackPath, name: trackPath.split('/').pop() };
        const slug = buildLyricsSeoSlug(matched);
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        const ogRef = encodeURIComponent(
          typeof (matched as Record<string, unknown>)?.trackId === 'string' && (matched as Record<string, unknown>).trackId
            ? String((matched as Record<string, unknown>).trackId)
            : buildTrackSeoSlug(matched) || slug,
        );
        const imgTitle = String(matched?.title || matched?.name || slug).replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '');
        urlItems.push({ slug, lastmod: formatW3cDate(entry.updatedAt), ogRef, title: imgTitle });
      }

      // Also include any static html files present on disk that weren't matched in entries
      const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');
      try {
        const files = await fs.readdir(publicLyricsDir);
        for (const f of files) {
          if (!f.endsWith('.html')) continue;
          const slug = f.replace(/\.html$/i, '');
          if (slug && !seen.has(slug)) {
            seen.add(slug);
            const fallbackTrackSlug = slug.replace(/-lyrics$/i, '');
            urlItems.push({
              slug,
              lastmod: formatW3cDate(Date.now()),
              ogRef: encodeURIComponent(fallbackTrackSlug || slug),
              title: fallbackTrackSlug || slug,
            });
          }
        }
      } catch {
        // dir optional
      }

      const urlsXml = urlItems
        .map(
          (item) => `  <url>
    <loc>${escapeHtml(origin)}/lyrics/${escapeHtml(encodeURIComponent(item.slug))}</loc>
    <lastmod>${item.lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.85</priority>
    <image:image>
      <image:loc>${escapeHtml(origin)}/api/share/og/${escapeHtml(item.ogRef)}.png</image:loc>
      <image:title>${escapeHtml(`متن ${item.title}`)}</image:title>
    </image:image>
  </url>`,
        )
        .join('\n');

      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urlsXml}\n</urlset>`;
      sendCachedXml(req, res, setCached(cacheKey, xml));
    } catch (error) {
      console.error('[sitemap-lyrics.xml] error:', error);
      res.status(500).end();
    }
  });

  const renderPhraseSitemap = async (req: Request, res: Response, pageIndex: number) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const cacheKey = `lyric-phrases:${origin}:${pageIndex}`;
      const cached = getCached(cacheKey);
      if (cached) {
        sendCachedXml(req, res, cached);
        return;
      }
      await warmUniversalShareCache(store);
      const tracksByKey = new Map<string, SeoTrackLike & Record<string, unknown>>();
      for (const t of getMusicIndex() || []) {
        if (t?.trackId) tracksByKey.set(String(t.trackId), t);
        if (t?.path) tracksByKey.set(String(t.path), t);
      }
      const focusDoc = await loadFocusLyricSeoDoc(store);
      const allIndexable: Array<{ shareCode: string; lyricSlug: string; title: string; ogRef: string; lastmod: string }> = [];
      for (const group of Object.values(focusDoc.groups || {})) {
        const matchedTrack = tracksByKey.get(group.trackKey) || (group.trackId ? tracksByKey.get(group.trackId) : undefined);
        const shareCode =
          group.shareCode ||
          (matchedTrack ? getTrackShareCodeSync(matchedTrack) : null) ||
          deterministicShareCodeForTrack(group.trackId || group.trackKey || group.trackSlug);
        const ogRef = encodeURIComponent(shareCode);
        for (const entry of group.entries || []) {
          if (entry.status !== 'index_self') continue;
          allIndexable.push({
            shareCode,
            lyricSlug: entry.lyricSlug,
            title: entry.phrase,
            ogRef,
            lastmod: formatW3cDate(entry.updatedAt || group.updatedAt),
          });
        }
      }
      const start = Math.max(0, pageIndex) * PHRASE_SHARD_SIZE;
      const slice = allIndexable.slice(start, start + PHRASE_SHARD_SIZE);
      const urlsXml = slice
        .map(
          (item) => `  <url>
    <loc>${escapeHtml(origin)}/s/${escapeHtml(encodeURIComponent(item.shareCode))}/${escapeHtml(encodeURIComponent(item.lyricSlug))}</loc>
    <lastmod>${item.lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.82</priority>
    <image:image>
      <image:loc>${escapeHtml(origin)}/api/share/og/${escapeHtml(item.ogRef)}.png</image:loc>
      <image:title>${escapeHtml(item.title)}</image:title>
    </image:image>
  </url>`,
        )
        .join('\n');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urlsXml}\n</urlset>`;
      sendCachedXml(req, res, setCached(cacheKey, xml));
    } catch (error) {
      console.error('[sitemap-lyric-phrases] error:', error);
      res.status(500).end();
    }
  };

  app.get('/sitemap-lyric-phrases.xml', (req, res) => renderPhraseSitemap(req, res, 0));
  app.get('/sitemap-lyric-phrases-:page.xml', (req, res) => {
    const p = Math.max(1, Number(req.params.page) || 1) - 1;
    return renderPhraseSitemap(req, res, p);
  });

  app.get('/sitemap-tracks.xml', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const cacheKey = `tracks:${origin}`;
      const cached = getCached(cacheKey);
      if (cached) {
        sendCachedXml(req, res, cached);
        return;
      }

      await warmUniversalShareCache(store);
      const tracks = (getMusicIndex() || []).slice(0, 25000);
      const seen = new Set<string>();
      const items: string[] = [];

      for (const t of tracks) {
        if (!t?.path) continue;
        const shareCode =
          getTrackShareCodeSync(t) ||
          deterministicShareCodeForTrack(String(t.trackId || t.path));
        if (!shareCode || seen.has(shareCode)) continue;
        seen.add(shareCode);
        const mod = typeof t.createdDate === 'number' ? formatW3cDate(t.createdDate) : formatW3cDate(Date.now());
        const ogRef = encodeURIComponent(shareCode);
        const trackTitle = String(t.title || t.name || buildTrackSeoSlug(t)).replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '');
        items.push(`  <url>
    <loc>${escapeHtml(origin)}/s/${escapeHtml(encodeURIComponent(shareCode))}</loc>
    <lastmod>${mod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
    <image:image>
      <image:loc>${escapeHtml(origin)}/api/share/og/${escapeHtml(ogRef)}.png</image:loc>
      <image:title>${escapeHtml(trackTitle)}</image:title>
    </image:image>
  </url>`);
      }

      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${items.join('\n')}\n</urlset>`;
      sendCachedXml(req, res, setCached(cacheKey, xml));
    } catch (error) {
      console.error('[sitemap-tracks.xml] error:', error);
      res.status(500).end();
    }
  });

  app.get('/sitemap-artists.xml', async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const cacheKey = `artists:${origin}`;
      const cached = getCached(cacheKey);
      if (cached) {
        sendCachedXml(req, res, cached);
        return;
      }

      const usernames = await store.listUsernames().catch(() => []);
      const seenHandles = new Set<string>();
      const items: string[] = [];
      const today = formatW3cDate(Date.now());

      for (const uname of usernames) {
        const row = await store.getUserRow(uname).catch(() => null);
        if (!row) continue;
        const profile = (row.profile || {}) as Record<string, unknown>;
        const artist = isArtistUser(profile);
        const pub = isProfilePublic(profile, row.username);
        if (!artist && !pub) continue;

        const handle = safeSeoHandle(safePublicUsername(profile, row.username));
        if (!handle || seenHandles.has(handle.toLowerCase())) continue;
        seenHandles.add(handle.toLowerCase());

        if (artist) {
          const ogRef = encodeURIComponent(`artist:${handle}`);
          const displayName = String(profile.displayName || handle);
          items.push(`  <url>
    <loc>${escapeHtml(origin)}/artist/${escapeHtml(encodeURIComponent(handle))}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
    <image:image>
      <image:loc>${escapeHtml(origin)}/api/share/og/${escapeHtml(ogRef)}.png</image:loc>
      <image:title>${escapeHtml(displayName)}</image:title>
    </image:image>
  </url>`);
        } else {
          items.push(`  <url>
    <loc>${escapeHtml(origin)}/u/${escapeHtml(encodeURIComponent(handle))}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>`);
        }
      }

      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${items.join('\n')}\n</urlset>`;
      sendCachedXml(req, res, setCached(cacheKey, xml));
    } catch (error) {
      console.error('[sitemap-artists.xml] error:', error);
      res.status(500).end();
    }
  });
}