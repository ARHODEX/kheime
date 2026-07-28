export interface LyricsHtmlTemplateData {
  trackName: string;
  artistName: string;
  coverUrl: string;
  slug: string;
  text: string;
}

export function buildLyricsHtml(data: LyricsHtmlTemplateData): string {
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
      const slug = encodeURIComponent("${cleanSlug}");
      const hasSession = document.cookie
        .split(';')
        .some(c => c.trim().startsWith('khime_session='));
      
      if (hasSession) {
        window.location.href = '/music/' + slug + '?autoplay=1&source=lyrics';
      } else {
        window.location.href = '/login?redirect=' + encodeURIComponent('/music/' + slug + '?autoplay=1&source=lyrics');
      }
    }
  </script>

</body>
</html>`;
}