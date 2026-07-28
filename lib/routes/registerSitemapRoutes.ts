import fs from 'fs/promises';
import path from 'path';
import type { Express } from 'express';

let cachedSitemap: { xml: string; expiresAt: number } | null = null;
const CACHE_DURATION_MS = 60 * 60 * 1000; // 1 hour

export function registerSitemapRoutes(app: Express) {
  app.get('/sitemap-lyrics.xml', async (req, res) => {
    try {
      const now = Date.now();
      if (cachedSitemap && now < cachedSitemap.expiresAt) {
        res.setHeader('Content-Type', 'application/xml');
        return res.send(cachedSitemap.xml);
      }

      const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');
      let files: string[] = [];
      try {
        files = await fs.readdir(publicLyricsDir);
      } catch (err: any) {
        if (err.code !== 'ENOENT') {
          console.error('[sitemap] Failed to read lyrics dir:', err);
        }
        // If directory doesn't exist, files remains empty
      }

      const slugs = files
        .filter(f => f.endsWith('.html'))
        .map(f => f.replace(/\.html$/, ''));

      const siteUrl = (process.env.SITE_URL || 'https://web.khime.app').replace(/\/+$/, '');

      const urlsXml = slugs.map(slug => `
  <url>
    <loc>${siteUrl}/lyrics/${slug}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`).join('');

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urlsXml}
</urlset>`;

      cachedSitemap = {
        xml,
        expiresAt: now + CACHE_DURATION_MS
      };

      res.setHeader('Content-Type', 'application/xml');
      res.send(xml);
    } catch (error) {
      console.error('[sitemap] Error generating sitemap-lyrics.xml:', error);
      res.status(500).end();
    }
  });
}