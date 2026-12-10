import path from 'path';

const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.wma']);
const VIDEO = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v', '.m3u8']);
const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const PDF = new Set(['.pdf']);

export type MediaKind = 'audio' | 'image' | 'video' | 'pdf';

export function hasHiddenStorageSegment(requested: unknown): boolean {
  if (typeof requested !== 'string') return true;
  return requested.split(/[\\/]/).filter(Boolean).some((segment) => segment.startsWith('.'));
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
