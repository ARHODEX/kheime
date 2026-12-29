import express, { type Express, type Request, type Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { reportAppEntity, reportMusicTrack } from '../services/musicReports';
import { extractReportForensics } from '../utils/reportForensics';
import {
  NAMAYEH_REPORT_REASONS,
  PLAYLIST_REPORT_REASONS,
  TECHNICAL_REPORT_REASONS,
  TRACK_REPORT_REASONS,
  normalizeReportKind,
  resolveReportReason,
  type ReportCategoryKind,
} from '../../src/shared/reportReasons';

export type UserReportRouteDeps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
};

function composeReportReason(reasonLabel: string, details: string, explicitReason: string): string {
  if (explicitReason && explicitReason !== reasonLabel) {
    if (reasonLabel && !explicitReason.startsWith(reasonLabel)) {
      return `${reasonLabel} — ${explicitReason}`.slice(0, 2000);
    }
    return explicitReason.slice(0, 2000);
  }
  const parts = [reasonLabel, details].filter(Boolean);
  return (parts.join(' — ') || reasonLabel || 'گزارش کاربر').slice(0, 2000);
}

export function registerUserReportRoutes(app: Express, deps: UserReportRouteDeps) {
  const { store, authenticate } = deps;

  /** Public taxonomy of clickable report categories & reason codes for Web and Mobile clients. */
  app.get('/api/reports/reasons', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      ok: true,
      categories: {
        track: TRACK_REPORT_REASONS,
        playlist: PLAYLIST_REPORT_REASONS,
        technical: TECHNICAL_REPORT_REASONS,
        namayeh: NAMAYEH_REPORT_REASONS,
      },
    });
  });

  const handleSubmitReport = async (req: Request, res: Response, forcedKind?: ReportCategoryKind) => {
    try {
      const username = req.session.user?.username;
      if (!username) return res.status(401).json({ error: 'login_required' });

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const kind = forcedKind || normalizeReportKind(body.kind || body.category || body.type);
      const forensics = extractReportForensics(req);

      const rawDetails = String(body.details || body.description || body.message || '').trim().slice(0, 2000);
      const rawReason = String(body.reason || '').trim().slice(0, 2000);
      const suggestedLyrics = String(body.suggestedLyrics || body.lyrics || '').trim().slice(0, 12000);
      const { reasonCode, reasonLabel } = resolveReportReason(kind, body.reasonCode || body.code, rawReason);
      const composedReason = composeReportReason(reasonLabel, rawDetails, rawReason);

      if (kind === 'track') {
        const trackPath = String(body.path || body.targetId || body.trackPath || '').trim();
        if (!trackPath) return res.status(400).json({ error: 'path_required' });
        const id = await reportMusicTrack(store, trackPath, username, composedReason, {
          title: String(body.title || body.name || body.targetTitle || '').trim(),
          artist: String(body.artist || body.targetSubtitle || '').trim(),
          reasonCode,
          reasonLabel,
          details: rawDetails || undefined,
          suggestedLyrics: suggestedLyrics || undefined,
          ...forensics,
        });
        return res.json({
          success: true,
          ok: true,
          id,
          kind: 'track',
          reasonCode,
          reasonLabel,
        });
      }

      if (kind === 'playlist') {
        const targetId = String(body.playlistId || body.targetId || body.path || body.id || '').trim();
        if (!targetId) return res.status(400).json({ error: 'playlist_id_required' });
        const targetTitle = String(body.title || body.name || body.targetTitle || targetId).trim();
        const targetSubtitle = String(body.owner || body.artist || body.targetSubtitle || 'لیست پخش').trim();
        const id = await reportAppEntity(store, {
          kind: 'playlist',
          targetId,
          targetTitle,
          targetSubtitle,
          username,
          reasonCode,
          reasonLabel,
          reason: composedReason,
          details: rawDetails || undefined,
          ...forensics,
        });
        return res.json({
          success: true,
          ok: true,
          id,
          kind: 'playlist',
          reasonCode,
          reasonLabel,
        });
      }

      if (kind === 'technical') {
        const targetId = String(body.targetId || body.screen || body.sourceView || 'app').trim() || 'app';
        const targetTitle = String(body.title || body.subject || reasonLabel || 'گزارش فنی و پیشنهاد').trim();
        const targetSubtitle = String(body.appVersion || forensics.appVersion || forensics.platform || 'خیمه').trim();
        if (!rawDetails && !rawReason && reasonCode === 'other') {
          return res.status(400).json({ error: 'details_required' });
        }
        const id = await reportAppEntity(store, {
          kind: 'technical',
          targetId,
          targetTitle,
          targetSubtitle,
          username,
          reasonCode,
          reasonLabel,
          reason: composedReason,
          details: rawDetails || rawReason || undefined,
          ...forensics,
        });
        return res.json({
          success: true,
          ok: true,
          id,
          kind: 'technical',
          reasonCode,
          reasonLabel,
        });
      }

      return res.status(400).json({ error: 'unsupported_report_kind' });
    } catch (err) {
      console.error('[reports/submit]', err);
      return res.status(500).json({ error: 'report_failed' });
    }
  };

  /** Unified reporting endpoint for Track, Playlist, and Technical/Suggestion/Criticism reports. */
  app.post('/api/reports', authenticate, express.json({ limit: '64kb' }), (req, res) => {
    void handleSubmitReport(req, res);
  });

  /** Backwards-compatible Track report endpoint. */
  app.post('/api/music/report', authenticate, express.json({ limit: '64kb' }), (req, res) => {
    void handleSubmitReport(req, res, 'track');
  });

  /** Playlist issue report endpoint. */
  app.post('/api/playlists/report', authenticate, express.json({ limit: '32kb' }), (req, res) => {
    void handleSubmitReport(req, res, 'playlist');
  });
}