import fs from 'fs/promises';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildLyricsSeoSlug,
  buildTrackSeoSlug,
  isValidCustomSlug,
  slugifyLyricPhraseUnicode,
  slugifySeoSegment,
  type SeoTrackLike,
} from '../../src/shared/seoSlug';
import {
  invalidateSsrMetaCache,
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
import {
  ensureCompleteVersionLabel,
  extractPlainLyricsFromEntry,
  generateFocusLyricsWithFallback,
  isLegacyLatinLyricEntry,
  loadFocusLyricSeoDoc,
  mergePreservingLockedEntries,
  saveFocusLyricSeoDoc,
  type FocusLyricIndexStatus,
  type FocusLyricSeoDoc,
} from '../services/focusLyricSeo';
import {
  ensureTrackShareCode,
  getTrackShareCodeSync,
  saveUniversalShareMap,
  warmUniversalShareCache,
} from '../services/universalShare';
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
      invalidateSsrMetaCache();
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
          const hasLyrics = Boolean(extractPlainLyricsFromEntry(e).lyricsText.trim());
          const effectiveSlug = buildTrackSeoSlug(t);
          const lyricsSlug = buildLyricsSeoSlug(t);
          const shareCode = getTrackShareCodeSync(t) || '';
          const urlCode = shareCode || String(t.trackId || effectiveSlug);
          return {
            path: trackPath,
            shareCode: shareCode || null,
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
            trackUrl: `${origin}/s/${encodeURIComponent(urlCode)}`,
            lyricsUrl: hasLyrics ? `${origin}/s/${encodeURIComponent(urlCode)}` : null,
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

      invalidateSsrMetaCache();
      invalidateSitemapCache();

      const effectiveSlug = buildTrackSeoSlug(updatedTrack);
      const shareCode = await ensureTrackShareCode(store, { ...updatedTrack, slug: effectiveSlug });
      res.json({
        ok: true,
        path: trackPath,
        shareCode,
        customSlug: cleanSlug,
        effectiveSlug,
        seoDescription: updatedTrack.seoDescription || '',
        trackUrl: `${origin}/s/${encodeURIComponent(shareCode)}`,
      });
    } catch (err) {
      console.error('[admin/seo/track PATCH]', err);
      res.status(500).json({ error: 'seo_track_update_failed' });
    }
  });

  // ---------------------------------------------------------------------------
  // Focus Lyric SEO Endpoints (anti-duplicate-content + Gemini Flash Lite)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/seo/focus-lyrics', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const origin = resolveSiteOrigin(req, settings);
      const doc = await loadFocusLyricSeoDoc(store);
      const allGroups = Object.values(doc.groups || {});

      const q = String(req.query.q || '').trim().toLowerCase();
      const statusFilter = String(req.query.status || 'all').trim();
      const sourceFilter = String(req.query.source || 'all').trim();
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(80, Math.max(10, Number(req.query.limit) || 25));

      let totalEntries = 0;
      let indexSelfCount = 0;
      let canonicalParentCount = 0;
      let noindexCount = 0;
      let flashLiteCount = 0;
      let deterministicCount = 0;
      let lockedCount = 0;

      for (const g of allGroups) {
        for (const e of g.entries || []) {
          totalEntries += 1;
          if (e.status === 'index_self') indexSelfCount += 1;
          else if (e.status === 'canonical_parent') canonicalParentCount += 1;
          else noindexCount += 1;
          if (e.source === 'flash_lite') flashLiteCount += 1;
          else if (e.source === 'deterministic') deterministicCount += 1;
          if (e.manualLocked) lockedCount += 1;
        }
      }

      const filteredGroups = allGroups
        .map((g) => {
          const filteredEntries = (g.entries || []).filter((e) => {
            if (statusFilter !== 'all' && e.status !== statusFilter) return false;
            if (sourceFilter === 'locked' && !e.manualLocked) return false;
            if (sourceFilter !== 'all' && sourceFilter !== 'locked' && e.source !== sourceFilter) return false;
            if (!q) return true;
            return (
              g.trackTitle.toLowerCase().includes(q) ||
              g.artistName.toLowerCase().includes(q) ||
              g.trackSlug.toLowerCase().includes(q) ||
              e.phrase.toLowerCase().includes(q) ||
              e.lyricSlug.toLowerCase().includes(q) ||
              e.seoTitle.toLowerCase().includes(q)
            );
          });
          return { ...g, entries: filteredEntries };
        })
        .filter((g) => g.entries.length > 0)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      const total = filteredGroups.length;
      const start = (page - 1) * limit;
      await warmUniversalShareCache(store);
      const tracksByKey = new Map<string, any>();
      for (const t of getMusicIndex() || []) {
        if (t?.trackId) tracksByKey.set(String(t.trackId), t);
        if (t?.path) tracksByKey.set(String(t.path), t);
      }

      const items = filteredGroups.slice(start, start + limit).map((g) => {
        const matchedTrack = tracksByKey.get(g.trackKey) || (g.trackId ? tracksByKey.get(g.trackId) : undefined);
        const code =
          g.shareCode ||
          (matchedTrack ? getTrackShareCodeSync(matchedTrack) : null) ||
          g.trackId ||
          g.trackSlug;
        return {
          ...g,
          shareCode: code,
          trackUrl: `${origin}/s/${encodeURIComponent(code)}`,
          entries: g.entries.map((e) => ({
            ...e,
            url: `${origin}/s/${encodeURIComponent(code)}/${encodeURIComponent(e.lyricSlug)}`,
          })),
        };
      });

      res.json({
        stats: {
          totalGroups: allGroups.length,
          totalEntries,
          indexSelfCount,
          canonicalParentCount,
          noindexCount,
          flashLiteCount,
          deterministicCount,
          lockedCount,
          origin,
        },
        items,
        total,
        page,
        limit,
        hasMore: start + limit < total,
      });
    } catch (err) {
      console.error('[admin/seo/focus-lyrics GET]', err);
      res.status(500).json({ error: 'focus_lyrics_load_failed' });
    }
  });

  app.post('/api/admin/seo/focus-lyrics/generate', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const settings = await loadSeoSettings(store);
      const tracks = getMusicIndex() || [];
      const lyricsDoc = await loadLyricsDoc().catch(() => ({
        entries: {} as Record<string, { text?: string; syncedLines?: Array<{ time?: number; text?: string }>; updatedAt?: number }>,
      }));
      const entries = (lyricsDoc.entries || {}) as Record<
        string,
        { text?: string; syncedLines?: Array<{ time?: number; text?: string }>; updatedAt?: number }
      >;

      const rawTrackPath = String(req.body?.trackPath || '').trim();
      const rawMode = String(req.body?.mode || 'auto').trim();
      const mode: 'auto' | 'ai' | 'deterministic' =
        rawMode === 'ai' || rawMode === 'deterministic' ? rawMode : 'auto';
      const batchLimit = Math.min(25, Math.max(1, Number(req.body?.limit) || 10));

      const currentDoc = await loadFocusLyricSeoDoc(store);
      const nextGroups: FocusLyricSeoDoc['groups'] = { ...(currentDoc.groups || {}) };
      const shareMap = await warmUniversalShareCache(store);
      let shareMapDirty = false;
      const forceRegenerate = Boolean(req.body?.force || rawTrackPath);

      const tracksWithLyrics = tracks.filter((t) => {
        const p = String(t.path || '');
        const e = entries[p] || (t.id ? entries[String(t.id)] : undefined);
        return extractPlainLyricsFromEntry(e).lyricsText.trim().length >= 30;
      });

      const candidates = rawTrackPath
        ? tracks.filter(
            (t) =>
              String(t.path || '') === rawTrackPath ||
              String(t.trackId || '') === rawTrackPath ||
              getTrackShareCodeSync(t) === rawTrackPath,
          )
        : tracksWithLyrics
            .filter((t) => {
              if (forceRegenerate) return true;
              const key = String(t.trackId || t.path || '').trim();
              const existing = nextGroups[key] || nextGroups[String(t.path || '')];
              if (!existing || !existing.entries?.length) return true;
              // If previous generation used deterministic fallback and user clicked AI mode, let AI upgrade it!
              if (mode !== 'deterministic' && existing.entries.every((en) => en.source === 'deterministic')) {
                return true;
              }
              return false;
            })
            .slice(0, batchLimit);

      const skippedExistingCount = rawTrackPath
        ? 0
        : Math.max(0, tracksWithLyrics.length - candidates.length);

      if (candidates.length === 0) {
        return res.status(rawTrackPath ? 404 : 200).json({
          ok: !rawTrackPath,
          generatedGroups: 0,
          aiGeneratedCount: 0,
          fallbackUsedCount: 0,
          skippedExistingCount,
          totalWithLyrics: tracksWithLyrics.length,
          mode,
          notes: [
            rawTrackPath
              ? 'نوای دارای متن معتبر برای تولید عبارات کانونی سئو یافت نشد.'
              : tracksWithLyrics.length === 0
                ? 'هیچ نوای دارای متن (لیریکس) در کاتالوگ پیدا نشد.'
                : 'همه نواهای دارای متن قبلاً پردازش شده‌اند؛ برای بازتولید از دکمه بازتولید هر نوا استفاده کنید.',
          ],
          message:
            rawTrackPath
              ? 'نوای دارای متن معتبر برای تولید عبارات کانونی سئو یافت نشد.'
              : 'مورد جدیدی برای پردازش باقی نمانده است.',
        });
      }

      let generatedGroups = 0;
      let aiGeneratedCount = 0;
      let fallbackUsedCount = 0;
      const notes: string[] = [];

      for (const track of candidates) {
        const p = String(track.path || '');
        const e = entries[p] || (track.id ? entries[String(track.id)] : undefined);
        const extracted = extractPlainLyricsFromEntry(e);
        const lyricsText = extracted.lyricsText.trim();
        if (!lyricsText) continue;

        const existingCode = getTrackShareCodeSync(track);
        const shareCode = await ensureTrackShareCode(store, track, shareMap);
        if (!existingCode && shareCode) shareMapDirty = true;

        const out = await generateFocusLyricsWithFallback({
          store,
          track: { ...track, shareCode },
          lyricsText,
          syncedLines: extracted.syncedLines,
          siteName: settings.siteName,
          mode,
        });

        const key = out.group.trackKey || p;
        nextGroups[key] = mergePreservingLockedEntries(nextGroups[key], {
          ...out.group,
          shareCode,
        });
        generatedGroups += 1;
        if (out.usedFallback) fallbackUsedCount += 1;
        else if (mode !== 'deterministic') aiGeneratedCount += 1;
        if (out.errorNote && notes.length < 3 && !notes.includes(out.errorNote)) {
          notes.push(out.errorNote);
        }
      }

      if (shareMapDirty) {
        await saveUniversalShareMap(store, shareMap);
      }

      await saveFocusLyricSeoDoc(store, {
        version: 1,
        updatedAt: Date.now(),
        groups: nextGroups,
      });
      invalidateSsrMetaCache();
      invalidateSitemapCache();

      res.json({
        ok: true,
        generatedGroups,
        aiGeneratedCount,
        fallbackUsedCount,
        skippedExistingCount,
        totalWithLyrics: tracksWithLyrics.length,
        mode,
        notes,
      });
    } catch (err) {
      console.error('[admin/seo/focus-lyrics/generate POST]', err);
      const msg = err instanceof Error ? err.message : 'focus_lyrics_generate_failed';
      res.status(500).json({ error: 'focus_lyrics_generate_failed', message: msg });
    }
  });

  app.patch('/api/admin/seo/focus-lyrics', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const trackKey = String(req.body?.trackKey || '').trim();
      const entryId = String(req.body?.entryId || '').trim();
      if (!trackKey || !entryId) {
        return res.status(400).json({ error: 'track_key_and_entry_id_required' });
      }

      const currentDoc = await loadFocusLyricSeoDoc(store);
      const group = currentDoc.groups[trackKey];
      if (!group) {
        return res.status(404).json({ error: 'focus_group_not_found' });
      }
      const idx = group.entries.findIndex((e) => e.id === entryId);
      if (idx < 0) {
        return res.status(404).json({ error: 'focus_entry_not_found' });
      }

      const prev = group.entries[idx];
      let nextSlug = prev.lyricSlug;
      if (req.body?.lyricSlug !== undefined) {
        const candidateSlug = slugifyLyricPhraseUnicode(String(req.body.lyricSlug || '').trim(), 84);
        if (!candidateSlug || candidateSlug.length < 3) {
          return res.status(400).json({
            error: 'invalid_lyric_slug',
            message: 'اسلاگ عبارت باید حداقل ۳ کاراکتر معتبر (فارسی، عربی، ترکی یا انگلیسی) باشد.',
          });
        }
        const dup = group.entries.some((e, i) => i !== idx && e.lyricSlug.toLowerCase() === candidateSlug.toLowerCase());
        if (dup) {
          return res.status(409).json({
            error: 'duplicate_lyric_slug',
            message: 'این اسلاگ قبلاً برای عبارت دیگری از همین نوا استفاده شده است.',
          });
        }
        nextSlug = candidateSlug;
      }

      const allowedStatuses: FocusLyricIndexStatus[] = ['index_self', 'canonical_parent', 'noindex'];
      const nextStatus: FocusLyricIndexStatus =
        typeof req.body?.status === 'string' && allowedStatuses.includes(req.body.status as FocusLyricIndexStatus)
          ? (req.body.status as FocusLyricIndexStatus)
          : prev.status;

      const nextTitle =
        req.body?.seoTitle !== undefined
          ? ensureCompleteVersionLabel(String(req.body.seoTitle || '').trim().slice(0, 140))
          : ensureCompleteVersionLabel(prev.seoTitle);

      const nextDescription =
        req.body?.seoDescription !== undefined
          ? String(req.body.seoDescription || '').trim().slice(0, 260)
          : prev.seoDescription;

      const nextLocked =
        req.body?.manualLocked !== undefined ? Boolean(req.body.manualLocked) : prev.manualLocked;

      const updatedEntry = {
        ...prev,
        lyricSlug: nextSlug,
        seoTitle: nextTitle,
        seoDescription: nextDescription,
        status: nextStatus,
        manualLocked: nextLocked,
        source: 'manual' as const,
        updatedAt: Date.now(),
      };

      const nextEntries = [...group.entries];
      nextEntries[idx] = updatedEntry;
      const nextDoc: FocusLyricSeoDoc = {
        version: 1,
        updatedAt: Date.now(),
        groups: {
          ...currentDoc.groups,
          [trackKey]: {
            ...group,
            entries: nextEntries,
            updatedAt: Date.now(),
          },
        },
      };

      await saveFocusLyricSeoDoc(store, nextDoc);
      invalidateSsrMetaCache();
      invalidateSitemapCache();

      res.json({ ok: true, entry: updatedEntry });
    } catch (err) {
      console.error('[admin/seo/focus-lyrics PATCH]', err);
      res.status(500).json({ error: 'focus_lyrics_update_failed' });
    }
  });

  app.delete('/api/admin/seo/focus-lyrics', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const scope = String(req.body?.scope || req.query?.scope || 'entry').trim().toLowerCase();
      const trackKey = String(req.body?.trackKey || req.query?.trackKey || '').trim();
      const entryId = String(req.body?.entryId || req.query?.entryId || '').trim();
      const keepLocked =
        req.body?.keepLocked !== undefined
          ? Boolean(req.body.keepLocked)
          : String(req.query?.keepLocked || '').toLowerCase() === 'true';

      const currentDoc = await loadFocusLyricSeoDoc(store);
      const nextGroups: FocusLyricSeoDoc['groups'] = { ...(currentDoc.groups || {}) };

      let deletedGroups = 0;
      let deletedEntries = 0;

      if (scope === 'entry') {
        if (!trackKey || !entryId) {
          return res.status(400).json({
            error: 'track_key_and_entry_id_required',
            message: 'شناسه نوا و عبارت برای حذف الزامی است.',
          });
        }
        const group = nextGroups[trackKey];
        if (!group) {
          return res.status(404).json({ error: 'focus_group_not_found', message: 'گروه مورد نظر یافت نشد.' });
        }
        const before = group.entries.length;
        const remaining = group.entries.filter((e) => e.id !== entryId);
        if (remaining.length === before) {
          return res.status(404).json({ error: 'focus_entry_not_found', message: 'عبارت مورد نظر یافت نشد.' });
        }
        deletedEntries = before - remaining.length;
        if (remaining.length === 0) {
          delete nextGroups[trackKey];
          deletedGroups = 1;
        } else {
          nextGroups[trackKey] = { ...group, entries: remaining, updatedAt: Date.now() };
        }
      } else if (scope === 'group') {
        if (!trackKey) {
          return res.status(400).json({ error: 'track_key_required', message: 'شناسه نوا برای حذف الزامی است.' });
        }
        const group = nextGroups[trackKey];
        if (!group) {
          return res.status(404).json({ error: 'focus_group_not_found', message: 'گروه مورد نظر یافت نشد.' });
        }
        if (keepLocked) {
          const remaining = group.entries.filter((e) => e.manualLocked);
          deletedEntries = group.entries.length - remaining.length;
          if (remaining.length === 0) {
            delete nextGroups[trackKey];
            deletedGroups = 1;
          } else {
            nextGroups[trackKey] = { ...group, entries: remaining, updatedAt: Date.now() };
          }
        } else {
          deletedEntries = group.entries.length;
          deletedGroups = 1;
          delete nextGroups[trackKey];
        }
      } else if (scope === 'legacy') {
        for (const [k, group] of Object.entries(nextGroups)) {
          const remaining = group.entries.filter((e) => {
            if (keepLocked && e.manualLocked) return true;
            return !isLegacyLatinLyricEntry(e);
          });
          const removed = group.entries.length - remaining.length;
          if (removed > 0) {
            deletedEntries += removed;
            if (remaining.length === 0) {
              delete nextGroups[k];
              deletedGroups += 1;
            } else {
              nextGroups[k] = { ...group, entries: remaining, updatedAt: Date.now() };
            }
          }
        }
      } else if (scope === 'all') {
        for (const [k, group] of Object.entries(nextGroups)) {
          if (keepLocked) {
            const remaining = group.entries.filter((e) => e.manualLocked);
            const removed = group.entries.length - remaining.length;
            deletedEntries += removed;
            if (remaining.length === 0) {
              delete nextGroups[k];
              deletedGroups += 1;
            } else if (removed > 0) {
              nextGroups[k] = { ...group, entries: remaining, updatedAt: Date.now() };
            }
          } else {
            deletedEntries += group.entries.length;
            deletedGroups += 1;
            delete nextGroups[k];
          }
        }
      } else {
        return res.status(400).json({ error: 'invalid_delete_scope', message: 'نوع عملیات حذف نامعتبر است.' });
      }

      await saveFocusLyricSeoDoc(store, {
        version: 1,
        updatedAt: Date.now(),
        groups: nextGroups,
      });
      invalidateSsrMetaCache();
      invalidateSitemapCache();

      const remainingGroups = Object.keys(nextGroups).length;
      const remainingEntries = Object.values(nextGroups).reduce(
        (sum, g) => sum + (Array.isArray(g.entries) ? g.entries.length : 0),
        0,
      );

      res.json({
        ok: true,
        scope,
        deletedGroups,
        deletedEntries,
        remainingGroups,
        remainingEntries,
      });
    } catch (err) {
      console.error('[admin/seo/focus-lyrics DELETE]', err);
      res.status(500).json({ error: 'focus_lyrics_delete_failed', message: 'خطا در حذف عبارات کانونی سئو.' });
    }
  });
}
