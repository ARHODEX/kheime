import fs from 'fs/promises';
import path from 'path';
import { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { buildLyricsHtml } from '../utils/lyricsHtmlTemplate';

const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');

function generateCleanSlug(trackPath: string, trackId: string): string {
  let folderName = trackPath.split('/')[0] || '';
  let idPart = trackId ? trackId.slice(-8) : Buffer.from(trackPath).toString('base64url').slice(-8);
  let combined = folderName ? `${folderName}-${idPart}` : `track-${idPart}`;
  
  let slug = combined.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  slug = slug.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, 80).replace(/-+$/g, '');
}

/** Generates a static SEO HTML page for a track's lyrics and writes it to public/lyrics/{slug}.html. */
export async function generateLyricsPage(trackId: string): Promise<void> {
  try {
    const store = new MontiboxDataStore(process.cwd());
    await store.init();

    // Load music index cache to find the track
    type CacheFile = { version: number; tracks: Record<string, { track: Record<string, unknown> }> };
    const cacheFile = await store.loadMusicIndexCache<CacheFile | null>(null);
    const trackList = cacheFile?.tracks ? Object.values(cacheFile.tracks).map((e) => e?.track).filter(Boolean) : [];
    const track = trackList.find((t) => t && (t.path === trackId || t.id === trackId));
    
    if (!track) {
      await store.shutdown();
      return;
    }

    const trackPath = String(track.path || trackId || '');

    // Load lyrics document
    const doc = await store.loadAppDocument<{ entries: Record<string, any> }>('lyrics');
    const lyricsEntry = doc?.entries?.[trackPath] || doc?.entries?.[trackId];

    if (!lyricsEntry || !lyricsEntry.text || !String(lyricsEntry.text).trim()) {
      await store.shutdown();
      return;
    }

    const trackName = String(track.title || track.name || trackPath.split('/').pop() || 'نامشخص');
    const artistName = String(track.artist || 'هنرمند نامشخص');
    const coverUrl = Boolean(track.hasCover) ? `/api/cover?file=${encodeURIComponent(trackPath)}` : '';
    
    const tId = String(track.id || Buffer.from(trackPath).toString('base64url'));
    const slug = generateCleanSlug(trackPath, tId);

    const html = buildLyricsHtml({
      trackName,
      artistName,
      coverUrl,
      slug,
      text: String(lyricsEntry.text),
    });

    await fs.mkdir(publicLyricsDir, { recursive: true });
    const htmlPath = path.join(publicLyricsDir, `${slug}.html`);
    await fs.writeFile(htmlPath, html, 'utf-8');

    await store.shutdown();
  } catch (error) {
    console.error('generateLyricsPage error:', error);
  }
}
