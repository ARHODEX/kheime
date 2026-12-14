import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const MUSIC_REPORTS_ID = 'music_reports';

type ReportsDoc = {
  version: 1;
  updatedAt: number;
  entries: MusicReportEntry[];
};

export type MusicReportForensics = {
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

export type MusicReportEntry = {
  trackPath: string;
  trackTitle: string;
  trackArtist: string;
  username: string;
  reason: string;
  at: number;
} & MusicReportForensics;

export type UnifiedUserReportRow = {
  id: string;
  kind: 'namayeh' | 'music';
  targetId: string;
  targetTitle: string;
  targetSubtitle: string;
  artistUsername?: string | null;
  username: string;
  reason: string;
  at: number;
} & MusicReportForensics;

export async function reportMusicTrack(
  store: MontiboxDataStore,
  trackPath: string,
  username: string,
  reason: string,
  meta: { title?: string; artist?: string } & MusicReportForensics,
): Promise<void> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(MUSIC_REPORTS_ID);
  const doc: ReportsDoc =
    raw?.version === 1 && Array.isArray(raw.entries)
      ? raw
      : { version: 1, updatedAt: Date.now(), entries: [] };
  doc.entries.push({
    trackPath: String(trackPath || '').trim(),
    trackTitle: String(meta.title || '').trim().slice(0, 200),
    trackArtist: String(meta.artist || '').trim().slice(0, 200),
    username,
    reason: String(reason || 'other').trim().slice(0, 2000),
    at: Date.now(),
    ...(meta.device ? { device: meta.device } : {}),
    ...(meta.platform ? { platform: meta.platform } : {}),
    ...(meta.browser ? { browser: meta.browser } : {}),
    ...(meta.os ? { os: meta.os } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
    ...(meta.appVersion ? { appVersion: meta.appVersion } : {}),
    ...(meta.sourceView ? { sourceView: meta.sourceView } : {}),
    ...(meta.ipHash ? { ipHash: meta.ipHash } : {}),
    ...(meta.reporterRole ? { reporterRole: meta.reporterRole } : {}),
  });
  if (doc.entries.length > 5000) doc.entries = doc.entries.slice(-4000);
  doc.updatedAt = Date.now();
  await store.saveAppDocument(MUSIC_REPORTS_ID, doc);
}

export async function listMusicReports(store: MontiboxDataStore, limit = 100): Promise<MusicReportEntry[]> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(MUSIC_REPORTS_ID);
  const entries = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  return [...entries].sort((a, b) => b.at - a.at).slice(0, Math.min(500, limit));
}
