import React, { useEffect, useMemo, useState } from 'react';
import { CloudDownload, Check, Database, Loader2, RefreshCw, Save, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchLyricsForPath,
  forceRefreshLyricsForPath,
  saveLyricsForPath,
  searchLrclibCandidates,
  type LrclibCandidate,
  type LyricsKind,
  type LyricsSource,
} from '../../lib/lyricsApi';
import type { CatalogTrack } from '../../lib/adminCatalogApi';

const LRC_LINE_RE = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/;

function countLrcLines(raw: string): number {
  let count = 0;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const m = line.trim().match(LRC_LINE_RE);
    if (m && (m[3] ?? '').trim()) count += 1;
  }
  return count;
}

function formatDurationSec(sec: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

type Props = {
  track: CatalogTrack;
  onSaved?: () => void | Promise<void>;
  /** Hide the built-in save button when parent renders a modal footer save button. */
  hideFooter?: boolean;
  onReadyStateChange?: (state: { loading: boolean; saving: boolean; save: () => Promise<void> }) => void;
};

export function UnifiedLyricsEditor({ track, onSaved, hideFooter = false, onReadyStateChange }: Props) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<LyricsKind>('plain');
  const [source, setSource] = useState<LyricsSource>(null);
  const [lrclibId, setLrclibId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // LRCLIB lookup state — defaults to English title metadata per user workflow
  const [searchTitle, setSearchTitle] = useState(track.titleEn || track.title || track.name || '');
  const [searchArtist, setSearchArtist] = useState(track.artist || '');
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [candidates, setCandidates] = useState<LrclibCandidate[]>([]);
  const [searchDone, setSearchDone] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setSearchTitle(track.titleEn || track.title || track.name || '');
    setSearchArtist(track.artist || '');
    setCandidates([]);
    setSearchDone(false);
    setConfirmClear(false);
    let active = true;
    setLoading(true);
    fetchLyricsForPath(track.path)
      .then((d) => {
        if (!active) return;
        setText(d.rawLrc || d.text || '');
        setKind(d.kind);
        setSource(d.source);
        setLrclibId(d.lrclibId ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [track.path, track.titleEn, track.title, track.name, track.artist]);

  const detectedSyncedCount = useMemo(() => countLrcLines(text), [text]);
  const isSyncedPreview = detectedSyncedCount >= 2;

  const runLrclibSearch = async () => {
    const q = searchTitle.trim();
    if (!q) {
      toast.error('عنوان انگلیسی ترک را برای جستجو در LRCLIB وارد کنید');
      return;
    }
    setSearching(true);
    setSearchDone(false);
    try {
      const hits = await searchLrclibCandidates({
        titleEn: q,
        artist: searchArtist.trim(),
        albumEn: track.albumEn || track.album || '',
        duration: track.duration,
      });
      setCandidates(hits);
      setSearchDone(true);
      if (hits.length === 0) {
        toast.message('نتیجه‌ای در LRCLIB پیدا نشد. عنوان انگلیسی را ساده‌تر امتحان کنید.');
      } else {
        toast.success(`${hits.length.toLocaleString('fa-IR')} نتیجه از LRCLIB پیدا شد`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در ارتباط با LRCLIB');
    } finally {
      setSearching(false);
    }
  };

  const handleForceRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await forceRefreshLyricsForPath({
        path: track.path,
        titleEn: searchTitle.trim() || track.titleEn || undefined,
        title: track.title || track.name || undefined,
        artist: searchArtist.trim() || track.artist || undefined,
        albumEn: track.albumEn || undefined,
        album: track.album || undefined,
        duration: track.duration,
      });
      if (!res.ok) {
        toast.message(res.message || 'متن جدیدی در LRCLIB یا lyrics.ovh پیدا نشد.');
        return;
      }
      setText(res.rawLrc || res.text || '');
      setKind(res.kind || 'plain');
      setSource(res.source ?? 'lrclib');
      setLrclibId(res.lrclibId ?? null);
      toast.success(
        res.kind === 'synced'
          ? 'لیریکس همگام‌شده (Synced) از سرور دریافت و در کش دیتابیس به‌روزرسانی شد'
          : 'متن نوا به‌روزرسانی و در کش دیتابیس ذخیره شد',
      );
      if (onSaved) await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'به‌روزرسانی دستی لیریکس ناموفق بود');
    } finally {
      setRefreshing(false);
    }
  };

  const applyCandidate = (cand: LrclibCandidate) => {
    const chosen = cand.syncedLyrics || cand.plainLyrics || '';
    if (!chosen) return;
    setText(chosen);
    setKind(cand.hasSynced ? 'synced' : 'plain');
    setSource('lrclib');
    setLrclibId(cand.id);
    toast.success(
      cand.hasSynced
        ? 'متن همگام‌شده (Synced LRC) بارگذاری شد — برای ثبت، ذخیره را بزنید'
        : 'متن ساده بارگذاری شد — برای ثبت، ذخیره را بزنید',
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveLyricsForPath({
        path: track.path,
        text,
        source: text.trim() ? (source || 'manual') : null,
        rawLrc: isSyncedPreview ? text : null,
        lrclibId,
      });
      setKind(saved.kind);
      setSource(saved.source);
      setLrclibId(saved.lrclibId ?? null);
      if (text.trim()) {
        toast.success(
          saved.kind === 'synced'
            ? 'متن همگام‌شده (Synced Lyrics) ذخیره شد'
            : 'متن نوا ذخیره شد',
        );
      } else {
        toast.success('متن نوا پاک شد');
      }
      setConfirmClear(false);
      if (onSaved) await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در ذخیره متن نوا');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    onReadyStateChange?.({ loading, saving, save: handleSave });
  });

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-7 h-7 animate-spin text-teal-400" />
      </div>
    );
  }

  return (
    <div className="space-y-3" dir="rtl">
      {/* LRCLIB Lookup Box */}
      <div className="p-3 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/10 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-teal-300 flex items-center gap-1.5">
            <CloudDownload size={14} /> جستجوی هوشمند در LRCLIB (Synced Lyrics)
          </p>
          <span className="text-[10px] text-slate-500">بر اساس عنوان انگلیسی متادیتا</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            dir="ltr"
            value={searchTitle}
            onChange={(e) => setSearchTitle(e.target.value)}
            placeholder="English title (from ID3 metadata)"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void runLrclibSearch();
              }
            }}
            className="bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white text-left outline-none focus:border-teal-500/60"
          />
          <div className="flex gap-1.5">
            <input
              dir="auto"
              value={searchArtist}
              onChange={(e) => setSearchArtist(e.target.value)}
              placeholder="هنرمند / Artist (اختیاری)"
              className="flex-1 min-w-0 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-teal-500/60"
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void runLrclibSearch()}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/35 text-xs font-bold text-teal-200 disabled:opacity-50"
            >
              {searching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
              بررسی لیریکس
            </button>
          </div>
        </div>

        {searchDone && candidates.length === 0 ? (
          <p className="text-[11px] text-amber-300/80">
            نتیجه‌ای در LRCLIB پیدا نشد. می‌توانید متن را به‌صورت دستی یا با فرمت LRC در کادر زیر وارد کنید.
          </p>
        ) : null}

        {candidates.length > 0 ? (
          <div className="max-h-44 overflow-y-auto custom-scrollbar space-y-1.5 pt-1">
            {candidates.map((cand, idx) => {
              const isSelected = lrclibId != null && cand.id === lrclibId;
              return (
                <button
                  key={`${cand.id ?? 'x'}-${idx}`}
                  type="button"
                  onClick={() => applyCandidate(cand)}
                  className={`w-full text-right px-2.5 py-2 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-teal-500/15 border-teal-400/45 text-white'
                      : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/10 text-slate-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`shrink-0 text-[9px] font-black px-1.5 py-0.5 rounded border ${
                          cand.hasSynced
                            ? 'bg-teal-500/20 text-teal-300 border-teal-400/40'
                            : 'bg-white/10 text-slate-300 border-white/20'
                        }`}
                      >
                        {cand.hasSynced ? 'SYNCED' : 'PLAIN'}
                      </span>
                      <span className="text-xs font-bold truncate" dir="auto">
                        {cand.trackName || '—'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5" dir="auto">
                      {cand.artistName || '—'}
                      {cand.albumName ? ` · ${cand.albumName}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 flex items-center gap-2 text-[10px] text-slate-400 tabular-nums">
                    <span>{formatDurationSec(cand.duration)}</span>
                    {isSelected ? <Check size={14} className="text-teal-300" /> : null}
                  </div>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 text-slate-400">
          <span>
            منبع:{' '}
            <strong className="text-slate-200">
              {source === 'lrclib'
                ? 'LRCLIB'
                : source === 'lyrics.ovh'
                  ? 'lyrics.ovh'
                  : source === 'import'
                    ? 'ایمپورت'
                    : source === 'manual'
                      ? 'دستی'
                      : '—'}
            </strong>
          </span>
          <span className="text-slate-600">·</span>
          <span className={isSyncedPreview || kind === 'synced' ? 'text-teal-300 font-bold' : 'text-slate-300'}>
            {isSyncedPreview
              ? `همگام‌شده (LRC · ${detectedSyncedCount.toLocaleString('fa-IR')} خط)`
              : 'متن ساده'}
          </span>
          {text.trim() && (isSyncedPreview || kind === 'synced') ? (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-500/10 border border-teal-500/25 text-[10px] font-bold text-teal-300"
              title="این متن همگام‌شده یک‌بار ذخیره شده و برای همه کاربران از کش دیتابیس خوانده می‌شود."
            >
              <Database size={10} />
              ذخیره‌شده در کش دیتابیس
            </span>
          ) : null}
          <button
            type="button"
            disabled={refreshing || saving}
            onClick={() => void handleForceRefresh()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-slate-200 disabled:opacity-50"
            title="دریافت مجدد از LRCLIB و جایگزینی در کش دیتابیس"
          >
            <RefreshCw size={10} className={refreshing ? 'animate-spin' : ''} />
            به‌روزرسانی دستی
          </button>
        </div>

        {text.trim() ? (
          confirmClear ? (
            <div className="flex items-center gap-1.5">
              <span className="text-rose-300 text-[10px]">حذف شود؟</span>
              <button
                type="button"
                onClick={() => {
                  setText('');
                  setKind('plain');
                  setSource(null);
                  setLrclibId(null);
                  setConfirmClear(false);
                }}
                className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold hover:bg-rose-500/30"
              >
                بله
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2 py-0.5 rounded bg-white/5 text-slate-300 text-[10px] hover:bg-white/10"
              >
                لغو
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-rose-400"
            >
              <Trash2 size={12} /> پاک‌کردن متن
            </button>
          )
        ) : null}
      </div>

      {/* Textarea */}
      <textarea
        className="w-full min-h-[19rem] bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl p-3.5 text-sm text-white resize-y leading-7 outline-none focus:border-teal-500/60"
        dir="auto"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!source) setSource('manual');
        }}
        placeholder={`متن ساده یا همگام‌شده (LRC) را اینجا وارد کنید…\nمثال:\n[00:12.50] خط اول نوحه\n[00:18.20] خط دوم نوحه`}
      />

      {!hideFooter ? (
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          ذخیره متن نوا
        </button>
      ) : null}
    </div>
  );
}
