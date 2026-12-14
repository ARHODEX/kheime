import fs from 'fs/promises';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildLyricsSeoSlug,
  buildTrackSeoSlug,
  isValidCustomSlug,
  slugifySeoSegment,
  type SeoTrackLike,
} from '../../src/shared/seoSlug';
import {
  loadSeoSettings,
  resolveSiteOrigin,
  saveSeoSettings,
  type SeoSettingsDoc,
} from '../services/seoService';
import {
  bumpCatalogVersion,
  setTrackOverride,
} from '../services/musicMetadataOverrides';
import {
  generateLyricsPageWithStore,
  regenerateAllLyricsPages,
} from '../services/generateLyricsPage';
import { invalidateSitemapCache } from './registerSitemapRoutes';

export interface AdminSeoRoutesDeps {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Array<SeoTrackLike & Record<string, unknown>>;
  setMusicIndex: (tracks: any[]) => void;
  rebuildMusicIndexPathMap: () => void;
  loadLyricsDoc: () => Promise<{ entries: Record<string, { text?: string; updatedAt?: number }> }>;
}

export function registerAdminSeoRoutes(app: Express, deps: AdminSeoRoutesDeps) {
  const {
    store,
    adminAuthenticate,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadLyricsDoc,
  } = deps;

  app.get('/api/admin/seo/settings', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const effectiveOrigin = resolveSiteOrigin(req, settings);
      res.json({ settings, effectiveOrigin });
    } catch (err) {
      console.error('[admin/seo/settings GET]', err);
      res.status(500).json({ error: 'seo_settings_load_failed' });
    }
  });

  app.put('/api/admin/seo/settings', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Partial<SeoSettingsDoc>;
      const disallowRaw = body.robotsDisallowPaths;
      const robotsDisallowPaths = Array.isArray(disallowRaw)
        ? disallowRaw.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 40)
        : undefined;

      const patch: Partial<SeoSettingsDoc> = {};
      const strFields: Array<keyof SeoSettingsDoc> = [
        'siteName',
        'siteUrl',
        'defaultTitle',
        'defaultDescription',
        'defaultKeywords',
        'defaultOgImage',
        'titleTemplate',
        'lyricsTitleTemplate',
        'lyricsDescriptionTemplate',
        'trackTitleTemplate',
        'trackDescriptionTemplate',
        'artistTitleTemplate',
        'artistDescriptionTemplate',
        'googleSiteVerification',
        'bingSiteVerification',
      ];
      for (const f of strFields) {
        if (body[f] !== undefined) {
          (patch as Record<string, unknown>)[f] = String(body[f] ?? '').trim().slice(0, 400);
        }
      }
      if (robotsDisallowPaths) patch.robotsDisallowPaths = robotsDisallowPaths;
      if (body.indexTracksInSitemap !== undefined) {
        patch.indexTracksInSitemap = Boolean(body.indexTracksInSitemap);
      }
      if (body.indexArtistsInSitemap !== undefined) {
        patch.indexArtistsInSitemap = Boolean(body.indexArtistsInSitemap);
      }
      if (body.indexLyricsInSitemap !== undefined) {
        patch.indexLyricsInSitemap = Boolean(body.indexLyricsInSitemap);
      }

      if (patch.siteUrl && !/^https?:\/\//i.test(patch.siteUrl)) {
        return res.status(400).json({
          error: 'invalid_site_url',
          message: 'آدرس دامنه باید با http:// یا https:// شروع شود.',
        });
      }

      const saved = await saveSeoSettings(store, patch);
      invalidateSitemapCache();
      res.json({ settings: saved, effectiveOrigin: resolveSiteOrigin(req, saved) });
    } catch (err) {
      console.error('[admin/seo/settings PUT]', err);
      res.status(500).json({ error: 'seo_settings_save_failed' });
    }
  });

  app.get('/api/admin/seo/overview', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const tracks = getMusicIndex() || [];
      const lyricsDoc = await loadLyricsDoc().catch(() => ({ entries: {} as Record<string, { text?: string; updatedAt?: number }> }));
      const entries = lyricsDoc.entries || {};

      let lyricsHtmlFiles = 0;
      const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');
      try {
        const files = await fs.readdir(publicLyricsDir);
        lyricsHtmlFiles = files.filter((f) => f.endsWith('.html')).length;
      } catch {
        lyricsHtmlFiles = 0;
      }

      const q = String(req.query.q || '').trim().toLowerCase();
      const filterMode = String(req.query.filter || 'all').trim();
      const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 40));
      const page = Math.max(1, Number(req.query.page) || 1);

      const tracksWithLyricsCount = tracks.filter((t) => {
        const key = String(t.path || '');
        const e = entries[key] || (t.id ? entries[String(t.id)] : undefined);
        return Boolean(e?.text && String(e.text).trim());
      }).length;

      const customSlugCount = tracks.filter((t) =>
        Boolean(t.lyricsSlug && isValidCustomSlug(String(t.lyricsSlug))),
      ).length;

      const customDescCount = tracks.filter((t) =>
        Boolean(typeof t.seoDescription === 'string' && t.seoDescription.trim()),
      ).length;

      const rows = tracks
        .map((t) => {
          const trackPath = String(t.path || '');
          const title = String(t.title || t.name || '').trim();
          const artists = Array.isArray(t.artists)
            ? t.artists.map((a) => String(a || '').trim()).filter(Boolean)
            : [];
          const artist = artists.length ? artists.join('، ') : String(t.artist || '').trim();
          const e = entries[trackPath] || (t.id ? entries[String(t.id)] : undefined);
          const hasLyrics = Boolean(e?.text && String(e.text).trim());
          const effectiveSlug = buildTrackSeoSlug(t);
          const lyricsSlug = buildLyricsSeoSlug(t);
          return {
            path: trackPath,
            title,
            artist,
            artists,
            album: String(t.album || '').trim(),
            hasCover: Boolean(t.hasCover),
            hasLyrics,
            customSlug: typeof t.lyricsSlug === 'string' ? t.lyricsSlug : '',
            effectiveSlug,
            lyricsSlug,
            seoDescription: typeof t.seoDescription === 'string' ? t.seoDescription : '',
            trackUrl: `${origin}/track/${encodeURIComponent(effectiveSlug)}`,
            lyricsUrl: hasLyrics ? `${origin}/lyrics/${encodeURIComponent(lyricsSlug)}` : null,
          };
        })
        .filter((row) => {
          if (filterMode === 'with_lyrics' && !row.hasLyrics) return false;
          if (filterMode === 'missing_lyrics' && row.hasLyrics) return false;
          if (filterMode === 'custom_seo' && !row.customSlug && !row.seoDescription) return false;
          if (!q) return true;
          return (
            row.title.toLowerCase().includes(q) ||
            row.artist.toLowerCase().includes(q) ||
            row.artists.some((a) => a.toLowerCase().includes(q)) ||
            row.effectiveSlug.toLowerCase().includes(q) ||
            row.path.toLowerCase().includes(q)
          );
        });

      const total = rows.length;
      const start = (page - 1) * limit;
      const items = rows.slice(start, start + limit);

      res.json({
        stats: {
          totalTracks: tracks.length,
          tracksWithLyrics: tracksWithLyricsCount,
          lyricsHtmlFiles,
          customSlugCount,
          customDescCount,
          origin,
        },
        items,
        total,
        page,
        limit,
        hasMore: start + limit < total,
      });
    } catch (err) {
      console.error('[admin/seo/overview GET]', err);
      res.status(500).json({ error: 'seo_overview_failed' });
    }
  });

  app.post('/api/admin/seo/regenerate-lyrics', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const tracks = getMusicIndex() || [];
      const result = await regenerateAllLyricsPages(store, tracks, {
        siteOrigin: origin,
        siteName: settings.siteName,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('[admin/seo/regenerate-lyrics POST]', err);
      res.status(500).json({ error: 'regenerate_lyrics_failed' });
    }
  });

  app.patch('/api/admin/seo/track', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const trackPath = String(req.body?.path || '').trim();
      if (!trackPath) {
        return res.status(400).json({ error: 'path_required' });
      }
      const tracks = getMusicIndex() || [];
      const targetIdx = tracks.findIndex((t) => String(t.path || '') === trackPath);
      if (targetIdx < 0) {
        return res.status(404).json({ error: 'track_not_found' });
      }

      const rawSlug = req.body?.customSlug;
      let cleanSlug = '';
      if (rawSlug !== undefined && String(rawSlug).trim() !== '') {
        cleanSlug = slugifySeoSegment(String(rawSlug).trim(), 79);
        if (!isValidCustomSlug(cleanSlug)) {
          return res.status(400).json({
            error: 'invalid_slug',
            message: 'اسلاگ باید حداقل ۳ کاراکتر انگلیسی/عدد یا خط تیره باشد.',
          });
        }
        const collision = tracks.find(
          (t, idx) =>
            idx !== targetIdx &&
            String(t.lyricsSlug || buildTrackSeoSlug(t)).toLowerCase() === cleanSlug,
        );
        if (collision) {
          return res.status(409).json({
            error: 'slug_collision',
            message: 'این آدرس سئو قبلاً برای نوای دیگری ثبت شده است.',
          });
        }
      }

      const seoDescription =
        req.body?.seoDescription !== undefined
          ? String(req.body.seoDescription || '').trim().slice(0, 320)
          : undefined;

      await setTrackOverride(store, trackPath, {
        lyricsSlug: rawSlug !== undefined ? cleanSlug : undefined,
        ...(seoDescription !== undefined ? { seoDescription } : {}),
      });
      await bumpCatalogVersion(store);

      const updatedTrack = {
        ...tracks[targetIdx],
        ...(rawSlug !== undefined ? { lyricsSlug: cleanSlug || undefined } : {}),
        ...(seoDescription !== undefined ? { seoDescription } : {}),
      };
      const nextTracks = [...tracks];
      nextTracks[targetIdx] = updatedTrack;
      setMusicIndex(nextTracks);
      rebuildMusicIndexPathMap();

      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      await generateLyricsPageWithStore(store, trackPath, {
        siteOrigin: origin,
        siteName: settings.siteName,
      }).catch(() => undefined);

      invalidateSitemapCache();

      const effectiveSlug = buildTrackSeoSlug(updatedTrack);
      res.json({
        ok: true,
        path: trackPath,
        customSlug: cleanSlug,
        effectiveSlug,
        seoDescription: updatedTrack.seoDescription || '',
        trackUrl: `${origin}/track/${encodeURIComponent(effectiveSlug)}`,
      });
    } catch (err) {
      console.error('[admin/seo/track PATCH]', err);
      res.status(500).json({ error: 'seo_track_update_failed' });
    }
  });
}
