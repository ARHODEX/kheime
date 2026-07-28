import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { paginateArray, parseListQuery } from '../utils/apiPagination';
import { loadNamayehCatalog, saveNamayehCatalog, type NamayehItem } from '../services/namayehStore';
import { namayehFileSizeBytes } from '../services/namayehVideo';
import { getNamayehLikeCounts } from '../services/namayehLikes';
import { listNamayehReports } from '../services/namayehEngagement';

export type AdminNamayehRouteDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Array<Record<string, unknown>>;
};

function safePath(storageDir: string, rel: string): string | null {
  const full = path.resolve(path.join(storageDir, rel));
  const root = path.resolve(storageDir);
  if (!full.startsWith(root)) return null;
  return full;
}

function itemBytes(storageDir: string, item: NamayehItem): number {
  if (typeof item.fileSizeBytes === 'number' && item.fileSizeBytes > 0) return item.fileSizeBytes;
  const full = safePath(storageDir, item.videoRelPath);
  return full ? namayehFileSizeBytes(full) : 0;
}

export function registerAdminNamayehRoutes(app: Express, deps: AdminNamayehRouteDeps) {
  const { store, storageDir, adminAuthenticate, getMusicIndex } = deps;
  const namayehRoot = path.join(storageDir, 'Namayeh');

  app.get('/api/admin/namayeh/stats', adminAuthenticate, async (_req, res) => {
    try {
      const doc = await loadNamayehCatalog(store);
      let totalBytes = 0;
      for (const it of doc.items) totalBytes += itemBytes(storageDir, it);
      const artists = new Set(doc.items.map((i) => i.artistUsername));
      res.json({
        totalCount: doc.items.length,
        totalBytes,
        artistCount: artists.size,
        storagePath: 'storage/Namayeh/',
        existsOnDisk: fs.existsSync(namayehRoot),
      });
    } catch (err) {
      console.error('[admin/namayeh/stats]', err);
      res.status(500).json({ error: 'stats_failed' });
    }
  });

  app.get('/api/admin/namayeh', adminAuthenticate, async (req, res) => {
    try {
      const query = parseListQuery(req, { defaultLimit: 40, maxLimit: 100 });
      const q = query.q.toLowerCase();
      const doc = await loadNamayehCatalog(store);
      let items = [...doc.items].sort((a, b) => b.createdAt - a.createdAt);
      if (q) {
        items = items.filter((it) => {
          const hay = [it.title, it.artistDisplayName, it.artistUsername, it.linkedTrackTitle]
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        });
      }
      const likeCounts = await getNamayehLikeCounts(
        store,
        items.map((i) => i.id),
      );
      const enriched = items.map((it) => ({
        ...it,
        fileSizeBytes: itemBytes(storageDir, it),
        videoUrl: `/api/namayeh/media/${encodeURIComponent(it.id)}`,
        likeCount: likeCounts[it.id] ?? 0,
      }));
      const page = paginateArray(enriched, query);
      res.json({
        items: page.items,
        total: page.total,
        page: page.page,
        limit: page.limit,
        hasMore: page.hasMore,
      });
    } catch (err) {
      console.error('[admin/namayeh]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.get('/api/admin/namayeh/reports', adminAuthenticate, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));
      const reports = await listNamayehReports(store, limit);
      const doc = await loadNamayehCatalog(store);
      const byId = new Map(doc.items.map((it) => [it.id, it]));
      const enriched = reports.map((r) => {
        const item = byId.get(r.itemId);
        return {
          ...r,
          itemTitle: item?.title || r.itemId,
          artistDisplayName: item?.artistDisplayName || '�',
          artistUsername: item?.artistUsername || '',
        };
      });
      res.json({ reports: enriched, total: enriched.length });
    } catch (err) {
      console.error('[admin/namayeh/reports]', err);
      res.status(500).json({ error: 'reports_failed' });
    }
  });

  app.patch('/api/admin/namayeh/:id', adminAuthenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'id_required' });
    try {
      const doc = await loadNamayehCatalog(store);
      const idx = doc.items.findIndex((i) => i.id === id);
      if (idx === -1) return res.status(404).json({ error: 'not_found' });
      const item = doc.items[idx];
      const title = req.body?.title;
      const description = req.body?.description;
      const artistDisplayName = req.body?.artistDisplayName;
      const linkedTrackTitle = req.body?.linkedTrackTitle;
      const linkedTrackArtist = req.body?.linkedTrackArtist;
      const linkedTrackPath = req.body?.linkedTrackPath;

      if (title != null && String(title).trim()) item.title = String(title).trim().slice(0, 200);
      if (description != null) item.description = String(description).trim().slice(0, 2000);
      if (artistDisplayName != null && String(artistDisplayName).trim()) {
        item.artistDisplayName = String(artistDisplayName).trim().slice(0, 120);
      }
      // Preferred path: admin picks a real track from the catalog. Re-resolve the linked
      // track's title/artist from the music index so the feed shows the name, not the file
      // path (mirrors the manager namayeh PATCH). An empty string clears the link.
      if (typeof linkedTrackPath === 'string') {
        const norm = linkedTrackPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
        item.linkedTrackPath = norm;
        const lt = norm
          ? getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === norm)
          : undefined;
        item.linkedTrackTitle = String((lt?.title as string) || (lt?.name as string) || '');
        item.linkedTrackArtist = String((lt?.artist as string) || item.artistDisplayName || '');
      } else {
        // Back-compat: allow direct title/artist edits when no path is provided.
        if (linkedTrackTitle != null && String(linkedTrackTitle).trim()) {
          item.linkedTrackTitle = String(linkedTrackTitle).trim().slice(0, 200);
        }
        if (linkedTrackArtist != null && String(linkedTrackArtist).trim()) {
          item.linkedTrackArtist = String(linkedTrackArtist).trim().slice(0, 200);
        }
      }

      doc.items[idx] = item;
      await saveNamayehCatalog(store, doc);
      res.json({ success: true, item });
    } catch (err) {
      console.error('[admin/namayeh/patch]', err);
      res.status(500).json({ error: 'update_failed' });
    }
  });

  app.delete('/api/admin/namayeh/:id', adminAuthenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'id_required' });
    try {
      const doc = await loadNamayehCatalog(store);
      const idx = doc.items.findIndex((i) => i.id === id);
      if (idx === -1) return res.status(404).json({ error: 'not_found' });
      const item = doc.items[idx];
      const full = safePath(storageDir, item.videoRelPath);
      if (full && fs.existsSync(full)) {
        try {
          fs.unlinkSync(full);
        } catch (e) {
          console.warn('[admin/namayeh/delete] unlink failed', e);
        }
      }
      doc.items.splice(idx, 1);
      await saveNamayehCatalog(store, doc);
      res.json({ success: true });
    } catch (err) {
      console.error('[admin/namayeh/delete]', err);
      res.status(500).json({ error: 'delete_failed' });
    }
  });
}