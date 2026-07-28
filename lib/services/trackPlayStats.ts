import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { normalizeLyricsPath } from '../../src/shared/lyricsPath';
import {
  bumpDeviceCounter,
  emptyDeviceCounters,
  type ClientDevice,
  type DeviceCounters,
} from './analyticsDevice';

const DOC_ID = 'track_play_stats';
const COUNT_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours per user per track

export type TrackPlayRow = {
  playCount: number;
  updatedAt: number;
  userLastCountedAt: Record<string, number>;
  playsByDevice?: DeviceCounters;
};

export type TrackPlayStatsDoc = {
  version: 1;
  updatedAt: number;
  tracks: Record<string, TrackPlayRow>;
};

export function trackStatsKey(path: string): string {
  return normalizeLyricsPath(path);
}

export async function loadTrackPlayStats(store: MontiboxDataStore): Promise<TrackPlayStatsDoc> {
  const raw = await store.loadAppDocument(DOC_ID);
  if (raw && typeof raw === 'object' && (raw as TrackPlayStatsDoc).tracks) {
    return raw as TrackPlayStatsDoc;
  }
  return { version: 1, updatedAt: Date.now(), tracks: {} };
}

export async function saveTrackPlayStats(store: MontiboxDataStore, doc: TrackPlayStatsDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export async function getTrackPlayCounts(
  store: MontiboxDataStore,
  paths: string[],
): Promise<Record<string, number>> {
  const keys = [...new Set(paths.map(trackStatsKey).filter(Boolean))].slice(0, 100);
  if (!keys.length) return {};
  const doc = await loadTrackPlayStats(store);
  const out: Record<string, number> = {};
  for (const key of keys) {
    out[key] = doc.tracks[key]?.playCount ?? 0;
  }
  return out;
}

export async function tryIncrementTrackPlayCount(
  store: MontiboxDataStore,
  songPath: string,
  username: string,
  device: ClientDevice = 'unknown',
): Promise<{ playCount: number; counted: boolean; playsByDevice: DeviceCounters }> {
  const key = trackStatsKey(songPath);
  if (!key) return { playCount: 0, counted: false, playsByDevice: emptyDeviceCounters() };

  const doc = await loadTrackPlayStats(store);
  const now = Date.now();
  let row = doc.tracks[key];
  if (!row) {
    row = { playCount: 0, updatedAt: now, userLastCountedAt: {}, playsByDevice: emptyDeviceCounters() };
    doc.tracks[key] = row;
  }
  if (!row.playsByDevice) row.playsByDevice = emptyDeviceCounters();

  const last = row.userLastCountedAt[username] || 0;
  if (now - last < COUNT_COOLDOWN_MS) {
    return { playCount: row.playCount, counted: false, playsByDevice: row.playsByDevice };
  }

  row.playCount += 1;
  row.playsByDevice = bumpDeviceCounter(row.playsByDevice, device, 1);
  row.updatedAt = now;
  row.userLastCountedAt[username] = now;
  await saveTrackPlayStats(store, doc);
  return { playCount: row.playCount, counted: true, playsByDevice: row.playsByDevice };
}
