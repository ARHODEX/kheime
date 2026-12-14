import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const VIEWS_ID = 'namayeh_views';
const SAVES_ID = 'namayeh_saves';
const REPORTS_ID = 'namayeh_reports';

type CountsDoc = { version: 1; updatedAt: number; counts: Record<string, number> };
type SavesDoc = { version: 1; updatedAt: number; userVotes: Record<string, boolean> };
export type NamayehReportRow = {
  itemId: string;
  username: string;
  reason: string;
  at: number;
  device?: string;
  platform?: string;
  browser?: string;
  os?: string;
  userAgent?: string;
  appVersion?: string;
  sourceView?: string;
  ipHash?: string;
  reporterRole?: string;
};
type ReportsDoc = { version: 1; updatedAt: number; entries: NamayehReportRow[] };

async function loadCounts(store: MontiboxDataStore, id: string): Promise<CountsDoc> {
  const raw = await store.loadAppDocument<CountsDoc | null>(id);
  if (raw?.version === 1 && raw.counts) return raw;
  return { version: 1, updatedAt: Date.now(), counts: {} };
}

async function saveCounts(store: MontiboxDataStore, id: string, doc: CountsDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(id, doc);
}

export async function getNamayehViewCounts(store: MontiboxDataStore, ids: string[]): Promise<Record<string, number>> {
  const doc = await loadCounts(store, VIEWS_ID);
  const out: Record<string, number> = {};
  for (const id of ids) out[id] = doc.counts[id] ?? 0;
  return out;
}

/** Aggregate save counts per namayeh id from the userVotes map. */
export async function getNamayehSaveCounts(
  store: MontiboxDataStore,
  ids: string[],
): Promise<Record<string, number>> {
  const raw = await store.loadAppDocument<SavesDoc | null>(SAVES_ID);
  const votes = raw?.version === 1 && raw.userVotes ? raw.userVotes : {};
  const out: Record<string, number> = {};
  for (const id of ids) out[id] = 0;
  const wanted = new Set(ids);
  for (const [key, on] of Object.entries(votes)) {
    if (!on) continue;
    const sep = key.indexOf(':');
    if (sep < 0) continue;
    const itemId = key.slice(sep + 1);
    if (wanted.has(itemId)) out[itemId] = (out[itemId] || 0) + 1;
  }
  return out;
}

export async function recordNamayehView(store: MontiboxDataStore, itemId: string, viewerKey: string): Promise<number> {
  const doc = await loadCounts(store, VIEWS_ID);
  const dedupeKey = `seen:${viewerKey}:${itemId}`;
  const seenDoc = await store.loadAppDocument<Record<string, boolean> | null>('namayeh_view_dedupe');
  const seen = seenDoc && typeof seenDoc === 'object' ? seenDoc : {};
  if (seen[dedupeKey]) return doc.counts[itemId] ?? 0;
  seen[dedupeKey] = true;
  await store.saveAppDocument('namayeh_view_dedupe', seen);
  doc.counts[itemId] = (doc.counts[itemId] ?? 0) + 1;
  await saveCounts(store, VIEWS_ID, doc);
  return doc.counts[itemId];
}

function saveVoteKey(username: string, itemId: string): string {
  return `${username}:${itemId}`;
}

export async function userSavedNamayehIds(
  store: MontiboxDataStore,
  username: string,
  ids: string[],
): Promise<Record<string, boolean>> {
  const raw = await store.loadAppDocument<SavesDoc | null>(SAVES_ID);
  const doc = raw?.version === 1 && raw.userVotes ? raw : { version: 1 as const, updatedAt: 0, userVotes: {} };
  const out: Record<string, boolean> = {};
  for (const id of ids) out[id] = !!doc.userVotes[saveVoteKey(username, id)];
  return out;
}

export async function toggleNamayehSave(
  store: MontiboxDataStore,
  itemId: string,
  username: string,
): Promise<{ saved: boolean }> {
  const raw = await store.loadAppDocument<SavesDoc | null>(SAVES_ID);
  const doc: SavesDoc =
    raw?.version === 1 && raw.userVotes ? raw : { version: 1, updatedAt: Date.now(), userVotes: {} };
  const key = saveVoteKey(username, itemId);
  const had = !!doc.userVotes[key];
  if (had) delete doc.userVotes[key];
  else doc.userVotes[key] = true;
  doc.updatedAt = Date.now();
  await store.saveAppDocument(SAVES_ID, doc);
  return { saved: !had };
}

export async function reportNamayeh(
  store: MontiboxDataStore,
  itemId: string,
  username: string,
  reason: string,
  forensics?: Omit<NamayehReportRow, 'itemId' | 'username' | 'reason' | 'at'>,
): Promise<void> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(REPORTS_ID);
  const doc: ReportsDoc =
    raw?.version === 1 && Array.isArray(raw.entries)
      ? raw
      : { version: 1, updatedAt: Date.now(), entries: [] };
  doc.entries.push({
    itemId,
    username,
    reason: String(reason || 'other').trim().slice(0, 2000),
    at: Date.now(),
    ...(forensics?.device ? { device: forensics.device } : {}),
    ...(forensics?.platform ? { platform: forensics.platform } : {}),
    ...(forensics?.browser ? { browser: forensics.browser } : {}),
    ...(forensics?.os ? { os: forensics.os } : {}),
    ...(forensics?.userAgent ? { userAgent: forensics.userAgent } : {}),
    ...(forensics?.appVersion ? { appVersion: forensics.appVersion } : {}),
    ...(forensics?.sourceView ? { sourceView: forensics.sourceView } : {}),
    ...(forensics?.ipHash ? { ipHash: forensics.ipHash } : {}),
    ...(forensics?.reporterRole ? { reporterRole: forensics.reporterRole } : {}),
  });
  if (doc.entries.length > 5000) doc.entries = doc.entries.slice(-4000);
  doc.updatedAt = Date.now();
  await store.saveAppDocument(REPORTS_ID, doc);
}

export async function listNamayehReports(
  store: MontiboxDataStore,
  limit = 100,
): Promise<NamayehReportRow[]> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(REPORTS_ID);
  const entries = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  return [...entries].sort((a, b) => b.at - a.at).slice(0, Math.min(500, limit));
}

export async function getNamayehStatsForOwner(
  store: MontiboxDataStore,
  itemIds: string[],
): Promise<Record<string, { views: number; likes: number }>> {
  const views = await getNamayehViewCounts(store, itemIds);
  const { getNamayehLikeCounts } = await import('./namayehLikes');
  const likes = await getNamayehLikeCounts(store, itemIds);
  const out: Record<string, { views: number; likes: number }> = {};
  for (const id of itemIds) {
    out[id] = { views: views[id] ?? 0, likes: likes[id] ?? 0 };
  }
  return out;
}
