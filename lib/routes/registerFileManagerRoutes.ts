import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
import pdfThumbnail from 'pdf-thumbnail';
import ffmpeg from 'fluent-ffmpeg';
import { parseFile } from 'music-metadata';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import {
    containInsideStorage,
    resolveStorageChild,
    resolveStorageDirectory,
    safeEntryName,
} from '../utils/storagePath';
import { hasHiddenStorageSegment, isAllowedPublicFile, type MediaKind } from '../utils/publicMedia';
import { hashFmPassword, verifyFmPassword } from '../utils/fmPassword';
import { collectAudioPathsUnder } from '../services/trackReferences';
import { purgeDeletedTracksFromSystem } from '../services/trackCatalogCleanup';
import { UPLOADED_MUSICS_PLAYLIST_ID, isUploadedMusicsPlaylist } from '../../src/shared/uploadedPlaylist';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getRequestAdmin } from '../utils/auth';
import { applyImageCdnCacheHeaders, applyStreamCacheHeaders } from '../utils/cdnImageCache';
import {
    applyProtectedAudioHeaders,
    createAudioStreamRateLimiter,
    validateAudioStreamRequest,
} from '../utils/audioStreamGuard';
import { trackActiveMediaStream, type ActiveMediaStreamKind } from '../services/serverTelemetryService';
import { isFfmpegAvailable } from '../media/ffmpegSetup';
import {
    encodePlaylistMosaicJpeg,
    ensureOptimizedTrackSidecarFromAudio,
    optimizeDataUrlCover,
    writeOptimizedThumbnail,
} from '../utils/imageOptimizer';

export interface FileManagerDeps {
    store: MontiboxDataStore;
    storageDir: string;
    thumbnailsDir: string;
    albumsDir: string;
    playlistsDir: string;
    upload: any;
    logActivity: (req: express.Request, action: string, details: any) => Promise<void>;
    safeRenameSync: (src: string, dest: string) => void;
    scheduleMusicIndexSoon: () => void;
    reloadMusicIndexFromCacheIfStale: () => Promise<void>;
    lookupMusicIndexByRelativePath: (filePath: string) => any;
    musicIndexPurgeDeps: any;
    sortedMusicFilesInAlbumFolder: (albumPath: string) => Promise<string[]>;
    todayKey: () => string;
    buildCustomDailyPlaylist: (pl: any, dayKey: string, period: number, cfg: any, userSalt?: string) => any;
    loadSuggestionsConfig: () => Promise<any>;
}

/** Registers Filify file manager routes and related streaming/cover/thumbnail endpoints. */
export function registerFileManagerRoutes(app: express.Express, deps: FileManagerDeps): void {
    const {
        store,
        storageDir,
        thumbnailsDir,
        albumsDir,
        playlistsDir,
        upload,
        logActivity,
        safeRenameSync,
        scheduleMusicIndexSoon,
        reloadMusicIndexFromCacheIfStale,
        lookupMusicIndexByRelativePath,
        musicIndexPurgeDeps,
        sortedMusicFilesInAlbumFolder,
        todayKey,
        buildCustomDailyPlaylist,
        loadSuggestionsConfig,
    } = deps;

    const FILE_MANAGER_SESSION_MS = 12 * 60 * 60 * 1000;
    const isFileManagerUnlocked = (req: express.Request) => {
        const username = req.session?.user?.username;
        if (username === 'admin') return true;
        const t = req.session?.fileManagerUnlockedAt;
        return typeof t === 'number' && Date.now() - t < FILE_MANAGER_SESSION_MS;
    };

    app.get('/api/file-manager/status', (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        res.json({ unlocked: isFileManagerUnlocked(req) });
    });

    const checkFmPasswordAndMigrate = async (candidate: unknown): Promise<boolean> => {
        const { ok, needsMigration } = await verifyFmPassword(candidate, store.appConfig.fmPassword);
        if (ok && needsMigration && typeof candidate === 'string' && candidate.length > 0) {
            try {
                store.appConfig.fmPassword = await hashFmPassword(candidate);
                await store.saveAppConfigAsync();
            } catch {
                /* migration failure must not block legitimate unlock */
            }
        }
        return ok;
    };

    app.post('/api/file-manager/unlock', express.json(), async (req, res) => {
        const pwd = String((req.body as { password?: string })?.password || '').trim();
        if (!pwd || !(await checkFmPasswordAndMigrate(pwd))) {
            return res.status(401).json({ ok: false, error: 'invalid_password' });
        }
        req.session.fileManagerUnlockedAt = Date.now();
        req.session.save((err) => {
            if (err) return res.status(500).json({ ok: false, error: 'session_save_failed' });
            res.json({ ok: true });
        });
    });

    app.post('/api/file-manager/lock', (req, res) => {
        delete req.session.fileManagerUnlockedAt;
        req.session.save(() => {
            res.json({ ok: true });
        });
    });

    app.get('/api/list', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).json({ error: 'file_manager_locked', items: [] });
        }
        void reloadMusicIndexFromCacheIfStale();
        const dir = (req.query.dir as string) || '';
        const fullPath = resolveStorageDirectory(storageDir, dir);
        if (!fullPath) {
            return res.status(403).json({ error: 'Access denied', items: [] });
        }

        if (!fs.existsSync(fullPath)) {
            return res.status(404).json({ error: 'Directory not found', items: [] });
        }

        try {
            const files = fs.readdirSync(fullPath);
            const filesToProcess = files.filter(file => !file.startsWith('.') && !['thumbnails', '.thumbnails', 'uploads', 'temp'].includes(file.toLowerCase()));

            const items = await Promise.all(filesToProcess.map(async file => {
                const filePath = path.join(fullPath, file);
                const stat = fs.statSync(filePath);
                const ext = path.extname(file).toLowerCase();
                const isMusic = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(ext);
                const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext);
                const isVideo = ['.mp4', '.webm', '.ogg', '.mov', '.mkv'].includes(ext);
                const isPdf = ext === '.pdf';

                let metadata: any = {};
                if (isMusic && stat.isFile()) {
                    const relativePath = dir
                        ? `${dir}/${file}`.replace(/\\/g, '/').replace(/^\/+/, '')
                        : file;
                    const indexed = lookupMusicIndexByRelativePath(relativePath);
                    if (indexed) {
                        metadata = {
                            artist: indexed.artist,
                            album: indexed.album,
                            title: indexed.title || indexed.name,
                            duration: indexed.duration,
                            hasCover: indexed.hasCover,
                        };
                    }
                }

                return {
                    name: file,
                    type: stat.isFile() ? 'file' : 'folder',
                    size: stat.isFile() ? stat.size : null,
                    modified: stat.mtime.getTime(),
                    isImage,
                    isMusic,
                    isVideo,
                    isPdf,
                    ...metadata
                };
            }));

            items.sort((a, b) => {
                if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
                return a.name.localeCompare(b.name);
            });
            const query = parseListQuery(req, { defaultLimit: 200, maxLimit: 500 });
            const page = paginateArray(items, query);
            res.json({
                currentDir: dir,
                items: page.items,
                total: page.total,
                page: page.page,
                limit: page.limit,
                offset: page.offset,
                hasMore: page.hasMore,
            });
        } catch (err) {
            res.status(500).json({ error: 'Error reading directory', items: [] });
        }
    });

    app.post('/api/upload', upload.single('file'), (req, res) => {
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).json({ success: false, message: 'File manager is locked' });
        }
        const dir = (req.query.dir as string) || '';
        const targetDir = resolveStorageDirectory(storageDir, dir);
        if (!targetDir) {
            if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: 'Invalid directory' });
        }

        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        const file = req.file;
        if (!file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }
        const safeName = safeEntryName(file.originalname);
        if (!safeName) {
            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
            return res.status(400).json({ success: false, message: 'Invalid file name' });
        }

        try {
            const destPath = path.join(targetDir, safeName);
            safeRenameSync(file.path, destPath);
            const ext = path.extname(safeName).toLowerCase();
            if (['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(ext)) {
                void ensureOptimizedTrackSidecarFromAudio(destPath).catch(() => false);
            }
            void logActivity(req, 'upload', { dir, fileName: file.originalname });
            scheduleMusicIndexSoon();
            res.json({ success: true, message: `File uploaded` });
        } catch (error: any) {
            res.status(500).json({ success: false, message: error.message });
        }
    });

    app.post('/api/create_folder', (req, res) => {
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).json({ success: false, message: 'File manager is locked' });
        }
        const { dir, name } = req.body;
        const fullPath = resolveStorageChild(storageDir, dir, name);
        if (!fullPath) {
            return res.status(400).json({ success: false, message: 'Invalid path' });
        }
        if (fs.existsSync(fullPath)) {
            return res.json({ success: false, message: 'Already exists' });
        }
        fs.mkdirSync(fullPath, { recursive: true });
        void logActivity(req, 'create_folder', { dir, name });
        res.json({ success: true });
    });

    app.post('/api/delete', async (req, res) => {
        const { dir, name, password } = req.body;
        const isAdmin = Boolean(getRequestAdmin(req) || req.session?.user?.username === 'admin');

        if (!isAdmin && !isFileManagerUnlocked(req) && !(await checkFmPasswordAndMigrate(password))) {
            return res.status(403).json({ success: false, message: 'Invalid password' });
        }
        const fullPath = resolveStorageChild(storageDir, dir, name);
        if (!fullPath) {
            return res.status(400).json({ success: false, message: 'Invalid path' });
        }
        if (!fs.existsSync(fullPath)) {
            return res.json({ success: false, message: 'Not found' });
        }

        const audioPaths = collectAudioPathsUnder(storageDir, dir || '', name);

        const deleteRecursive = (p: string) => {
            if (fs.statSync(p).isFile()) {
                fs.unlinkSync(p);
            } else {
                fs.readdirSync(p).forEach(file => deleteRecursive(path.join(p, file)));
                fs.rmdirSync(p);
            }
        };

        try {
            deleteRecursive(fullPath);
            if (audioPaths.length > 0) {
                void purgeDeletedTracksFromSystem(store, audioPaths, musicIndexPurgeDeps).catch((err) => {
                    console.error('[api/delete] track reference purge failed:', err);
                });
            }
            void logActivity(req, 'delete', { dir, name });
            res.json({ success: true });
        } catch (error: any) {
            res.status(500).json({ success: false, message: error.message });
        }
    });

    app.post('/api/rename', (req, res) => {
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).json({ success: false, message: 'File manager is locked' });
        }
        const { dir, oldName, newName } = req.body;
        const oldPath = resolveStorageChild(storageDir, dir, oldName);
        const newPath = resolveStorageChild(storageDir, dir, newName);
        if (!oldPath || !newPath) {
            return res.status(400).json({ success: false, message: 'Invalid path' });
        }

        if (!fs.existsSync(oldPath)) {
            return res.json({ success: false, message: 'Not found' });
        }
        if (fs.existsSync(newPath)) {
            return res.json({ success: false, message: 'Already exists' });
        }

        fs.renameSync(oldPath, newPath);
        void logActivity(req, 'rename', { dir, oldName, newName });
        res.json({ success: true });
    });

    app.post('/api/copy', async (req, res) => {
        const { dir, names, target, password } = req.body;
        const isAdmin = Boolean(getRequestAdmin(req) || req.session?.user?.username === 'admin');

        if (!isAdmin && !isFileManagerUnlocked(req) && !(await checkFmPasswordAndMigrate(password))) {
            return res.status(403).json({ success: false, message: 'Invalid password' });
        }

        if (!Array.isArray(names)) {
            return res.status(400).json({ success: false, message: 'Invalid names' });
        }
        const destDirPath = resolveStorageDirectory(storageDir, target || '');
        if (!destDirPath || !fs.existsSync(destDirPath)) {
            return res.status(400).json({ success: false, message: 'Destination not found' });
        }

        const copyRecursive = (src: string, dest: string) => {
            const stats = fs.statSync(src);
            if (stats.isDirectory()) {
                if (!fs.existsSync(dest)) fs.mkdirSync(dest);
                fs.readdirSync(src).forEach(child => {
                    copyRecursive(path.join(src, child), path.join(dest, child));
                });
            } else {
                fs.copyFileSync(src, dest);
            }
        };

        const results = names.map((name: string) => {
            const srcPath = resolveStorageChild(storageDir, dir, name);
            const destName = safeEntryName(name);
            if (!srcPath || !destName) return { name, success: false, message: 'Invalid path' };
            const destPath = path.join(destDirPath, destName);
            try {
                copyRecursive(srcPath, destPath);
                void logActivity(req, 'copy', { from: dir, to: target, name });
                return { name, success: true };
            } catch (e: any) {
                return { name, success: false, message: e.message };
            }
        });

        res.json({ success: results.every((r: any) => r.success), results });
    });

    app.post('/api/move', async (req, res) => {
        const { dir, names, target, password } = req.body;
        const isAdmin = Boolean(getRequestAdmin(req) || req.session?.user?.username === 'admin');

        if (!isAdmin && !isFileManagerUnlocked(req) && !(await checkFmPasswordAndMigrate(password))) {
            return res.status(403).json({ success: false, message: 'Invalid password' });
        }

        if (!Array.isArray(names)) {
            return res.status(400).json({ success: false, message: 'Invalid names' });
        }
        const destDirPath = resolveStorageDirectory(storageDir, target || '');
        if (!destDirPath || !fs.existsSync(destDirPath)) {
            return res.status(400).json({ success: false, message: 'Destination not found' });
        }

        const results = names.map((name: string) => {
            const srcPath = resolveStorageChild(storageDir, dir, name);
            const destName = safeEntryName(name);
            if (!srcPath || !destName) return { name, success: false, message: 'Invalid path' };
            const destPath = path.join(destDirPath, destName);
            try {
                fs.renameSync(srcPath, destPath);
                void logActivity(req, 'move', { from: dir, to: target, name });
                return { name, success: true };
            } catch (e: any) {
                return { name, success: false, message: e.message };
            }
        });

        res.json({ success: results.every((r: any) => r.success), results });
    });

    app.get('/api/download', (req, res) => {
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).send('File manager is locked');
        }
        if (hasHiddenStorageSegment(req.query.file)) {
            return res.status(404).send('File not found');
        }
        const fullPath = containInsideStorage(storageDir, req.query.file);
        if (!fullPath || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
            return res.status(404).send('File not found');
        }
        res.download(fullPath);
    });

    const streamAudioMime = (filePath: string) => {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.mp3') return 'audio/mpeg';
        if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
        if (ext === '.ogg') return 'audio/ogg';
        if (ext === '.wav') return 'audio/wav';
        if (ext === '.flac') return 'audio/flac';
        return 'application/octet-stream';
    };

    const inferMediaKind = (filePath: string): ActiveMediaStreamKind => {
        const ext = path.extname(filePath).toLowerCase();
        if (['.mp4', '.webm', '.mov', '.mkv', '.m4v'].includes(ext)) return 'video';
        if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg'].includes(ext)) return 'image';
        return 'audio';
    };

    const serveStorageFileStream = (req: express.Request, res: express.Response, fullPath: string) => {
        const stat = fs.statSync(fullPath);
        const fileSize = stat.size;
        const contentType = streamAudioMime(fullPath);
        const range = req.headers.range;
        res.setHeader('Accept-Ranges', 'bytes');
        if (inferMediaKind(fullPath) === 'audio') {
            applyProtectedAudioHeaders(res);
        } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
        // Quietly swallow client-abort errors (ECONNRESET / premature close). Under high
        // concurrency players abort half-read streams constantly; an unhandled stream 'error'
        // would otherwise crash the request and spam the logs.
        const pipeWithGuard = (stream: fs.ReadStream) => {
            const tracker = trackActiveMediaStream({
                kind: inferMediaKind(fullPath),
                filePath: fullPath,
                storageDir,
                rangeRequested: Boolean(range),
            });
            stream.on('data', (chunk) => tracker.addBytes(chunk.length));
            stream.once('close', tracker.close);
            stream.on('error', () => {
                tracker.close();
                if (!res.headersSent) res.status(500).end();
                else res.destroy();
            });
            res.once('close', () => {
                tracker.close();
                stream.destroy();
            });
            stream.pipe(res);
        };
        if (range) {
            // RFC 7233 compliant single-range parser. Supports `bytes=start-end`,
            // `bytes=start-` (open-ended) and `bytes=-suffix` (last N bytes).
            const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (!m || (!m[1] && !m[2]) || fileSize === 0) {
                res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
                return res.end();
            }
            let start: number;
            let end: number;
            if (!m[1]) {
                // suffix range: last N bytes
                const suffix = parseInt(m[2], 10);
                start = Math.max(0, fileSize - suffix);
                end = fileSize - 1;
            } else {
                start = parseInt(m[1], 10);
                // An absent or oversized end means "to the end of the file" — clamp, don't reject.
                end = m[2] ? Math.min(parseInt(m[2], 10), fileSize - 1) : fileSize - 1;
            }
            if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
                res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
                return res.end();
            }
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
            res.setHeader('Content-Length', end - start + 1);
            res.setHeader('Content-Type', contentType);
            pipeWithGuard(fs.createReadStream(fullPath, { start, end, highWaterMark: 64 * 1024 }));
            return;
        }
        res.setHeader('Content-Length', fileSize);
        res.setHeader('Content-Type', contentType);
        pipeWithGuard(fs.createReadStream(fullPath, { highWaterMark: 64 * 1024 }));
    };

    const lowBitrateInFlight = new Map<string, Promise<string | null>>();
    const getOrBuildLowBitrateAudioPath = async (fullPath: string): Promise<string | null> => {
        if (!isFfmpegAvailable()) return null;
        let stat: fs.Stats;
        try {
            stat = fs.statSync(fullPath);
        } catch {
            return null;
        }
        // Skip transcode if the file is already small (< 1.2 MB)
        if (stat.size <= 1_200_000) return null;

        const cacheDir = path.join(thumbnailsDir, 'datasaver-cache');
        const key = crypto
            .createHash('sha1')
            .update(`${fullPath}:${stat.size}:${Math.round(stat.mtimeMs)}`)
            .digest('hex');
        const destPath = path.join(cacheDir, `${key}.mp3`);

        try {
            if (fs.existsSync(destPath) && fs.statSync(destPath).size > 4096) {
                return destPath;
            }
        } catch {
            /* rebuild */
        }

        const existing = lowBitrateInFlight.get(key);
        if (existing) return existing;

        const job = (async (): Promise<string | null> => {
            try {
                fs.mkdirSync(cacheDir, { recursive: true });
                const tmpPath = `${destPath}.${process.pid}.tmp.mp3`;
                await new Promise<void>((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('ffmpeg_timeout')), 25_000);
                    ffmpeg(fullPath)
                        .noVideo()
                        .outputOptions(['-map_metadata', '-1'])
                        .audioCodec('libmp3lame')
                        .audioBitrate('64k')
                        .audioChannels(1)
                        .audioFrequency(32000)
                        .format('mp3')
                        .on('end', () => {
                            clearTimeout(timer);
                            resolve();
                        })
                        .on('error', (err) => {
                            clearTimeout(timer);
                            reject(err);
                        })
                        .save(tmpPath);
                });
                if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 4096) {
                    safeRenameSync(tmpPath, destPath);
                    return destPath;
                }
                try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
                return null;
            } catch {
                return null;
            } finally {
                lowBitrateInFlight.delete(key);
            }
        })();

        lowBitrateInFlight.set(key, job);
        return job;
    };

    const directAudioStreamLimiter = createAudioStreamRateLimiter();

    app.get('/api/stream', (req, res, next) => {
        const rawFile = String(req.query.file || '').toLowerCase();
        const isAudioExt = /\.(mp3|m4a|ogg|wav|flac|aac|opus)(\?|$)/i.test(rawFile);
        if (!isAudioExt) return next();
        return directAudioStreamLimiter(req, res, next);
    }, async (req, res) => {
        const fullPath = containInsideStorage(storageDir, req.query.file);
        if (!fullPath) {
            return res.status(400).send('Invalid file path');
        }
        const allowed: MediaKind[] = isFileManagerUnlocked(req)
            ? ['audio', 'image', 'video', 'pdf']
            : ['audio', 'image', 'video'];
        if (!isAllowedPublicFile(req.query.file, fullPath, allowed)) {
            return res.status(404).send('File not found');
        }
        if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
            return res.status(404).send('File not found');
        }
        const mediaKind = inferMediaKind(fullPath);
        if (mediaKind === 'audio') {
            const guard = validateAudioStreamRequest(req, {
                ref: String(req.query.file || ''),
                isAuthenticated: Boolean((req as any).session?.user?.username || isFileManagerUnlocked(req)),
            });
            if (!guard.allowed) {
                return res.status(guard.status).send('Forbidden');
            }
            applyProtectedAudioHeaders(res);
        } else {
            applyStreamCacheHeaders(res);
        }
        if (typeof req.headers.cookie === 'string' && req.headers.cookie.includes('khime_gpb=')) {
            res.setHeader('Set-Cookie', 'khime_gpb=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
        }

        const wantLowQuality = String(req.query.quality || '').toLowerCase() === 'low';
        if (wantLowQuality && mediaKind === 'audio') {
            const lowPath = await getOrBuildLowBitrateAudioPath(fullPath).catch(() => null);
            if (lowPath && fs.existsSync(lowPath)) {
                res.setHeader('X-Khime-Quality', 'low');
                serveStorageFileStream(req, res, lowPath);
                return;
            }
        }

        serveStorageFileStream(req, res, fullPath);
    });

    type ResolvedMusicCover =
        | { kind: 'file'; filePath: string; mtimeMs: number }
        | { kind: 'buffer'; buffer: Buffer; mime: string; mtimeMs: number };

    const resolveMusicCoverSource = async (fullPath: string): Promise<ResolvedMusicCover | null> => {
        const sidecarDir = path.dirname(fullPath);
        const sidecarBase = path.basename(fullPath, path.extname(fullPath));
        const sidecarPaths = [
            path.join(sidecarDir, `${sidecarBase}.cover.webp`),
            path.join(sidecarDir, `${sidecarBase}.cover.jpg`),
            path.join(sidecarDir, `${sidecarBase}.cover.jpeg`),
            path.join(sidecarDir, `${sidecarBase}.cover.png`),
        ];
        for (const sp of sidecarPaths) {
            if (fs.existsSync(sp)) {
                return { kind: 'file', filePath: sp, mtimeMs: Math.round(fs.statSync(sp).mtimeMs) };
            }
        }

        try {
            const metadata = await parseFile(fullPath);
            const picture = metadata.common.picture?.[0];
            if (picture) {
                const mime = picture.format
                    ? (picture.format.includes('/') ? picture.format : `image/${picture.format}`)
                    : 'image/jpeg';
                return {
                    kind: 'buffer',
                    buffer: Buffer.from(picture.data),
                    mime,
                    mtimeMs: Math.round(fs.statSync(fullPath).mtimeMs),
                };
            }
        } catch {
            // ignore metadata parse failure and fall back to folder cover
        }

        const coverFiles = ['cover.webp', 'cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.png', 'album.jpg', 'album.png'];
        for (const cf of coverFiles) {
            const cp = path.join(sidecarDir, cf);
            if (fs.existsSync(cp)) {
                return { kind: 'file', filePath: cp, mtimeMs: Math.round(fs.statSync(cp).mtimeMs) };
            }
        }
        return null;
    };

    app.get('/api/cover', async (req, res) => {
        const file = req.query.file as string;
        if (!file) return res.status(400).send('Missing file');

        const fullPath = containInsideStorage(storageDir, file);
        if (!fullPath || !isAllowedPublicFile(file, fullPath, ['image', 'audio']) || !fs.existsSync(fullPath)) {
            // A missing cover is normal — the client has image onError fallbacks. Do NOT
            // log: these fire many times per page (every artist without a banner/thumb),
            // and the flood of synchronous stderr writes can stall the event loop and
            // bury real errors in pm2. Return 404 quietly with a cache hint.
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.status(404).send();
        }

        const ext = path.extname(fullPath).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg'].includes(ext)) {
            applyImageCdnCacheHeaders(req, res, 'mutable');
            return res.sendFile(fullPath);
        }

        try {
            const resolved = await resolveMusicCoverSource(fullPath);
            if (resolved?.kind === 'file') {
                applyImageCdnCacheHeaders(req, res, 'mutable');
                return res.sendFile(resolved.filePath);
            }
            if (resolved?.kind === 'buffer') {
                res.set('Content-Type', resolved.mime);
                applyImageCdnCacheHeaders(req, res, 'mutable');
                return res.send(resolved.buffer);
            }
            res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
            res.status(404).send('No cover found');
        } catch (e) {
            console.error(`Error parsing metadata for cover: ${fullPath}`, e);
            res.status(500).send('Error parsing metadata');
        }
    });

    app.get('/api/playlist/cover/curated/:curatorId', async (req, res) => {
        const curatorId = String(req.params.curatorId || '').trim();
        if (!curatorId) return res.status(400).send('curatorId required');
        try {
            const cfg = await loadSuggestionsConfig();
            const pl = cfg.customDailyPlaylists.find((c: any) => c.id === curatorId);
            if (!pl) return res.status(404).send('Not found');
            if (pl.coverPath) {
                const coverFull = containInsideStorage(storageDir, pl.coverPath);
                if (coverFull && fs.existsSync(coverFull)) {
                    return res.redirect(302, `/api/cover?file=${encodeURIComponent(String(pl.coverPath))}`);
                }
            }
            const dayKey = todayKey();
            const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
            const period = Math.floor(Date.now() / refreshMs);
            const built = buildCustomDailyPlaylist(pl, dayKey, period, cfg, '');
            if (!built) return res.status(404).send('No cover');
            if (built.coverPath) {
                return res.redirect(302, `/api/cover?file=${encodeURIComponent(String(built.coverPath))}`);
            }
            const first = (built.tracks || []).find((t: any) => t?.hasCover) || built.tracks?.[0];
            if (first?.path) {
                return res.redirect(302, `/api/cover?file=${encodeURIComponent(String(first.path))}`);
            }
            return res.status(404).send('No cover');
        } catch (e) {
            console.error('[cover/curated]', e);
            return res.status(500).send('Error');
        }
    });

    app.get('/api/playlist/cover/:username/:playlistId', async (req, res) => {
        const { username, playlistId } = req.params;
        let playlist: any = null;
        let tracks: any[] = [];
        let publicFolderCoverPath: string | null = null;

        if (username === 'public' || username === 'montify' || username === 'public-album') {
            const baseDir = username === 'public-album' ? albumsDir : playlistsDir;
            const playlistPath = path.join(baseDir, path.basename(playlistId));
            if (fs.existsSync(playlistPath)) {
                for (const cExt of ['.webp', '.jpg', '.jpeg', '.png']) {
                    const cp = path.join(playlistPath, `cover${cExt}`);
                    if (fs.existsSync(cp)) {
                        publicFolderCoverPath = cp;
                        break;
                    }
                }
                const files = fs.readdirSync(playlistPath);
                const musicExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];
                tracks = files
                    .filter(file => !file.startsWith('.') && musicExtensions.includes(path.extname(file).toLowerCase()))
                    .map(file => ({ path: `${username === 'public-album' ? 'Albums' : 'Playlists'}/${playlistId}/${file}` }));
                playlist = { id: playlistId, name: playlistId, tracks };
            }
        } else {
            const { resolveUserRowByIdentifier } = await import('../services/usernameService');
            const row = await resolveUserRowByIdentifier(store, username);
            if (row) {
                const playlists = row.playlists as any[];
                playlist = playlists.find((p: any) => p.id === playlistId || p.name === playlistId);
                if (playlist) {
                    tracks = playlist.tracks || [];
                }
            }
        }

        if (!playlist) return res.status(404).send('Playlist not found');

        if (playlistId === UPLOADED_MUSICS_PLAYLIST_ID || isUploadedMusicsPlaylist(playlist)) {
            return res.redirect(302, '/playlist.png');
        }

        try {
            if (publicFolderCoverPath && fs.existsSync(publicFolderCoverPath)) {
                applyImageCdnCacheHeaders(req, res, 'mutable');
                return res.sendFile(publicFolderCoverPath);
            }

            // On-disk albums: single cover = first track (by disc/track order), not a 4-tile mosaic.
            if (username === 'public-album') {
                const sorted = await sortedMusicFilesInAlbumFolder(path.join(albumsDir, path.basename(playlistId)));
                if (!sorted.length) return res.status(404).send('No cover');
                const rel = `Albums/${path.basename(playlistId)}/${sorted[0]}`;
                return res.redirect(302, `/api/cover?file=${encodeURIComponent(rel)}`);
            }

            // If custom cover exists, return it optimized without bloating transfer
            if (playlist.cover && playlist.cover.startsWith('data:')) {
                const optimizedBuf = await optimizeDataUrlCover(playlist.cover).catch(() => null);
                if (optimizedBuf) {
                    res.set('Content-Type', 'image/webp');
                    applyImageCdnCacheHeaders(req, res, 'mutable');
                    return res.send(optimizedBuf);
                }
                const base64Data = playlist.cover.split(',')[1];
                const buffer = Buffer.from(base64Data, 'base64');
                res.set('Content-Type', 'image/jpeg');
                applyImageCdnCacheHeaders(req, res, 'mutable');
                return res.send(buffer);
            }

            if (tracks.length === 0) {
                return res.redirect(302, '/playlist-default.png');
            }

            if (tracks.length < 4) {
                return res.redirect(`/api/cover?file=${encodeURIComponent(tracks[0].path)}`);
            }

            // Generate high-res 4-grid cover (800x800 default -> 400x400 per tile)
            const candidateTracks = tracks.slice(0, 12);
            const resolvedBuffers: Buffer[] = [];
            for (const t of candidateTracks) {
                if (resolvedBuffers.length >= 4) break;
                const trackPath = containInsideStorage(storageDir, t.path);
                if (!trackPath || !fs.existsSync(trackPath)) continue;
                try {
                    const cov = await resolveMusicCoverSource(trackPath);
                    if (cov?.kind === 'file') {
                        resolvedBuffers.push(fs.readFileSync(cov.filePath));
                    } else if (cov?.kind === 'buffer') {
                        resolvedBuffers.push(cov.buffer);
                    }
                } catch {
                    /* ignore */
                }
            }

            if (resolvedBuffers.length === 0) {
                return res.status(404).send('No cover');
            }

            const size = 800;
            const halfSize = size / 2;

            const composite = [];
            for (let i = 0; i < 4; i++) {
                const buffer = resolvedBuffers[i] || resolvedBuffers[i % resolvedBuffers.length] || resolvedBuffers[0];
                if (buffer) {
                    const resized = await sharp(buffer)
                        .rotate()
                        .resize(halfSize, halfSize, { fit: 'cover', position: 'centre' })
                        .toBuffer();
                    composite.push({
                        input: resized,
                        top: i < 2 ? 0 : halfSize,
                        left: i % 2 === 0 ? 0 : halfSize
                    });
                }
            }

            const finalBuffer = await encodePlaylistMosaicJpeg(composite, size);

            res.set('Content-Type', 'image/jpeg');
            applyImageCdnCacheHeaders(req, res, 'mutable');
            res.send(finalBuffer);
        } catch (e) {
            console.error('Error generating grid cover:', e);
            res.status(500).send('Error generating grid cover');
        }
    });

    const sendThumbnailFallback = (res: express.Response, kind: 'video' | 'audio' | 'file', label: string) => {
        const accent = kind === 'video' ? '#2563eb' : kind === 'audio' ? '#14b8a6' : '#64748b';
        const svg = `
          <svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
            <defs>
              <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0%" stop-color="#020617" />
                <stop offset="100%" stop-color="#111827" />
              </linearGradient>
            </defs>
            <rect width="320" height="320" rx="36" fill="url(#bg)" />
            <rect x="26" y="26" width="268" height="268" rx="28" fill="${accent}" opacity="0.18" />
            <circle cx="160" cy="132" r="44" fill="${accent}" opacity="0.95" />
            <rect x="74" y="214" width="172" height="20" rx="10" fill="#e5e7eb" opacity="0.95" />
            <text x="160" y="272" font-family="Arial, sans-serif" font-size="18" fill="#94a3b8" text-anchor="middle">${label.slice(0, 18)}</text>
          </svg>
        `.trim();
        res.type('image/svg+xml').send(svg);
    };

    app.get('/api/thumbnail', async (req, res) => {
        const file = req.query.file as string;
        const fullPath = containInsideStorage(storageDir, file);
        if (!fullPath || !isAllowedPublicFile(file, fullPath, ['image', 'audio', 'video', 'pdf']) || !fs.existsSync(fullPath)) {
            return res.status(404).send();
        }

        const ext = path.extname(file).toLowerCase();
        const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext);
        const isMusic = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(ext);
        const isVideo = ['.mp4', '.webm', '.ogg', '.mov', '.mkv', '.m3u8'].includes(ext);
        const isPdf = ext === '.pdf';

        if (!isImage && !isMusic && !isVideo && !isPdf) {
            sendThumbnailFallback(res, 'file', 'Unsupported');
            return;
        }

        const rawSize = Number(req.query.size);
        const targetSize = Number.isFinite(rawSize) && rawSize > 0
            ? Math.max(120, Math.min(1200, Math.round(rawSize)))
            : 480;

        let sourceMtimeMs = 0;
        let resolvedMusicCover: ResolvedMusicCover | null = null;
        try {
            if (isMusic) {
                resolvedMusicCover = await resolveMusicCoverSource(fullPath);
                sourceMtimeMs = resolvedMusicCover?.mtimeMs ?? Math.round(fs.statSync(fullPath).mtimeMs);
            } else {
                sourceMtimeMs = Math.round(fs.statSync(fullPath).mtimeMs);
            }
        } catch {
            sourceMtimeMs = 0;
        }

        const thumbName =
            crypto
                .createHash('sha256')
                .update(`v3:${targetSize}:${sourceMtimeMs}:${file}`)
                .digest('hex') + '.webp';
        const thumbPath = path.join(thumbnailsDir, thumbName);

        if (fs.existsSync(thumbPath)) {
            applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
            return res.sendFile(thumbPath);
        }

        try {
            if (isImage) {
                await writeOptimizedThumbnail(fullPath, thumbPath, targetSize);
                applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
                return res.sendFile(thumbPath);
            } else if (isMusic) {
                const input =
                    resolvedMusicCover?.kind === 'file'
                        ? resolvedMusicCover.filePath
                        : resolvedMusicCover?.kind === 'buffer'
                          ? resolvedMusicCover.buffer
                          : null;
                if (input) {
                    await writeOptimizedThumbnail(input, thumbPath, targetSize);
                    applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
                    return res.sendFile(thumbPath);
                }
                sendThumbnailFallback(res, 'audio', 'Audio');
                return;
            } else if (isVideo) {
                 const videoThumbDim = Math.min(targetSize, 720);
                 await new Promise((resolve, reject) => {
                     ffmpeg(fullPath)
                         .screenshots({
                             count: 1,
                             timestamps: ['00:00:01'],
                             folder: thumbnailsDir,
                             filename: thumbName,
                             size: `${videoThumbDim}x${videoThumbDim}`
                         })
                         .on('end', resolve)
                         .on('error', reject);
                 });
                 applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
                 return res.sendFile(thumbPath);
            } else if (isPdf) {
                try {
                   const thumb = await pdfThumbnail(fullPath);
                   await writeOptimizedThumbnail(thumb, thumbPath, targetSize);
                   applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
                   return res.sendFile(thumbPath);
                } catch (e) {
                   console.error('PDF thumbnail generation failed:', e);
                   sendThumbnailFallback(res, 'file', 'PDF');
                   return;
                }
            }
        } catch (e) {
            console.error('Thumbnail generation failed:', e);
        }
        if (isVideo) {
            sendThumbnailFallback(res, 'video', 'Video');
            return;
        }
        if (isMusic) {
            sendThumbnailFallback(res, 'audio', 'Audio');
            return;
        }
        sendThumbnailFallback(res, 'file', 'File');
    });

    app.get('/api/sidebar', (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        if (!isFileManagerUnlocked(req)) {
            return res.status(401).json({ error: 'file_manager_locked', dirs: [] });
        }
        try {
            const items = fs.readdirSync(storageDir, { withFileTypes: true });
            const dirs = items
                .filter(item => item.isDirectory() && !item.name.startsWith('.') && !['thumbnails', '.thumbnails', 'uploads', 'temp'].includes(item.name.toLowerCase()))
                .map(item => ({ name: item.name, path: item.name }));
            res.json({ dirs });
        } catch (e) {
            res.json({ dirs: [] });
        }
    });
}
