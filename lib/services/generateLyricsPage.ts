import fs from 'fs/promises';
import path from 'path';
import { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { buildLyricsHtml } from '../utils/lyricsHtmlTemplate';
import { buildLyricsSeoSlug, buildTrackSeoSlug, safeSeoHandle } from '../../src/shared/seoSlug';
import {
  artistCandidateKeys,
  loadArtistIndex,
  resolveArtistUsername,
  splitArtistCredits,
  type ArtistIndexDoc,
} from './artistIndex';
import { loadSeoSettings, resolveSiteOrigin } from './seoService';
import { invalidateSitemapCache } from '../routes/registerSitemapRoutes';
import { ensureTrackShareCode, getTrackShareCodeSync } from './universalShare';

const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');

export interface GenerateLyricsPageOpts {
  siteOrigin?: string;
  siteName?: string;
  artistHandle?: string;
  artistIndexDoc?: ArtistIndexDoc;
}

function resolveArtistsFromTrack(
  track: Record<string, unknown>,
): string[] {
  const fromArray = Array.isArray(track.artists)
    ? track.artists.flatMap((a) => splitArtistCredits(String(a || '')))
    : [];
  const fromSingle = splitArtistCredits(String(track.artist || ''));
  const combined = [...fromArray, ...fromSingle];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of combined) {
    const clean = name.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function lookupArtistHandleInDoc(doc: ArtistIndexDoc | undefined, name: string): string {
  if (!doc?.byName || !name) return '';
  const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
  const uname =
    (exactKey ? doc.byName[exactKey] : '') ||
    (baseKey ? doc.byName[baseKey] : '') ||
    (stemKey ? doc.byName[stemKey] : '');
  return uname ? safeSeoHandle(uname) : '';
}

export async function renderLyricsHtmlForTrack(
  store: MontiboxDataStore,
  track: Record<string, unknown>,
  lyricsText: string,
  opts?: GenerateLyricsPageOpts,
): Promise<{ slug: string; trackSlug: string; html: string; filePath: string }> {
  const settings = opts?.siteOrigin && opts?.siteName
    ? null
    : await loadSeoSettings(store).catch(() => null);
  const siteOrigin = opts?.siteOrigin || resolveSiteOrigin(null, settings);
  const siteName = opts?.siteName || settings?.siteName || 'خیمه';

  const trackPath = String(track.path || '');
  const trackName = String(track.title || track.name || trackPath.split('/').pop() || 'نوا')
    .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
    .trim();
  const artistsList = resolveArtistsFromTrack(track);
  const artistName = artistsList.length ? artistsList.join('، ') : String(track.artist || 'مداح').trim();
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
  const artistCredits: Array<{ name: string; handle?: string }> = [];

  if (opts?.artistIndexDoc) {
    for (const aName of artistsList.length ? artistsList : [artistName]) {
      const h = lookupArtistHandleInDoc(opts.artistIndexDoc, aName);
      if (!artistHandle && h) artistHandle = h;
      artistCredits.push({ name: aName, ...(h ? { handle: h } : {}) });
    }
  } else {
    for (const aName of artistsList.length ? artistsList : [artistName]) {
      let h = '';
      if (!artistHandle && aName === (artistsList[0] || artistName) && opts?.artistHandle) {
        h = opts.artistHandle;
      } else if (aName) {
        const uname = await resolveArtistUsername(store, aName).catch(() => null);
        if (uname) h = safeSeoHandle(uname);
      }
      if (!artistHandle && h) artistHandle = h;
      artistCredits.push({ name: aName, ...(h ? { handle: h } : {}) });
    }
  }

  const shareCode =
    getTrackShareCodeSync({
      path: trackPath,
      trackId: typeof track.trackId === 'string' ? track.trackId : undefined,
    }) ||
    (await ensureTrackShareCode(store, {
      path: trackPath,
      trackId: typeof track.trackId === 'string' ? track.trackId : undefined,
      slug: trackSlug,
      title: trackName,
      artist: artistName,
      hasCover: Boolean(track.hasCover),
    }).catch(() => ''));
  const trackRef = shareCode || (typeof track.trackId === 'string' && track.trackId.trim() ? track.trackId.trim() : trackSlug);
  const html = buildLyricsHtml({
    trackName,
    artistName,
    artistHandle: artistHandle || undefined,
    artistCredits: artistCredits.length ? artistCredits : undefined,
    coverUrl,
    slug,
    trackSlug,
    shareCode: shareCode || undefined,
    text: lyricsText,
    siteOrigin,
    siteName,
    albumName: typeof track.album === 'string' && track.album.trim() ? track.album.trim() : undefined,
    ogImageUrl: `${siteOrigin}/api/share/og/${encodeURIComponent(trackRef)}.png?v=4`,
    storyCardUrl: `${siteOrigin}/api/share/story/${encodeURIComponent(trackRef)}.png?v=4`,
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
  const [settings, artistIndexDoc, doc] = await Promise.all([
    loadSeoSettings(store).catch(() => null),
    loadArtistIndex(store).catch(() => undefined),
    store.loadAppDocument<{ entries: Record<string, { text?: string }> }>('lyrics'),
  ]);
  const siteOrigin = opts?.siteOrigin || resolveSiteOrigin(null, settings);
  const siteName = opts?.siteName || settings?.siteName || 'خیمه';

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

  const workItems: Array<{ trackPath: string; text: string }> = [];
  for (const [trackPath, entry] of Object.entries(entries)) {
    const text = String(entry?.text || '').trim();
    if (!text) {
      skipped += 1;
      continue;
    }
    workItems.push({ trackPath, text });
  }

  const BATCH_SIZE = 25;
  for (let i = 0; i < workItems.length; i += BATCH_SIZE) {
    const batch = workItems.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ trackPath, text }) => {
        const track = byPath.get(trackPath) || { path: trackPath, name: trackPath.split('/').pop() };
        const { html, filePath } = await renderLyricsHtmlForTrack(store, track, text, {
          siteOrigin,
          siteName,
          artistIndexDoc,
        });
        await fs.writeFile(filePath, html, 'utf-8');
      }),
    );
    generated += batch.length;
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
