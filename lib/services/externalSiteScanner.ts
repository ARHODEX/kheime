import fs from 'fs';
import path from 'path';

export const DEFAULT_SCANNER_ALLOWED_HOSTS = [
  'sarallah-zn.com',
  'www.sarallah-zn.com',
  'media.tekye.net',
] as const;

export const SARALLAH_MEDIA_PAGE_URL = 'https://sarallah-zn.com/media';
export const SARALLAH_MEDIA_API_URL = 'https://sarallah-zn.com/back/api/v1/media/listMediaWithFilter';
export const SARALLAH_REFERER = 'https://sarallah-zn.com/';

const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_AUDIO_BYTES = 48 * 1024 * 1024;
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const AUDIO_EXT_RE = /\.(mp3|m4a|wav|flac|ogg|aac|wma)(\?.*)?$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)(\?.*)?$/i;
const SAFE_HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export type ScannedSiteAudioItem = {
  id: string;
  sourceSite: string;
  title: string;
  artist: string;
  genreHint?: string;
  category?: string;
  caption?: string;
  date?: string;
  audioUrl: string;
  coverUrl?: string;
  pageUrl?: string;
  filename: string;
};

export type ExternalSiteScanResult = {
  sourceUrl: string;
  mode: 'sarallah_api' | 'html';
  totalReported?: number;
  page: number;
  items: ScannedSiteAudioItem[];
};

export function getAllowedScannerHosts(): Set<string> {
  const hosts = new Set<string>(DEFAULT_SCANNER_ALLOWED_HOSTS);
  const extraRaw = String(process.env.SCANNER_ALLOWED_HOSTS || '').trim();
  if (extraRaw) {
    for (const part of extraRaw.split(/[,\s]+/)) {
      const h = part.trim().toLowerCase();
      if (!h || !SAFE_HOSTNAME_RE.test(h)) continue;
      if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) continue;
      hosts.add(h);
    }
  }
  return hosts;
}

export function isAllowedScannerUrl(rawUrl: string, extraAllowedHosts?: Iterable<string>): boolean {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (!host || !SAFE_HOSTNAME_RE.test(host)) return false;
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    // Block IPv4/IPv6 literals defensively
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return false;
    if (u.port && u.port !== '443') return false;

    const allowed = getAllowedScannerHosts();
    if (extraAllowedHosts) {
      for (const h of extraAllowedHosts) {
        const norm = String(h || '').trim().toLowerCase();
        if (norm && SAFE_HOSTNAME_RE.test(norm)) allowed.add(norm);
      }
    }
    return allowed.has(host);
  } catch {
    return false;
  }
}

export function defaultRefererForUrl(targetUrl: string): string | undefined {
  try {
    const u = new URL(targetUrl);
    const host = u.hostname.toLowerCase();
    if (host === 'media.tekye.net' || host === 'sarallah-zn.com' || host === 'www.sarallah-zn.com') {
      return SARALLAH_REFERER;
    }
    if (isAllowedScannerUrl(targetUrl)) {
      return `${u.origin}/`;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

async function readStreamWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const declaredLen = Number(res.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`حجم پاسخ (${Math.round(declaredLen / 1024 / 1024)}MB) بیش از سقف مجاز است.`);
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error('حجم دریافتی بیش از سقف مجاز است.');
    }
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('حجم دریافتی بیش از سقف مجاز است.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export async function fetchAllowlistedWithRedirects(
  rawUrl: string,
  opts?: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    maxBytes?: number;
    extraAllowedHosts?: Iterable<string>;
  },
): Promise<{ res: Response; finalUrl: string; buffer: Buffer }> {
  let currentUrl = String(rawUrl || '').trim();
  const method = opts?.method || 'GET';
  const timeoutMs = opts?.timeoutMs ?? 15_000;
  const maxBytes = opts?.maxBytes ?? MAX_HTML_BYTES;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedScannerUrl(currentUrl, opts?.extraAllowedHosts)) {
      throw new Error('آدرس مقصد در فهرست دامنه‌های مجاز اسکن نیست.');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.7',
        ...(opts?.headers || {}),
      };
      const res = await fetch(currentUrl, {
        method: hop === 0 ? method : 'GET',
        headers,
        body: hop === 0 ? opts?.body : undefined,
        redirect: 'manual',
        signal: ctrl.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`Redirect (${res.status}) without Location header`);
        const nextUrl = new URL(loc, currentUrl).toString();
        if (!isAllowedScannerUrl(nextUrl, opts?.extraAllowedHosts)) {
          throw new Error('تغییر مسیر (redirect) به دامنه غیرمجاز مسدود شد.');
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const buffer = await readStreamWithLimit(res, maxBytes);
      return { res, finalUrl: currentUrl, buffer };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('تعداد تغییر مسیرهای آدرس بیش از حد مجاز است.');
}

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(String(input || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveSafeUrl(candidate: string, baseUrl: string, allowHost?: Iterable<string>): string | null {
  const clean = decodeHtmlEntities(String(candidate || '').trim());
  if (!clean || /^javascript:/i.test(clean) || /^data:/i.test(clean)) return null;
  try {
    const abs = new URL(clean, baseUrl).toString();
    return isAllowedScannerUrl(abs, allowHost) ? abs : null;
  } catch {
    return null;
  }
}

function filenameFromAudioUrl(audioUrl: string, fallbackId: string, title: string): string {
  let ext = '.mp3';
  try {
    const p = new URL(audioUrl).pathname;
    const m = p.match(/\.(mp3|m4a|wav|flac|ogg|aac|wma)$/i);
    if (m) ext = `.${m[1].toLowerCase()}`;
  } catch {
    /* keep .mp3 */
  }
  const safeTitle = String(title || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 70);
  return `${safeTitle || `track_${fallbackId}`}${ext}`;
}

const KNOWN_STYLE_PREFIX_RE = /^(شور|واحد|زمینه|روضه|سنگین|تک|مناجات|دعا|مولودی|نوحه|دودمه|مرثیه)\s*[|:\-–—]\s*(.+)$/;

function splitStyleAndTitle(rawTitle: string): { title: string; genreHint?: string } {
  const clean = String(rawTitle || '').trim();
  const m = clean.match(KNOWN_STYLE_PREFIX_RE);
  if (m && m[2].trim()) {
    return { genreHint: m[1].trim(), title: m[2].trim() };
  }
  return { title: clean };
}

/**
 * Parses the official Sarallah Zanjan JSON API payload (`POST /back/api/v1/media/listMediaWithFilter`).
 * Pure function suitable for unit testing.
 */
export function parseSarallahMediaApiPayload(payload: unknown): {
  items: ScannedSiteAudioItem[];
  totalReported?: number;
  currentPage: number;
} {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const mediaWrap =
    root.media && typeof root.media === 'object'
      ? (root.media as Record<string, unknown>)
      : root;
  const rows = Array.isArray(mediaWrap.data) ? mediaWrap.data : [];
  const totalReported = Number.isFinite(Number(mediaWrap.total)) ? Number(mediaWrap.total) : undefined;
  const currentPage = Math.max(1, Math.floor(Number(mediaWrap.current_page) || 1));

  const items: ScannedSiteAudioItem[] = [];
  const seen = new Set<string>();

  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const typeStr = String(rec.type || '').toLowerCase();
    const statusStr = String(rec.status_publish || '').toLowerCase();
    if (statusStr && statusStr !== 'active') continue;

    const dlObj =
      rec.download_file && typeof rec.download_file === 'object'
        ? (rec.download_file as Record<string, unknown>)
        : {};
    const rawAudioUrl = String(dlObj.address || dlObj.cdn_address || dlObj.tekye_address || '').trim();
    if (!rawAudioUrl) continue;
    const audioUrl = resolveSafeUrl(rawAudioUrl, SARALLAH_MEDIA_PAGE_URL);
    if (!audioUrl) continue;

    if (typeStr && typeStr !== 'music' && typeStr !== 'audio' && !AUDIO_EXT_RE.test(audioUrl)) {
      continue;
    }
    if (seen.has(audioUrl)) continue;
    seen.add(audioUrl);

    const id = String(rec.id || items.length + 1);
    const rawTitle = String(rec.title || '').trim();
    const { title, genreHint } = splitStyleAndTitle(rawTitle);

    const artistObj =
      rec.artist && typeof rec.artist === 'object' ? (rec.artist as Record<string, unknown>) : {};
    const artist = String(artistObj.fullname || artistObj.name || '').trim();

    const categoryObj =
      rec.category && typeof rec.category === 'object' ? (rec.category as Record<string, unknown>) : {};
    const category = String(categoryObj.title || '').trim() || undefined;
    const categoryDate = String(categoryObj.date || rec.created_at || '').trim();
    const date = categoryDate ? categoryDate.slice(0, 10) : undefined;

    const rawCover = String(rec.image_file || '').trim();
    const coverUrl =
      rawCover && IMAGE_EXT_RE.test(rawCover)
        ? resolveSafeUrl(rawCover, SARALLAH_MEDIA_PAGE_URL) || undefined
        : undefined;

    const titleUrl = String(rec.title_url || '').trim();
    const pageUrl =
      rec.id && titleUrl
        ? `https://sarallah-zn.com/media/maraasem/${encodeURIComponent(String(rec.id))}/${encodeURIComponent(titleUrl)}`
        : SARALLAH_MEDIA_PAGE_URL;

    const caption = String(rec.description || '').trim() || undefined;

    items.push({
      id,
      sourceSite: 'sarallah-zn.com',
      title: title || rawTitle || `Track ${id}`,
      artist,
      genreHint,
      category,
      caption,
      date,
      audioUrl,
      coverUrl,
      pageUrl,
      filename: filenameFromAudioUrl(audioUrl, id, title || rawTitle),
    });
  }

  return { items, totalReported, currentPage };
}

/**
 * Pure multi-strategy HTML/JSON extractor for allowlisted external sites.
 * Extracts `<audio>`, `<source>`, `data-src`/`data-audio`/`data-url`, direct audio links,
 * and embedded JSON (`__NEXT_DATA__` / JSON-LD / inline scripts).
 */
export function parseExternalSiteAudioItems(html: string, baseUrl: string): ScannedSiteAudioItem[] {
  if (!html) return [];
  let sourceSite = 'external';
  try {
    sourceSite = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    /* keep default */
  }

  const items: ScannedSiteAudioItem[] = [];
  const seen = new Set<string>();

  const pushItem = (candidate: {
    audioUrl: string;
    title?: string;
    artist?: string;
    coverUrl?: string;
    caption?: string;
    date?: string;
    id?: string;
  }) => {
    const audioUrl = resolveSafeUrl(candidate.audioUrl, baseUrl);
    if (!audioUrl || !AUDIO_EXT_RE.test(audioUrl)) return;
    if (seen.has(audioUrl)) return;
    seen.add(audioUrl);

    const id = candidate.id || String(items.length + 1);
    const rawTitle = stripHtmlTags(candidate.title || '');
    const parsedTitle = splitStyleAndTitle(rawTitle);
    const fallbackStem = decodeURIComponent(
      path.basename(new URL(audioUrl).pathname).replace(/\.(mp3|m4a|wav|flac|ogg|aac|wma)$/i, ''),
    );
    const title = parsedTitle.title || fallbackStem || `Track ${id}`;
    const coverUrl = candidate.coverUrl
      ? resolveSafeUrl(candidate.coverUrl, baseUrl) || undefined
      : undefined;

    items.push({
      id,
      sourceSite,
      title,
      artist: stripHtmlTags(candidate.artist || ''),
      genreHint: parsedTitle.genreHint,
      caption: candidate.caption ? stripHtmlTags(candidate.caption).slice(0, 400) : undefined,
      date: candidate.date ? String(candidate.date).slice(0, 10) : undefined,
      audioUrl,
      coverUrl: coverUrl && IMAGE_EXT_RE.test(coverUrl) ? coverUrl : undefined,
      pageUrl: isAllowedScannerUrl(baseUrl) ? baseUrl : undefined,
      filename: filenameFromAudioUrl(audioUrl, id, title),
    });
  };

  // Strategy 1: JSON-LD and __NEXT_DATA__ / JSON script blocks
  const scriptRe = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = scriptRe.exec(html)) !== null) {
    const body = sm[1].trim();
    if (!body || !/\.(mp3|m4a|wav|flac|ogg|aac)/i.test(body)) continue;
    // Try direct JSON parse if it looks like JSON
    if (body.startsWith('{') || body.startsWith('[')) {
      try {
        const parsed = JSON.parse(body);
        const stack: unknown[] = [parsed];
        let visited = 0;
        while (stack.length > 0 && visited < 500) {
          const cur = stack.pop();
          visited += 1;
          if (!cur || typeof cur !== 'object') continue;
          if (Array.isArray(cur)) {
            for (const el of cur) stack.push(el);
            continue;
          }
          const rec = cur as Record<string, unknown>;
          const urlCandidate =
            (typeof rec.contentUrl === 'string' && rec.contentUrl) ||
            (typeof rec.audioUrl === 'string' && rec.audioUrl) ||
            (typeof rec.audio_url === 'string' && rec.audio_url) ||
            (typeof rec.address === 'string' && rec.address) ||
            (typeof rec.url === 'string' && AUDIO_EXT_RE.test(rec.url) ? rec.url : '');
          if (urlCandidate && AUDIO_EXT_RE.test(urlCandidate)) {
            const artistVal =
              typeof rec.artist === 'string'
                ? rec.artist
                : rec.artist && typeof rec.artist === 'object'
                  ? String((rec.artist as Record<string, unknown>).fullname || (rec.artist as Record<string, unknown>).name || '')
                  : typeof rec.byArtist === 'object' && rec.byArtist
                    ? String((rec.byArtist as Record<string, unknown>).name || '')
                    : '';
            const coverVal =
              typeof rec.image_file === 'string'
                ? rec.image_file
                : typeof rec.cover === 'string'
                  ? rec.cover
                  : typeof rec.image === 'string'
                    ? rec.image
                    : '';
            pushItem({
              id: rec.id != null ? String(rec.id) : undefined,
              audioUrl: urlCandidate,
              title: String(rec.title || rec.name || ''),
              artist: artistVal,
              coverUrl: coverVal || undefined,
              caption: typeof rec.description === 'string' ? rec.description : undefined,
              date: typeof rec.created_at === 'string' ? rec.created_at : typeof rec.datePublished === 'string' ? rec.datePublished : undefined,
            });
          }
          for (const val of Object.values(rec)) {
            if (val && typeof val === 'object') stack.push(val);
          }
        }
      } catch {
        /* ignore invalid JSON scripts */
      }
    }
  }

  // Strategy 2: <audio>, <source>, data-src/data-audio/data-url, <a href="...mp3">
  const attrRe = /(?:src|href|data-src|data-audio|data-url|data-mp3)\s*=\s*["'](https?:\/\/[^"']+\.(?:mp3|m4a|wav|flac|ogg|aac|wma)(?:\?[^"']*)?)["']/gi;
  let am: RegExpExecArray | null;
  while ((am = attrRe.exec(html)) !== null) {
    const url = am[1];
    const start = Math.max(0, am.index - 450);
    const end = Math.min(html.length, am.index + 350);
    const ctx = html.slice(start, end);

    const titleAttr =
      ctx.match(/(?:data-title|title|aria-label)\s*=\s*["']([^"']{2,140})["']/i)?.[1] ||
      ctx.match(/<h[1-6][^>]*>([\s\S]{2,140}?)<\/h[1-6]>/i)?.[1] ||
      '';
    const artistAttr =
      ctx.match(/(?:data-artist|data-performer|data-author)\s*=\s*["']([^"']{2,100})["']/i)?.[1] ||
      '';
    const coverAttr =
      ctx.match(/(?:data-cover|data-image|poster)\s*=\s*["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i)?.[1] ||
      ctx.match(/<img[^>]+src\s*=\s*["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i)?.[1] ||
      '';
    const dateAttr = ctx.match(/(20\d{2}-\d{2}-\d{2})/)?.[1];

    pushItem({
      audioUrl: url,
      title: titleAttr,
      artist: artistAttr,
      coverUrl: coverAttr || undefined,
      date: dateAttr,
    });
  }

  return items;
}

export async function scanExternalSite(
  rawUrl = SARALLAH_MEDIA_PAGE_URL,
  opts?: { page?: number; limit?: number },
): Promise<ExternalSiteScanResult> {
  const cleanUrl = String(rawUrl || SARALLAH_MEDIA_PAGE_URL).trim() || SARALLAH_MEDIA_PAGE_URL;
  if (!isAllowedScannerUrl(cleanUrl)) {
    throw new Error('این دامنه در فهرست سایت‌های مجاز اسکن قرار ندارد (فقط دامنه‌های HTTPS مجاز).');
  }

  const parsed = new URL(cleanUrl);
  const host = parsed.hostname.toLowerCase();
  const page = Math.max(1, Math.floor(Number(opts?.page) || 1));
  const limit = Math.min(30, Math.max(5, Math.floor(Number(opts?.limit) || 15)));

  // Dedicated high-accuracy scanner for sarallah-zn.com/media (uses its public paginated JSON API)
  if (host === 'sarallah-zn.com' || host === 'www.sarallah-zn.com') {
    try {
      const { buffer } = await fetchAllowlistedWithRedirects(SARALLAH_MEDIA_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Referer: SARALLAH_REFERER,
        },
        body: JSON.stringify({ page, limit }),
        timeoutMs: 15_000,
        maxBytes: MAX_HTML_BYTES,
      });
      const json = JSON.parse(buffer.toString('utf8'));
      const apiParsed = parseSarallahMediaApiPayload(json);
      if (apiParsed.items.length > 0) {
        return {
          sourceUrl: cleanUrl,
          mode: 'sarallah_api',
          totalReported: apiParsed.totalReported,
          page: apiParsed.currentPage,
          items: apiParsed.items,
        };
      }
    } catch {
      // Fall through to HTML parsing fallback
    }
  }

  const { buffer, finalUrl } = await fetchAllowlistedWithRedirects(cleanUrl, {
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      ...(defaultRefererForUrl(cleanUrl) ? { Referer: defaultRefererForUrl(cleanUrl)! } : {}),
    },
    timeoutMs: 15_000,
    maxBytes: MAX_HTML_BYTES,
  });
  const html = buffer.toString('utf8');
  return {
    sourceUrl: finalUrl,
    mode: 'html',
    page: 1,
    items: parseExternalSiteAudioItems(html, finalUrl),
  };
}

export async function downloadAllowlistedMedia(
  mediaUrl: string,
  destPath: string,
  opts?: {
    referer?: string;
    maxBytes?: number;
    timeoutMs?: number;
    kind?: 'audio' | 'cover';
  },
): Promise<{ path: string; sizeBytes: number; contentType: string }> {
  if (!isAllowedScannerUrl(mediaUrl)) {
    throw new Error('لینک فایل در فهرست دامنه‌های مجاز دانلود نیست.');
  }
  const referer = opts?.referer || defaultRefererForUrl(mediaUrl);
  const maxBytes = opts?.maxBytes ?? (opts?.kind === 'cover' ? MAX_COVER_BYTES : MAX_AUDIO_BYTES);
  const timeoutMs = opts?.timeoutMs ?? (opts?.kind === 'cover' ? 20_000 : 45_000);

  const { res, buffer } = await fetchAllowlistedWithRedirects(mediaUrl, {
    method: 'GET',
    headers: referer ? { Referer: referer } : undefined,
    timeoutMs,
    maxBytes,
  });

  if (buffer.length === 0) {
    throw new Error('فایل دریافتی خالی است.');
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  await fs.promises.writeFile(destPath, buffer);
  return {
    path: destPath,
    sizeBytes: buffer.length,
    contentType: String(res.headers.get('content-type') || ''),
  };
}
