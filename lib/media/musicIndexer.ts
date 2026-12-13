import fs from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import { applyAllOverridesToMusicIndex } from '../routes/registerCatalogAdminRoutes';
import { loadMetadataOverrides, applyOverrideToTrack } from '../services/musicMetadataOverrides';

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
  ) {}

  public emitLoadingProgress(progress: number, stage: string) {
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
      .filter(Boolean) as Record<string, unknown>[];
    tracks = await applyAllOverridesToMusicIndex(this.store, tracks);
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

  public async buildTrackFromFile(fullPath: string, relativePath: string, stats: fs.Stats) {
    // Use birthtime as initial createdDate — prefer it over mtime so that
    // editing a file's metadata (which bumps mtime) doesn't reset the date.
    const initialCreatedDate = stats.birthtimeMs > 0 ? stats.birthtimeMs : stats.mtimeMs;
    const pathParts = relativePath.split('/');
    const sidecarExists = hasSidecarCoverFile(fullPath);
    try {
      const m = await parseFile(fullPath);
      return {
        name: path.basename(fullPath),
        path: relativePath,
        size: stats.size,
        modified: stats.mtimeMs,
        createdDate: initialCreatedDate,
        artist: m.common.artist || 'Unknown Artist',
        artists: m.common.artists || (m.common.artist ? [m.common.artist] : ['Unknown Artist']),
        album: m.common.album || 'Unknown Album',
        title: m.common.title || path.basename(fullPath),
        duration: m.format.duration,
        hasCover: !!m.common.picture?.[0] || sidecarExists,
        trackNo: m.common.track?.no ?? null,
        discNo: m.common.disk?.no ?? null,
        year: m.common.year || (m.common.date ? new Date(m.common.date).getFullYear() : null),
        genres: m.common.genre || [],
        category: pathParts.length > 1 ? pathParts[0] : 'Uncategorized',
      };
    } catch {
      return {
        name: path.basename(fullPath),
        path: relativePath,
        size: stats.size,
        modified: stats.mtimeMs,
        createdDate: initialCreatedDate,
        artist: 'Unknown Artist',
        artists: ['Unknown Artist'],
        album: 'Unknown Album',
        title: path.basename(fullPath),
        duration: null,
        hasCover: sidecarExists,
        trackNo: null,
        discNo: null,
        year: null,
        genres: [],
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
    const report = opts?.quiet ? ((_progress: number, _stage: string) => {}) : (p: number, s: string) => this.emitLoadingProgress(p, s);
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
      const skipDirs = ['.thumbnails', 'thumbnails', 'uploads', 'temp'];
      const musicExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];

      const scan = async (dir: string) => {
        if (!fs.existsSync(dir)) return;
        const items = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const item of items) {
          const fullPath = path.join(dir, item.name);
          if (item.isDirectory()) {
            if (skipDirs.includes(item.name.toLowerCase())) continue;
            await scan(fullPath);
            continue;
          }

          if (!musicExtensions.includes(path.extname(item.name).toLowerCase())) continue;
          const stats = await fs.promises.stat(fullPath);
          files.push({
            fullPath,
            relativePath: path.relative(this.storageDir, fullPath).replace(/\\/g, '/'),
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

        const cachedLooksBroken =
          cached?.track &&
          (cached.track.artist === 'Unknown Artist' ||
            !String(cached.track.title || '').trim() ||
            cached.track.title === cached.track.name);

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
          // Preserve existing createdDate — never overwrite with mtime on re-index.
          // The field is set once (on first index or via created_date override) and must not change.
          const preservedCreatedDate =
            (cached?.track?.createdDate as number | undefined) ||
            file.stats.birthtimeMs ||
            modified;
          try {
            const m = await parseFile(file.fullPath);
            const pathParts = file.relativePath.split('/');
            const track = {
              name: path.basename(file.fullPath),
              path: file.relativePath,
              size: file.stats.size,
              modified,
              createdDate: preservedCreatedDate,
              artist: m.common.artist || 'Unknown Artist',
              artists: m.common.artists || (m.common.artist ? [m.common.artist] : ['Unknown Artist']),
              album: m.common.album || 'Unknown Album',
              title: m.common.title || path.basename(file.fullPath),
              duration: m.format.duration,
              hasCover: !!m.common.picture?.[0] || sidecarCover,
              trackNo: m.common.track?.no ?? null,
              discNo: m.common.disk?.no ?? null,
              year: m.common.year || (m.common.date ? new Date(m.common.date).getFullYear() : null),
              genres: m.common.genre || [],
              category: pathParts.length > 1 ? pathParts[0] : 'Uncategorized',
            };

            newIndex.push(track);
            nextCache.tracks[file.relativePath] = { size: file.stats.size, modified, track };
            this.musicIndexStatus.parsed += 1;
          } catch {
            const fallbackTrack = cached?.track
              ? {
                  ...cached.track,
                  size: file.stats.size,
                  modified,
                  createdDate: preservedCreatedDate,
                  hasCover: Boolean(cached.track.hasCover || sidecarCover),
                }
              : {
                  name: path.basename(file.fullPath),
                  path: file.relativePath,
                  size: file.stats.size,
                  modified,
                  createdDate: preservedCreatedDate,
                  artist: 'Unknown Artist',
                  artists: ['Unknown Artist'],
                  album: 'Unknown Album',
                  title: path.basename(file.fullPath),
                  duration: null,
                  hasCover: sidecarCover,
                  trackNo: null,
                  discNo: null,
                  year: null,
                  genres: [],
                  category: file.relativePath.split('/')[0] || 'Uncategorized',
                };

            newIndex.push(fallbackTrack);
            nextCache.tracks[file.relativePath] = { size: file.stats.size, modified, track: fallbackTrack };
            this.musicIndexStatus.failed += 1;
          }
        }

        this.musicIndexStatus.processedFiles = index + 1;
        if (index % 25 === 0 || index === files.length - 1) {
          const scanProgress = files.length > 0 ? Math.round(((index + 1) / files.length) * 55) : 55;
          this.emitLoadingProgress(35 + scanProgress, `Indexing music ${index + 1}/${files.length}`);
        }
      }

      this.musicIndex = await applyAllOverridesToMusicIndex(this.store, newIndex);
      this.rebuildMusicIndexPathMap();
      this.saveMusicIndexCache(nextCache);
      this.musicIndexStatus.running = false;
      this.musicIndexStatus.updatedAt = Date.now();
      console.log(`[MusicIndex] Indexed ${this.musicIndex.length} tracks. reused=${this.musicIndexStatus.reused} parsed=${this.musicIndexStatus.parsed} failed=${this.musicIndexStatus.failed}`);
      this.emitLoadingProgress(92, `Music ready: ${this.musicIndex.length} tracks`);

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
    } catch (err) {
      this.musicIndexStatus.running = false;
      this.musicIndexStatus.failed += 1;
      console.error('[MusicIndex] Indexing failed:', err);
      this.emitLoadingProgress(92, 'Music index failed; serving cached data');
    } finally {
      this.isIndexing = false;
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
