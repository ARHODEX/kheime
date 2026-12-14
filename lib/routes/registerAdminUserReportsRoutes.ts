import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { listNamayehReports, type NamayehReportRow } from '../services/namayehEngagement';
import { loadNamayehCatalog } from '../services/namayehStore';
import { listMusicReports } from '../services/musicReports';
import type { UnifiedUserReportRow } from '../services/musicReports';

export type AdminUserReportsRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerAdminUserReportsRoutes(app: Express, deps: AdminUserReportsRouteDeps) {
  const { store, adminAuthenticate } = deps;

  app.get('/api/admin/user-reports', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 120));
      const kindFilter = String(req.query.kind || 'all').trim();

      const [namayehRaw, musicRaw] = await Promise.all([
        listNamayehReports(store, limit),
        listMusicReports(store, limit),
      ]);

      const doc = await loadNamayehCatalog(store);
      const byId = new Map(doc.items.map((it) => [it.id, it]));

      const namayehRows: (UnifiedUserReportRow & { artistUsername?: string | null }) [] = namayehRaw.map((r: NamayehReportRow) => {
        const item = byId.get(r.itemId);
        return {
          id: `namayeh:${r.itemId}:${r.at}`,
          kind: 'namayeh',
          targetId: r.itemId,
          targetTitle: item?.title || r.itemId,
          targetSubtitle: item?.artistDisplayName || item?.artistUsername || '—',
          artistUsername: item?.artistUsername || null,
          username: r.username,
          reason: r.reason,
          at: r.at,
          device: r.device,
          platform: r.platform,
          browser: r.browser,
          os: r.os,
          userAgent: r.userAgent,
          appVersion: r.appVersion,
          sourceView: r.sourceView,
          ipHash: r.ipHash,
          reporterRole: r.reporterRole,
        };
      });

      const musicRows: (UnifiedUserReportRow & { artistUsername?: string | null })[] = musicRaw.map((r) => {
        const pathParts = String(r.trackPath || '').replace(/\\/g, '/').split('/');
        const guessedUsername = pathParts[0] === 'users' && pathParts[1] ? pathParts[1] : null;
        return {
          id: `music:${r.trackPath}:${r.at}`,
          kind: 'music',
          targetId: r.trackPath,
          targetTitle: r.trackTitle || r.trackPath,
          targetSubtitle: r.trackArtist || '—',
          artistUsername: guessedUsername,
          username: r.username,
          reason: r.reason,
          at: r.at,
          device: r.device,
          platform: r.platform,
          browser: r.browser,
          os: r.os,
          userAgent: r.userAgent,
          appVersion: r.appVersion,
          sourceView: r.sourceView,
          ipHash: r.ipHash,
          reporterRole: r.reporterRole,
        };
      });

      let reports = [...namayehRows, ...musicRows].sort((a, b) => b.at - a.at).slice(0, limit);
      if (kindFilter === 'namayeh') reports = reports.filter((r) => r.kind === 'namayeh');
      if (kindFilter === 'music') reports = reports.filter((r) => r.kind === 'music');

      res.json({
        reports,
        total: reports.length,
        counts: { namayeh: namayehRows.length, music: musicRows.length },
      });
    } catch (err) {
      console.error('[admin/user-reports]', err);
      res.status(500).json({ error: 'reports_failed' });
    }
  });
}
