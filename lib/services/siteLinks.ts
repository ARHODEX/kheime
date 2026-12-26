import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type SiteLinkPlacement = 'drawer' | 'footer' | 'both';

export type SiteLinkItem = {
  id: string;
  label: string;
  url: string;
  placement: SiteLinkPlacement;
  enabled: boolean;
  order: number;
  openInNewTab: boolean;
};

export type AppDownloadLinks = {
  androidDirectUrl: string;
  cafeBazaarUrl: string;
  myketUrl: string;
};

export type SiteLinksConfigDoc = {
  version: 1;
  updatedAt: number;
  links: SiteLinkItem[];
  appDownloads: AppDownloadLinks;
};

export type PublicSiteLinkItem = {
  id: string;
  label: string;
  url: string;
  placement: SiteLinkPlacement;
  order: number;
  openInNewTab: boolean;
};

export type PublicSiteLinksPayload = {
  links: PublicSiteLinkItem[];
  appDownloads: {
    androidDirectUrl: string | null;
    cafeBazaarUrl: string | null;
    myketUrl: string | null;
  };
};

const DOC_ID = 'site_links_config';
const MAX_LINKS = 30;
const MAX_LABEL_LEN = 60;
const MAX_URL_LEN = 500;

function defaultLinks(): SiteLinkItem[] {
  return [
    {
      id: 'terms',
      label: 'قوانین و مقررات',
      url: '',
      placement: 'both',
      enabled: true,
      order: 10,
      openInNewTab: true,
    },
    {
      id: 'privacy',
      label: 'حریم خصوصی و امنیت',
      url: '',
      placement: 'both',
      enabled: true,
      order: 20,
      openInNewTab: true,
    },
    {
      id: 'contact',
      label: 'ارتباط با ما',
      url: '',
      placement: 'both',
      enabled: true,
      order: 30,
      openInNewTab: true,
    },
    {
      id: 'about',
      label: 'درباره ما',
      url: '',
      placement: 'both',
      enabled: true,
      order: 40,
      openInNewTab: true,
    },
    {
      id: 'support',
      label: 'حمایت از ما',
      url: '',
      placement: 'both',
      enabled: true,
      order: 50,
      openInNewTab: true,
    },
  ];
}

export function emptySiteLinksConfig(): SiteLinksConfigDoc {
  return {
    version: 1,
    updatedAt: 0,
    links: defaultLinks(),
    appDownloads: {
      androidDirectUrl: '',
      cafeBazaarUrl: '',
      myketUrl: '',
    },
  };
}

/**
 * Strictly validates URLs for menu/footer links.
 * Allows http:, https:, or safe single-slash relative paths (/).
 * Blocks javascript:, data:, vbscript:, and protocol-relative //.
 */
export function normalizeSafeSiteUrl(raw: string, opts?: { allowRelative?: boolean }): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_URL_LEN) return null;
  if (opts?.allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (/[\s\r\n\0]/.test(trimmed)) return null;
    return trimmed;
  }
  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;
  if (trimmed.startsWith('//')) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizePlacement(raw: unknown): SiteLinkPlacement {
  if (raw === 'drawer' || raw === 'footer' || raw === 'both') return raw;
  return 'both';
}

function sanitizeId(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

export function normalizeSiteLinksDoc(raw: unknown): SiteLinksConfigDoc {
  if (!raw || typeof raw !== 'object') return emptySiteLinksConfig();
  const obj = raw as Record<string, unknown>;
  const rawLinks = Array.isArray(obj.links) ? obj.links : null;

  const seenIds = new Set<string>();
  const links: SiteLinkItem[] = (rawLinks ?? defaultLinks())
    .slice(0, MAX_LINKS)
    .map((item, idx) => {
      const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      let id = sanitizeId(rec.id, `link-${idx + 1}`);
      while (seenIds.has(id)) {
        id = `${id}-${idx + 1}`.slice(0, 40);
      }
      seenIds.add(id);
      const label = String(rec.label ?? '').trim().slice(0, MAX_LABEL_LEN);
      const urlRaw = String(rec.url ?? '').trim().slice(0, MAX_URL_LEN);
      const orderNum = Number(rec.order);
      return {
        id,
        label: label || 'پیوند',
        url: urlRaw,
        placement: normalizePlacement(rec.placement),
        enabled: rec.enabled !== false,
        order: Number.isFinite(orderNum) ? Math.max(0, Math.min(10000, Math.round(orderNum))) : (idx + 1) * 10,
        openInNewTab: rec.openInNewTab !== false,
      };
    })
    .sort((a, b) => a.order - b.order);

  const rawDownloads = (obj.appDownloads && typeof obj.appDownloads === 'object'
    ? obj.appDownloads
    : {}) as Record<string, unknown>;

  return {
    version: 1,
    updatedAt: Number(obj.updatedAt) || 0,
    links,
    appDownloads: {
      androidDirectUrl: String(rawDownloads.androidDirectUrl ?? '').trim().slice(0, MAX_URL_LEN),
      cafeBazaarUrl: String(rawDownloads.cafeBazaarUrl ?? '').trim().slice(0, MAX_URL_LEN),
      myketUrl: String(rawDownloads.myketUrl ?? '').trim().slice(0, MAX_URL_LEN),
    },
  };
}

export async function loadSiteLinksConfig(store: MontiboxDataStore): Promise<SiteLinksConfigDoc> {
  const raw = await store.loadAppDocument<SiteLinksConfigDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1) return emptySiteLinksConfig();
  return normalizeSiteLinksDoc(raw);
}

export async function saveSiteLinksConfig(
  store: MontiboxDataStore,
  doc: SiteLinksConfigDoc,
): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export function buildPublicSiteLinksPayload(doc: SiteLinksConfigDoc): PublicSiteLinksPayload {
  const links: PublicSiteLinkItem[] = doc.links
    .filter((item) => item.enabled && item.label.trim().length > 0)
    .map((item) => {
      const safeUrl = normalizeSafeSiteUrl(item.url, { allowRelative: true });
      if (!safeUrl) return null;
      return {
        id: item.id,
        label: item.label.trim(),
        url: safeUrl,
        placement: item.placement,
        order: item.order,
        openInNewTab: item.openInNewTab,
      };
    })
    .filter((item): item is PublicSiteLinkItem => item !== null)
    .sort((a, b) => a.order - b.order);

  return {
    links,
    appDownloads: {
      androidDirectUrl: normalizeSafeSiteUrl(doc.appDownloads.androidDirectUrl),
      cafeBazaarUrl: normalizeSafeSiteUrl(doc.appDownloads.cafeBazaarUrl),
      myketUrl: normalizeSafeSiteUrl(doc.appDownloads.myketUrl),
    },
  };
}
