import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const publicLyricsDir = path.join(rootDir, 'public', 'lyrics');
const usersDir = path.join(rootDir, 'users');

function buildLyricsHtml(data) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "MusicRecording",
    "name": data.trackName,
    "byArtist": {
      "@type": "MusicGroup",
      "name": data.artistName
    },
    "lyrics": {
      "@type": "CreativeWork",
      "text": data.text
    }
  };

  const coverUrl = data.coverUrl || '/default-cover.png';
  const cleanSlug = data.slug.replace(/\.html$/, '');
  const canonicalUrl = `https://web.khime.app/lyrics/${cleanSlug}`;
  const ogImage = data.coverUrl ? `\n  <meta property="og:image" content="${data.coverUrl}">` : '';

  const paragraphs = data.text.split(/\r?\n/).map(line => {
    if (!line.trim()) {
      return `<p class="spacer"></p>`;
    }
    return `<p>${line}</p>`;
  }).join('\n      ');

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${data.trackName} - ${data.artistName} | خیمه</title>
  <meta name="description" content="متن نوحه ${data.trackName} از ${data.artistName} در رسانه خیمه">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${canonicalUrl}">
  
  <meta property="og:site_name" content="خیمه">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:title" content="${data.trackName} - ${data.artistName} | خیمه">
  <meta property="og:type" content="music.song">${ogImage}
  
  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>

  <style>
    @font-face {
      font-family: 'Vazir';
      src: url('/fonts/Vazir-Bold.ttf') format('truetype');
      font-weight: bold;
    }
    
    html, body {
      margin: 0;
      padding: 0;
      background-color: #0f0f0f;
      color: #ffffff;
      -webkit-font-smoothing: antialiased;
      text-align: center;
      direction: rtl;
      font-family: 'Vazir', sans-serif !important;
    }
    
    * { box-sizing: border-box; }

    .hero {
      position: relative;
      width: 100%;
      min-height: 300px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      padding: 40px 20px 20px;
    }

    .hero-bg-blur {
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
      background-image: url('${coverUrl}');
      background-size: cover;
      background-position: center;
      filter: blur(50px);
      transform: scale(1.3);
      z-index: 1;
    }

    .hero-overlay {
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.6);
      z-index: 2;
    }

    .app-badge {
      position: absolute;
      top: 16px;
      right: 16px;
      z-index: 4;
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      font-size: 12px;
      padding: 6px 14px;
      border-radius: 20px;
      font-family: 'Vazir', sans-serif !important;
    }

    .hero-content {
      position: relative;
      z-index: 3;
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 100%;
    }

    .cover-image {
      width: 180px;
      height: 180px;
      border-radius: 16px;
      object-fit: cover;
      box-shadow: 0 10px 30px rgba(0,0,0,0.4);
    }

    .track-title {
      font-size: 28px;
      font-weight: 900;
      margin: 16px 0 0;
      color: #ffffff;
      text-align: center;
      font-family: 'Vazir', sans-serif !important;
    }

    .artist-name {
      font-size: 16px;
      font-weight: 400;
      margin: 8px 0 0;
      color: rgba(255, 255, 255, 0.65);
      text-align: center;
      font-family: 'Vazir', sans-serif !important;
    }

    .lyrics-container {
      max-width: 580px;
      margin: 0 auto;
      padding: 48px 24px 120px;
      background-color: #0f0f0f;
      text-align: center !important;
      display: flex;
      flex-direction: column;
      align-items: center;
    }

    .lyrics-container p {
      font-size: 18px;
      line-height: 2.6;
      color: rgba(255, 255, 255, 0.88);
      margin: 0;
      font-family: 'Vazir', sans-serif !important;
      text-align: center !important;
      width: 100%;
    }

    .lyrics-container p.spacer {
      margin: 20px 0;
    }

    .cta-container {
      position: fixed;
      bottom: 32px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 100;
      display: flex;
      justify-content: center;
      width: 100%;
    }

    .cta-button {
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, #00b09b, #00d4aa) !important;
      color: #ffffff;
      border-radius: 50px;
      padding: 16px 52px;
      font-size: 16px;
      font-weight: 700;
      font-family: 'Vazir', sans-serif !important;
      border: none;
      box-shadow: 0 4px 28px rgba(0, 176, 155, 0.45) !important;
      transition: transform 0.2s, box-shadow 0.2s;
      cursor: pointer;
    }

    .cta-button:hover, .cta-button:active {
      transform: scale(1.04);
      box-shadow: 0 8px 32px rgba(0, 176, 155, 0.6) !important;
    }
  </style>
</head>
<body>

  <header class="hero">
    <div class="hero-bg-blur"></div>
    <div class="hero-overlay"></div>
    <div class="app-badge">خیمه</div>
    <div class="hero-content">
      <img src="${coverUrl}" alt="کاور ${data.trackName}" class="cover-image" loading="lazy">
      <h1 class="track-title">${data.trackName}</h1>
      <h2 class="artist-name">${data.artistName}</h2>
    </div>
  </header>

  <main class="lyrics-container">
    ${paragraphs}
  </main>

  <div class="cta-container">
    <button type="button" class="cta-button" onclick="handlePlay()">
      ▶ پخش در خیمه
    </button>
  </div>

  <script>
    function handlePlay() {
      // Direct redirect to the share track route which automatically plays the track!
      window.location.href = '/share/track/${data.trackPathBase64}';
    }
  </script>

</body>
</html>`;
}

function generateCleanSlug(trackPath, trackId) {
  let folderName = trackPath.split('/')[0] || '';
  let idPart = trackId ? trackId.slice(-8) : Buffer.from(trackPath).toString('base64url').slice(-8);
  let combined = folderName ? `${folderName}-${idPart}` : `track-${idPart}`;
  
  let slug = combined.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  slug = slug.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, 80).replace(/-+$/g, '');
}

async function main() {
  console.log('Starting lyrics static pages generation...');
  await fs.mkdir(publicLyricsDir, { recursive: true });

  let lyricsDoc = null;
  let musicIndex = [];
  let mongoClient = null;

  const mongoUri = process.env.MONGO_URI?.trim();
  if (mongoUri) {
    console.log('Connecting to MongoDB (KhimeDataStore behavior)...');
    mongoClient = new MongoClient(mongoUri, { maxPoolSize: 20 });
    await mongoClient.connect();
    const dbName = process.env.MONGO_DB_NAME || 'montibox';
    const db = mongoClient.db(dbName);
    
    const doc = await db.collection('app_documents').findOne({ _id: 'lyrics' });
    lyricsDoc = doc?.payload || { entries: {} };

    const indexDoc = await db.collection('app_documents').findOne({ _id: 'music_index_cache' });
    const rawIndex = indexDoc?.payload || {};
    if (Array.isArray(rawIndex)) {
      musicIndex = rawIndex;
    } else {
      musicIndex = Object.values(rawIndex.tracks || {}).map(v => v.track);
    }
  } else {
    console.log('Using flat-file JSON (KhimeDataStore behavior)...');
    try {
      const raw = await fs.readFile(path.join(usersDir, 'lyrics.json'), 'utf-8');
      lyricsDoc = JSON.parse(raw);
    } catch {
      lyricsDoc = { entries: {} };
    }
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
  }

  const tracksByPath = new Map();
  for (const t of musicIndex) {
    if (t && t.path) tracksByPath.set(t.path, t);
  }

  const entries = Object.entries(lyricsDoc.entries || {}).filter(([_, entry]) => entry.text && entry.text.trim());
  console.log(`Found ${entries.length} tracks with lyrics.`);

  let processedCount = 0;
  const BATCH_SIZE = 100;
  
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);
    
    await Promise.allSettled(batch.map(async ([trackPath, entry]) => {
      const track = tracksByPath.get(trackPath) || {};
      const trackName = track.title || track.name || trackPath.split('/').pop() || 'نامشخص';
      const artistName = track.artist || 'هنرمند نامشخص';
      const coverUrl = track.hasCover ? `/api/cover?file=${encodeURIComponent(trackPath)}` : '';
      
      const trackId = track.id || Buffer.from(trackPath).toString('base64url');
      const slug = generateCleanSlug(trackPath, trackId);
      
      const htmlPath = path.join(publicLyricsDir, `${slug}.html`);
      
      const html = buildLyricsHtml({
        trackName,
        artistName,
        coverUrl,
        slug,
        trackPathBase64: Buffer.from(trackPath).toString('base64url'),
        text: entry.text
      });
      
      await fs.writeFile(htmlPath, html, 'utf-8');
    }));
    
    processedCount += batch.length;
    console.log(`Generated ${processedCount}/${entries.length}`);
  }

  if (mongoClient) {
    await mongoClient.close();
  }
  console.log('Generation complete!');
}

main().catch(console.error);
