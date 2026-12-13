import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import {
  buildLyricsSeoSlug,
  buildTrackSeoSlug,
  slugifySeoSegment,
} from '../src/shared/seoSlug.ts';
import { buildLyricsHtml } from '../lib/utils/lyricsHtmlTemplate.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const publicLyricsDir = path.join(rootDir, 'public', 'lyrics');
const usersDir = path.join(rootDir, 'users');

async function main() {
  console.log('Starting SEO lyrics static pages generation...');
  await fs.mkdir(publicLyricsDir, { recursive: true });

  let lyricsDoc = null;
  let seoSettings = null;
  let musicIndex = [];
  let mongoClient = null;

  const mongoUri = process.env.MONGO_URI?.trim();
  if (mongoUri) {
    console.log('Connecting to MongoDB...');
    mongoClient = new MongoClient(mongoUri, { maxPoolSize: 20 });
    await mongoClient.connect();
    const dbName = process.env.MONGO_DB_NAME || 'montibox';
    const db = mongoClient.db(dbName);

    const doc = await db.collection('app_documents').findOne({ _id: 'lyrics' });
    lyricsDoc = doc?.payload || { entries: {} };

    const seoDoc = await db.collection('app_documents').findOne({ _id: 'seo_settings' });
    seoSettings = seoDoc?.payload || null;

    const indexDoc = await db.collection('app_documents').findOne({ _id: 'music_index_cache' });
    const rawIndex = indexDoc?.payload || {};
    musicIndex = Array.isArray(rawIndex)
      ? rawIndex
      : Object.values(rawIndex.tracks || {}).map((v) => v.track);
  } else {
    console.log('Using flat-file JSON...');
    try {
      const raw = await fs.readFile(path.join(usersDir, 'lyrics.json'), 'utf-8');
      lyricsDoc = JSON.parse(raw);
    } catch {
      lyricsDoc = { entries: {} };
    }
    try {
      const raw = await fs.readFile(path.join(usersDir, 'seo_settings.json'), 'utf-8');
      seoSettings = JSON.parse(raw);
    } catch {
      seoSettings = null;
    }
    try {
      const raw = await fs.readFile(path.join(usersDir, 'music_index_cache.json'), 'utf-8');
      const rawIndex = JSON.parse(raw);
      musicIndex = Array.isArray(rawIndex)
        ? rawIndex
        : Object.values(rawIndex.tracks || {}).map((v) => v.track);
    } catch {
      musicIndex = [];
    }
  }

  const siteOrigin = String(
    seoSettings?.siteUrl || process.env.SITE_URL || 'https://web.khime.app',
  )
    .trim()
    .replace(/\/+$/, '');
  const siteName = String(seoSettings?.siteName || 'خیمه').trim() || 'خیمه';

  const tracksByPath = new Map();
  for (const t of musicIndex) {
    if (t && t.path) tracksByPath.set(t.path, t);
  }

  const entries = Object.entries(lyricsDoc.entries || {}).filter(
    ([, entry]) => entry?.text && String(entry.text).trim(),
  );
  console.log(`Found ${entries.length} tracks with lyrics.`);

  let processedCount = 0;
  const BATCH_SIZE = 100;

  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);

    await Promise.allSettled(
      batch.map(async ([trackPath, entry]) => {
        const track = tracksByPath.get(trackPath) || { path: trackPath };
        const trackName = String(
          track.title || track.name || trackPath.split('/').pop() || 'نوا',
        )
          .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
          .trim();
        const artistName = String(track.artist || 'مداح').trim();
        const coverUrl = track.hasCover
          ? `/api/cover?file=${encodeURIComponent(trackPath)}`
          : '';
        const trackSlug = buildTrackSeoSlug({
          path: trackPath,
          title: trackName,
          name: track.name,
          artist: artistName,
          lyricsSlug: track.lyricsSlug,
        });
        const slug = buildLyricsSeoSlug({
          path: trackPath,
          title: trackName,
          name: track.name,
          artist: artistName,
          lyricsSlug: track.lyricsSlug,
        });

        const htmlPath = path.join(publicLyricsDir, `${slug}.html`);
        const html = buildLyricsHtml({
          trackName,
          artistName,
          artistHandle: slugifySeoSegment(artistName) ? undefined : undefined,
          coverUrl,
          slug,
          trackSlug,
          text: String(entry.text),
          siteOrigin,
          siteName,
          albumName: track.album || undefined,
        });

        await fs.writeFile(htmlPath, html, 'utf-8');
      }),
    );

    processedCount += batch.length;
    console.log(`Generated ${processedCount}/${entries.length}`);
  }

  if (mongoClient) {
    await mongoClient.close();
  }
  console.log('Generation complete!');
}

main().catch(console.error);
