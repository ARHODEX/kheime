import express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';
import ffmpeg from 'fluent-ffmpeg';
import pdfThumbnail from 'pdf-thumbnail';
import { parseFile } from 'music-metadata';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { logActivity } from './authRoutes';

export function registerFileRoutes(app: express.Express, store: MontiboxDataStore, storageDir: string, thumbnailsDir: string, lookupMusicIndexByRelativePath: (p: string) => any, reloadMusicIndexFromCacheIfStale: () => Promise<void>) {
  const uploadsDir = path.join(storageDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const upload = multer({ dest: uploadsDir });

  const safeRenameSync = (src: string, dest: string) => {
    try {
      fs.renameSync(src, dest);
    } catch (err: any) {
      if (err.code === 'EXDEV') {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      } else {
        throw err;
      }
    }
  };

  const cachedDirSizes: { [key: string]: { size: number; timestamp: number } } = {};
  const getDirectorySize = async (dirPath: string): Promise<number> => {
    const now = Date.now();
    if (cachedDirSizes[dirPath] && now - cachedDirSizes[dirPath].timestamp < 60000) {
      return cachedDirSizes[dirPath].size;
    }
    let size = 0;
    try {
      const files = await fs.promises.readdir(dirPath);
      for (const file of files) {
        const filePath = path.join(dirPath, file);
        const stats = await fs.promises.stat(filePath);
        if (stats.isDirectory()) {
          size += await getDirectorySize(filePath);
        } else {
          size += stats.size;
        }
      }
    } catch (e) {}
    cachedDirSizes[dirPath] = { size, timestamp: now };
    return size;
  };

  const FILE_MANAGER_SESSION_MS = 12 * 60 * 60 * 1000;
  const isFileManagerUnlocked = (req: express.Request) => {
    const username = req.session?.user?.username;
    if (username === 'admin') return true;
    const t = req.session?.fileManagerUnlockedAt;
    return typeof t === 'number' && Date.now() - t < FILE_MANAGER_SESSION_MS;
  };

  const streamAudioMime = (filePath: string) => {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.mp3') return 'audio/mpeg';
    if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
    if (ext === '.ogg') return 'audio/ogg';
    if (ext === '.wav') return 'audio/wav';
    if (ext === '.flac') return 'audio/flac';
    return 'application/octet-stream';
  };

  const serveStorageFileStream = (req: express.Request, res: express.Response, fullPath: string) => {
    const stat = fs.statSync(fullPath);
    const fileSize = stat.size;
    const contentType = streamAudioMime(fullPath);
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      if (Number.isNaN(start) || start >= fileSize || end >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
        return res.end();
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', chunkSize);
      fs.createReadStream(fullPath, { start, end, highWaterMark: 64 * 1024 }).pipe(res);
      return;
    }
    res.setHeader('Content-Length', fileSize);
    res.setHeader('Content-Type', contentType);
    fs.createReadStream(fullPath, { highWaterMark: 64 * 1024 }).pipe(res);
  };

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

  app.get('/api/storage-info', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const appUsage = await getDirectorySize(storageDir);
      let total = 0, free = 0;
      
      try {
        if (process.platform !== 'win32') {
          const { execSync } = require('child_process');
          const output = execSync('df -B1 /').toString().split('\n')[1].split(/\s+/);
          total = parseInt(output[1]);
          free = parseInt(output[3]);
        } else {
          total = 100 * 1024 * 1024 * 1024; // 100GB mock
          free = total - appUsage;
        }
      } catch (e) {
        total = 10 * 1024 * 1024 * 1024; // 10GB mock
        free = total - appUsage;
      }
      
      res.json({
        appUsage,
        total,
        free,
        used: total - free
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to get storage info' });
    }
  });

  app.get('/api/file-manager/status', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ unlocked: isFileManagerUnlocked(req) });
  });

  app.post('/api/file-manager/unlock', express.json(), (req, res) => {
    const pwd = String((req.body as { password?: string })?.password || '').trim();
    if (!pwd || pwd !== store.appConfig.fmPassword) {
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
    await reloadMusicIndexFromCacheIfStale();
    const dir = (req.query.dir as string) || '';
    const fullPath = path.join(storageDir, dir);
    const resolvedPath = path.resolve(fullPath);
    const resolvedStorage = path.resolve(storageDir);

    if (!resolvedPath.startsWith(resolvedStorage)) {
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
      res.status(500).json({ error: 'Failed to read directory' });
    }
  });

  app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!isFileManagerUnlocked(req)) {
      if (req.file) fs.unlinkSync(req.file.path);
      return res.status(401).json({ error: 'file_manager_locked' });
    }
    const file = req.file;
    const dir = req.body.dir || '';
    if (!file) return res.status(400).send('No file uploaded');

    const destFull = path.join(storageDir, dir, file.originalname);
    const resolvedPath = path.resolve(destFull);
    const resolvedStorage = path.resolve(storageDir);

    if (!resolvedPath.startsWith(resolvedStorage)) {
      fs.unlinkSync(file.path);
      return res.status(403).send('Access denied');
    }

    try {
      safeRenameSync(file.path, destFull);
      res.send('File uploaded successfully');
    } catch (err: any) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(500).send(err.message);
    }
  });

  app.post('/api/create_folder', (req, res) => {
    if (!isFileManagerUnlocked(req)) return res.status(401).json({ error: 'file_manager_locked' });
    const { dir, name } = req.body;
    if (!name) return res.status(400).send('Folder name is required');
    const fullPath = path.join(storageDir, dir || '', name);
    if (fs.existsSync(fullPath)) return res.status(400).send('Folder already exists');
    fs.mkdirSync(fullPath, { recursive: true });
    res.json({ success: true });
  });

  app.post('/api/delete', (req, res) => {
    if (!isFileManagerUnlocked(req)) return res.status(401).json({ error: 'file_manager_locked' });
    const { dir, names } = req.body;
    if (!names || !Array.isArray(names)) return res.status(400).send('Names array is required');
    
    names.forEach((name: string) => {
      const fullPath = path.join(storageDir, dir || '', path.basename(name));
      if (fs.existsSync(fullPath)) {
        fs.rmSync(fullPath, { recursive: true, force: true });
        void logActivity(req, 'delete', { path: dir, name }, store);
      }
    });
    res.json({ success: true });
  });

  app.post('/api/rename', (req, res) => {
    if (!isFileManagerUnlocked(req)) return res.status(401).json({ error: 'file_manager_locked' });
    const { dir, oldName, newName } = req.body;
    if (!oldName || !newName) return res.status(400).send('Old name and new name are required');
    const oldPath = path.join(storageDir, dir || '', path.basename(oldName));
    const newPath = path.join(storageDir, dir || '', path.basename(newName));
    
    if (!fs.existsSync(oldPath)) return res.status(400).send('Source file not found');
    if (fs.existsSync(newPath)) return res.status(400).send('Destination already exists');
    
    fs.renameSync(oldPath, newPath);
    void logActivity(req, 'rename', { path: dir, oldName, newName }, store);
    res.json({ success: true });
  });

  app.post('/api/copy', (req, res) => {
    if (!isFileManagerUnlocked(req)) return res.status(401).json({ error: 'file_manager_locked' });
    const { dir, names, target } = req.body;
    if (!names || !Array.isArray(names) || !target) {
      return res.status(400).json({ success: false, message: 'Names and target are required' });
    }
    const destDirPath = path.join(storageDir, target);
    if (!fs.existsSync(destDirPath)) {
      return res.status(400).json({ success: false, message: 'Destination not found' });
    }

    const results = names.map((name: string) => {
      const srcPath = path.join(storageDir, dir || '', path.basename(name));
      const destPath = path.join(destDirPath, path.basename(name));
      try {
        if (fs.statSync(srcPath).isDirectory()) {
          fs.cpSync(srcPath, destPath, { recursive: true });
        } else {
          fs.copyFileSync(srcPath, destPath);
        }
        void logActivity(req, 'copy', { from: dir, to: target, name }, store);
        return { name, success: true };
      } catch (e: any) {
        return { name, success: false, message: e.message };
      }
    });
    res.json({ success: results.every((r: any) => r.success), results });
  });

  app.post('/api/move', (req, res) => {
    if (!isFileManagerUnlocked(req)) return res.status(401).json({ error: 'file_manager_locked' });
    const { dir, names, target } = req.body;
    if (!names || !Array.isArray(names) || !target) {
      return res.status(400).json({ success: false, message: 'Names and target are required' });
    }
    const destDirPath = path.join(storageDir, target);
    if (!fs.existsSync(destDirPath)) {
      return res.status(400).json({ success: false, message: 'Destination not found' });
    }

    const results = names.map((name: string) => {
      const srcPath = path.join(storageDir, dir || '', path.basename(name));
      const destPath = path.join(destDirPath, path.basename(name));
      try {
        fs.renameSync(srcPath, destPath);
        void logActivity(req, 'move', { from: dir, to: target, name }, store);
        return { name, success: true };
      } catch (e: any) {
        return { name, success: false, message: e.message };
      }
    });
    res.json({ success: results.every((r: any) => r.success), results });
  });

  app.get('/api/download', (req, res) => {
    const file = req.query.file as string;
    const fullPath = path.join(storageDir, file);
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      return res.status(404).send('File not found');
    }
    res.download(fullPath);
  });

  app.get('/api/stream', (req, res) => {
    const file = req.query.file as string;
    const fullPath = path.join(storageDir, file);
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      return res.status(404).send('File not found');
    }
    serveStorageFileStream(req, res, fullPath);
  });

  app.get('/api/thumbnail', async (req, res) => {
    const file = req.query.file as string;
    const fullPath = path.join(storageDir, file);
    if (!fs.existsSync(fullPath)) return res.status(404).send();

    const ext = path.extname(file).toLowerCase();
    const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext);
    const isMusic = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(ext);
    const isVideo = ['.mp4', '.webm', '.ogg', '.mov', '.mkv', '.m3u8'].includes(ext);
    const isPdf = ext === '.pdf';

    if (!isImage && !isMusic && !isVideo && !isPdf) {
      sendThumbnailFallback(res, 'file', 'Unsupported');
      return;
    }

    const thumbName = Buffer.from(file).toString('base64').replace(/\//g, '_') + '.webp';
    const thumbPath = path.join(thumbnailsDir, thumbName);

    if (fs.existsSync(thumbPath)) {
      return res.sendFile(thumbPath);
    }

    try {
      if (isImage) {
        await sharp(fullPath)
          .resize(200, 200, { fit: 'cover' })
          .webp()
          .toFile(thumbPath);
        return res.sendFile(thumbPath);
      } else if (isMusic) {
        const metadata = await parseFile(fullPath);
        const picture = metadata.common.picture?.[0];
        if (picture) {
          await sharp(picture.data)
            .resize(200, 200, { fit: 'cover' })
            .webp()
            .toFile(thumbPath);
          return res.sendFile(thumbPath);
        }
        sendThumbnailFallback(res, 'audio', 'Audio');
        return;
      } else if (isVideo) {
        await new Promise((resolve, reject) => {
          ffmpeg(fullPath)
            .screenshots({
              count: 1,
              timestamps: ['00:00:01'],
              folder: thumbnailsDir,
              filename: thumbName,
              size: '200x200'
            })
            .on('end', resolve)
            .on('error', reject);
        });
        return res.sendFile(thumbPath);
      } else if (isPdf) {
        try {
          const thumb = await pdfThumbnail(fullPath);
          await sharp(thumb).resize(200, 200, { fit: 'cover' }).webp().toFile(thumbPath);
          return res.sendFile(thumbPath);
        } catch (e) {
          sendThumbnailFallback(res, 'file', 'PDF Error');
          return;
        }
      }
    } catch (e) {
      sendThumbnailFallback(res, 'file', 'Error');
    }
  });

  app.get('/api/sidebar', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!isFileManagerUnlocked(req)) return res.json({ folders: [] });
    try {
      const items = fs.readdirSync(storageDir, { withFileTypes: true });
      const folders = items
        .filter(item => item.isDirectory() && !item.name.startsWith('.') && !['thumbnails', '.thumbnails', 'uploads', 'temp'].includes(item.name.toLowerCase()))
        .map(item => ({ name: item.name, path: item.name }));
      res.json({ folders });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read storage directory' });
    }
  });
}
