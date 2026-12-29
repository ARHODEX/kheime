import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { listNamayehReports, type NamayehReportRow } from '../services/namayehEngagement';
import { loadNamayehCatalog } from '../services/namayehStore';
import { listAppReports, listMusicReports, type UnifiedUserReportRow } from '../services/musicReports';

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
      const kindFilter = String(req.query.kind || 'all').trim().toLowerCase();

      const [namayehRaw, musicRaw, appRaw] = await Promise.all([
        listNamayehReports(store, limit),
        listMusicReports(store, limit),
        listAppReports(store, limit),
      ]);

      const doc = await loadNamayehCatalog(store);
      const byId = new Map(doc.items.map((it) => [it.id, it]));

      const namayehRows: UnifiedUserReportRow[] = namayehRaw.map((r: NamayehReportRow) => {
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

      const musicRows: UnifiedUserReportRow[] = musicRaw.map((r) => {
        const pathParts = String(r.trackPath || '').replace(/\\/g, '/').split('/');
        const guessedUsername = pathParts[0] === 'users' && pathParts[1] ? pathParts[1] : null;
        return {
          id: r.id || `music:${r.trackPath}:${r.at}`,
          kind: 'music',
          targetId: r.trackPath,
          targetTitle: r.trackTitle || r.trackPath,
          targetSubtitle: r.trackArtist || '—',
          artistUsername: guessedUsername,
          username: r.username,
          reason: r.reason,
          ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}),
          ...(r.reasonLabel ? { reasonLabel: r.reasonLabel } : {}),
          ...(r.details ? { details: r.details } : {}),
          ...(r.suggestedLyrics ? { suggestedLyrics: r.suggestedLyrics } : {}),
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
          ...(r.language ? { language: r.language } : {}),
        };
      });

      const playlistRows: UnifiedUserReportRow[] = [];
      const technicalRows: UnifiedUserReportRow[] = [];
      for (const r of appRaw) {
        const row: UnifiedUserReportRow = {
          id: r.id,
          kind: r.kind,
          targetId: r.targetId,
          targetTitle: r.targetTitle,
          targetSubtitle: r.targetSubtitle || (r.kind === 'playlist' ? 'لیست پخش' : 'اپلیکیشن'),
          username: r.username,
          reason: r.reason,
          reasonCode: r.reasonCode,
          reasonLabel: r.reasonLabel,
          ...(r.details ? { details: r.details } : {}),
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
          ...(r.language ? { language: r.language } : {}),
        };
        if (r.kind === 'playlist') playlistRows.push(row);
        else technicalRows.push(row);
      }

      let reports = [...namayehRows, ...musicRows, ...playlistRows, ...technicalRows]
        .sort((a, b) => b.at - a.at)
        .slice(0, limit);
      if (kindFilter === 'namayeh') reports = reports.filter((r) => r.kind === 'namayeh');
      else if (kindFilter === 'music' || kindFilter === 'track') reports = reports.filter((r) => r.kind === 'music');
      else if (kindFilter === 'playlist') reports = reports.filter((r) => r.kind === 'playlist');
      else if (kindFilter === 'technical') reports = reports.filter((r) => r.kind === 'technical');

      res.json({
        reports,
        total: reports.length,
        counts: {
          namayeh: namayehRows.length,
          music: musicRows.length,
          playlist: playlistRows.length,
          technical: technicalRows.length,
        },
      });
    } catch (err) {
      console.error('[admin/user-reports]', err);
      res.status(500).json({ error: 'reports_failed' });
    }
  });
}
