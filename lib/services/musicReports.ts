import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const MUSIC_REPORTS_ID = 'music_reports';

type ReportsDoc = {
  version: 1;
  updatedAt: number;
  entries: MusicReportEntry[];
};

export type MusicReportEntry = {
  trackPath: string;
  trackTitle: string;
  trackArtist: string;
  username: string;
  reason: string;
  at: number;
};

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
};

export async function reportMusicTrack(
  store: MontiboxDataStore,
  trackPath: string,
  username: string,
  reason: string,
  meta: { title?: string; artist?: string },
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
    reason: String(reason || 'other').trim().slice(0, 200),
    at: Date.now(),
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
