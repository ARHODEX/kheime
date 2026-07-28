import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type DonateLinkDoc = {
  version: 1;
  updatedAt: number;
  enabled: boolean;
  url: string;
  /** Menu label shown to users (default: حمایت مالی). */
  label: string;
};

export type PublicDonateLink = {
  enabled: boolean;
  url: string | null;
  label: string;
};

const DOC_ID = 'donate_link';

const emptyDoc = (): DonateLinkDoc => ({
  version: 1,
  updatedAt: 0,
  enabled: false,
  url: '',
  label: 'حمایت مالی',
});

export function normalizeDonateUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export async function loadDonateLink(store: MontiboxDataStore): Promise<DonateLinkDoc> {
  const raw = await store.loadAppDocument<DonateLinkDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1) return emptyDoc();
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt) || 0,
    enabled: raw.enabled === true,
    url: String(raw.url || '').trim(),
    label: String(raw.label || 'حمایت مالی').trim() || 'حمایت مالی',
  };
}

export async function saveDonateLink(store: MontiboxDataStore, doc: DonateLinkDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export function publicDonatePayload(doc: DonateLinkDoc): PublicDonateLink {
  const url = normalizeDonateUrl(doc.url);
  const enabled = doc.enabled === true && !!url;
  return {
    enabled,
    url: enabled ? url : null,
    label: doc.label.trim() || 'حمایت مالی',
  };
}
