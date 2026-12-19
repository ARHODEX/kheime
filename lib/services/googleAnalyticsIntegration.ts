import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const CONFIG_DOC_ID = 'google_analytics_config_v1';
const CACHE_TTL_MS = 15 * 60 * 1000;

export interface GoogleAnalyticsStoredConfig {
  gscSiteUrl: string;
  ga4PropertyId: string;
  ga4MeasurementId: string;
  syncEnabled: boolean;
  lastSyncAt: number | null;
  lastSyncError: string | null;
  cachedGsc: {
    fetchedAt: number;
    from: string;
    to: string;
    totals: { clicks: number; impressions: number; ctr: number; position: number };
    topQueries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>;
    topPages: Array<{ page: string; clicks: number; impressions: number; ctr: number; position: number }>;
    daily: Array<{ date: string; clicks: number; impressions: number }>;
  } | null;
  cachedGa4: {
    fetchedAt: number;
    from: string;
    to: string;
    totals: { sessions: number; activeUsers: number; newUsers: number; screenPageViews: number; engagementRate: number };
    topSources: Array<{ channel: string; sessions: number; users: number }>;
    topCountries: Array<{ country: string; users: number }>;
  } | null;
}

const DEFAULT_CONFIG: GoogleAnalyticsStoredConfig = {
  gscSiteUrl: '',
  ga4PropertyId: '',
  ga4MeasurementId: '',
  syncEnabled: false,
  lastSyncAt: null,
  lastSyncError: null,
  cachedGsc: null,
  cachedGa4: null,
};

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function getCredentialMode(): {
  configured: boolean;
  mode: 'service_account' | 'oauth_refresh' | 'none';
  missingEnv: string[];
} {
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON && process.env.GOOGLE_SERVICE_ACCOUNT_JSON.trim().startsWith('{')) {
    return { configured: true, mode: 'service_account', missingEnv: [] };
  }
  const hasOAuth =
    Boolean(process.env.GOOGLE_CLIENT_ID?.trim()) &&
    Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim()) &&
    Boolean(process.env.GOOGLE_REFRESH_TOKEN?.trim());
  if (hasOAuth) {
    return { configured: true, mode: 'oauth_refresh', missingEnv: [] };
  }
  return {
    configured: false,
    mode: 'none',
    missingEnv: [
      'GOOGLE_SERVICE_ACCOUNT_JSON',
      'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN',
    ],
  };
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function fetchGoogleAccessToken(): Promise<string> {
  const mode = getCredentialMode();
  if (mode.mode === 'service_account') {
    const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
    const creds = JSON.parse(raw) as ServiceAccountCreds;
    if (!creds.client_email || !creds.private_key) {
      throw new Error('service_account_invalid');
    }
    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const scope = [
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
    ].join(' ');
    const claim = base64Url(
      JSON.stringify({
        iss: creds.client_email,
        scope,
        aud: creds.token_uri || 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    );
    const unsigned = `${header}.${claim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const sig = base64Url(signer.sign(creds.private_key));
    const assertion = `${unsigned}.${sig}`;

    const resp = await fetch(creds.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
    if (!resp.ok || !json.access_token) {
      throw new Error(json.error_description || json.error || 'google_token_exchange_failed');
    }
    return json.access_token;
  }

  if (mode.mode === 'oauth_refresh') {
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
        refresh_token: process.env.GOOGLE_REFRESH_TOKEN || '',
        grant_type: 'refresh_token',
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
    if (!resp.ok || !json.access_token) {
      throw new Error(json.error_description || json.error || 'google_oauth_refresh_failed');
    }
    return json.access_token;
  }

  throw new Error('missing_google_credentials');
}

export async function loadGoogleConfig(store: MontiboxDataStore): Promise<GoogleAnalyticsStoredConfig> {
  const saved = await store.loadAppDocument<Partial<GoogleAnalyticsStoredConfig>>(CONFIG_DOC_ID).catch(() => null);
  return {
    gscSiteUrl: String(saved?.gscSiteUrl || process.env.GSC_SITE_URL || '').trim(),
    ga4PropertyId: String(saved?.ga4PropertyId || process.env.GA4_PROPERTY_ID || '').trim(),
    ga4MeasurementId: String(saved?.ga4MeasurementId || process.env.GA4_MEASUREMENT_ID || '').trim(),
    syncEnabled: Boolean(saved?.syncEnabled),
    lastSyncAt: typeof saved?.lastSyncAt === 'number' ? saved.lastSyncAt : null,
    lastSyncError: saved?.lastSyncError ? String(saved.lastSyncError) : null,
    cachedGsc: saved?.cachedGsc || null,
    cachedGa4: saved?.cachedGa4 || null,
  };
}

export async function saveGoogleConfig(
  store: MontiboxDataStore,
  patch: { gscSiteUrl?: string; ga4PropertyId?: string; ga4MeasurementId?: string; syncEnabled?: boolean },
): Promise<GoogleAnalyticsStoredConfig> {
  const cur = await loadGoogleConfig(store);
  const gscSiteUrl =
    patch.gscSiteUrl !== undefined ? String(patch.gscSiteUrl).trim().slice(0, 240) : cur.gscSiteUrl;
  const ga4PropertyId =
    patch.ga4PropertyId !== undefined ? String(patch.ga4PropertyId).replace(/[^\d]/g, '').slice(0, 32) : cur.ga4PropertyId;
  const ga4MeasurementId =
    patch.ga4MeasurementId !== undefined ? String(patch.ga4MeasurementId).trim().slice(0, 32) : cur.ga4MeasurementId;

  if (gscSiteUrl && !gscSiteUrl.startsWith('https://') && !gscSiteUrl.startsWith('http://') && !gscSiteUrl.startsWith('sc-domain:')) {
    throw new Error('invalid_gsc_site_url');
  }
  if (ga4MeasurementId && !/^G-[A-Z0-9]+$/i.test(ga4MeasurementId)) {
    throw new Error('invalid_ga4_measurement_id');
  }

  const next: GoogleAnalyticsStoredConfig = {
    ...cur,
    gscSiteUrl,
    ga4PropertyId,
    ga4MeasurementId: ga4MeasurementId.toUpperCase(),
    syncEnabled: patch.syncEnabled !== undefined ? Boolean(patch.syncEnabled) : cur.syncEnabled,
  };
  await store.saveAppDocument(CONFIG_DOC_ID, next);
  return next;
}

export async function getGoogleStatusPublic(store: MontiboxDataStore) {
  const cfg = await loadGoogleConfig(store);
  const creds = getCredentialMode();
  return {
    credentialsConfigured: creds.configured,
    authMode: creds.mode,
    missingEnv: creds.missingEnv,
    gscSiteUrl: cfg.gscSiteUrl,
    ga4PropertyId: cfg.ga4PropertyId,
    ga4MeasurementId: cfg.ga4MeasurementId,
    gscConnected: creds.configured && Boolean(cfg.gscSiteUrl),
    ga4Connected: creds.configured && Boolean(cfg.ga4PropertyId),
    syncEnabled: cfg.syncEnabled,
    lastSyncAt: cfg.lastSyncAt,
    lastSyncError: cfg.lastSyncError,
    hasCachedGsc: Boolean(cfg.cachedGsc),
    hasCachedGa4: Boolean(cfg.cachedGa4),
  };
}

function defaultDateRange(days = 28): { from: string; to: string } {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

async function queryGsc(accessToken: string, siteUrl: string, from: string, to: string) {
  const base = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const post = async (body: Record<string, unknown>) => {
    const resp = await fetch(base, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }>;
      error?: { message?: string };
    };
    if (!resp.ok) throw new Error(json.error?.message || `gsc_http_${resp.status}`);
    return json.rows || [];
  };

  const [queryRows, pageRows, dateRows] = await Promise.all([
    post({ startDate: from, endDate: to, dimensions: ['query'], rowLimit: 25 }),
    post({ startDate: from, endDate: to, dimensions: ['page'], rowLimit: 25 }),
    post({ startDate: from, endDate: to, dimensions: ['date'], rowLimit: 90 }),
  ]);

  let clicks = 0;
  let impressions = 0;
  let posSum = 0;
  let posCount = 0;
  const daily = dateRows.map((r) => {
    const c = Number(r.clicks || 0);
    const imp = Number(r.impressions || 0);
    clicks += c;
    impressions += imp;
    if (imp > 0) {
      posSum += Number(r.position || 0) * imp;
      posCount += imp;
    }
    return { date: r.keys?.[0] || '', clicks: c, impressions: imp };
  });

  return {
    fetchedAt: Date.now(),
    from,
    to,
    totals: {
      clicks,
      impressions,
      ctr: impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : 0,
      position: posCount > 0 ? Math.round((posSum / posCount) * 10) / 10 : 0,
    },
    topQueries: queryRows.map((r) => ({
      query: r.keys?.[0] || '',
      clicks: Number(r.clicks || 0),
      impressions: Number(r.impressions || 0),
      ctr: Math.round(Number(r.ctr || 0) * 10000) / 100,
      position: Math.round(Number(r.position || 0) * 10) / 10,
    })),
    topPages: pageRows.map((r) => ({
      page: r.keys?.[0] || '',
      clicks: Number(r.clicks || 0),
      impressions: Number(r.impressions || 0),
      ctr: Math.round(Number(r.ctr || 0) * 10000) / 100,
      position: Math.round(Number(r.position || 0) * 10) / 10,
    })),
    daily,
  };
}

async function queryGa4(accessToken: string, propertyId: string, from: string, to: string) {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`;
  const post = async (body: Record<string, unknown>) => {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }>;
      error?: { message?: string };
    };
    if (!resp.ok) throw new Error(json.error?.message || `ga4_http_${resp.status}`);
    return json.rows || [];
  };

  const [totalsRows, sourceRows, countryRows] = await Promise.all([
    post({
      dateRanges: [{ startDate: from, endDate: to }],
      metrics: [
        { name: 'sessions' },
        { name: 'activeUsers' },
        { name: 'newUsers' },
        { name: 'screenPageViews' },
        { name: 'engagementRate' },
      ],
    }),
    post({
      dateRanges: [{ startDate: from, endDate: to }],
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
      limit: 12,
    }),
    post({
      dateRanges: [{ startDate: from, endDate: to }],
      dimensions: [{ name: 'country' }],
      metrics: [{ name: 'activeUsers' }],
      limit: 12,
    }),
  ]);

  const mv = totalsRows[0]?.metricValues || [];
  return {
    fetchedAt: Date.now(),
    from,
    to,
    totals: {
      sessions: Number(mv[0]?.value || 0),
      activeUsers: Number(mv[1]?.value || 0),
      newUsers: Number(mv[2]?.value || 0),
      screenPageViews: Number(mv[3]?.value || 0),
      engagementRate: Math.round(Number(mv[4]?.value || 0) * 1000) / 10,
    },
    topSources: sourceRows.map((r) => ({
      channel: r.dimensionValues?.[0]?.value || 'Other',
      sessions: Number(r.metricValues?.[0]?.value || 0),
      users: Number(r.metricValues?.[1]?.value || 0),
    })),
    topCountries: countryRows.map((r) => ({
      country: r.dimensionValues?.[0]?.value || 'Unknown',
      users: Number(r.metricValues?.[0]?.value || 0),
    })),
  };
}

export async function syncGoogleAnalytics(store: MontiboxDataStore, opts?: { force?: boolean; days?: number }) {
  const cfg = await loadGoogleConfig(store);
  const creds = getCredentialMode();
  if (!creds.configured) {
    return {
      ok: false,
      configured: false,
      reason: 'missing_credentials',
      status: await getGoogleStatusPublic(store),
      gsc: null,
      ga4: null,
    };
  }
  if (!cfg.gscSiteUrl && !cfg.ga4PropertyId) {
    return {
      ok: false,
      configured: false,
      reason: 'missing_property',
      status: await getGoogleStatusPublic(store),
      gsc: null,
      ga4: null,
    };
  }

  const now = Date.now();
  const isFresh =
    !opts?.force &&
    cfg.lastSyncAt &&
    now - cfg.lastSyncAt < CACHE_TTL_MS &&
    (!cfg.gscSiteUrl || cfg.cachedGsc) &&
    (!cfg.ga4PropertyId || cfg.cachedGa4);

  if (isFresh) {
    return {
      ok: true,
      configured: true,
      cached: true,
      status: await getGoogleStatusPublic(store),
      gsc: cfg.cachedGsc,
      ga4: cfg.cachedGa4,
    };
  }

  const { from, to } = defaultDateRange(opts?.days || 28);
  const errors: string[] = [];
  let cachedGsc = cfg.cachedGsc;
  let cachedGa4 = cfg.cachedGa4;

  try {
    const token = await fetchGoogleAccessToken();
    if (cfg.gscSiteUrl) {
      try {
        cachedGsc = await queryGsc(token, cfg.gscSiteUrl, from, to);
      } catch (e) {
        errors.push(`GSC: ${e instanceof Error ? e.message : 'sync_failed'}`);
      }
    }
    if (cfg.ga4PropertyId) {
      try {
        cachedGa4 = await queryGa4(token, cfg.ga4PropertyId, from, to);
      } catch (e) {
        errors.push(`GA4: ${e instanceof Error ? e.message : 'sync_failed'}`);
      }
    }
  } catch (e) {
    errors.push(`Auth: ${e instanceof Error ? e.message : 'auth_failed'}`);
  }

  const updated: GoogleAnalyticsStoredConfig = {
    ...cfg,
    lastSyncAt: errors.length === 0 ? now : cfg.lastSyncAt,
    lastSyncError: errors.length > 0 ? errors.join(' | ').slice(0, 400) : null,
    cachedGsc,
    cachedGa4,
  };
  await store.saveAppDocument(CONFIG_DOC_ID, updated);

  return {
    ok: errors.length === 0,
    configured: true,
    cached: false,
    errors: errors.length ? errors : undefined,
    status: await getGoogleStatusPublic(store),
    gsc: updated.cachedGsc,
    ga4: updated.cachedGa4,
  };
}
