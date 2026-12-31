import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import { applyAllOverridesToMusicIndex } from '../routes/registerCatalogAdminRoutes';
import { loadMetadataOverrides, applyOverrideToTrack } from '../services/musicMetadataOverrides';
import {
  extractBilingualTitles,
  extractRichAudioMetadata,
  resolveUnifiedTrackDates,
  splitBilingualAlbum,
} from '../services/smartAudioMetadata';
import { isIndexableStoragePath, isSkippedStorageDirName } from '../utils/publicMedia';

const SIDECAR_COVER_EXTS = ['.cover.webp', '.cover.jpg', '.cover.jpeg', '.cover.png'];

export function hasSidecarCoverFile(audioFullPath: string): boolean {
  try {
    const dir = path.dirname(audioFullPath);
    const base = path.basename(audioFullPath, path.extname(audioFullPath));
    return SIDECAR_COVER_EXTS.some((ext) => fs.existsSync(path.join(dir, `${base}${ext}`)));
  } catch {
    return false;
  }
}

export interface MusicIndexCacheFile {
  version: 1;
  updatedAt: number;
  tracks: Record<string, { size: number; modified: number; track: any }>;
}

export interface MusicIndexerHooks {
  /** Optional fallback duration probe (e.g. ffprobe) when embedded metadata lacks duration. */
  probeDurationSec?: (fullPath: string) => Promise<number | null | undefined>;
  /** Enrich cached tracks after overrides (e.g. lyricsMeta flags). */
  onTransformLoadedTracks?: (tracks: Record<string, unknown>[]) => Promise<Record<string, unknown>[]>;
  /** Hydrate stable catalog IDs (trackId / mediaAssetId / songId) and optionally persist ledger. */
  onHydrateTracks?: (
    tracks: Record<string, unknown>[],
    actor: 'catalog' | 'index',
  ) => Promise<{ tracks: Record<string, unknown>[]; changed?: boolean }>;
  /** Called whenever musicIndex / musicIndexByPath maps are rebuilt. */
  onAfterRebuildMaps?: (tracks: any[]) => void;
  /** Called after indexing completes and cache is saved (e.g. artist catalog sync). */
  onAfterIndex?: (tracks: any[]) => Promise<void>;
  /** Custom progress reporter (overrides default console bar). */
  onProgress?: (progress: number, stage: string) => void;
  /** Called in finally block after indexing finishes or fails (e.g. clear browse cache). */
  onFinally?: () => void;
  /** Whether to trigger background Meilisearch lyrics sync after indexing (default: true). */
  autoSyncMeili?: boolean;
}

export class MusicIndexer {
  public musicIndex: any[] = [];
  public musicIndexByPath = new Map<string, any>();
  public musicIndexCacheMtime = 0;
  public isIndexing = false;
  public musicIndexDebounce: ReturnType<typeof setTimeout> | null = null;
  public loadingProgress = 0;
  public loadingStage = 'درحال راه‌اندازی سرور...';
  public musicIndexStatus = {
    enabled: false,
    running: false,
    totalFiles: 0,
    processedFiles: 0,
    reused: 0,
    parsed: 0,
    failed: 0,
    updatedAt: 0,
  };

  constructor(
    private readonly store: MontiboxDataStore,
    private readonly storageDir: string,
    private readonly hooks: MusicIndexerHooks = {},
  ) {}

  public emitLoadingProgress(progress: number, stage: string) {
    if (this.hooks.onProgress) {
      this.hooks.onProgress(progress, stage);
      this.loadingProgress = Math.max(this.loadingProgress, Math.min(100, Math.max(0, progress)));
      this.loadingStage = stage;
      return;
    }
    this.loadingProgress = Math.min(100, Math.max(0, progress));
    this.loadingStage = stage;
    const loadingProgressBar = '#'.repeat(Math.floor(this.loadingProgress / 5)) + '-'.repeat(20 - Math.floor(this.loadingProgress / 5));
    console.log(`[Loading] [${loadingProgressBar}] ${this.loadingProgress}% - ${stage}`);
  }

  public async loadMusicIndexCache(): Promise<MusicIndexCacheFile> {
    const fb: MusicIndexCacheFile = { version: 1, updatedAt: 0, tracks: {} };
    try {
      const parsed = await this.store.loadMusicIndexCache<MusicIndexCacheFile | null>(null);
      if (!parsed || parsed.version !== 1 || typeof parsed.tracks !== 'object') return fb;
      let purged = 0;
      const cleanTracks: MusicIndexCacheFile['tracks'] = {};
      for (const [key, entry] of Object.entries(parsed.tracks)) {
        const trackPath = entry?.track?.path ?? key;
        if (!isIndexableStoragePath(key) || !isIndexableStoragePath(trackPath)) {
          purged += 1;
          continue;
        }
        cleanTracks[key] = entry;
      }
      if (purged > 0) {
        const cleaned: MusicIndexCacheFile = {
          version: 1,
          updatedAt: Date.now(),
          tracks: cleanTracks,
        };
        this.saveMusicIndexCache(cleaned);
        console.log(`[MusicIndex] Purged ${purged} hidden/cache track entries from cache.`);
        return cleaned;
      }
      return parsed;
    } catch (error) {
      console.error('[MusicIndex] Failed to read cache, rebuilding index.', error);
      return fb;
    }
  }

  public saveMusicIndexCache(cache: MusicIndexCacheFile) {
    this.store.saveMusicIndexCache(cache);
    this.musicIndexCacheMtime = cache.updatedAt || Date.now();
  }

  public rebuildMusicIndexPathMap() {
    this.musicIndexByPath = new Map();
    for (const t of this.musicIndex) {
      if (!t?.path) continue;
      this.musicIndexByPath.set(t.path, t);
      this.musicIndexByPath.set(catalogPathFromLyricsClientInput(t.path), t);
    }
    this.hooks.onAfterRebuildMaps?.(this.musicIndex);
  }

  public lookupMusicIndexByRelativePath(relativePath: string): any | null {
    const raw = String(relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!raw) return null;
    const key = catalogPathFromLyricsClientInput(raw);
    return this.musicIndexByPath.get(raw) || this.musicIndexByPath.get(key) || null;
  }

  public async applyMusicIndexFromCache(cache: MusicIndexCacheFile) {
    let tracks = Object.values(cache.tracks)
      .map((entry) => entry?.track)
      .filter((t) => t && isIndexableStoragePath(t.path)) as Record<string, unknown>[];
    tracks = await applyAllOverridesToMusicIndex(this.store, tracks);
    if (this.hooks.onTransformLoadedTracks) {
      tracks = await this.hooks.onTransformLoadedTracks(tracks);
    }
    if (this.hooks.onHydrateTracks) {
      const hydrated = await this.hooks.onHydrateTracks(tracks, 'catalog');
      tracks = hydrated.tracks;
    }
    this.musicIndex = tracks;
    this.musicIndexCacheMtime = cache.updatedAt || 0;
    this.rebuildMusicIndexPathMap();
  }

  public async reloadMusicIndexFromCacheIfStale() {
    try {
      const cache = await this.loadMusicIndexCache();
      const updated = cache.updatedAt || 0;
      if (updated > this.musicIndexCacheMtime || this.musicIndex.length === 0) {
        await this.applyMusicIndexFromCache(cache);
      }
    } catch (err) {
      console.error('[MusicIndex] Cache reload failed:', err);
    }
  }

  public async buildTrackFromFile(
    fullPath: string,
    relativePath: string,
    stats: fs.Stats,
    existingDates?: { created_date?: string | null; createdDate?: number | null; createdAt?: number | null },
  ) {
    const pathParts = relativePath.split('/');
    const sidecarExists = hasSidecarCoverFile(fullPath);
    const fileName = path.basename(fullPath);
    try {
      const meta = await extractRichAudioMetadata(fullPath, fileName, {
        stats,
        existingCreated_date: existingDates?.created_date,
        existingCreatedDate: existingDates?.createdDate,
        existingCreatedAt: existingDates?.createdAt,
      });
      const titles = extractBilingualTitles({
        originalName: fileName,
        id3Title: meta.id3Title,
        rawArtist: meta.id3Artist,
        synopsis: meta.synopsis,
        hashtags: meta.hashtags,
      });
      const resolvedArtist = meta.id3Artist || titles.detectedPersianArtist || 'Unknown Artist';
      const resolvedArtists = meta.id3Artists.length
        ? meta.id3Artists
        : resolvedArtist !== 'Unknown Artist'
          ? [resolvedArtist]
          : ['Unknown Artist'];
      const splitAlbum = splitBilingualAlbum(meta.album);
      const title = titles.titleFa || meta.id3Title || fileName;
      return {
        name: fileName,
        path: relativePath,
        size: stats.size,
        modified: stats.mtimeMs,
        created_date: meta.created_date,
        createdDate: meta.createdDate,
        createdAt: meta.createdAt,
        artist: resolvedArtist,
        artists: resolvedArtists,
        ...(titles.detectedPersianArtist ? { detectedPersianArtist: titles.detectedPersianArtist } : {}),
        album: splitAlbum.album || meta.album || 'Unknown Album',
        ...(splitAlbum.albumEn ? { albumEn: splitAlbum.albumEn } : {}),
        title,
        ...(titles.titleEn ? { titleEn: titles.titleEn } : {}),
        duration: meta.durationSec,
        hasCover: meta.hasCover || sidecarExists,
        trackNo: meta.trackNo,
        trackTotal: meta.trackTotal,
        trackLabel: meta.trackLabel,
        discNo: meta.discNo,
        year: meta.year,
        genres: meta.genres,
        format: meta.format,
        codec: meta.codec,
        bitrate: meta.bitrateKbps,
        sampleRate: meta.sampleRate,
        channels: meta.channels,
        category: pathParts.length > 1 ? pathParts[0] : 'Uncategorized',
      };
    } catch {
      const fallbackDates = resolveUnifiedTrackDates({
        existingCreated_date: existingDates?.created_date,
        existingCreatedDate: existingDates?.createdDate,
        existingCreatedAt: existingDates?.createdAt,
        birthtimeMs: stats.birthtimeMs,
        mtimeMs: stats.mtimeMs,
      });
      return {
        name: fileName,
        path: relativePath,
        size: stats.size,
        modified: stats.mtimeMs,
        created_date: fallbackDates.created_date,
        createdDate: fallbackDates.createdDate,
        createdAt: fallbackDates.createdAt,
        artist: 'Unknown Artist',
        artists: ['Unknown Artist'],
        album: 'Unknown Album',
        title: fileName,
        duration: null,
        hasCover: sidecarExists,
        trackNo: null,
        trackTotal: null,
        trackLabel: null,
        discNo: null,
        year: fallbackDates.year,
        genres: [],
        format: path.extname(fileName).replace('.', '').toUpperCase() || 'AUDIO',
        codec: null,
        bitrate: null,
        sampleRate: null,
        channels: null,
        category: pathParts.length > 1 ? pathParts[0] : 'Uncategorized',
      };
    }
  }

  public async indexSingleTrackFromFile(fullPath: string, relativePath: string) {
    const rel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const stats = fs.statSync(fullPath);
    let track = await this.buildTrackFromFile(fullPath, rel, stats);
    const overrides = await loadMetadataOverrides(this.store);
    track = applyOverrideToTrack(track, overrides.byPath[rel]) as typeof track;
    return track;
  }

  public async indexMusic(opts?: { quiet?: boolean }) {
    if (this.isIndexing) return;
    const report = opts?.quiet
      ? ((_progress: number, _stage: string) => {})
      : (p: number, s: string) => this.emitLoadingProgress(p, s);
    this.isIndexing = true;
    this.musicIndexStatus = {
      enabled: true,
      running: true,
      totalFiles: 0,
      processedFiles: 0,
      reused: 0,
      parsed: 0,
      failed: 0,
      updatedAt: Date.now(),
    };
    report(30, 'Scanning music folders...');

    try {
      const cachedIndex = await this.loadMusicIndexCache();
      const nextCache: MusicIndexCacheFile = { version: 1, updatedAt: Date.now(), tracks: {} };
      const files: Array<{ fullPath: string; relativePath: string; stats: fs.Stats }> = [];
      const musicExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];

      const scan = async (dir: string) => {
        if (!fs.existsSync(dir)) return;
        const items = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const item of items) {
          const fullPath = path.join(dir, item.name);
          if (item.isDirectory()) {
            if (isSkippedStorageDirName(item.name)) continue;
            await scan(fullPath);
            continue;
          }

          if (item.name.startsWith('.')) continue;
          if (!musicExtensions.includes(path.extname(item.name).toLowerCase())) continue;
          const relativePath = path.relative(this.storageDir, fullPath).replace(/\\/g, '/');
          if (!isIndexableStoragePath(relativePath)) continue;
          const stats = await fs.promises.stat(fullPath);
          files.push({
            fullPath,
            relativePath,
            stats,
          });
        }
      };

      await scan(this.storageDir);
      this.musicIndexStatus.totalFiles = files.length;

      const newIndex: any[] = [];
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const modified = file.stats.mtime.getTime();
        const cached = cachedIndex.tracks[file.relativePath];

        // NOTE: do NOT treat `title === name` as broken — legitimate for files without embedded title.
        const cachedLooksBroken =
          cached?.track &&
          (cached.track.artist === 'Unknown Artist' ||
            !String(cached.track.title || '').trim() ||
            cached.track.format === undefined ||
            !cached.track.created_date);

        const sidecarCover = hasSidecarCoverFile(file.fullPath);

        if (
          cached &&
          cached.size === file.stats.size &&
          cached.modified === modified &&
          cached.track &&
          !cachedLooksBroken
        ) {
          const reusedTrack =
            sidecarCover && !cached.track.hasCover
              ? { ...cached.track, hasCover: true }
              : cached.track;
          newIndex.push(reusedTrack);
          nextCache.tracks[file.relativePath] =
            reusedTrack === cached.track ? cached : { ...cached, track: reusedTrack };
          this.musicIndexStatus.reused += 1;
        } else {
          try {
            // Preserve existing created_date/createdDate/createdAt — never overwrite with mtime on re-index.
            const built = await this.buildTrackFromFile(file.fullPath, file.relativePath, file.stats, {
              created_date: (cached?.track?.created_date as string | undefined) ?? null,
              createdDate: (cached?.track?.createdDate as number | undefined) ?? null,
              createdAt: (cached?.track?.createdAt as number | undefined) ?? null,
            });
            const track: Record<string, unknown> = {
              ...built,
              ...(cached?.track?.trackId ? { trackId: cached.track.trackId } : {}),
              ...(cached?.track?.mediaAssetId ? { mediaAssetId: cached.track.mediaAssetId } : {}),
              ...(cached?.track?.songId ? { songId: cached.track.songId } : {}),
            };

            if (!(Number(track.duration) > 0) && this.hooks.probeDurationSec) {
              try {
                const probed = await this.hooks.probeDurationSec(file.fullPath);
                if (probed && probed > 0) track.duration = probed;
              } catch {
                /* keep missing duration */
              }
            }

            newIndex.push(track);
            nextCache.tracks[file.relativePath] = { size: file.stats.size, modified, track };
            this.musicIndexStatus.parsed += 1;
          } catch {
            const fallbackTrack = cached?.track
              ? {
                  ...cached.track,
                  size: file.stats.size,
                  modified,
                  format: cached.track.format || (path.extname(file.fullPath).replace('.', '').toUpperCase() || 'AUDIO'),
                  created_date: cached.track.created_date || new Date(modified).toISOString().slice(0, 10),
                  createdDate: cached.track.createdDate || modified,
                  createdAt: cached.track.createdAt || cached.track.createdDate || modified,
                }
              : await this.buildTrackFromFile(file.fullPath, file.relativePath, file.stats);
            newIndex.push(fallbackTrack);
            nextCache.tracks[file.relativePath] = { size: file.stats.size, modified, track: fallbackTrack };
            this.musicIndexStatus.failed += 1;
          }
        }

        this.musicIndexStatus.processedFiles = index + 1;
        if (index % 25 === 0 || index === files.length - 1) {
          const scanProgress = files.length > 0 ? Math.round(((index + 1) / files.length) * 55) : 55;
          report(35 + scanProgress, `Indexing music ${index + 1}/${files.length}`);
        }
      }

      let finalTracks = await applyAllOverridesToMusicIndex(this.store, newIndex);
      if (this.hooks.onHydrateTracks) {
        const hydrated = await this.hooks.onHydrateTracks(finalTracks, 'index');
        finalTracks = hydrated.tracks;
        for (const track of finalTracks) {
          const rel = String(track?.path || '');
          const entry = nextCache.tracks[rel];
          if (!entry?.track) continue;
          entry.track = {
            ...entry.track,
            ...(track.trackId ? { trackId: track.trackId } : {}),
            ...(track.mediaAssetId ? { mediaAssetId: track.mediaAssetId } : {}),
            ...(track.songId ? { songId: track.songId } : {}),
          };
        }
      }
      this.musicIndex = finalTracks;

      if (this.hooks.onAfterIndex) {
        try {
          await this.hooks.onAfterIndex(this.musicIndex);
        } catch (hookErr) {
          console.warn('[MusicIndex] Post-index hook warning:', hookErr);
        }
      }

      this.rebuildMusicIndexPathMap();
      this.saveMusicIndexCache(nextCache);
      this.musicIndexStatus.running = false;
      this.musicIndexStatus.updatedAt = Date.now();
      console.log(`[MusicIndex] Indexed ${this.musicIndex.length} tracks. reused=${this.musicIndexStatus.reused} parsed=${this.musicIndexStatus.parsed} failed=${this.musicIndexStatus.failed}`);
      report(92, `Music ready: ${this.musicIndex.length} tracks`);

      if (this.hooks.autoSyncMeili !== false) {
        void (async () => {
          try {
            const { indexAllLyricsToMeili } = await import('../services/meiliIndexer');
            const { indexed } = await indexAllLyricsToMeili(
              this.store,
              this.musicIndex as Record<string, unknown>[],
            );
            console.log(`[Meilisearch] Auto-sync complete on startup: ${indexed} tracks`);
          } catch (err) {
            console.error('[Meilisearch] Auto-sync failed on startup:', err);
          }
        })();
      }
    } catch (err) {
      this.musicIndexStatus.running = false;
      this.musicIndexStatus.failed += 1;
      console.error('[MusicIndex] Indexing failed:', err);
      report(92, 'Music index failed; serving cached data');
    } finally {
      this.isIndexing = false;
      this.hooks.onFinally?.();
    }
  }

  public scheduleMusicIndexSoon(apiScope: string) {
    if (apiScope !== 'all' && apiScope !== 'montify' && apiScope !== 'fileify') return;
    if (process.env.MONTIBOX_SKIP_MUSIC_INDEX === '1') return;
    if (apiScope === 'fileify') {
      void this.reloadMusicIndexFromCacheIfStale();
      return;
    }
    if (this.musicIndexDebounce) clearTimeout(this.musicIndexDebounce);
    this.musicIndexDebounce = setTimeout(() => {
      this.musicIndexDebounce = null;
      this.indexMusic({ quiet: true }).catch((e) => console.error('[MusicIndex] Debounced index crashed:', e));
    }, 2500);
  }
}
