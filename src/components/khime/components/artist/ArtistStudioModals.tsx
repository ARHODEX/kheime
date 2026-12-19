import React, { useEffect, useState } from 'react';
import { Loader2, UploadCloud, X } from 'lucide-react';
import { toast } from 'sonner';
import { authFetchInit } from '../../../../lib/accessToken';
import { uploadArtistTrack } from '../../../../lib/namayehApi';

type Props = {
  musicOpen: boolean;
  artistUsername?: string | null;
  onCloseMusic: () => void;
  onUploaded: () => void;
};

type GenreRow = { name: string; count?: number };

export function ArtistStudioModals({ musicOpen, artistUsername, onCloseMusic, onUploaded }: Props) {
  const [genres, setGenres] = useState<GenreRow[]>([]);
  const [genresLoading, setGenresLoading] = useState(false);
  const [stageName, setStageName] = useState('');
  const [musicForm, setMusicForm] = useState({ title: '', album: '', genre: '' });
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!musicOpen) {
      setMusicForm({ title: '', album: '', genre: '' });
      return;
    }
    setGenresLoading(true);
    void (async () => {
      try {
        const tasks: Promise<void>[] = [
          fetch('/api/suggestions/genres', authFetchInit({ cache: 'no-store' }))
            .then(async (r) => {
              if (!r.ok) throw new Error('genres_failed');
              const d = (await r.json()) as { genres?: GenreRow[] };
              setGenres(Array.isArray(d.genres) ? d.genres : []);
            }),
        ];
        if (artistUsername) {
          tasks.push(
            fetch(`/api/artists/${encodeURIComponent(artistUsername)}`, authFetchInit({ cache: 'no-store' }))
              .then(async (r) => {
                if (!r.ok) return;
                const d = (await r.json()) as {
                  artistProfile?: { stageName?: string };
                  displayName?: string;
                };
                setStageName(String(d.artistProfile?.stageName || d.displayName || '').trim());
              }),
          );
        }
        await Promise.all(tasks);
      } catch {
        toast.error('بارگذاری سبک‌ها ناموفق بود');
        setGenres([]);
      } finally {
        setGenresLoading(false);
      }
    })();
  }, [musicOpen, artistUsername]);

  const submitMusic = async (file: File) => {
    if (!musicForm.genre) {
      toast.error('لطفاً سبک را انتخاب کنید.');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (musicForm.title.trim()) form.append('title', musicForm.title.trim());
      if (musicForm.album.trim()) form.append('album', musicForm.album.trim());
      form.append('genre', musicForm.genre);
      await uploadArtistTrack(form);
      toast.success('نوحه بارگذاری شد');
      onUploaded();
      onCloseMusic();
    } catch (e: unknown) {
      const code = e instanceof Error ? e.message : 'upload_failed';
      if (code === 'genre_required') toast.error('سبک الزامی است.');
      else toast.error('بارگذاری ناموفق بود');
    } finally {
      setUploading(false);
    }
  };

  const shell = (open: boolean, onClose: () => void, title: string, children: React.ReactNode) =>
    open ? (
      <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
        <button type="button" className="absolute inset-0 bg-black/70" onClick={onClose} aria-label="بستن" />
        <div
          className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto custom-scrollbar bg-[var(--kh-bg-elevated)] rounded-t-3xl sm:rounded-2xl border border-white/10 p-5 space-y-4"
          dir="rtl"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black text-white">{title}</h2>
            <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:text-white">
              <X size={20} />
            </button>
          </div>
          {children}
        </div>
      </div>
    ) : null;

  return (
    <>
      {shell(musicOpen, onCloseMusic, 'بارگذاری نوا', (
        <>
          {stageName ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              هنرمند: <span className="text-white font-bold">{stageName}</span>
              <span className="text-slate-500"> (از پروفایل شما)</span>
            </p>
          ) : null}
          <label className="block text-xs text-slate-400">
            عنوان
            <input
              className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
              value={musicForm.title}
              placeholder="عنوان نوحه"
              onChange={(e) => setMusicForm((f) => ({ ...f, title: e.target.value }))}
            />
          </label>
          <label className="block text-xs text-slate-400">
            آلبوم
            <input
              className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
              value={musicForm.album}
              placeholder="مثلاً نام آلبوم یا «تک‌نوا»"
              onChange={(e) => setMusicForm((f) => ({ ...f, album: e.target.value }))}
            />
          </label>
          <label className="block text-xs text-slate-400">
            سبک
            <select
              className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
              value={musicForm.genre}
              disabled={genresLoading}
              onChange={(e) => setMusicForm((f) => ({ ...f, genre: e.target.value }))}
            >
              <option value="">{genresLoading ? 'در حال بارگذاری…' : 'انتخاب سبک…'}</option>
              {genres.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name}
                </option>
              ))}
            </select>
            {!genresLoading && genres.length === 0 ? (
              <span className="text-[10px] text-amber-300 mt-1 block">سبکی در کاتالوگ ثبت نشده — از پنل ادمین سبک اضافه کنید.</span>
            ) : null}
          </label>
          <label className="flex flex-col items-center border-2 border-dashed border-white/15 rounded-2xl p-8 cursor-pointer hover:border-teal-500/40">
            {uploading ? (
              <Loader2 size={32} className="text-teal-400 mb-2 animate-spin" />
            ) : (
              <UploadCloud size={32} className="text-teal-400 mb-2" />
            )}
            <span className="text-sm font-bold text-white">{uploading ? 'در حال آپلود…' : 'فایل صوتی'}</span>
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              disabled={uploading || genresLoading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void submitMusic(f);
                e.target.value = '';
              }}
            />
          </label>
        </>
      ))}
    </>
  );
}
