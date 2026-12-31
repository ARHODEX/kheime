import path from 'path';

const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.wma']);
const VIDEO = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v', '.m3u8']);
const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const PDF = new Set(['.pdf']);

export type MediaKind = 'audio' | 'image' | 'video' | 'pdf';

/** Internal or temporary storage directory names that must never be indexed as catalog tracks. */
export const SKIP_STORAGE_DIRS = new Set([
  '.thumbnails',
  'thumbnails',
  'uploads',
  'temp',
  '.khime-datasaver-cache',
  'datasaver-cache',
]);

export function hasHiddenStorageSegment(requested: unknown): boolean {
  if (typeof requested !== 'string') return true;
  return requested.split(/[\\/]/).filter(Boolean).some((segment) => segment.startsWith('.'));
}

export function isSkippedStorageDirName(name: string): boolean {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed.startsWith('.')) return true;
  return SKIP_STORAGE_DIRS.has(trimmed.toLowerCase());
}

/** True only for non-hidden, non-internal relative catalog paths that may appear in musicIndex. */
export function isIndexableStoragePath(relativePath: unknown): boolean {
  if (typeof relativePath !== 'string') return false;
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normalized) return false;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((seg) => seg.startsWith('.'))) return false;
  const dirSegments = segments.slice(0, -1);
  if (dirSegments.some((seg) => SKIP_STORAGE_DIRS.has(seg.toLowerCase()))) return false;
  return true;
}

export function mediaKindOf(filePath: string): MediaKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (AUDIO.has(ext)) return 'audio';
  if (VIDEO.has(ext)) return 'video';
  if (IMAGE.has(ext)) return 'image';
  if (PDF.has(ext)) return 'pdf';
  return null;
}

/** Public readers may only open media, and never a hidden (dot) segment. */
export function isAllowedPublicFile(requested: unknown, filePath: string, allowed: readonly MediaKind[]): boolean {
  if (hasHiddenStorageSegment(requested)) return false;
  const kind = mediaKindOf(filePath);
  return kind !== null && allowed.includes(kind);
}
