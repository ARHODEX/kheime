import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { reportMusicTrack } from '../services/musicReports';
import { extractReportForensics } from '../utils/reportForensics';

export type UserReportRouteDeps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerUserReportRoutes(app: Express, deps: UserReportRouteDeps) {
  const { store, authenticate } = deps;

  app.post('/api/music/report', authenticate, async (req, res) => {
    try {
      const path = String(req.body?.path || '').trim();
      if (!path) return res.status(400).json({ error: 'path_required' });
      const username = req.session.user?.username;
      if (!username) return res.status(401).json({ error: 'login_required' });
      const forensics = extractReportForensics(req);
      await reportMusicTrack(store, path, username, String(req.body?.reason || 'other'), {
        title: String(req.body?.title || req.body?.name || ''),
        artist: String(req.body?.artist || ''),
        ...forensics,
      });
      res.json({ success: true });
    } catch (err) {
      console.error('[music/report]', err);
      res.status(500).json({ error: 'report_failed' });
    }
  });
}