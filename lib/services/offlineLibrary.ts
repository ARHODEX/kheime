import { isOfflineTrackId } from '../utils/storagePath.ts';

export type OfflineLibraryItem = {
  trackId: string;
  addedAt: number;
  updatedAt: number;
  removed: boolean;
  title: string;
  artist: string;
  album: string;
  catalogSize: number;
  durationSeconds: number;
  hasCover: boolean;
};

const MAX_ITEMS = 5000;
const TEXT_LIMIT = 200;

export function emptyOfflineLibrary(): OfflineLibraryItem[] {
  return [];
}

export function readOfflineLibrary(raw: unknown): OfflineLibraryItem[] {
  if (!Array.isArray(raw)) return [];
  const items: OfflineLibraryItem[] = [];
  for (const entry of raw) {
    const parsed = parseOfflineLibraryItem(entry);
    if (parsed) items.push(parsed);
  }
  return mergeOfflineLibrary(items, []);
}

/**
 * Idempotent last-write-wins merge. An equal timestamp keeps a removal so a
 * repeated add cannot resurrect a delete.
 */
export function mergeOfflineLibrary(
  current: OfflineLibraryItem[],
  incoming: OfflineLibraryItem[],
): OfflineLibraryItem[] {
  const byId = new Map<string, OfflineLibraryItem>();
  const take = (item: OfflineLibraryItem) => {
    if (!isOfflineTrackId(item.trackId)) return;
    const existing = byId.get(item.trackId);
    if (
      !existing ||
      item.updatedAt > existing.updatedAt ||
      (item.updatedAt === existing.updatedAt && item.removed && !existing.removed)
    ) {
      byId.set(item.trackId, item);
    }
  };
  for (const item of current) take(item);
  for (const item of incoming) take(item);
  return [...byId.values()].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0;
  });
}

export function parseOfflineLibraryItem(raw: unknown): OfflineLibraryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  if (!isOfflineTrackId(body.trackId)) return null;
  const updatedAt = asInt(body.updatedAt);
  const addedAt = asInt(body.addedAt) || updatedAt;
  return {
    trackId: body.trackId.trim(),
    addedAt,
    updatedAt,
    removed: body.removed === true,
    title: clip(body.title),
    artist: clip(body.artist),
    album: clip(body.album),
    catalogSize: asInt(body.catalogSize),
    durationSeconds: asInt(body.durationSeconds),
    hasCover: body.hasCover === true,
  };
}

export function parseOfflineChanges(raw: unknown): { ok: true; changes: OfflineLibraryItem[] } | { ok: false } {
  if (!raw || typeof raw !== 'object') return { ok: false };
  const changes = (raw as { changes?: unknown }).changes;
  if (!Array.isArray(changes) || changes.length > 200) return { ok: false };
  const parsed: OfflineLibraryItem[] = [];
  for (const entry of changes) {
    const item = parseOfflineLibraryItem(entry);
    if (!item || item.updatedAt <= 0) return { ok: false };
    parsed.push(item);
  }
  return { ok: true, changes: parsed };
}

export function applyOfflineChanges(
  current: OfflineLibraryItem[],
  incoming: OfflineLibraryItem[],
): { ok: true; items: OfflineLibraryItem[] } | { ok: false; error: string } {
  const merged = mergeOfflineLibrary(current, incoming);
  if (merged.length > MAX_ITEMS) {
    return { ok: false, error: 'library is full' };
  }
  return { ok: true, items: merged };
}

export function pageOfflineLibrary(
  items: OfflineLibraryItem[],
  cursor: string | undefined,
  limit: number,
): { items: OfflineLibraryItem[]; nextCursor: string | null } {
  const size = Math.min(Math.max(limit || 100, 1), 200);
  let start = 0;
  if (cursor) {
    const found = items.findIndex((item) => itemCursor(item) === cursor);
    start = found >= 0 ? found + 1 : 0;
  }
  const slice = items.slice(start, start + size);
  const next = start + size < items.length ? itemCursor(items[start + size - 1]) : null;
  return { items: slice, nextCursor: next };
}

export function itemCursor(item: OfflineLibraryItem): string {
  return `${item.updatedAt}|${encodeURIComponent(item.trackId)}`;
}

function asInt(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.floor(number);
}

function clip(value: unknown): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\u0000-\u001f]/g, '').trim();
  return clean.length > TEXT_LIMIT ? clean.slice(0, TEXT_LIMIT) : clean;
}
