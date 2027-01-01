import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import type { StudioLyricSegment, TrackLanguageSelection } from '../../src/shared/aiLyricsTypes';
import {
  extractTimedSubtitleFromLrclib,
  extractTimedSubtitleFromYouTube,
  parseAnySubtitleToSyncedLines,
  searchTimedSubtitles,
  synthesizeLrcFromLines,
  type SubtitleSourceKind,
  type SyncedSubtitleLine,
} from '../services/subtitleSearchService';
import {
  appendRagVersionSnapshot,
  createEmptyTrackRagMemory,
  mutateTrackRagMemory,
} from '../services/aiLyrics/trackRagMemory';
import { validateLyricsSegments } from '../services/aiLyrics/validationEngine';

export interface SubtitleSearchRoutesDeps {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Array<Record<string, unknown>>;
  adminUsername?: (req: Request) => string;
}

function buildPendingSegmentsFromLines(
  lines: SyncedSubtitleLine[],
  durationMs: number,
  source: SubtitleSourceKind,
): StudioLyricSegment[] {
  const valid = [...lines]
    .filter((l) => Number.isFinite(l.time) && l.time >= 0 && String(l.text || '').trim().length > 0)
    .sort((a, b) => a.time - b.time);

  return valid.map((item, i) => {
    const startMs = Math.max(0, Math.round(item.time * 1000));
    const nextStartMs = i + 1 < valid.length ? Math.round(valid[i + 1].time * 1000) : 0;
    const rawEnd =
      nextStartMs > startMs + 250
        ? Math.min(nextStartMs, startMs + 12_000)
        : durationMs > startMs + 300
          ? Math.min(durationMs, startMs + 4500)
          : startMs + 4000;
    const endMs = Math.max(startMs + 250, durationMs > 1000 ? Math.min(durationMs, rawEnd) : rawEnd);

    return {
      id: `sub_${source}_${i}_${startMs}`,
      text: item.text.trim(),
      startMs,
      endMs,
      confidence: 0.9,
      level: 'line',
      status: 'recognized',
      origin: 'raw_ai',
      alignmentSource: 'manual',
      acousticSupportScore: 0.75,
      estimated: false,
      reviewCategory: 'needs_review',
    };
  });
}

export function registerSubtitleSearchRoutes(app: Express, deps: SubtitleSearchRoutesDeps): void {
  const { store, adminAuthenticate, getMusicIndex } = deps;

  /** Telegram Inline-Mode style multi-platform timed subtitle search (non-AI). */
  app.get('/api/admin/lyrics/subtitle-search', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const query = String(req.query.q || req.query.query || '').trim().slice(0, 140);
      const title = String(req.query.title || '').trim().slice(0, 120);
      const artist = String(req.query.artist || '').trim().slice(0, 120);
      const durationRaw = Number(req.query.durationSec);
      const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : undefined;
      const sourceRaw = String(req.query.source || 'all').trim();
      const source: 'all' | SubtitleSourceKind =
        sourceRaw === 'youtube' || sourceRaw === 'lrclib' || sourceRaw === 'aparat' || sourceRaw === 'manual'
          ? sourceRaw
          : 'all';

      if (!query && !title && !artist) {
        return res.json({ results: [], warnings: [], cached: false });
      }

      const out = await searchTimedSubtitles({ query, title, artist, durationSec, source });
      res.json(out);
    } catch (err) {
      console.error('[admin/lyrics/subtitle-search GET]', err);
      res.status(500).json({ error: 'subtitle_search_failed', message: 'خطا در جستجوی زیرنویس زمان‌دار.' });
    }
  });

  /**
   * Extract real timed subtitles (YouTube/LRCLIB/manual SRT/VTT/LRC/JSON3/XML)
   * and ALWAYS save to the track's Pending Review draft — never overwriting live lyrics.
   */
  app.post('/api/admin/lyrics/subtitle-extract', adminAuthenticate, async (req: Request, res: Response) => {
    try {
      const rawTrackPath = String(req.body?.trackPath || '').trim();
      const sourceRaw = String(req.body?.source || '').trim();
      const externalId = String(req.body?.externalId || '').trim();
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
      const langHintRaw = String(req.body?.langHint || 'fa').trim();
      const langHint = ['fa', 'ar', 'tr', 'az', 'en'].includes(langHintRaw) ? langHintRaw : 'fa';

      if (!rawTrackPath) {
        return res.status(400).json({ error: 'track_path_required', message: 'انتخاب نوا الزامی است.' });
      }

      const validSources: SubtitleSourceKind[] = ['youtube', 'lrclib', 'aparat', 'manual'];
      if (!validSources.includes(sourceRaw as SubtitleSourceKind)) {
        return res.status(400).json({ error: 'invalid_source', message: 'منبع زیرنویس نامعتبر است.' });
      }
      const source = sourceRaw as SubtitleSourceKind;

      const canon = catalogPathFromLyricsClientInput(rawTrackPath);
      const tracks = getMusicIndex() || [];
      const track = tracks.find(
        (t) =>
          catalogPathFromLyricsClientInput(String(t.path || '')) === canon ||
          (typeof t.trackId === 'string' && t.trackId === rawTrackPath),
      );
      if (!track) {
        return res.status(404).json({ error: 'track_not_found', message: 'نوای مورد نظر در کاتالوگ یافت نشد.' });
      }

      let syncedLines: SyncedSubtitleLine[] = [];
      let detectedFormat = source === 'lrclib' ? 'lrc' : source === 'youtube' ? 'json3' : 'srt';

      if (rawText.trim()) {
        if (rawText.length > 250_000) {
          return res.status(400).json({ error: 'raw_text_too_large', message: 'حجم فایل زیرنویس بیش از حد مجاز است.' });
        }
        const parsed = parseAnySubtitleToSyncedLines(rawText, langHint);
        detectedFormat = parsed.format;
        syncedLines = parsed.lines;
        if (syncedLines.length === 0) {
          return res.status(422).json({
            error: 'no_timestamps_found',
            message: 'متن ارسال‌شده فاقد زمان‌بندی ثانیه‌ای معتبر (SRT/VTT/LRC/JSON3/XML) است.',
          });
        }
      } else if (source === 'youtube') {
        syncedLines = await extractTimedSubtitleFromYouTube(externalId, langHint);
      } else if (source === 'lrclib') {
        syncedLines = await extractTimedSubtitleFromLrclib(externalId, langHint);
      } else if (source === 'aparat') {
        return res.status(422).json({
          error: 'aparat_no_native_captions',
          message: 'آپارات زیرنویس عمومی زمان‌دار عرضه نمی‌کند. می‌توانید فایل SRT/VTT/LRC را دستی بارگذاری کنید.',
        });
      } else {
        return res.status(400).json({
          error: 'missing_subtitle_content',
          message: 'محتوای فایل زیرنویس خالی است.',
        });
      }

      const rawLrc = synthesizeLrcFromLines(syncedLines);
      const trackDurMs = Math.max(
        Math.round((Number(track.duration) || 0) * 1000),
        Math.round((syncedLines[syncedLines.length - 1]?.time || 0) * 1000) + 4000,
      );
      const segments = buildPendingSegmentsFromLines(syncedLines, trackDurMs, source);
      const actor = deps.adminUsername ? deps.adminUsername(req) : 'admin';

      const saved = await mutateTrackRagMemory(store, canon, (current) => {
        const base =
          current ||
          createEmptyTrackRagMemory({
            trackKey: canon,
            trackId: typeof track.trackId === 'string' ? track.trackId : undefined,
            title: String(track.title || track.name || canon),
            artist: String(track.artist || ''),
            album: typeof track.album === 'string' ? track.album : undefined,
            durationMs: trackDurMs,
          });

        const { segments: validated, summary } = validateLyricsSegments(segments, {
          durationMs: trackDurMs,
          acousticSummary: base.acousticSummary,
          expectedLanguage: (langHint === 'en' ? 'auto' : langHint) as TrackLanguageSelection,
          languageLocked: base.languageLocked,
          allowOperatorLanguageOverride: true,
        });

        const withSnap = appendRagVersionSnapshot(
          {
            ...base,
            durationMs: Math.max(base.durationMs || 0, trackDurMs),
            draftSegments: validated,
            draftStatus: 'awaiting_review',
            lastProcessedAt: Date.now(),
          },
          {
            versionId: `ver_sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            createdAt: Date.now(),
            createdBy: actor,
            action: 'manual_edit',
            source: `subtitle_${source}`,
            kind: 'synced',
            text: syncedLines.map((l) => l.text).join('\n'),
            rawLrc,
            syncedLines: syncedLines.map((l) => ({ time: l.time, text: l.text })),
            segments: validated,
            note: `دریافت زیرنویس زمان‌دار (${source} · ${detectedFormat}) — در انتظار بازبینی`,
          },
        );

        return {
          memory: withSnap,
          result: { rag: withSnap, validation: summary },
          write: true,
        };
      });

      res.json({
        ok: true,
        status: 'awaiting_review',
        source,
        format: detectedFormat,
        lineCount: syncedLines.length,
        rawLrc,
        syncedLines,
        draftSegments: saved.rag.draftSegments,
        validation: saved.validation,
        message: `${syncedLines.length} خط زمان‌دار دریافت شد و در صف «در انتظار بازبینی» ذخیره گردید (متن منتشرشده تغییر نکرد).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در استخراج زیرنویس زمان‌دار.';
      console.error('[admin/lyrics/subtitle-extract POST]', err);
      res.status(422).json({ error: 'subtitle_extract_failed', message: msg });
    }
  });
}
