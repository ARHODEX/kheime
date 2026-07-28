/**
 * Lyrics settings types and URL helpers. External fetch (LRCLIB / proxy) is disabled —
 * manual lyrics via GET/PUT /api/lyrics still work.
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
  /** Ordered routes tried until one succeeds or all fail. */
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

const curlTemplate = (extra: string, connect: number, max: number) =>
  `curl -sS -L ${extra}--connect-timeout ${connect} --max-time ${max} '{{url}}'`.replace(
    /\s+/g,
    ' ',
  );

export const DEFAULT_LYRICS_ROUTES = (connect = 8, max = 15): LyricsRoute[] => [
  {
    id: 'direct',
    label: 'Direct',
    enabled: true,
    template: curlTemplate('', connect, max),
  },
  {
    id: 'socks',
    label: 'SOCKS proxy',
    enabled: true,
    template: curlTemplate('-x socks5h://188.121.103.238:40808 ', connect, max),
  },
  {
    id: 'proxychains',
    label: 'Proxychains',
    enabled: false,
    template: `proxychains4 -q curl -sS -L --connect-timeout ${connect} --max-time ${max} '{{url}}'`,
  },
];

export const DEFAULT_LYRICS_LRCLIB_ORDER: LrclibLookupMode[] = ['get', 'search'];

export const DEFAULT_LYRICS_SETTINGS = (): LyricsSettingsDoc => ({
  lyricsFetcherEnabled: false,
  lyricsLrclibOrder: [...DEFAULT_LYRICS_LRCLIB_ORDER],
  lyricsRoutes: DEFAULT_LYRICS_ROUTES(8, 15).map((r) => ({ ...r, enabled: false })),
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
): string {
  const root = lrclibApiRootFromProviderBase(baseUrl);
  const q = new URLSearchParams();
  q.set('track_name', trackName);
  q.set('artist_name', artistName);
  return `${root}/search?${q.toString()}`;
}

/** Direct track lookup — often finds synced lyrics when search misses. */
export function buildLrclibGetUrl(
  baseUrl: string,
  trackName: string,
  artistName: string,
): string {
  const root = lrclibApiRootFromProviderBase(baseUrl);
  const q = new URLSearchParams();
  q.set('track_name', trackName);
  q.set('artist_name', artistName);
  return `${root}/get?${q.toString()}`;
}

export function lrclibUrlForMode(
  mode: LrclibLookupMode,
  providerBaseUrl: string,
  trackName: string,
  artistName: string,
): string {
  return mode === 'get'
    ? buildLrclibGetUrl(providerBaseUrl, trackName, artistName)
    : buildLrclibSearchUrl(providerBaseUrl, trackName, artistName);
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

/** External lyrics fetch removed — always disabled. */
export async function fetchLyricsWithRoutes(opts: {
  settings: LyricsSettingsDoc;
  vars: LyricsTemplateVars;
  onPhase?: (message: string) => void;
  responseFormat?: LyricsResponseFormat;
}): Promise<LyricsRouteFetchOutcome> {
  opts.onPhase?.('دریافت خودکار شعر غیرفعال است.');
  const empty: LyricsFetchExecResult = {
    status: 'error',
    exitCode: null,
    stdout: '',
    stderr: '',
    stdoutPreview: '',
    stderrPreview: '',
    durationMs: 0,
    resultCount: 0,
    errorMessage: 'External lyrics fetch is disabled.',
    parsedJson: null,
  };
  return {
    result: empty,
    routeId: '',
    routeLabel: 'disabled',
    rendered: '',
    commandTemplate: '',
    attempts: [],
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
  _opts: ExecuteLyricsFetchOpts,
): Promise<LyricsFetchExecResult> {
  return {
    status: 'error',
    exitCode: null,
    stdout: '',
    stderr: '',
    stdoutPreview: '',
    stderrPreview: '',
    durationMs: 0,
    resultCount: 0,
    errorMessage: 'External lyrics fetch is disabled.',
    parsedJson: null,
  };
}

/** @deprecated use DEFAULT_LYRICS_ROUTES */
export const DEFAULT_LYRICS_COMMAND_TEMPLATE = DEFAULT_LYRICS_ROUTES(8, 15)[0]!.template;
