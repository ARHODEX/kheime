import fs from 'fs/promises';
import path from 'path';
import { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { buildLyricsHtml } from '../utils/lyricsHtmlTemplate';
import { buildLyricsSeoSlug, buildTrackSeoSlug, safeSeoHandle } from '../../src/shared/seoSlug';
import { resolveArtistUsername } from './artistIndex';
import { loadSeoSettings, resolveSiteOrigin } from './seoService';
import { invalidateSitemapCache } from '../routes/registerSitemapRoutes';

const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');

export interface GenerateLyricsPageOpts {
  siteOrigin?: string;
  siteName?: string;
  artistHandle?: string;
}

export async function renderLyricsHtmlForTrack(
  store: MontiboxDataStore,
  track: Record<string, unknown>,
  lyricsText: string,
  opts?: GenerateLyricsPageOpts,
): Promise<{ slug: string; trackSlug: string; html: string; filePath: string }> {
  const settings = await loadSeoSettings(store).catch(() => null);
  const siteOrigin = opts?.siteOrigin || resolveSiteOrigin(null, settings);
  const siteName = opts?.siteName || settings?.siteName || 'خیمه';

  const trackPath = String(track.path || '');
  const trackName = String(track.title || track.name || trackPath.split('/').pop() || 'نوا')
    .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
    .trim();
  const artistName = String(track.artist || 'مداح').trim();
  const coverUrl = track.hasCover ? `/api/cover?file=${encodeURIComponent(trackPath)}` : '';
  const trackSlug = buildTrackSeoSlug({
    path: trackPath,
    title: trackName,
    name: String(track.name || ''),
    artist: artistName,
    lyricsSlug: typeof track.lyricsSlug === 'string' ? track.lyricsSlug : undefined,
  });
  const slug = buildLyricsSeoSlug({
    path: trackPath,
    title: trackName,
    name: String(track.name || ''),
    artist: artistName,
    lyricsSlug: typeof track.lyricsSlug === 'string' ? track.lyricsSlug : undefined,
  });

  let artistHandle = opts?.artistHandle || '';
  if (!artistHandle && artistName) {
    const uname = await resolveArtistUsername(store, artistName).catch(() => null);
    if (uname) artistHandle = safeSeoHandle(uname);
  }

  const html = buildLyricsHtml({
    trackName,
    artistName,
    artistHandle: artistHandle || undefined,
    coverUrl,
    slug,
    trackSlug,
    text: lyricsText,
    siteOrigin,
    siteName,
    albumName: typeof track.album === 'string' && track.album.trim() ? track.album.trim() : undefined,
  });

  const filePath = path.join(publicLyricsDir, `${slug}.html`);
  return { slug, trackSlug, html, filePath };
}

/** Generates a static SEO HTML page using an active store without creating/shutting down a second store. */
export async function generateLyricsPageWithStore(
  store: MontiboxDataStore,
  trackIdOrPath: string,
  opts?: GenerateLyricsPageOpts,
): Promise<{ slug: string; generated: boolean }> {
  type CacheFile = { version: number; tracks: Record<string, { track: Record<string, unknown> }> };
  const cacheFile = await store.loadMusicIndexCache<CacheFile | null>(null);
  const trackList = cacheFile?.tracks
    ? Object.values(cacheFile.tracks)
        .map((e) => e?.track)
        .filter(Boolean)
    : [];
  const track = trackList.find(
    (t) => t && (t.path === trackIdOrPath || t.id === trackIdOrPath),
  );
  if (!track) return { slug: '', generated: false };

  const trackPath = String(track.path || trackIdOrPath || '');
  const doc = await store.loadAppDocument<{ entries: Record<string, { text?: string }> }>('lyrics');
  const lyricsEntry = doc?.entries?.[trackPath] || doc?.entries?.[trackIdOrPath];
  const text = String(lyricsEntry?.text || '').trim();
  if (!text) return { slug: '', generated: false };

  const { slug, html, filePath } = await renderLyricsHtmlForTrack(store, track, text, opts);
  await fs.mkdir(publicLyricsDir, { recursive: true });
  await fs.writeFile(filePath, html, 'utf-8');
  invalidateSitemapCache();
  return { slug, generated: true };
}

/** Regenerates SEO static HTML files for all tracks that currently have lyrics. */
export async function regenerateAllLyricsPages(
  store: MontiboxDataStore,
  tracks: Array<Record<string, unknown>>,
  opts?: { siteOrigin?: string; siteName?: string },
): Promise<{ generated: number; skipped: number }> {
  const settings = await loadSeoSettings(store).catch(() => null);
  const siteOrigin = opts?.siteOrigin || resolveSiteOrigin(null, settings);
  const siteName = opts?.siteName || settings?.siteName || 'خیمه';

  const doc = await store.loadAppDocument<{ entries: Record<string, { text?: string }> }>('lyrics');
  const entries = doc?.entries || {};
  const byPath = new Map<string, Record<string, unknown>>();
  for (const t of tracks) {
    if (t && typeof t.path === 'string' && t.path) {
      byPath.set(t.path, t);
    }
  }

  await fs.mkdir(publicLyricsDir, { recursive: true });
  let generated = 0;
  let skipped = 0;

  for (const [trackPath, entry] of Object.entries(entries)) {
    const text = String(entry?.text || '').trim();
    if (!text) {
      skipped += 1;
      continue;
    }
    const track = byPath.get(trackPath) || { path: trackPath, name: trackPath.split('/').pop() };
    const { html, filePath } = await renderLyricsHtmlForTrack(store, track, text, {
      siteOrigin,
      siteName,
    });
    await fs.writeFile(filePath, html, 'utf-8');
    generated += 1;
  }

  invalidateSitemapCache();
  return { generated, skipped };
}

/** Standalone helper preserving existing signature for background calls. */
export async function generateLyricsPage(trackId: string): Promise<void> {
  let store: MontiboxDataStore | null = null;
  try {
    store = new MontiboxDataStore(process.cwd());
    await store.init();
    await generateLyricsPageWithStore(store, trackId);
  } catch (error) {
    console.error('generateLyricsPage error:', error);
  } finally {
    if (store) {
      await store.shutdown().catch(() => undefined);
    }
  }
}
