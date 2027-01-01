import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { polishPersianOrthography } from '../../src/shared/persianOrthography';

const execFileAsync = promisify(execFile);

export type SubtitleSourceKind = 'youtube' | 'lrclib' | 'aparat' | 'manual';

export interface SyncedSubtitleLine {
  time: number; // seconds, monotonic
  text: string;
}

export interface SubtitleSearchCandidate {
  id: string;
  source: SubtitleSourceKind;
  externalId: string;
  title: string;
  artistOrChannel: string;
  durationSec?: number;
  thumbnailUrl?: string;
  url: string;
  hasTimedSubtitles: boolean;
  subtitleLangs: string[];
  matchScore: number;
  note?: string;
  syncedLrc?: string;
  plainLyrics?: string;
}

const ALLOWED_SUBTITLE_HOSTS = new Set([
  'lrclib.net',
  'www.lrclib.net',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.googleapis.com',
  'aparat.com',
  'www.aparat.com',
]);

const searchCache = new Map<string, { expiresAt: number; results: SubtitleSearchCandidate[]; warnings: string[] }>();
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

/** Strict SSRF allowlist validator for outbound subtitle/metadata requests. */
export function isAllowedSubtitleUrl(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || net.isIP(host)) return false;
  return ALLOWED_SUBTITLE_HOSTS.has(host);
}

function parseTimestampToSec(raw: string): number {
  const s = String(raw || '').trim().replace(',', '.');
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) return NaN;
  const h = Number(m[1] || 0);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return h * 3600 + min * 60 + sec + ms / 1000;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function stripTagsAndClean(text: string): string {
  return decodeXmlEntities(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[(?:music|applause|laughter|موسیقی|تشویق)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isArabicScriptText(text: string): boolean {
  return /[\u064B-\u0652\u0670]/.test(text) || /[ةأإؤءك]/.test(text);
}

export function normalizeSubtitleLines(
  lines: SyncedSubtitleLine[],
  langHint?: string,
): SyncedSubtitleLine[] {
  const isArabic = langHint === 'ar';
  const cleaned: SyncedSubtitleLine[] = [];
  for (const row of lines) {
    const t = Number(row.time);
    if (!Number.isFinite(t) || t < 0) continue;
    let txt = stripTagsAndClean(String(row.text || ''));
    if (!txt) continue;
    if (!isArabic && !isArabicScriptText(txt)) {
      txt = polishPersianOrthography(txt);
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.text === txt && Math.abs(t - prev.time) < 2.2) {
      continue; // dedup rolling auto-caption lines
    }
    cleaned.push({ time: Number(t.toFixed(2)), text: txt });
  }
  cleaned.sort((a, b) => a.time - b.time);
  return cleaned;
}

export function parseSrtToSyncedLines(raw: string): SyncedSubtitleLine[] {
  const blocks = String(raw || '').replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/);
  const out: SyncedSubtitleLine[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const startRaw = lines[timeIdx].split('-->')[0]?.trim() || '';
    const sec = parseTimestampToSec(startRaw);
    const text = lines.slice(timeIdx + 1).join(' ').trim();
    if (Number.isFinite(sec) && text) {
      out.push({ time: sec, text });
    }
  }
  return out;
}

export function parseVttToSyncedLines(raw: string): SyncedSubtitleLine[] {
  const stripped = String(raw || '').replace(/^\uFEFF/, '').replace(/^WEBVTT[^\n]*\n?/i, '');
  return parseSrtToSyncedLines(stripped);
}

export function parseLrcToSyncedLines(raw: string): SyncedSubtitleLine[] {
  const out: SyncedSubtitleLine[] = [];
  const lineRe = /^((?:\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\])+)(.*)$/;
  const tagRe = /\[(\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]/g;
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const m = lineRe.exec(rawLine.trim());
    if (!m) continue;
    const text = m[2].trim();
    if (!text) continue;
    let tm: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((tm = tagRe.exec(m[1])) !== null) {
      const sec = parseTimestampToSec(tm[1]);
      if (Number.isFinite(sec)) out.push({ time: sec, text });
    }
  }
  return out;
}

export function parseYouTubeJson3ToSyncedLines(raw: string): SyncedSubtitleLine[] {
  const parsed = JSON.parse(raw) as {
    events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
  };
  const out: SyncedSubtitleLine[] = [];
  for (const ev of parsed.events || []) {
    const text = (ev.segs || []).map((s) => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
    if (!text || typeof ev.tStartMs !== 'number') continue;
    out.push({ time: ev.tStartMs / 1000, text });
  }
  return out;
}

export function parseTimedTextXmlToSyncedLines(raw: string): SyncedSubtitleLine[] {
  const out: SyncedSubtitleLine[] = [];
  const re = /<text\b[^>]*\bstart=["']([0-9.]+)["'][^>]*>([\s\S]*?)<\/text>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const sec = Number(m[1]);
    const text = decodeXmlEntities(m[2]).replace(/\n/g, ' ').trim();
    if (Number.isFinite(sec) && text) out.push({ time: sec, text });
  }
  return out;
}

export function detectSubtitleFormat(raw: string): 'json3' | 'xml' | 'vtt' | 'srt' | 'lrc' | 'plain' {
  const t = String(raw || '').trim();
  if (!t) return 'plain';
  if (t.startsWith('{') && t.includes('"events"')) return 'json3';
  if (t.includes('<transcript') || t.includes('<text start=')) return 'xml';
  if (/^WEBVTT/i.test(t)) return 'vtt';
  if (/-->/.test(t)) return 'srt';
  if (/\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]/.test(t)) return 'lrc';
  return 'plain';
}

export function parseAnySubtitleToSyncedLines(raw: string, langHint?: string): {
  format: 'json3' | 'xml' | 'vtt' | 'srt' | 'lrc' | 'plain';
  lines: SyncedSubtitleLine[];
} {
  const format = detectSubtitleFormat(raw);
  let parsed: SyncedSubtitleLine[] = [];
  try {
    if (format === 'json3') parsed = parseYouTubeJson3ToSyncedLines(raw);
    else if (format === 'xml') parsed = parseTimedTextXmlToSyncedLines(raw);
    else if (format === 'vtt') parsed = parseVttToSyncedLines(raw);
    else if (format === 'srt') parsed = parseSrtToSyncedLines(raw);
    else if (format === 'lrc') parsed = parseLrcToSyncedLines(raw);
  } catch {
    parsed = [];
  }
  return { format, lines: normalizeSubtitleLines(parsed, langHint) };
}

export function synthesizeLrcFromLines(lines: SyncedSubtitleLine[]): string {
  return lines
    .map((l) => {
      const total = Math.max(0, l.time);
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return `[${String(mins).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}]${l.text}`;
    })
    .join('\n');
}

function computeMatchScore(queryTitle: string, queryArtist: string, candTitle: string, candArtist: string, durationDiff?: number): number {
  const norm = (s: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u200C\p{P}]+/gu, ' ')
      .trim();
  const qWords = new Set(norm(`${queryTitle} ${queryArtist}`).split(/\s+/).filter((w) => w.length >= 2));
  const cText = norm(`${candTitle} ${candArtist}`);
  if (qWords.size === 0) return 50;
  let hits = 0;
  for (const w of qWords) {
    if (cText.includes(w)) hits += 1;
  }
  let score = Math.round((hits / qWords.size) * 80);
  if (typeof durationDiff === 'number' && Number.isFinite(durationDiff)) {
    if (durationDiff <= 5) score += 20;
    else if (durationDiff <= 15) score += 12;
    else if (durationDiff <= 45) score += 5;
  }
  return Math.max(5, Math.min(100, score));
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 7000, headers: Record<string, string> = {}): Promise<unknown> {
  if (!isAllowedSubtitleUrl(url)) throw new Error('دامنه غیرمجاز برای استخراج زیرنویس');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'KhimeSubtitleStudio/1.0 (+https://khime.app)', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchLrclib(params: { title: string; artist: string; durationSec?: number }): Promise<SubtitleSearchCandidate[]> {
  const qs = new URLSearchParams();
  if (params.title) qs.set('track_name', params.title);
  if (params.artist) qs.set('artist_name', params.artist);
  if (!params.title && !params.artist) return [];
  const url = `https://lrclib.net/api/search?${qs.toString()}`;
  const data = (await fetchJsonWithTimeout(url, 7000)) as Array<Record<string, unknown>>;
  if (!Array.isArray(data)) return [];
  return data.slice(0, 12).map((row) => {
    const syncedLrc = typeof row.syncedLyrics === 'string' && row.syncedLyrics.trim() ? row.syncedLyrics.trim() : undefined;
    const plainLyrics = typeof row.plainLyrics === 'string' && row.plainLyrics.trim() ? row.plainLyrics.trim() : undefined;
    const dur = Number(row.duration);
    const diff = params.durationSec && Number.isFinite(dur) ? Math.abs(dur - params.durationSec) : undefined;
    const title = String(row.trackName || row.name || '');
    const artist = String(row.artistName || '');
    return {
      id: `lrclib:${String(row.id)}`,
      source: 'lrclib' as const,
      externalId: String(row.id),
      title,
      artistOrChannel: artist,
      durationSec: Number.isFinite(dur) ? Math.round(dur) : undefined,
      url: `https://lrclib.net/api/get/${encodeURIComponent(String(row.id))}`,
      hasTimedSubtitles: Boolean(syncedLrc),
      subtitleLangs: syncedLrc ? ['auto'] : [],
      matchScore: computeMatchScore(params.title, params.artist, title, artist, diff),
      note: syncedLrc ? 'فایل LRC زمان‌دار آماده دریافت' : 'فقط متن ساده (بدون زمان‌بندی)',
      syncedLrc,
      plainLyrics,
    };
  });
}

async function searchAparat(params: { query: string; title: string; artist: string }): Promise<SubtitleSearchCandidate[]> {
  if (!params.query.trim()) return [];
  const url = `https://www.aparat.com/etc/api/videoBySearch/text/${encodeURIComponent(params.query.trim())}/perpage/10`;
  const data = (await fetchJsonWithTimeout(url, 7000)) as { videobysearch?: Array<Record<string, unknown>> };
  const rows = Array.isArray(data?.videobysearch) ? data.videobysearch : [];
  return rows.slice(0, 10).map((v) => {
    const uid = String(v.uid || '');
    const title = String(v.title || '');
    const channel = String(v.username || '');
    const dur = Number(v.duration);
    return {
      id: `aparat:${uid}`,
      source: 'aparat' as const,
      externalId: uid,
      title,
      artistOrChannel: channel,
      durationSec: Number.isFinite(dur) ? Math.round(dur) : undefined,
      thumbnailUrl: typeof v.big_poster === 'string' ? v.big_poster : typeof v.small_poster === 'string' ? v.small_poster : undefined,
      url: `https://www.aparat.com/v/${encodeURIComponent(uid)}`,
      hasTimedSubtitles: false,
      subtitleLangs: [],
      matchScore: computeMatchScore(params.title, params.artist, title, channel),
      note: 'ویدیوی آپارات شناسایی شد — زیرنویس عمومی عرضه نشده (قابل تبدیل از فایل SRT/VTT)',
    };
  });
}

async function isYtDlpAvailable(): Promise<boolean> {
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

async function searchYouTube(params: { query: string; title: string; artist: string; durationSec?: number }): Promise<SubtitleSearchCandidate[]> {
  const apiKey = process.env.YOUTUBE_API_KEY || '';
  if (apiKey) {
    const qs = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      maxResults: '10',
      q: params.query,
      videoCaption: 'closedCaption',
      key: apiKey,
    });
    const url = `https://www.googleapis.com/youtube/v3/search?${qs.toString()}`;
    const data = (await fetchJsonWithTimeout(url, 8000)) as {
      items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; thumbnails?: { medium?: { url?: string } } } }>;
    };
    return (data.items || [])
      .filter((it) => it.id?.videoId)
      .map((it) => {
        const vid = String(it.id!.videoId);
        const title = String(it.snippet?.title || '');
        const ch = String(it.snippet?.channelTitle || '');
        return {
          id: `youtube:${vid}`,
          source: 'youtube' as const,
          externalId: vid,
          title,
          artistOrChannel: ch,
          thumbnailUrl: it.snippet?.thumbnails?.medium?.url,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
          hasTimedSubtitles: true,
          subtitleLangs: ['fa', 'ar', 'tr', 'az', 'en'],
          matchScore: computeMatchScore(params.title, params.artist, title, ch),
          note: 'دارای زیرنویس (Closed Caption) در یوتیوب',
        };
      });
  }

  // Fallback via yt-dlp JSON search (no shell, safe argument array) when installed on server
  if (await isYtDlpAvailable()) {
    const { stdout } = await execFileAsync(
      'yt-dlp',
      ['--dump-json', '--flat-playlist', '--no-warnings', `ytsearch8:${params.query}`],
      { timeout: 12_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const out: SubtitleSearchCandidate[] = [];
    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      try {
        const row = JSON.parse(line) as Record<string, unknown>;
        const vid = String(row.id || '');
        if (!vid || !/^[a-zA-Z0-9_-]{6,16}$/.test(vid)) continue;
        const title = String(row.title || '');
        const ch = String(row.channel || row.uploader || '');
        const dur = Number(row.duration);
        const diff = params.durationSec && Number.isFinite(dur) ? Math.abs(dur - params.durationSec) : undefined;
        out.push({
          id: `youtube:${vid}`,
          source: 'youtube',
          externalId: vid,
          title,
          artistOrChannel: ch,
          durationSec: Number.isFinite(dur) ? Math.round(dur) : undefined,
          thumbnailUrl: typeof row.thumbnail === 'string' ? row.thumbnail : undefined,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
          hasTimedSubtitles: true, // checked cleanly at extraction time
          subtitleLangs: ['fa', 'ar', 'tr', 'az', 'en'],
          matchScore: computeMatchScore(params.title, params.artist, title, ch, diff),
          note: 'آماده بررسی و استخراج زیرنویس یوتیوب',
        });
      } catch {
        // skip malformed line
      }
    }
    return out;
  }

  throw new Error('کلید YOUTUBE_API_KEY یا ابزار yt-dlp روی سرور فعال نیست.');
}

export async function searchTimedSubtitles(params: {
  query?: string;
  title?: string;
  artist?: string;
  durationSec?: number;
  source?: 'all' | SubtitleSourceKind;
}): Promise<{ results: SubtitleSearchCandidate[]; warnings: string[]; cached: boolean }> {
  const title = String(params.title || '').trim();
  const artist = String(params.artist || '').trim();
  const query = String(params.query || `${artist} ${title}`).trim().slice(0, 140);
  const source = params.source || 'all';
  if (!query) return { results: [], warnings: [], cached: false };

  const cacheKey = `${source}:${query.toLowerCase()}:${title.toLowerCase()}:${artist.toLowerCase()}`;
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() < hit.expiresAt) {
    return { results: hit.results, warnings: hit.warnings, cached: true };
  }

  const tasks: Array<Promise<{ name: string; items: SubtitleSearchCandidate[]; err?: string }>> = [];
  if (source === 'all' || source === 'youtube') {
    tasks.push(
      searchYouTube({ query, title, artist, durationSec: params.durationSec })
        .then((items) => ({ name: 'YouTube', items }))
        .catch((e) => ({ name: 'YouTube', items: [], err: e instanceof Error ? e.message : String(e) })),
    );
  }
  if (source === 'all' || source === 'lrclib') {
    tasks.push(
      searchLrclib({ title: title || query, artist, durationSec: params.durationSec })
        .then((items) => ({ name: 'LRCLIB', items }))
        .catch((e) => ({ name: 'LRCLIB', items: [], err: e instanceof Error ? e.message : String(e) })),
    );
  }
  if (source === 'all' || source === 'aparat') {
    tasks.push(
      searchAparat({ query, title: title || query, artist })
        .then((items) => ({ name: 'Aparat', items }))
        .catch((e) => ({ name: 'Aparat', items: [], err: e instanceof Error ? e.message : String(e) })),
    );
  }

  const settled = await Promise.all(tasks);
  const warnings: string[] = [];
  const combined: SubtitleSearchCandidate[] = [];
  for (const s of settled) {
    if (s.err) warnings.push(`${s.name}: ${s.err}`);
    combined.push(...s.items);
  }

  // Always prioritize timed subtitle matches first, then highest relevance score
  combined.sort((a, b) => {
    if (a.hasTimedSubtitles !== b.hasTimedSubtitles) return a.hasTimedSubtitles ? -1 : 1;
    return b.matchScore - a.matchScore;
  });

  if (searchCache.size > 300) {
    const now = Date.now();
    for (const [k, v] of searchCache) {
      if (now >= v.expiresAt) searchCache.delete(k);
    }
  }
  searchCache.set(cacheKey, {
    expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
    results: combined,
    warnings,
  });

  return { results: combined, warnings, cached: false };
}

export async function extractTimedSubtitleFromYouTube(videoId: string, langHint = 'fa'): Promise<SyncedSubtitleLine[]> {
  if (!/^[a-zA-Z0-9_-]{6,16}$/.test(videoId)) {
    throw new Error('شناسه ویدیوی یوتیوب نامعتبر است.');
  }
  const hasYtDlp = await isYtDlpAvailable();
  if (!hasYtDlp) {
    throw new Error('برای دانلود زیرنویس مستقیم از یوتیوب نیاز به نصب yt-dlp روی سرور است؛ می‌توانید فایل SRT/VTT را مستقیم آپلود یا پیست کنید.');
  }
  const { stdout } = await execFileAsync(
    'yt-dlp',
    [
      '--dump-single-json',
      '--skip-download',
      '--no-warnings',
      `https://www.youtube.com/watch?v=${videoId}`,
    ],
    { timeout: 15_000, maxBuffer: 6 * 1024 * 1024 },
  );
  const info = JSON.parse(stdout) as {
    subtitles?: Record<string, Array<{ ext?: string; url?: string }>>;
    automatic_captions?: Record<string, Array<{ ext?: string; url?: string }>>;
  };
  const preferredLangs = [langHint, 'fa', 'ar', 'tr', 'az', 'en'];
  const pickTrack = (bucket?: Record<string, Array<{ ext?: string; url?: string }>>) => {
    if (!bucket) return null;
    for (const l of preferredLangs) {
      const tracks = bucket[l];
      if (!Array.isArray(tracks)) continue;
      const json3 = tracks.find((t) => t.ext === 'json3' && t.url);
      if (json3?.url) return { url: json3.url, lang: l };
      const vtt = tracks.find((t) => t.ext === 'vtt' && t.url);
      if (vtt?.url) return { url: vtt.url, lang: l };
      const srv = tracks.find((t) => (t.ext === 'srv1' || t.ext === 'ttml') && t.url);
      if (srv?.url) return { url: srv.url, lang: l };
    }
    return null;
  };
  const chosen = pickTrack(info.subtitles) || pickTrack(info.automatic_captions);
  if (!chosen) {
    throw new Error('این ویدیو هیچ زیرنویس زمان‌دار قابل استخراجی ندارد.');
  }
  if (!isAllowedSubtitleUrl(chosen.url)) {
    throw new Error('آدرس زیرنویس یوتیوب خارج از دامنه مجاز است.');
  }
  const res = await fetch(chosen.url, { headers: { 'User-Agent': 'KhimeSubtitleStudio/1.0' } });
  if (!res.ok) throw new Error(`خطا در دریافت زیرنویس (${res.status})`);
  const rawBody = await res.text();
  const parsed = parseAnySubtitleToSyncedLines(rawBody, chosen.lang);
  if (parsed.lines.length === 0) {
    throw new Error('محتوای زیرنویس دریافتی خالی یا بدون زمان‌بندی معتبر بود.');
  }
  return parsed.lines;
}

export async function extractTimedSubtitleFromLrclib(id: string, langHint = 'fa'): Promise<SyncedSubtitleLine[]> {
  if (!/^\d+$/.test(id)) throw new Error('شناسه LRCLIB نامعتبر است.');
  const url = `https://lrclib.net/api/get/${encodeURIComponent(id)}`;
  const data = (await fetchJsonWithTimeout(url, 7000)) as { syncedLyrics?: string };
  if (!data?.syncedLyrics) {
    throw new Error('این رکورد LRCLIB فقط متن ساده دارد و زمان‌بندی ثانیه‌ای ندارد.');
  }
  const parsed = parseAnySubtitleToSyncedLines(data.syncedLyrics, langHint);
  if (parsed.lines.length === 0) throw new Error('زمان‌بندی معتبر در فایل LRC یافت نشد.');
  return parsed.lines;
}
