import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { generateSlug } from '../lib/generateSlug.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const usersDir = path.join(rootDir, 'users');

async function main() {
  console.log('Starting lyrics slugs migration...');

  let musicIndex = [];
  let mongoClient = null;
  let db = null;
  let overridesDoc = { version: 1, updatedAt: 0, byPath: {} };
  let useMongo = false;

  const mongoUri = process.env.MONGO_URI?.trim();
  if (mongoUri) {
    useMongo = true;
    console.log('Connecting to MongoDB...');
    mongoClient = new MongoClient(mongoUri, { maxPoolSize: 20 });
    await mongoClient.connect();
    const dbName = process.env.MONGO_DB_NAME || 'montibox';
    db = mongoClient.db(dbName);
    
    // Load index
    const indexDoc = await db.collection('app_documents').findOne({ _id: 'music_index_cache' });
    const rawIndex = indexDoc?.payload || {};
    if (Array.isArray(rawIndex)) {
      musicIndex = rawIndex;
    } else {
      musicIndex = Object.values(rawIndex.tracks || {}).map(v => v.track);
    }

    // Load overrides
    const overridesRaw = await db.collection('app_documents').findOne({ _id: 'music_metadata_overrides' });
    if (overridesRaw?.payload) overridesDoc = overridesRaw.payload;

  } else {
    console.log('Using flat-file JSON...');
    try {
      const raw = await fs.readFile(path.join(usersDir, 'music_index_cache.json'), 'utf-8');
      const rawIndex = JSON.parse(raw);
      if (Array.isArray(rawIndex)) {
        musicIndex = rawIndex;
      } else {
        musicIndex = Object.values(rawIndex.tracks || {}).map(v => v.track);
      }
    } catch {
      musicIndex = [];
    }

    try {
      const raw = await fs.readFile(path.join(usersDir, 'music_metadata_overrides.json'), 'utf-8');
      overridesDoc = JSON.parse(raw);
    } catch {
      // ignore
    }
  }

  // Find tracks missing lyricsSlug
  const missingSlugs = musicIndex.filter(t => t && t.path && !t.lyricsSlug);
  console.log(`Found ${musicIndex.length} total tracks. ${missingSlugs.length} tracks are missing a lyricsSlug.`);

  if (missingSlugs.length === 0) {
    console.log('No tracks missing slugs. Exiting.');
    if (mongoClient) await mongoClient.close();
    return;
  }

  let updatedCount = 0;
  const BATCH_SIZE = 50;

  for (let i = 0; i < missingSlugs.length; i += BATCH_SIZE) {
    const batch = missingSlugs.slice(i, i + BATCH_SIZE);
    
    for (const track of batch) {
      const trackName = track.title || track.name || track.path.split('/').pop() || 'نامشخص';
      const artistName = track.artist || 'هنرمند نامشخص';
      // If the track has an 'id' field, use it, else generate one from the path
      const trackId = track.id || Buffer.from(track.path).toString('base64url').slice(0, 10);
      
      const slug = generateSlug(trackName, artistName, trackId);
      
      // Update in-memory index
      track.lyricsSlug = slug;

      // Update overrides doc
      const key = track.path.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!overridesDoc.byPath) overridesDoc.byPath = {};
      const prev = overridesDoc.byPath[key] || {};
      overridesDoc.byPath[key] = { ...prev, lyricsSlug: slug };
      
      updatedCount++;
    }

    console.log(`Generated slugs for ${updatedCount}/${missingSlugs.length} tracks...`);
  }

  console.log('Saving updates to database...');
  overridesDoc.updatedAt = Date.now();

  if (useMongo) {
    await db.collection('app_documents').updateOne(
      { _id: 'music_metadata_overrides' },
      { $set: { payload: overridesDoc, updatedAt: Date.now() } },
      { upsert: true }
    );
    // Note: To properly update music_index_cache in mongo we need to wrap it back if it's an object
    // But rebuilding music index will automatically merge the overrides.
    // For safety, let's just update the cache array too
    // Wait, the cache is a Map { version, tracks: Record<string, { track }> } usually.
    const indexDoc = await db.collection('app_documents').findOne({ _id: 'music_index_cache' });
    const rawIndex = indexDoc?.payload || {};
    if (!Array.isArray(rawIndex) && rawIndex.tracks) {
      // Update the tracks in the object
      for (const key of Object.keys(rawIndex.tracks)) {
        const t = rawIndex.tracks[key].track;
        if (t && t.path) {
          const override = overridesDoc.byPath[t.path.replace(/\\/g, '/').replace(/^\/+/, '')];
          if (override?.lyricsSlug) t.lyricsSlug = override.lyricsSlug;
        }
      }
      await db.collection('app_documents').updateOne(
        { _id: 'music_index_cache' },
        { $set: { payload: rawIndex, updatedAt: Date.now() } }
      );
    } else if (Array.isArray(rawIndex)) {
      await db.collection('app_documents').updateOne(
        { _id: 'music_index_cache' },
        { $set: { payload: musicIndex, updatedAt: Date.now() } }
      );
    }

  } else {
    await fs.writeFile(
      path.join(usersDir, 'music_metadata_overrides.json'), 
      JSON.stringify(overridesDoc, null, 2)
    );
    
    // Also update music_index_cache.json
    try {
      const raw = await fs.readFile(path.join(usersDir, 'music_index_cache.json'), 'utf-8');
      const rawIndex = JSON.parse(raw);
      if (!Array.isArray(rawIndex) && rawIndex.tracks) {
        for (const key of Object.keys(rawIndex.tracks)) {
          const t = rawIndex.tracks[key].track;
          if (t && t.path) {
            const override = overridesDoc.byPath[t.path.replace(/\\/g, '/').replace(/^\/+/, '')];
            if (override?.lyricsSlug) t.lyricsSlug = override.lyricsSlug;
          }
        }
        await fs.writeFile(path.join(usersDir, 'music_index_cache.json'), JSON.stringify(rawIndex, null, 2));
      } else {
        await fs.writeFile(path.join(usersDir, 'music_index_cache.json'), JSON.stringify(musicIndex, null, 2));
      }
    } catch (e) {
      console.error('Failed to update music_index_cache.json', e);
    }
  }

  if (mongoClient) {
    await mongoClient.close();
  }
  console.log(`Migration complete! Successfully generated ${updatedCount} lyricsSlugs.`);
}

main().catch(console.error);
