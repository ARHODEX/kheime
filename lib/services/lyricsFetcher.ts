/**
 * Lyrics settings, URL builders, and safe native HTTPS fetcher for LRCLIB (https://lrclib.net/docs)
 * and optional lyrics.ovh fallback. No shell execution or hardcoded proxies.
 */

export type LyricsFetchStatus = 'success' | 'not_found' | 'timeout' | 'parse_error' | 'error';

export type LyricsRoute = {
  id: string;
  label: string;
  enabled: boolean;
  template: string;
};

export type LrclibLookupMode = 'get' | 'search';

export type LyricsSettingsDoc = {
  lyricsFetcherEnabled: boolean;
  /** LRCLIB lookup order, e.g. ['get', 'search'] — each step uses its own API path. */
  lyricsLrclibOrder: LrclibLookupMode[];
  /** Ordered routes (kept for backwards compatibility with stored settings). */
  lyricsRoutes: LyricsRoute[];
  lyricsConnectTimeout: number;
  lyricsMaxTime: number;
  lyricsProviderBaseUrl: string;
  /** Attempts per route before switching to the next (1–3). */
  lyricsAttemptsPerRoute: number;
  lyricsFallbackOvhEnabled: boolean;
  /** lyrics.ovh: …/v1/{artist}/{title} */
  lyricsOvhBaseUrl: string;
  /** @deprecated migrated to lyricsRoutes */
  lyricsCommandTemplate?: string;
  lyricsUseProxychains?: boolean;
  lyricsMaxRetries?: number;
  lyricsSkipOnError?: boolean;
};

export const LRCLIB_USER_AGENT = 'KhimeApp/0.4.6 (https://khime.ir)';

const ALLOWED_LYRICS_HOSTS = new Set([
  'lrclib.net',
  'www.lrclib.net',
  'api.lyrics.ovh',
]);

export function validateSafeLyricsHttpsUrl(rawUrl: string, extraAllowedOrigin?: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host) return null;
  // Block loopback, private IPv4/IPv6 ranges, and link-local hosts
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '::1' ||
    host.startsWith('[::1]') ||
    host.startsWith('[fe80:') ||
    host.startsWith('[fc') ||
    host.startsWith('[fd') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host)
  ) {
    return null;
  }
  if (ALLOWED_LYRICS_HOSTS.has(host)) return parsed.toString();
  if (extraAllowedOrigin) {
    try {
      const extra = new URL(extraAllowedOrigin);
      if (extra.protocol === 'https:' && extra.hostname.toLowerCase() === host) {
        return parsed.toString();
      }
    } catch {
      /* ignore invalid extra origin */
    }
  }
  return null;
}

export const DEFAULT_LYRICS_ROUTES = (_connect = 8, _max = 15): LyricsRoute[] => [
  {
    id: 'direct',
    label: 'Direct HTTPS (LRCLIB)',
    enabled: true,
    template: 'direct-https',
  },
];

export const DEFAULT_LYRICS_LRCLIB_ORDER: LrclibLookupMode[] = ['get', 'search'];

export const DEFAULT_LYRICS_SETTINGS = (): LyricsSettingsDoc => ({
  lyricsFetcherEnabled: true,
  lyricsLrclibOrder: [...DEFAULT_LYRICS_LRCLIB_ORDER],
  lyricsRoutes: DEFAULT_LYRICS_ROUTES(8, 15),
  lyricsConnectTimeout: 8,
  lyricsMaxTime: 15,
  lyricsProviderBaseUrl: 'https://lrclib.net/api/search',
  lyricsAttemptsPerRoute: 1,
  lyricsFallbackOvhEnabled: true,
  lyricsOvhBaseUrl: 'https://api.lyrics.ovh/v1',
});

export type LyricsTemplateVars = {
  url: string;
  trackName: string;
  artistName: string;
  encodedTrackName: string;
  encodedArtistName: string;
};

export function buildLyricsOvhUrl(
  trackName: string,
  artistName: string,
  baseUrl?: string,
): string {
  const base = (baseUrl || DEFAULT_LYRICS_SETTINGS().lyricsOvhBaseUrl).replace(/\/$/, '');
  const artist = encodeURIComponent(String(artistName || '').trim() || 'Unknown');
  const track = encodeURIComponent(String(trackName || '').trim() || 'Unknown');
  return `${base}/${artist}/${track}`;
}

export function lrclibApiRootFromProviderBase(baseUrl: string): string {
  const raw = (baseUrl || DEFAULT_LYRICS_SETTINGS().lyricsProviderBaseUrl).trim();
  const withoutQuery = raw.split('?')[0]!.replace(/\/$/, '');
  if (/\/search$/i.test(withoutQuery)) return withoutQuery.replace(/\/search$/i, '');
  if (/\/get$/i.test(withoutQuery)) return withoutQuery.replace(/\/get$/i, '');
  return withoutQuery.replace(/\/api\/?$/i, '') + '/api';
}

export function buildLrclibSearchUrl(
  baseUrl: string,
  trackName: string,
  artistName: string,
  albumName?: string,
): string {
  const root = lrclibApiRootFromProviderBase(baseUrl);
  const q = new URLSearchParams();
  if (trackName.trim()) q.set('track_name', trackName.trim());
  if (artistName.trim()) q.set('artist_name', artistName.trim());
  if (albumName && albumName.trim()) q.set('album_name', albumName.trim());
  return `${root}/search?${q.toString()}`;
}

/** Keyword search fallback (`?q=...`) — ideal when artist is Persian or metadata differs. */
export function buildLrclibQuerySearchUrl(baseUrl: string, query: string): string {
  const root = lrclibApiRootFromProviderBase(baseUrl);
  const q = new URLSearchParams();
  q.set('q', query.trim());
  return `${root}/search?${q.toString()}`;
}

/** Direct track lookup per https://lrclib.net/docs — accepts optional album_name and duration. */
export function buildLrclibGetUrl(
  baseUrl: string,
  trackName: string,
  artistName: string,
  opts?: { albumName?: string; durationSec?: number },
): string {
  const root = lrclibApiRootFromProviderBase(baseUrl);
  const q = new URLSearchParams();
  q.set('track_name', trackName.trim());
  q.set('artist_name', artistName.trim());
  if (opts?.albumName && opts.albumName.trim()) {
    q.set('album_name', opts.albumName.trim());
  }
  if (opts?.durationSec && Number.isFinite(opts.durationSec) && opts.durationSec > 0) {
    q.set('duration', String(Math.round(opts.durationSec)));
  }
  return `${root}/get?${q.toString()}`;
}

export function lrclibUrlForMode(
  mode: LrclibLookupMode,
  providerBaseUrl: string,
  trackName: string,
  artistName: string,
  opts?: { albumName?: string; durationSec?: number },
): string {
  return mode === 'get'
    ? buildLrclibGetUrl(providerBaseUrl, trackName, artistName, opts)
    : buildLrclibSearchUrl(providerBaseUrl, trackName, artistName, opts?.albumName);
}

export function normalizeLrclibOrder(raw: unknown): LrclibLookupMode[] {
  if (!Array.isArray(raw)) return [...DEFAULT_LYRICS_LRCLIB_ORDER];
  const out: LrclibLookupMode[] = [];
  for (const item of raw) {
    if (item === 'get' || item === 'search') {
      if (!out.includes(item)) out.push(item);
    }
  }
  return out.length ? out : [...DEFAULT_LYRICS_LRCLIB_ORDER];
}

export function buildLyricsTemplateVars(
  trackName: string,
  artistName: string,
  providerBaseUrl?: string,
): LyricsTemplateVars {
  const tn = String(trackName || '').trim();
  const an = String(artistName || '').trim();
  return {
    url: buildLrclibSearchUrl(providerBaseUrl || DEFAULT_LYRICS_SETTINGS().lyricsProviderBaseUrl, tn, an),
    trackName: tn,
    artistName: an,
    encodedTrackName: encodeURIComponent(tn),
    encodedArtistName: encodeURIComponent(an),
  };
}

export function escapeForShellDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`');
}

export function escapeForShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "'\\''");
}

export function renderLyricsCommandTemplate(
  template: string,
  vars: LyricsTemplateVars,
): string {
  const map: Record<string, string> = {
    url: vars.url,
    trackName: vars.trackName,
    artistName: vars.artistName,
    encodedTrackName: vars.encodedTrackName,
    encodedArtistName: vars.encodedArtistName,
  };

  let out = String(template || '');
  for (const [key, raw] of Object.entries(map)) {
    const re = new RegExp(`(['"])\\s*\\{\\{${key}\\}\\}\\s*\\1|\\{\\{${key}\\}\\}`, 'g');
    out = out.replace(re, (_match, quote?: string) => {
      if (quote === '"') return `"${escapeForShellDoubleQuoted(raw)}"`;
      if (quote === "'") return `'${escapeForShellSingleQuoted(raw)}'`;
      return `'${escapeForShellSingleQuoted(raw)}'`;
    });
  }
  return out;
}

const PREVIEW_MAX = 2000;

export function previewText(s: string, max = PREVIEW_MAX): string {
  const t = String(s ?? '');
  if (t.length <= max) return t;
  return t.slice(0, max) + '…';
}

export type LyricsFetchExecResult = {
  status: LyricsFetchStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutPreview: string;
  stderrPreview: string;
  durationMs: number;
  resultCount: number;
  errorMessage: string | null;
  parsedJson: unknown;
};

export type LyricsResponseFormat = 'lrclib' | 'ovh';

export function extractOvhLyricsText(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const rec = parsed as { lyrics?: unknown; error?: unknown };
  if (rec.error != null && String(rec.error).trim()) return null;
  const text = String(rec.lyrics ?? '').trim();
  return text || null;
}

export function classifyLyricsFetchOutput(
  exitCode: number | null,
  stdout: string,
  stderr: string,
  format: LyricsResponseFormat = 'lrclib',
): Pick<LyricsFetchExecResult, 'status' | 'resultCount' | 'errorMessage' | 'parsedJson'> {
  const errJoined = `${stderr}\n${stdout}`.toLowerCase();
  const timeoutHints = [
    'operation timed out',
    'ssl connection timeout',
    'connection timed out',
    'timed out',
    'timeout was reached',
  ];
  const sslHints = ['ssl_connect', 'ssl_error', 'openssl', 'certificate', 'tls'];

  if (exitCode === 28 || timeoutHints.some((h) => errJoined.includes(h))) {
    return {
      status: 'timeout',
      resultCount: 0,
      errorMessage: previewText(stderr || stdout || 'Request timed out', 500),
      parsedJson: null,
    };
  }

  if (
    exitCode === 35 ||
    exitCode === 60 ||
    sslHints.some((h) => errJoined.includes(h))
  ) {
    return {
      status: 'error',
      resultCount: 0,
      errorMessage: previewText(
        stderr || stdout || 'SSL connection failed (try another route)',
        500,
      ),
      parsedJson: null,
    };
  }

  if (exitCode !== 0 && exitCode !== null) {
    return {
      status: 'error',
      resultCount: 0,
      errorMessage: previewText(stderr || `curl exited with code ${exitCode}`, 500),
      parsedJson: null,
    };
  }

  const trimmed = stdout.trim();
  if (!trimmed) {
    return {
      status: 'not_found',
      resultCount: 0,
      errorMessage: 'Empty response from lyrics provider.',
      parsedJson: null,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      status: 'parse_error',
      resultCount: 0,
      errorMessage: 'Response was not valid JSON.',
      parsedJson: null,
    };
  }

  if (format === 'ovh') {
    const lyrics = extractOvhLyricsText(parsed);
    if (lyrics) {
      return {
        status: 'success',
        resultCount: 1,
        errorMessage: null,
        parsedJson: parsed,
      };
    }
    const err =
      parsed && typeof parsed === 'object' && 'error' in (parsed as object)
        ? String((parsed as { error?: unknown }).error ?? '').trim()
        : '';
    return {
      status: 'not_found',
      resultCount: 0,
      errorMessage: err || null,
      parsedJson: parsed,
    };
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return {
        status: 'not_found',
        resultCount: 0,
        errorMessage: null,
        parsedJson: parsed,
      };
    }
    return {
      status: 'success',
      resultCount: parsed.length,
      errorMessage: null,
      parsedJson: parsed,
    };
  }

  if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    const hasLyrics =
      !!String(rec.syncedLyrics ?? '').trim() || !!String(rec.plainLyrics ?? '').trim();
    if (hasLyrics) {
      return {
        status: 'success',
        resultCount: 1,
        errorMessage: null,
        parsedJson: parsed,
      };
    }
    const msg = String(rec.message ?? rec.error ?? '').trim();
    return {
      status: 'not_found',
      resultCount: 0,
      errorMessage: msg || null,
      parsedJson: parsed,
    };
  }

  return {
    status: 'not_found',
    resultCount: 0,
    errorMessage: null,
    parsedJson: parsed,
  };
}

export function isRetryableFetchStatus(status: LyricsFetchStatus): boolean {
  return status === 'timeout' || status === 'error' || status === 'parse_error';
}

export function maskSecretsInCommand(cmd: string): string {
  return cmd
    .replace(/(https?:\/\/)([^@\s]+)@/gi, '$1***@')
    .replace(/(socks5h?:\/\/)([^@\s]+)@/gi, '$1***@');
}

export type LyricsRouteAttempt = {
  routeId: string;
  routeLabel: string;
  attempt: number;
  renderedCommand: string;
  result: LyricsFetchExecResult;
};

export type LyricsRouteFetchOutcome = {
  result: LyricsFetchExecResult;
  routeId: string;
  routeLabel: string;
  rendered: string;
  commandTemplate: string;
  attempts: LyricsRouteAttempt[];
};

export function getEnabledRoutes(settings: LyricsSettingsDoc): LyricsRoute[] {
  return (settings.lyricsRoutes || []).filter((r) => r.enabled && r.template?.trim());
}

export function phaseMessageForRoute(
  route: LyricsRoute,
  attempt: number,
  attemptsPerRoute: number,
  isFirst: boolean,
): string {
  const tryLabel =
    attemptsPerRoute > 1 ? `${route.label} (try ${attempt}/${attemptsPerRoute})` : route.label;
  if (isFirst) return `Connecting via ${tryLabel}…`;
  return `Switching to ${tryLabel}…`;
}

export function phaseMessageAfterFailure(
  failed: LyricsRoute,
  next: LyricsRoute | null,
  err?: string | null,
): string {
  const hint = err ? ` (${previewText(err, 80)})` : '';
  if (next) return `${failed.label} failed${hint} — trying ${next.label}…`;
  return `${failed.label} failed${hint}`;
}

/**
 * Perform a safe direct HTTPS request to LRCLIB or lyrics.ovh using native fetch().
 * Enforces strict HTTPS allowlist / private-IP blocking and AbortController timeout.
 */
export async function fetchLyricsUrlDirect(opts: {
  url: string;
  maxTimeSec?: number;
  responseFormat?: LyricsResponseFormat;
  extraAllowedOrigin?: string;
}): Promise<LyricsFetchExecResult> {
  const started = Date.now();
  const safeUrl = validateSafeLyricsHttpsUrl(opts.url, opts.extraAllowedOrigin);
  if (!safeUrl) {
    return {
      status: 'error',
      exitCode: null,
      stdout: '',
      stderr: 'Blocked unsafe or disallowed lyrics provider URL.',
      stdoutPreview: '',
      stderrPreview: 'Blocked unsafe or disallowed lyrics provider URL.',
      durationMs: Date.now() - started,
      resultCount: 0,
      errorMessage: 'آدرس سرویس لیریکس نامعتبر یا غیرمجاز است.',
      parsedJson: null,
    };
  }

  const timeoutMs = Math.max(2000, Math.min(30000, Math.round((opts.maxTimeSec || 12) * 1000)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(safeUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': LRCLIB_USER_AGENT,
      },
      redirect: 'error',
      signal: controller.signal,
    });
    const body = await resp.text();
    const durationMs = Date.now() - started;

    if (resp.status === 404) {
      return {
        status: 'not_found',
        exitCode: 0,
        stdout: body,
        stderr: '',
        stdoutPreview: previewText(body),
        stderrPreview: '',
        durationMs,
        resultCount: 0,
        errorMessage: null,
        parsedJson: null,
      };
    }

    if (!resp.ok) {
      const errMsg = `HTTP ${resp.status}`;
      return {
        status: resp.status >= 500 ? 'error' : 'not_found',
        exitCode: resp.status,
        stdout: body,
        stderr: errMsg,
        stdoutPreview: previewText(body),
        stderrPreview: errMsg,
        durationMs,
        resultCount: 0,
        errorMessage: errMsg,
        parsedJson: null,
      };
    }

    const classified = classifyLyricsFetchOutput(0, body, '', opts.responseFormat || 'lrclib');
    return {
      status: classified.status,
      exitCode: 0,
      stdout: body,
      stderr: '',
      stdoutPreview: previewText(body),
      stderrPreview: '',
      durationMs,
      resultCount: classified.resultCount,
      errorMessage: classified.errorMessage,
      parsedJson: classified.parsedJson,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      String((err as { code?: string })?.code || '') === 'ABORT_ERR';
    const message = isAbort
      ? 'Request timed out'
      : err instanceof Error
        ? err.message
        : String(err);
    return {
      status: isAbort ? 'timeout' : 'error',
      exitCode: null,
      stdout: '',
      stderr: message,
      stdoutPreview: '',
      stderrPreview: previewText(message, 500),
      durationMs,
      resultCount: 0,
      errorMessage: message,
      parsedJson: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Direct HTTPS lyrics fetch (LRCLIB / lyrics.ovh) with retry and phase callbacks. */
export async function fetchLyricsWithRoutes(opts: {
  settings: LyricsSettingsDoc;
  vars: LyricsTemplateVars;
  onPhase?: (message: string) => void;
  responseFormat?: LyricsResponseFormat;
}): Promise<LyricsRouteFetchOutcome> {
  const { settings, vars, onPhase, responseFormat = 'lrclib' } = opts;
  const maxTimeSec = Math.max(5, Math.min(30, settings.lyricsMaxTime || 15));
  const attemptsPerRoute = Math.max(1, Math.min(3, settings.lyricsAttemptsPerRoute || 1));
  const extraAllowedOrigin =
    responseFormat === 'ovh' ? settings.lyricsOvhBaseUrl : settings.lyricsProviderBaseUrl;
  const attempts: LyricsRouteAttempt[] = [];
  let lastResult: LyricsFetchExecResult | null = null;

  for (let attempt = 1; attempt <= attemptsPerRoute; attempt++) {
    onPhase?.(
      attempt === 1
        ? `در حال دریافت متن از ${responseFormat === 'ovh' ? 'lyrics.ovh' : 'LRCLIB'}…`
        : `تلاش مجدد (${attempt}/${attemptsPerRoute})…`,
    );
    const result = await fetchLyricsUrlDirect({
      url: vars.url,
      maxTimeSec,
      responseFormat,
      extraAllowedOrigin,
    });
    lastResult = result;
    attempts.push({
      routeId: 'direct',
      routeLabel: 'Direct HTTPS',
      attempt,
      renderedCommand: vars.url,
      result,
    });
    if (result.status === 'success' || result.status === 'not_found') {
      break;
    }
    if (!isRetryableFetchStatus(result.status)) {
      break;
    }
  }

  return {
    result:
      lastResult || {
        status: 'error',
        exitCode: null,
        stdout: '',
        stderr: '',
        stdoutPreview: '',
        stderrPreview: '',
        durationMs: 0,
        resultCount: 0,
        errorMessage: 'Lyrics fetch failed.',
        parsedJson: null,
      },
    routeId: 'direct',
    routeLabel: 'Direct HTTPS',
    rendered: vars.url,
    commandTemplate: 'direct-https',
    attempts,
  };
}

export type LyricsFetchLogDoc = {
  userId: string;
  username: string;
  trackName: string;
  artistName: string;
  url: string;
  commandTemplate: string;
  renderedCommand: string;
  routeLabel?: string;
  status: LyricsFetchStatus;
  resultCount: number;
  exitCode: number | null;
  stdoutPreview: string;
  stderrPreview: string;
  errorMessage: string | null;
  durationMs: number;
  createdAt: number;
  source: 'sync' | 'test' | 'ovh';
};

export type LyricsUserStats = {
  lyricsFetchAttempts: number;
  lyricsFetchedSuccess: number;
  lyricsNotFound: number;
  lyricsFetchErrors: number;
  lastLyricsFetchAt: number | null;
};

export type LyricsFetchStatsDoc = {
  totals: {
    attempts: number;
    success: number;
    failed: number;
    not_found: number;
    timeout: number;
    parse_error: number;
    error: number;
  };
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  byUser: Record<string, LyricsUserStats>;
  topErrors: Array<{ trackName: string; artistName: string; count: number; lastAt: number }>;
};

export function emptyLyricsFetchStats(): LyricsFetchStatsDoc {
  return {
    totals: {
      attempts: 0,
      success: 0,
      failed: 0,
      not_found: 0,
      timeout: 0,
      parse_error: 0,
      error: 0,
    },
    lastSuccessAt: null,
    lastErrorAt: null,
    byUser: {},
    topErrors: [],
  };
}

function normalizeRoutes(
  raw: unknown,
  connect: number,
  max: number,
): LyricsRoute[] {
  if (!Array.isArray(raw)) return DEFAULT_LYRICS_ROUTES(connect, max);
  const out: LyricsRoute[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as LyricsRoute;
    const id = String(r.id || '').trim() || `route-${out.length + 1}`;
    const label = String(r.label || id).trim();
    const template = String(r.template || '').trim();
    if (!template) continue;
    out.push({
      id,
      label,
      enabled: r.enabled !== false,
      template,
    });
  }
  return out.length ? out : DEFAULT_LYRICS_ROUTES(connect, max);
}

export function mergeLyricsSettings(raw: Partial<LyricsSettingsDoc> | null | undefined): LyricsSettingsDoc {
  const d = DEFAULT_LYRICS_SETTINGS();
  if (!raw || typeof raw !== 'object') return d;

  const connect = clampNum(raw.lyricsConnectTimeout, 1, 120, d.lyricsConnectTimeout);
  const max = clampNum(raw.lyricsMaxTime, 5, 300, d.lyricsMaxTime);

  let routes: LyricsRoute[];
  if (Array.isArray(raw.lyricsRoutes) && raw.lyricsRoutes.length > 0) {
    routes = normalizeRoutes(raw.lyricsRoutes, connect, max);
  } else if (typeof raw.lyricsCommandTemplate === 'string' && raw.lyricsCommandTemplate.trim()) {
    routes = [
      {
        id: 'legacy',
        label: 'Custom',
        enabled: true,
        template: raw.lyricsCommandTemplate.trim(),
      },
      ...DEFAULT_LYRICS_ROUTES(connect, max).filter((r) => r.id !== 'legacy'),
    ];
  } else {
    routes = DEFAULT_LYRICS_ROUTES(connect, max);
  }

  return {
    lyricsFetcherEnabled: raw.lyricsFetcherEnabled !== false,
    lyricsLrclibOrder: normalizeLrclibOrder(raw.lyricsLrclibOrder),
    lyricsRoutes: routes,
    lyricsConnectTimeout: connect,
    lyricsMaxTime: max,
    lyricsProviderBaseUrl:
      typeof raw.lyricsProviderBaseUrl === 'string' && raw.lyricsProviderBaseUrl.trim()
        ? raw.lyricsProviderBaseUrl.trim()
        : d.lyricsProviderBaseUrl,
    lyricsAttemptsPerRoute: clampNum(raw.lyricsAttemptsPerRoute, 1, 3, d.lyricsAttemptsPerRoute),
    lyricsFallbackOvhEnabled: raw.lyricsFallbackOvhEnabled !== false,
    lyricsOvhBaseUrl:
      typeof raw.lyricsOvhBaseUrl === 'string' && raw.lyricsOvhBaseUrl.trim()
        ? raw.lyricsOvhBaseUrl.trim()
        : d.lyricsOvhBaseUrl,
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function describeCommandMode(template: string): string {
  const t = template.toLowerCase();
  if (t.includes('proxychains')) return 'proxychains';
  if (t.includes('socks5')) return 'SOCKS proxy';
  if (/\s-x\s+http/.test(t) || t.includes('-x http')) return 'HTTP proxy';
  return 'direct';
}

export function validateLyricsCommandTemplate(template: string): string | null {
  const t = String(template || '').trim();
  if (!t) return 'Command template cannot be empty.';
  if (t.length > 4000) return 'Command template is too long (max 4000 chars).';
  if (!t.includes('{{url}}')) return 'Template must include {{url}}.';
  const banned = [
    /;\s*rm\s/i,
    /\brm\s+-rf\b/i,
    /\bmkfs\b/i,
    />\s*\/dev\//i,
    /\|\s*sh\b/i,
    /\$\(/,
    /`[^`]*`/,
  ];
  for (const re of banned) {
    if (re.test(t)) return 'Template contains disallowed shell constructs.';
  }
  return null;
}

export function validateLyricsRoutes(routes: LyricsRoute[]): string | null {
  const enabled = getEnabledRoutes({ ...DEFAULT_LYRICS_SETTINGS(), lyricsRoutes: routes });
  if (enabled.length === 0) return 'Enable at least one fetch route.';
  for (const r of enabled) {
    const err = validateLyricsCommandTemplate(r.template);
    if (err) return `${r.label}: ${err}`;
  }
  return null;
}

export type ExecuteLyricsFetchOpts = {
  url: string;
  route: LyricsRoute;
  maxTimeSec: number;
  responseFormat?: LyricsResponseFormat;
};

export async function executeLyricsFetchCommand(
  opts: ExecuteLyricsFetchOpts,
): Promise<LyricsFetchExecResult> {
  return fetchLyricsUrlDirect({
    url: opts.url,
    maxTimeSec: opts.maxTimeSec,
    responseFormat: opts.responseFormat,
  });
}

/** @deprecated use DEFAULT_LYRICS_ROUTES */
export const DEFAULT_LYRICS_COMMAND_TEMPLATE = DEFAULT_LYRICS_ROUTES(8, 15)[0]!.template;
