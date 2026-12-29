import { randomBytes } from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const MUSIC_REPORTS_ID = 'music_reports';
const APP_REPORTS_ID = 'app_reports';

type ReportsDoc = {
  version: 1;
  updatedAt: number;
  entries: MusicReportEntry[];
};

export type AppReportKind = 'playlist' | 'technical';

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
  language?: string;
};

export type MusicReportEntry = {
  id?: string;
  trackPath: string;
  trackTitle: string;
  trackArtist: string;
  username: string;
  reason: string;
  reasonCode?: string;
  reasonLabel?: string;
  details?: string;
  suggestedLyrics?: string;
  at: number;
} & MusicReportForensics;

export type AppReportEntry = {
  id: string;
  kind: AppReportKind;
  targetId: string;
  targetTitle: string;
  targetSubtitle: string;
  username: string;
  reasonCode: string;
  reasonLabel: string;
  reason: string;
  details?: string;
  at: number;
} & MusicReportForensics;

type AppReportsDoc = {
  version: 1;
  updatedAt: number;
  entries: AppReportEntry[];
};

export type UnifiedUserReportRow = {
  id: string;
  kind: 'namayeh' | 'music' | 'playlist' | 'technical';
  targetId: string;
  targetTitle: string;
  targetSubtitle: string;
  artistUsername?: string | null;
  username: string;
  reason: string;
  reasonCode?: string;
  reasonLabel?: string;
  details?: string;
  suggestedLyrics?: string;
  at: number;
} & MusicReportForensics;

function makeReportId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

export async function reportMusicTrack(
  store: MontiboxDataStore,
  trackPath: string,
  username: string,
  reason: string,
  meta: {
    title?: string;
    artist?: string;
    reasonCode?: string;
    reasonLabel?: string;
    details?: string;
    suggestedLyrics?: string;
  } & MusicReportForensics,
): Promise<string> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(MUSIC_REPORTS_ID);
  const doc: ReportsDoc =
    raw?.version === 1 && Array.isArray(raw.entries)
      ? raw
      : { version: 1, updatedAt: Date.now(), entries: [] };
  const id = makeReportId('trk');
  const cleanSuggestedLyrics = String(meta.suggestedLyrics || '').trim().slice(0, 12000);
  const cleanDetails = String(meta.details || '').trim().slice(0, 2000);
  doc.entries.push({
    id,
    trackPath: String(trackPath || '').trim(),
    trackTitle: String(meta.title || '').trim().slice(0, 200),
    trackArtist: String(meta.artist || '').trim().slice(0, 200),
    username,
    reason: String(reason || meta.reasonLabel || 'other').trim().slice(0, 2000),
    ...(meta.reasonCode ? { reasonCode: String(meta.reasonCode).trim().slice(0, 64) } : {}),
    ...(meta.reasonLabel ? { reasonLabel: String(meta.reasonLabel).trim().slice(0, 200) } : {}),
    ...(cleanDetails ? { details: cleanDetails } : {}),
    ...(cleanSuggestedLyrics ? { suggestedLyrics: cleanSuggestedLyrics } : {}),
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
    ...(meta.language ? { language: meta.language } : {}),
  });
  if (doc.entries.length > 5000) doc.entries = doc.entries.slice(-4000);
  doc.updatedAt = Date.now();
  await store.saveAppDocument(MUSIC_REPORTS_ID, doc);
  return id;
}

export async function reportAppEntity(
  store: MontiboxDataStore,
  input: {
    kind: AppReportKind;
    targetId: string;
    targetTitle?: string;
    targetSubtitle?: string;
    username: string;
    reasonCode: string;
    reasonLabel: string;
    reason: string;
    details?: string;
  } & MusicReportForensics,
): Promise<string> {
  const raw = await store.loadAppDocument<AppReportsDoc | null>(APP_REPORTS_ID);
  const doc: AppReportsDoc =
    raw?.version === 1 && Array.isArray(raw.entries)
      ? raw
      : { version: 1, updatedAt: Date.now(), entries: [] };
  const id = makeReportId(input.kind === 'playlist' ? 'pl' : 'tech');
  const cleanDetails = String(input.details || '').trim().slice(0, 2000);
  doc.entries.push({
    id,
    kind: input.kind,
    targetId: String(input.targetId || (input.kind === 'technical' ? 'app' : '')).trim().slice(0, 300),
    targetTitle: String(input.targetTitle || (input.kind === 'technical' ? 'گزارش فنی / بازخورد' : input.targetId)).trim().slice(0, 200),
    targetSubtitle: String(input.targetSubtitle || '').trim().slice(0, 200),
    username: input.username,
    reasonCode: String(input.reasonCode || 'other').trim().slice(0, 64),
    reasonLabel: String(input.reasonLabel || '').trim().slice(0, 200),
    reason: String(input.reason || input.reasonLabel || 'other').trim().slice(0, 2000),
    ...(cleanDetails ? { details: cleanDetails } : {}),
    at: Date.now(),
    ...(input.device ? { device: input.device } : {}),
    ...(input.platform ? { platform: input.platform } : {}),
    ...(input.browser ? { browser: input.browser } : {}),
    ...(input.os ? { os: input.os } : {}),
    ...(input.userAgent ? { userAgent: input.userAgent } : {}),
    ...(input.appVersion ? { appVersion: input.appVersion } : {}),
    ...(input.sourceView ? { sourceView: input.sourceView } : {}),
    ...(input.ipHash ? { ipHash: input.ipHash } : {}),
    ...(input.reporterRole ? { reporterRole: input.reporterRole } : {}),
    ...(input.language ? { language: input.language } : {}),
  });
  if (doc.entries.length > 5000) doc.entries = doc.entries.slice(-4000);
  doc.updatedAt = Date.now();
  await store.saveAppDocument(APP_REPORTS_ID, doc);
  return id;
}

export async function listMusicReports(store: MontiboxDataStore, limit = 100): Promise<MusicReportEntry[]> {
  const raw = await store.loadAppDocument<ReportsDoc | null>(MUSIC_REPORTS_ID);
  const entries = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  return [...entries].sort((a, b) => b.at - a.at).slice(0, Math.min(500, limit));
}

export async function listAppReports(store: MontiboxDataStore, limit = 100): Promise<AppReportEntry[]> {
  const raw = await store.loadAppDocument<AppReportsDoc | null>(APP_REPORTS_ID);
  const entries = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  return [...entries].sort((a, b) => b.at - a.at).slice(0, Math.min(500, limit));
}
