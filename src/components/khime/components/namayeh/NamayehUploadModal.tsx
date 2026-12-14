import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Loader2, Search, Upload, Video, X } from 'lucide-react';
import { toast } from 'sonner';
import { authFetchInit } from '../../../../lib/accessToken';
import {
  formatNamayehFileSize,
  uploadNamayehWithProgress,
  validateNamayehVideoFile,
} from '../../../../lib/namayehApi';
import { LinkedTrackPreviewBar, type LinkedTrackPreview } from './LinkedTrackPreviewBar';
import { NamayehTrimReview } from './NamayehTrimReview';

const MAX_VIDEO_SEC = 240;
const MAX_DESC = 280;

type SearchTrack = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onUploaded: () => void;
  /** آرتیست: فقط نوحه‌های خودش؛ کاربر عادی: جستجوی کل کاتالوگ */
  artistStudio?: boolean;
};

export function NamayehUploadModal({ open, onClose, onUploaded, artistStudio = false }: Props) {
  const [step, setStep] = useState<'pick' | 'trim' | 'details'>('pick');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [trimConfirmed, setTrimConfirmed] = useState(false);

  const [trackQuery, setTrackQuery] = useState('');
  const [trackResults, setTrackResults] = useState<SearchTrack[]>([]);
  const [trackPage, setTrackPage] = useState(0);
  const [trackHasMore, setTrackHasMore] = useState(false);
  const [aspectMode, setAspectMode] = useState<'story' | 'landscape'>('story');
  const [searching, setSearching] = useState(false);
  const [selectedTrack, setSelectedTrack] = useState<LinkedTrackPreview | null>(null);

  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [fileSizeLabel, setFileSizeLabel] = useState('');
  const uploadAbortRef = useRef<AbortController | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const searchTimerRef = useRef<number | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const reset = useCallback(() => {
    setStep('pick');
    setTitle('');
    setDescription('');
    setVideoFile(null);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoPreviewUrl(null);
    setTrimStartSec(0);
    setTrimEndSec(0);
    setTrimConfirmed(false);
    setTrackQuery('');
    setTrackResults([]);
    setSelectedTrack(null);
    setPreviewPlaying(false);
    audioRef.current?.pause();
    audioRef.current = null;
  }, [videoPreviewUrl]);

  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    audioRef.current?.pause();
    setPreviewPlaying(false);
  }, [open, reset]);

  useEffect(() => {
    if (!open) return;
    const q = trackQuery.trim();
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    if (searchAbortRef.current) searchAbortRef.current.abort();

    if (!q) {
      setTrackResults([]);
      setSearching(false);
      return;
    }

    searchTimerRef.current = window.setTimeout(async () => {
      const ac = new AbortController();
      searchAbortRef.current = ac;
      setSearching(true);
      try {
        const offset = trackPage * 24;
        const url = artistStudio
          ? `/api/studio/track-options?q=${encodeURIComponent(q)}&offset=${offset}&limit=24`
          : `/api/search?q=${encodeURIComponent(q)}&offset=${offset}&limit=24`;
        const res = await fetch(url, { ...authFetchInit(), signal: ac.signal });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        const tracks = (artistStudio ? data.items || [] : data.tracks || []) as SearchTrack[];
        setTrackHasMore(Boolean(data.hasMore));
        setTrackResults((prev) => (trackPage === 0 ? tracks : [...prev, ...tracks]));
      } catch (err: unknown) {
        if ((err as Error)?.name !== 'AbortError') setTrackResults([]);
      } finally {
        if (searchAbortRef.current === ac) {
          searchAbortRef.current = null;
          setSearching(false);
        }
      }
    }, 280);

    return () => {
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    };
  }, [trackQuery, trackPage, open, artistStudio]);

  useEffect(() => {
    setTrackPage(0);
  }, [trackQuery]);

  const stopPreview = () => {
    audioRef.current?.pause();
    setPreviewPlaying(false);
  };

  const togglePreview = () => {
    if (!selectedTrack) return;
    if (previewPlaying) {
      stopPreview();
      return;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio(`/api/stream?file=${encodeURIComponent(selectedTrack.path)}`);
      audioRef.current.crossOrigin = 'anonymous';
      audioRef.current.onended = () => setPreviewPlaying(false);
      audioRef.current.onerror = () => {
        toast.error('پخش پیش‌نمایش ناموفق بود');
        setPreviewPlaying(false);
        setPreviewLoading(false);
      };
    } else if (audioRef.current.src.indexOf(encodeURIComponent(selectedTrack.path)) === -1) {
      audioRef.current.src = `/api/stream?file=${encodeURIComponent(selectedTrack.path)}`;
    }
    setPreviewLoading(true);
    void audioRef.current
      .play()
      .then(() => {
        setPreviewPlaying(true);
        setPreviewLoading(false);
      })
      .catch(() => {
        setPreviewLoading(false);
        toast.error('پخش پیش‌نمایش ناموفق بود');
      });
  };

  const pickTrack = (t: SearchTrack) => {
    stopPreview();
    audioRef.current = null;
    const picked: LinkedTrackPreview = {
      path: t.path,
      title: String(t.title || t.name || ''),
      artist: String(t.artist || ''),
    };
    setSelectedTrack(picked);
    setTrackResults([]);
    setTrackQuery(picked.title || picked.path);
  };

  const onPickVideo = async (file: File) => {
    const err = validateNamayehVideoFile(file);
    if (err) {
      toast.error(err);
      return;
    }
    setFileSizeLabel(formatNamayehFileSize(file.size));
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    const apply = () => {
      if (v.duration > MAX_VIDEO_SEC && !Number.isFinite(v.duration)) {
        /* still allow trim step */
      }
      if (Number.isFinite(v.duration) && v.duration > MAX_VIDEO_SEC * 2) {
        toast.error(`ویدیو خیلی طولانی است — حداکثر ${MAX_VIDEO_SEC / 60} دقیقه برای برش`);
        URL.revokeObjectURL(url);
        return;
      }
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      setVideoFile(file);
      const preview = URL.createObjectURL(file);
      setVideoPreviewUrl(preview);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(v.duration || MAX_VIDEO_SEC, MAX_VIDEO_SEC));
      setTrimConfirmed(false);
      setStep('trim');
    };
    v.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      const w = v.videoWidth || 0;
      const h = v.videoHeight || 0;
      setAspectMode(w > 0 && h > 0 && w / h >= 1.2 ? 'landscape' : 'story');
      apply();
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      setVideoFile(file);
      setVideoPreviewUrl(URL.createObjectURL(file));
      setStep('trim');
    };
    v.src = url;
  };

  const onTrimConfirm = (start: number, end: number) => {
    setTrimStartSec(start);
    setTrimEndSec(end);
    setTrimConfirmed(true);
    setStep('details');
  };

  const submit = async () => {
    if (!videoFile) {
      toast.error('ویدیو را انتخاب کنید');
      return;
    }
    if (!title.trim()) {
      toast.error('عنوان نمایه الزامی است');
      return;
    }
    if (!selectedTrack?.path) {
      toast.error('نوحهٔ مرتبط را با جستجو انتخاب کنید');
      return;
    }

    setUploading(true);
    setUploadPct(0);
    stopPreview();
    const ac = new AbortController();
    uploadAbortRef.current = ac;
    try {
      const form = new FormData();
      form.append('video', videoFile);
      form.append('title', title.trim());
      form.append('description', description.trim().slice(0, MAX_DESC));
      form.append('linkedTrackPath', selectedTrack.path);
      const didCustomTrim = trimConfirmed && (trimStartSec > 0.35 || (trimEndSec > trimStartSec + 0.4 && trimEndSec < MAX_VIDEO_SEC));
      form.append('needsTrim', trimStartSec > 0.35 || didCustomTrim ? '1' : '0');
      if (trimConfirmed && trimEndSec > trimStartSec + 0.4) {
        form.append('trimStartSec', String(trimStartSec));
        form.append('trimEndSec', String(trimEndSec));
      }
      form.append('aspectMode', aspectMode);
      await uploadNamayehWithProgress(form, {
        onProgress: setUploadPct,
        signal: ac.signal,
      });
      toast.success('نمایه منتشر شد');
      onUploaded();
      onClose();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'upload_failed';
      if (msg === 'upload_cancelled') toast.message('آپلود لغو شد');
      else if (msg === 'ffmpeg_unavailable')
        toast.error('برش ویدیو روی سرور فعال نیست. ffmpeg را نصب کنید یا بدون برش (کل ویدیو) آپلود کنید.');
      else toast.error(msg === 'upload_failed' ? 'آپلود ناموفق بود' : msg);
    } finally {
      setUploading(false);
      setUploadPct(0);
      uploadAbortRef.current = null;
    }
  };

  const cancelUpload = () => {
    uploadAbortRef.current?.abort();
    setUploading(false);
    setUploadPct(0);
  };

  const canSubmit = !!videoFile && !!title.trim() && !!selectedTrack?.path && !uploading && step === 'details';

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="namayeh-upload"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="fixed inset-0 z-[120] bg-[#0a0a0a] flex flex-col"
          dir="rtl"
        >
          <header className="shrink-0 flex items-center justify-between px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-white/10">
            <button
              type="button"
              onClick={() => {
                if (step === 'trim') {
                  setStep('pick');
                  return;
                }
                if (step === 'details') {
                  setStep('trim');
                  return;
                }
                onClose();
              }}
              className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white"
            >
              <X size={20} />
            </button>
            <h2 className="text-base font-black text-white">
              {step === 'trim' ? 'برش و پیش‌نمایش' : step === 'details' ? 'آپلود نمایه' : 'انتخاب ویدیو'}
            </h2>
            {step === 'details' ? (
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void submit()}
                className="px-4 py-2 rounded-full bg-violet-600 text-white text-xs font-black disabled:opacity-40"
              >
                {uploading ? <Loader2 size={16} className="animate-spin" /> : 'انتشار'}
              </button>
            ) : (
              <span className="w-14" />
            )}
          </header>

          <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-4 pb-36 space-y-5">
            {step === 'pick' ? (
              <label className="block">
                <span className="text-xs font-bold text-slate-400">ویدیو — بعد از انتخاب می‌توانید برش بزنید</span>
                <div className="mt-2 relative rounded-2xl overflow-hidden bg-black border border-dashed border-violet-500/40 aspect-[9/16] max-h-[50vh] mx-auto">
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-violet-300">
                    <Video size={40} />
                    <span className="text-sm font-bold">انتخاب ویدیو</span>
                  </div>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.m4v,.webm"
                    className="absolute inset-0 opacity-0 cursor-pointer"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void onPickVideo(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              </label>
            ) : null}

            {step === 'trim' && videoPreviewUrl ? (
              <NamayehTrimReview
                videoUrl={videoPreviewUrl}
                maxDurationSec={MAX_VIDEO_SEC}
                onConfirm={onTrimConfirm}
              />
            ) : null}

            {step === 'details' ? (
              <>
                {videoPreviewUrl ? (
                  <div className="rounded-2xl overflow-hidden bg-black border border-white/10 aspect-[9/16] max-h-[28vh] mx-auto">
                    <video src={videoPreviewUrl} className="w-full h-full object-cover" muted playsInline />
                    {trimConfirmed ? (
                      <p className="text-center text-[10px] text-violet-300 py-1 bg-black/80">
                        برش اعمال می‌شود هنگام انتشار
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <label className="block text-xs text-slate-400">
                  عنوان نمایه
                  <input
                    className="mt-1 w-full bg-white/5 border border-white/10 rounded-xl px-3 py-3 text-sm text-white"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثلاً شب عاشورا"
                  />
                </label>

                <label className="block text-xs text-slate-400">
                  توضیح کوتاه
                  <textarea
                    className="mt-1 w-full bg-white/5 border border-white/10 rounded-xl px-3 py-3 text-sm text-white min-h-[72px] resize-none"
                    value={description}
                    maxLength={MAX_DESC}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="چند کلمه درباره این نمایه…"
                  />
                </label>

                <div>
                  <p className="text-xs font-bold text-slate-400 mb-2">
                    {artistStudio
                      ? 'نوحهٔ مرتبط — فقط نوحه‌های خودتان'
                      : 'نوحهٔ مرتبط — جستجو در کل کاتالوگ'}
                  </p>
                  <div className="relative">
                    <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pr-10 pl-3 text-sm text-white"
                      placeholder="نام نوحه یا مداح را بنویسید…"
                      value={trackQuery}
                      onChange={(e) => {
                        setTrackQuery(e.target.value);
                        if (selectedTrack && e.target.value !== (selectedTrack.title || '')) {
                          setSelectedTrack(null);
                          stopPreview();
                          audioRef.current = null;
                        }
                      }}
                    />
                  </div>

                  {searching ? (
                    <div className="py-6 flex justify-center">
                      <Loader2 className="animate-spin text-violet-400" size={24} />
                    </div>
                  ) : null}

                  {!searching && trackQuery.trim() && trackResults.length > 0 ? (
                    <ul className="mt-2 max-h-48 overflow-y-auto custom-scrollbar rounded-xl border border-white/10 divide-y divide-white/5">
                      {trackResults.map((t) => {
                        const trTitle = String(t.title || t.name || t.path);
                        const selected = selectedTrack?.path === t.path;
                        return (
                          <li key={t.path}>
                            <button
                              type="button"
                              onClick={() => pickTrack(t)}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 text-right hover:bg-white/5 ${selected ? 'bg-violet-500/15' : ''}`}
                            >
                              <div className="w-10 h-10 rounded-lg bg-[#282828] overflow-hidden shrink-0">
                                <img
                                  src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                                  alt=""
                                  className="w-full h-full object-cover"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-white truncate">{trTitle}</p>
                                <p className="text-xs text-slate-500 truncate">{t.artist}</p>
                              </div>
                              {selected ? <Check size={18} className="text-violet-400 shrink-0" /> : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  {trackHasMore && !searching ? (
                    <button
                      type="button"
                      onClick={() => setTrackPage((p) => p + 1)}
                      className="mt-2 w-full py-2 rounded-xl bg-white/5 text-xs font-bold text-violet-300"
                    >
                      بارگذاری بیشتر
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>

          {uploading ? (
            <div className="shrink-0 px-4 py-3 border-t border-white/10 bg-black/90 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>در حال آپلود… {uploadPct}٪</span>
                {fileSizeLabel ? <span dir="ltr">{fileSizeLabel}</span> : null}
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-violet-500 transition-all duration-200"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
              <button
                type="button"
                onClick={cancelUpload}
                className="w-full py-2 rounded-xl text-sm font-bold text-red-300 bg-red-500/10 border border-red-500/20"
              >
                لغو آپلود
              </button>
            </div>
          ) : null}

          {step === 'details' && selectedTrack && !uploading ? (
            <div className="shrink-0 fixed bottom-0 left-0 right-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 bg-gradient-to-t from-black via-black/95 to-transparent z-10">
              <LinkedTrackPreviewBar
                track={selectedTrack}
                playing={previewPlaying}
                loading={previewLoading}
                onTogglePlay={togglePreview}
              />
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void submit()}
                className="mt-3 w-full py-3.5 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-black text-sm disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {uploading ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
                انتشار نمایه
              </button>
            </div>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
