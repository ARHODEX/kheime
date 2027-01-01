import { buildLyricsSnippet, escapeAttr, escapeCssUrl, escapeHtml, safeJsonLd } from '../services/seoService';

export interface LyricsHtmlTemplateData {
  trackName: string;
  artistName: string;
  artistHandle?: string;
  artistCredits?: Array<{ name: string; handle?: string }>;
  coverUrl: string;
  slug: string;
  trackSlug: string;
  shareCode?: string;
  text: string;
  siteOrigin?: string;
  siteName?: string;
  albumName?: string;
  ogImageUrl?: string;
  storyCardUrl?: string;
}

export function buildLyricsHtml(data: LyricsHtmlTemplateData): string {
  const siteOrigin = String(data.siteOrigin || 'https://web.khime.app').replace(/\/+$/, '');
  const siteName = String(data.siteName || 'خیمه').trim() || 'خیمه';
  const cleanSlug = String(data.slug || '').replace(/\.html$/i, '').trim();
  const trackSlug = String(data.trackSlug || cleanSlug).replace(/\.html$/i, '').trim();
  const shareCode = String(data.shareCode || trackSlug).trim();

  const coverRelative = data.coverUrl ? String(data.coverUrl).trim() : '/default-cover.png';
  const coverAbsolute = coverRelative.startsWith('http')
    ? coverRelative
    : `${siteOrigin}${coverRelative.startsWith('/') ? coverRelative : `/${coverRelative}`}`;
  const ogImageAbsolute = data.ogImageUrl
    ? data.ogImageUrl.startsWith('http')
      ? data.ogImageUrl
      : `${siteOrigin}${data.ogImageUrl.startsWith('/') ? data.ogImageUrl : `/${data.ogImageUrl}`}`
    : coverAbsolute;
  const storyCardAbsolute = data.storyCardUrl
    ? data.storyCardUrl.startsWith('http')
      ? data.storyCardUrl
      : `${siteOrigin}${data.storyCardUrl.startsWith('/') ? data.storyCardUrl : `/${data.storyCardUrl}`}`
    : undefined;

  const canonicalUrl = `${siteOrigin}/s/${encodeURIComponent(shareCode)}`;
  const listenHref = `/s/${encodeURIComponent(shareCode)}?autoplay=1&source=lyrics`;
  const listenAbsolute = canonicalUrl;
  const credits =
    Array.isArray(data.artistCredits) && data.artistCredits.length > 0
      ? data.artistCredits
      : [{ name: data.artistName, handle: data.artistHandle }];
  const primaryCredit = credits[0];
  const artistHref = primaryCredit?.handle ? `/artist/${encodeURIComponent(primaryCredit.handle)}` : '';
  const artistAbsolute = artistHref ? `${siteOrigin}${artistHref}` : '';
  const artistDisplayText = credits.map((c) => c.name).filter(Boolean).join('، ') || data.artistName;

  const snippet = buildLyricsSnippet(data.text, 140);
  const titleText = `متن نوحه ${data.trackName} — ${artistDisplayText} | ${siteName}`;
  const descriptionText = snippet
    ? `متن کامل و پخش آنلاین نوای «${data.trackName}» از ${artistDisplayText} در ${siteName}. ${snippet}`
    : `متن کامل و پخش آنلاین نوای «${data.trackName}» با صدای ${artistDisplayText} در رسانه مذهبی ${siteName}.`;

  const byArtistSchema = credits.map((c) => ({
    '@type': 'Person',
    name: c.name,
    ...(c.handle ? { url: `${siteOrigin}/artist/${encodeURIComponent(c.handle)}` } : {}),
  }));

  const musicJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'MusicRecording',
    name: data.trackName,
    url: listenAbsolute,
    thumbnailUrl: ogImageAbsolute,
    image: [
      { '@type': 'ImageObject', url: ogImageAbsolute, width: 1920, height: 1080, caption: `${data.trackName} — ${artistDisplayText}` },
      ...(storyCardAbsolute
        ? [{ '@type': 'ImageObject', url: storyCardAbsolute, width: 1080, height: 1920, caption: `کارت استوری ${data.trackName}` }]
        : []),
      coverAbsolute,
    ],
    byArtist: byArtistSchema.length === 1 ? byArtistSchema[0] : byArtistSchema,
    ...(data.albumName ? { inAlbum: { '@type': 'MusicAlbum', name: data.albumName } } : {}),
    lyrics: {
      '@type': 'CreativeWork',
      text: data.text,
      url: canonicalUrl,
    },
  };

  const breadcrumbJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: siteName, item: originForBreadcrumb(siteOrigin) },
      ...(artistAbsolute
        ? [{ '@type': 'ListItem', position: 2, name: primaryCredit.name, item: artistAbsolute }]
        : []),
      {
        '@type': 'ListItem',
        position: artistAbsolute ? 3 : 2,
        name: `متن ${data.trackName}`,
        item: canonicalUrl,
      },
    ],
  };

  function originForBreadcrumb(url: string): string {
    return url;
  }

  const paragraphs = String(data.text || '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return `<p class="spacer" aria-hidden="true"></p>`;
      }
      return `<p>${escapeHtml(trimmed)}</p>`;
    })
    .join('\n      ');

  const cssCover = escapeCssUrl(coverRelative);

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(titleText)}</title>
  <meta name="description" content="${escapeAttr(descriptionText)}">
  <meta name="keywords" content="${escapeAttr(`${data.trackName}, ${data.artistName}, متن نوحه ${data.trackName}, دانلود ${data.trackName}, ${siteName}`)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <link rel="canonical" href="${escapeAttr(canonicalUrl)}">

  <meta property="og:site_name" content="${escapeAttr(siteName)}">
  <meta property="og:url" content="${escapeAttr(canonicalUrl)}">
  <meta property="og:title" content="${escapeAttr(titleText)}">
  <meta property="og:description" content="${escapeAttr(descriptionText)}">
  <meta property="og:type" content="music.song">
  <meta property="og:image" content="${escapeAttr(ogImageAbsolute)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1920">
  <meta property="og:image:height" content="1080">
  <meta property="og:image:alt" content="${escapeAttr(`${data.trackName} — ${artistDisplayText} | ${siteName}`)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeAttr(titleText)}">
  <meta name="twitter:description" content="${escapeAttr(descriptionText)}">
  <meta name="twitter:image" content="${escapeAttr(ogImageAbsolute)}">
  <meta name="twitter:image:alt" content="${escapeAttr(`${data.trackName} — ${artistDisplayText} | ${siteName}`)}">

  <script type="application/ld+json">
${safeJsonLd(musicJsonLd)}
  </script>
  <script type="application/ld+json">
${safeJsonLd(breadcrumbJsonLd)}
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
    a { color: inherit; text-decoration: none; }

    .hero {
      position: relative;
      width: 100%;
      min-height: 320px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      padding: 56px 20px 28px;
    }

    .hero-bg-blur {
      position: absolute;
      inset: 0;
      background-image: url('${cssCover}');
      background-size: cover;
      background-position: center;
      filter: blur(50px);
      transform: scale(1.3);
      z-index: 1;
    }

    .hero-overlay {
      position: absolute;
      inset: 0;
      background: rgba(0, 0, 0, 0.65);
      z-index: 2;
    }

    .top-nav {
      position: absolute;
      top: 16px;
      right: 16px;
      left: 16px;
      z-index: 4;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }

    .app-badge {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      font-size: 12px;
      padding: 7px 14px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-family: 'Vazir', sans-serif !important;
    }

    .hero-content {
      position: relative;
      z-index: 3;
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 100%;
      max-width: 680px;
    }

    .cover-image {
      width: 184px;
      height: 184px;
      border-radius: 18px;
      object-fit: cover;
      box-shadow: 0 12px 34px rgba(0,0,0,0.48);
    }

    .track-title {
      font-size: 26px;
      font-weight: 900;
      margin: 18px 0 0;
      color: #ffffff;
      text-align: center;
      line-height: 1.5;
    }

    .artist-name {
      font-size: 16px;
      font-weight: 400;
      margin: 10px 0 0;
      color: rgba(255, 255, 255, 0.8);
      text-align: center;
    }

    .artist-link:hover {
      color: #00d4aa;
      text-decoration: underline;
    }

    .hero-quick-play {
      margin-top: 16px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 22px;
      border-radius: 999px;
      background: rgba(0, 212, 170, 0.18);
      border: 1px solid rgba(0, 212, 170, 0.45);
      color: #7ef7df;
      font-size: 13px;
    }

    .lyrics-container {
      max-width: 600px;
      margin: 0 auto;
      padding: 40px 24px 128px;
      background-color: #0f0f0f;
      text-align: center !important;
      display: flex;
      flex-direction: column;
      align-items: center;
    }

    .lyrics-container p {
      font-size: 18px;
      line-height: 2.55;
      color: rgba(255, 255, 255, 0.9);
      margin: 0;
      text-align: center !important;
      width: 100%;
    }

    .lyrics-container p.spacer {
      margin: 18px 0;
    }

    .cta-container {
      position: fixed;
      bottom: 28px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 100;
      display: flex;
      justify-content: center;
      width: 100%;
      pointer-events: none;
    }

    .cta-button {
      pointer-events: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, #00b09b, #00d4aa) !important;
      color: #ffffff;
      border-radius: 50px;
      padding: 15px 46px;
      font-size: 16px;
      font-weight: 700;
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
    <nav class="top-nav" aria-label="مسیر ناوبری">
      <a class="app-badge" href="/">${escapeHtml(siteName)}</a>
      <a class="app-badge" href="/explore">کاوش نواها</a>
    </nav>
    <div class="hero-content">
      <img src="${escapeAttr(coverRelative)}" alt="${escapeAttr(`کاور ${data.trackName}`)}" class="cover-image" loading="lazy">
      <h1 class="track-title">${escapeHtml(data.trackName)}</h1>
      <h2 class="artist-name">${
        artistHref
          ? `<a class="artist-link" href="${escapeAttr(artistHref)}">${escapeHtml(data.artistName)}</a>`
          : escapeHtml(data.artistName)
      }</h2>
      <a class="hero-quick-play" href="${escapeAttr(listenHref)}">شنیدن نسخه کامل در ${escapeHtml(siteName)}</a>
    </div>
  </header>

  <main class="lyrics-container">
    ${paragraphs}
  </main>

  <div class="cta-container">
    <a class="cta-button" href="${escapeAttr(listenHref)}">
      ▶ پخش در ${escapeHtml(siteName)}
    </a>
  </div>

</body>
</html>`;
}