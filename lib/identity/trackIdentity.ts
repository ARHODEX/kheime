import crypto from 'crypto';

/**
 * Catalog identity for one نوا.
 *
 * trackId identifies the track. mediaAssetId identifies one media file.
 * storagePath is where that file currently lives. songId is the legacy
 * compatibility value already stored by clients (today: the file path).
 * These four are never written into each other's fields.
 */

export const TRACK_ID_PREFIX = 'trk_';
export const MEDIA_ASSET_ID_PREFIX = 'med_';

const TRACK_ID_RE = /^trk_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_ID_RE = /^med_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TrackIdentityReadMode = 'stable' | 'legacy';

export type TrackIdentityAuditKind =
  | 'mapped'
  | 'mediaReplaced'
  | 'moved'
  | 'conflict'
  | 'rollback'
  | 'resumed'
  | 'healthConfirmed';

export type TrackKeyKind = 'trackId' | 'mediaAssetId' | 'storagePath' | 'songId';

export type TrackIdentityLink = {
  songId: string;
  trackId: string;
  mediaAssetId: string;
  storagePath: string;
  size: number;
  modified: number;
  previousMediaAssetIds: string[];
  previousStoragePaths: string[];
};

export type TrackIdentityAudit = {
  kind: TrackIdentityAuditKind;
  songId: string;
  trackId: string;
  mediaAssetId: string;
  storagePath: string;
  previousMediaAssetId: string;
  previousStoragePath: string;
  atMillis: number;
  actor: string;
};

export type TrackIdentityDocument = {
  version: 1;
  readMode: TrackIdentityReadMode;
  healthConfirmed: boolean;
  links: TrackIdentityLink[];
  audit: TrackIdentityAudit[];
};

export type ResolvedTrackKey = {
  kind: TrackKeyKind;
  link: TrackIdentityLink;
};

type IdFactory = () => string;

const newTrackId = () => `${TRACK_ID_PREFIX}${crypto.randomUUID()}`;
const newMediaId = () => `${MEDIA_ASSET_ID_PREFIX}${crypto.randomUUID()}`;

export function isTrackId(value: unknown): value is string {
  return typeof value === 'string' && TRACK_ID_RE.test(value.trim());
}

export function isMediaAssetId(value: unknown): value is string {
  return typeof value === 'string' && MEDIA_ID_RE.test(value.trim());
}

export function normalizeStoragePath(value: unknown): string {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function uniquePush(list: string[], value: string): string[] {
  if (!value || list.includes(value)) return list;
  return [...list, value];
}

export class TrackIdentityBook {
  readMode: TrackIdentityReadMode = 'stable';
  healthConfirmed = false;
  private readonly links: TrackIdentityLink[] = [];
  private readonly bySong = new Map<string, TrackIdentityLink>();
  private readonly byTrack = new Map<string, TrackIdentityLink>();
  private readonly byPath = new Map<string, TrackIdentityLink>();
  private readonly byMedia = new Map<string, TrackIdentityLink>();
  readonly audit: TrackIdentityAudit[] = [];

  static empty(): TrackIdentityBook {
    return new TrackIdentityBook();
  }

  static fromJSON(raw: unknown): TrackIdentityBook {
    const book = new TrackIdentityBook();
    if (!raw || typeof raw !== 'object') return book;
    const doc = raw as Partial<TrackIdentityDocument>;
    book.readMode = doc.readMode === 'legacy' ? 'legacy' : 'stable';
    book.healthConfirmed = doc.healthConfirmed === true;
    if (Array.isArray(doc.links)) {
      for (const item of doc.links) {
        const link = sanitizeLink(item);
        if (link) book.indexNew(link);
      }
    }
    if (Array.isArray(doc.audit)) {
      for (const item of doc.audit) {
        const entry = sanitizeAudit(item);
        if (entry) book.audit.push(entry);
      }
    }
    return book;
  }

  toJSON(): TrackIdentityDocument {
    return {
      version: 1,
      readMode: this.readMode,
      healthConfirmed: this.healthConfirmed,
      links: this.links.map((link) => ({
        ...link,
        previousMediaAssetIds: [...link.previousMediaAssetIds],
        previousStoragePaths: [...link.previousStoragePaths],
      })),
      audit: this.audit.map((entry) => ({ ...entry })),
    };
  }

  get linkCount(): number {
    return this.links.length;
  }

  /**
   * Assign stable ids onto a catalog track. Path is left in place.
   * A second call for the same path keeps the same trackId.
   */
  ensure(
    track: Record<string, unknown>,
    opts?: { now?: number; actor?: string; assign?: boolean; newTrackId?: IdFactory; newMediaId?: IdFactory },
  ): { track: Record<string, unknown>; changed: boolean } {
    const storagePath = normalizeStoragePath(track.path);
    if (!storagePath) return { track, changed: false };

    const now = opts?.now ?? Date.now();
    const actor = opts?.actor ?? 'catalog';
    const assign = opts?.assign !== false;
    const mintTrack = opts?.newTrackId ?? newTrackId;
    const mintMedia = opts?.newMediaId ?? newMediaId;
    const size = num(track.size);
    const modified = num(track.modified);
    const incomingTrackId = text(track.trackId);
    const incomingMediaId = text(track.mediaAssetId);

    let link = this.byPath.get(storagePath) || this.bySong.get(storagePath) || null;
    if (!link && isTrackId(incomingTrackId)) link = this.byTrack.get(incomingTrackId) || null;

    if (link && isTrackId(incomingTrackId) && incomingTrackId !== link.trackId) {
      this.appendAudit({
        kind: 'conflict',
        songId: link.songId,
        trackId: incomingTrackId,
        mediaAssetId: incomingMediaId,
        storagePath,
        previousMediaAssetId: link.mediaAssetId,
        previousStoragePath: link.storagePath,
        atMillis: now,
        actor,
      });
    }

    let changed = false;
    if (!link) {
      if (!assign) return { track, changed: false };
      const trackId = isTrackId(incomingTrackId) ? incomingTrackId : mintTrack();
      const mediaAssetId = isMediaAssetId(incomingMediaId) ? incomingMediaId : mintMedia();
      link = {
        songId: storagePath,
        trackId,
        mediaAssetId,
        storagePath,
        size,
        modified,
        previousMediaAssetIds: [],
        previousStoragePaths: [],
      };
      this.indexNew(link);
      this.appendAudit({
        kind: 'mapped',
        songId: link.songId,
        trackId: link.trackId,
        mediaAssetId: link.mediaAssetId,
        storagePath,
        previousMediaAssetId: '',
        previousStoragePath: '',
        atMillis: now,
        actor,
      });
      changed = true;
    } else if (assign && (storagePath === link.storagePath || storagePath === link.songId)) {
      const fileChanged = link.size !== size || link.modified !== modified;
      if (fileChanged && link.mediaAssetId) {
        const previous = link.mediaAssetId;
        const nextMedia = isMediaAssetId(incomingMediaId) && incomingMediaId !== previous
          ? incomingMediaId
          : mintMedia();
        link.previousMediaAssetIds = uniquePush(link.previousMediaAssetIds, previous);
        link.mediaAssetId = nextMedia;
        this.byMedia.set(previous, link);
        this.byMedia.set(nextMedia, link);
        link.size = size;
        link.modified = modified;
        this.appendAudit({
          kind: 'mediaReplaced',
          songId: link.songId,
          trackId: link.trackId,
          mediaAssetId: nextMedia,
          storagePath: link.storagePath,
          previousMediaAssetId: previous,
          previousStoragePath: link.storagePath,
          atMillis: now,
          actor,
        });
        changed = true;
      } else if (!link.mediaAssetId) {
        link.mediaAssetId = isMediaAssetId(incomingMediaId) ? incomingMediaId : mintMedia();
        this.byMedia.set(link.mediaAssetId, link);
        link.size = size;
        link.modified = modified;
        changed = true;
      }
    }

    const next: Record<string, unknown> = {
      ...track,
      path: storagePath,
      trackId: link.trackId,
      mediaAssetId: link.mediaAssetId,
      songId: link.songId,
    };
    if (
      text(track.trackId) !== link.trackId ||
      text(track.mediaAssetId) !== link.mediaAssetId ||
      text(track.songId) !== link.songId ||
      normalizeStoragePath(track.path) !== storagePath
    ) {
      changed = true;
    }
    return { track: next, changed };
  }

  resolve(key: unknown): ResolvedTrackKey | null {
    const raw = text(key);
    if (!raw) return null;
    if (isTrackId(raw)) {
      const link = this.byTrack.get(raw);
      return link ? { kind: 'trackId', link } : null;
    }
    if (isMediaAssetId(raw)) {
      const link = this.byMedia.get(raw);
      return link ? { kind: 'mediaAssetId', link } : null;
    }
    const pathKey = normalizeStoragePath(raw);
    const bySong = this.bySong.get(raw) || this.bySong.get(pathKey);
    if (bySong) return { kind: 'songId', link: bySong };
    const byPath = this.byPath.get(raw) || this.byPath.get(pathKey);
    if (byPath) return { kind: 'storagePath', link: byPath };
    return null;
  }

  /** Value written into listening history and other legacy songId columns. */
  legacyWriteKey(key: unknown): string {
    const found = this.resolve(key);
    if (found?.link.songId) return found.link.songId;
    const raw = text(key);
    return raw ? normalizeStoragePath(raw) : '';
  }

  sameTrack(left: unknown, right: unknown): boolean {
    const a = this.resolve(left);
    const b = this.resolve(right);
    if (a && b) return a.link.trackId === b.link.trackId;
    if (this.readMode === 'legacy') {
      const la = text(left);
      const rb = text(right);
      return la !== '' && la === rb;
    }
    return false;
  }

  /**
   * Point a new storage path at an existing track. The old path and songId stay.
   */
  move(fromPath: unknown, toPath: unknown, opts?: { now?: number; actor?: string }): boolean {
    const from = normalizeStoragePath(fromPath);
    const to = normalizeStoragePath(toPath);
    if (!from || !to || from === to) return false;
    const link = this.byPath.get(from) || this.bySong.get(from);
    if (!link) return false;
    const owner = this.byPath.get(to) || this.bySong.get(to);
    if (owner && owner !== link) {
      this.appendAudit({
        kind: 'conflict',
        songId: link.songId,
        trackId: link.trackId,
        mediaAssetId: link.mediaAssetId,
        storagePath: to,
        previousMediaAssetId: link.mediaAssetId,
        previousStoragePath: link.storagePath,
        atMillis: opts?.now ?? Date.now(),
        actor: opts?.actor ?? 'catalog',
      });
      return false;
    }
    const previous = link.storagePath;
    link.previousStoragePaths = uniquePush(link.previousStoragePaths, previous);
    link.storagePath = to;
    this.byPath.set(to, link);
    this.byPath.set(from, link);
    this.appendAudit({
      kind: 'moved',
      songId: link.songId,
      trackId: link.trackId,
      mediaAssetId: link.mediaAssetId,
      storagePath: to,
      previousMediaAssetId: link.mediaAssetId,
      previousStoragePath: previous,
      atMillis: opts?.now ?? Date.now(),
      actor: opts?.actor ?? 'catalog',
    });
    return true;
  }

  rollback(actor = 'admin', now = Date.now()): void {
    this.readMode = 'legacy';
    this.healthConfirmed = false;
    this.appendAudit({
      kind: 'rollback',
      songId: '',
      trackId: '',
      mediaAssetId: '',
      storagePath: '',
      previousMediaAssetId: '',
      previousStoragePath: '',
      atMillis: now,
      actor,
    });
  }

  resumeStableReads(actor = 'admin', now = Date.now()): void {
    this.readMode = 'stable';
    this.appendAudit({
      kind: 'resumed',
      songId: '',
      trackId: '',
      mediaAssetId: '',
      storagePath: '',
      previousMediaAssetId: '',
      previousStoragePath: '',
      atMillis: now,
      actor,
    });
  }

  /** Records a health check. Does not remove links, files, or song ids. */
  confirmHealth(actor = 'admin', now = Date.now()): void {
    this.healthConfirmed = true;
    this.appendAudit({
      kind: 'healthConfirmed',
      songId: '',
      trackId: '',
      mediaAssetId: '',
      storagePath: '',
      previousMediaAssetId: '',
      previousStoragePath: '',
      atMillis: now,
      actor,
    });
  }

  private indexNew(link: TrackIdentityLink): void {
    this.links.push(link);
    this.reindex(link);
  }

  private reindex(link: TrackIdentityLink): void {
    if (link.songId) this.bySong.set(link.songId, link);
    if (link.trackId) this.byTrack.set(link.trackId, link);
    const paths = [link.storagePath, ...link.previousStoragePaths];
    for (const storagePath of paths) {
      if (!storagePath) continue;
      const owner = this.byPath.get(storagePath);
      if (!owner || owner === link) this.byPath.set(storagePath, link);
    }
    const media = [link.mediaAssetId, ...link.previousMediaAssetIds];
    for (const mediaAssetId of media) {
      if (!mediaAssetId) continue;
      const owner = this.byMedia.get(mediaAssetId);
      if (!owner || owner === link) this.byMedia.set(mediaAssetId, link);
    }
  }

  private appendAudit(entry: TrackIdentityAudit): void {
    this.audit.push(entry);
  }
}

export function hydrateCatalogIdentities(
  tracks: Record<string, unknown>[],
  book: TrackIdentityBook,
  opts?: { now?: number; actor?: string; assign?: boolean; newTrackId?: IdFactory; newMediaId?: IdFactory },
): { tracks: Record<string, unknown>[]; changed: boolean } {
  let changed = false;
  const next = tracks.map((track) => {
    const result = book.ensure(track, opts);
    if (result.changed) changed = true;
    return result.track;
  });
  return { tracks: next, changed };
}

/** True when every previously stored id and path still resolves. */
export function migrationPreservesLegacyKeys(
  before: TrackIdentityDocument,
  after: TrackIdentityDocument,
): boolean {
  const restored = TrackIdentityBook.fromJSON(after);
  for (const link of before.links) {
    if (link.songId && restored.resolve(link.songId)?.link.trackId !== link.trackId) return false;
    if (link.storagePath && restored.resolve(link.storagePath)?.link.trackId !== link.trackId) return false;
    if (link.trackId && restored.resolve(link.trackId)?.link.trackId !== link.trackId) return false;
    if (link.mediaAssetId && restored.resolve(link.mediaAssetId)?.kind !== 'mediaAssetId') return false;
    for (const oldPath of link.previousStoragePaths || []) {
      if (restored.resolve(oldPath)?.link.trackId !== link.trackId) return false;
    }
    for (const oldMedia of link.previousMediaAssetIds || []) {
      if (restored.resolve(oldMedia)?.link.trackId !== link.trackId) return false;
    }
  }
  return true;
}

function sanitizeLink(raw: unknown): TrackIdentityLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Partial<TrackIdentityLink>;
  const trackId = text(row.trackId);
  const songId = normalizeStoragePath(row.songId);
  const storagePath = normalizeStoragePath(row.storagePath) || songId;
  if (!isTrackId(trackId) || !songId) return null;
  const mediaAssetId = text(row.mediaAssetId);
  return {
    songId,
    trackId,
    mediaAssetId: isMediaAssetId(mediaAssetId) ? mediaAssetId : '',
    storagePath,
    size: num(row.size),
    modified: num(row.modified),
    previousMediaAssetIds: stringList(row.previousMediaAssetIds).filter(isMediaAssetId),
    previousStoragePaths: stringList(row.previousStoragePaths).map(normalizeStoragePath).filter(Boolean),
  };
}

function sanitizeAudit(raw: unknown): TrackIdentityAudit | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Partial<TrackIdentityAudit>;
  const kinds: TrackIdentityAuditKind[] = [
    'mapped',
    'mediaReplaced',
    'moved',
    'conflict',
    'rollback',
    'resumed',
    'healthConfirmed',
  ];
  if (!row.kind || !kinds.includes(row.kind)) return null;
  return {
    kind: row.kind,
    songId: text(row.songId),
    trackId: text(row.trackId),
    mediaAssetId: text(row.mediaAssetId),
    storagePath: text(row.storagePath),
    previousMediaAssetId: text(row.previousMediaAssetId),
    previousStoragePath: text(row.previousStoragePath),
    atMillis: num(row.atMillis),
    actor: text(row.actor),
  };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
}
