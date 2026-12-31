import React, { useEffect, useRef, useState } from 'react';
import { Bell, Save, Tags, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type {
  CatalogGenreRow,
  CatalogTrack,
  ReleaseNotificationSummary,
  ReleaseNotifyOptions,
} from '../../lib/adminCatalogApi';
import {
  batchAssignGenres,
  batchAssignMetadata,
  notifyCatalogRelease,
  patchCatalogTrack,
  publishCatalogToApp,
  uploadCatalogCover,
} from '../../lib/adminCatalogApi';
import { AdminGenreMultiSelect } from './AdminGenreSelect';
import { UnifiedLyricsEditor } from './UnifiedLyricsEditor';

type ModalShellProps = {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
};

function ModalShell({ title, subtitle, onClose, children, footer }: ModalShellProps) {
  return (
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] flex flex-col bg-[var(--kh-bg-elevated)] border border-white/10 rounded-t-2xl sm:rounded-[var(--kh-radius-lg)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-white/10 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-black text-white">{title}</h3>
            {subtitle ? <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-white/5 shrink-0"
            aria-label="بستن"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-4 space-y-3">{children}</div>
        {footer ? <div className="shrink-0 px-4 py-3 border-t border-white/10 flex gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

type EditModalProps = {
  track: CatalogTrack;
  catalogGenres: CatalogGenreRow[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

function artistsFromTrack(track: CatalogTrack): string {
  if (Array.isArray(track.artists) && track.artists.length) {
    return track.artists.map((a) => String(a).trim()).filter(Boolean).join('، ');
  }
  return String(track.artist || '').trim();
}

function trackUnifiedIsoDate(track: CatalogTrack): string {
  if (track.created_date && String(track.created_date).trim()) {
    return String(track.created_date).trim().slice(0, 10);
  }
  const ms = Number(track.createdAt || track.createdDate || track.modified || 0);
  if (Number.isFinite(ms) && ms > 0) {
    try { return new Date(ms).toISOString().slice(0, 10); } catch { /* ignore */ }
  }
  return '';
}

export function CatalogEditModal({ track, catalogGenres, onClose, onSaved }: EditModalProps) {
  const [form, setForm] = useState({
    title: String(track.title || track.name || ''),
    titleEn: String(track.titleEn || ''),
    artistsText: artistsFromTrack(track),
    album: String(track.album || ''),
    albumEn: String(track.albumEn || ''),
    created_date: trackUnifiedIsoDate(track),
  });
  const [genres, setGenres] = useState<string[]>(
    Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
  );
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [notifyOnPublish, setNotifyOnPublish] = useState<ReleaseNotifyOptions>({
    push: false,
    eitaaChannel: false,
    eitaaUsers: false,
  });
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverBust, setCoverBust] = useState<number>(track.coverBust || 0);

  useEffect(() => {
    setForm({
      title: String(track.title || track.name || ''),
      titleEn: String(track.titleEn || ''),
      artistsText: artistsFromTrack(track),
      album: String(track.album || ''),
      albumEn: String(track.albumEn || ''),
      created_date: trackUnifiedIsoDate(track),
    });
    setGenres(
      Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
    );
    setCoverBust(track.coverBust || 0);
  }, [track.path, track.coverBust]);

  const parseArtists = () =>
    form.artistsText
      .split(/[,&،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const save = async () => {
    if (!form.title.trim()) {
      toast.error('عنوان فارسی نوا الزامی است');
      return;
    }
    setSaving(true);
    try {
      const artists = parseArtists();
      await patchCatalogTrack(track.path, {
        title: form.title.trim(),
        titleEn: form.titleEn.trim(),
        artist: artists[0] || form.artistsText.trim(),
        artists,
        album: form.album.trim(),
        albumEn: form.albumEn.trim(),
        genres,
        created_date: form.created_date.trim() || null,
      });
      toast.success('روی فایل نوحه ذخیره شد و کتابخانه‌ها به‌روز شد');
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'patch_failed' ? err.message : 'ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const publishApp = async () => {
    setPublishing(true);
    try {
      const hasNotify = Boolean(
        notifyOnPublish.push || notifyOnPublish.eitaaChannel || notifyOnPublish.eitaaUsers,
      );
      const r = await publishCatalogToApp([track.path], hasNotify ? notifyOnPublish : undefined);
      const extra = r.releaseNotification
        ? ` · ${formatReleaseNotificationSummary(r.releaseNotification)}`
        : '';
      toast.success(
        `ثبت در اپ: ${r.tracks.toLocaleString('fa-IR')} نوحه · ${r.librarySync.entriesUpdated.toLocaleString('fa-IR')} مورد در پلی‌لیست‌ها${extra}`,
      );
      await onSaved();
    } catch {
      toast.error('ثبت در اپ ناموفق بود');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <ModalShell
      title="ویرایش نوحه"
      subtitle={track.path}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={publishing || saving}
            onClick={() => void publishApp()}
            className="flex-1 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
          >
            {publishing ? '…' : 'ثبت در اپ'}
          </button>
          <button
            type="button"
            disabled={saving || publishing}
            onClick={() => void save()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
          >
            <Save size={16} /> ذخیره روی فایل
          </button>
        </>
      }
    >
      <p className="text-[11px] text-slate-400 leading-relaxed mb-1">
        عنوان، مداح و کاور داخل خود فایل صوتی ذخیره می‌شوند (نه فقط روی سرور). بعد از ویرایش، «ثبت در اپ» را بزنید تا پلی‌لیست‌های کاربران هم به‌روز شوند.
      </p>
      
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-xs font-bold text-slate-500">
          عنوان فارسی (الزامی)
          <input
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          عنوان انگلیسی (اختیاری)
          <input
            dir="ltr"
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white text-left"
            value={form.titleEn}
            onChange={(e) => setForm((f) => ({ ...f, titleEn: e.target.value }))}
            placeholder="English title (optional)"
          />
        </label>
        <label className="block text-xs font-bold text-slate-500 sm:col-span-2">
          مداح / ذاکر (با «،» جدا کنید)
          <input
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
            value={form.artistsText}
            onChange={(e) => setForm((f) => ({ ...f, artistsText: e.target.value }))}
            placeholder="مداح ۱، مداح ۲"
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          آلبوم (فارسی)
          <input
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
            value={form.album}
            onChange={(e) => setForm((f) => ({ ...f, album: e.target.value }))}
            placeholder="نام فارسی آلبوم"
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          آلبوم (انگلیسی)
          <input
            dir="ltr"
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white text-left"
            value={form.albumEn}
            onChange={(e) => setForm((f) => ({ ...f, albumEn: e.target.value }))}
            placeholder="English album name"
          />
        </label>
        <label className="block text-xs font-bold text-slate-500 sm:col-span-2">
          تاریخ انتشار (میلادی YYYY-MM-DD)
          <input
            type="date"
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white text-left [color-scheme:dark] focus:outline-none focus:border-teal-500/60"
            dir="ltr"
            value={form.created_date}
            onChange={(e) => setForm((f) => ({ ...f, created_date: e.target.value }))}
          />
          {form.created_date ? (
            <span className="mt-1 block text-[11px] font-normal text-teal-300">
              معادل شمسی:{' '}
              {(() => {
                const d = new Date(`${form.created_date}T00:00:00Z`);
                return Number.isNaN(d.getTime())
                  ? '—'
                  : d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
              })()}
            </span>
          ) : null}
        </label>
      </div>

      <div className="pt-2">
        <p className="text-xs font-bold text-slate-500 mb-2 flex items-center gap-1">
          <Tags size={14} className="text-[var(--kh-accent-hover)]" /> سبک‌ها
        </p>
        <AdminGenreMultiSelect compact genres={catalogGenres} value={genres} onChange={setGenres} />
      </div>

      <div className="pt-2">
        <label className="block">
          <span className="text-xs font-bold text-slate-500 mb-1.5 block">کاور (ذخیره سایدکار و داخل فایل صوتی)</span>
          <div className="flex items-center gap-3">
            <img
              key={`${track.path}-${coverBust}`}
              src={`/api/cover?file=${encodeURIComponent(track.path)}${coverBust ? `&t=${coverBust}` : ''}`}
              alt=""
              className="w-16 h-16 rounded-xl object-cover bg-[var(--kh-bg-canvas)] border border-white/10 shrink-0"
              onError={(e) => { e.currentTarget.style.opacity = '0.25'; }}
              onLoad={(e) => { e.currentTarget.style.opacity = '1'; }}
            />
            <div className="relative flex-1 flex items-center justify-center p-4 border-2 border-dashed border-[var(--kh-border-default)] rounded-xl hover:border-[var(--kh-border-accent)] bg-[var(--kh-bg-canvas)] cursor-pointer transition-colors">
              <input
                type="file"
                accept="image/*"
                disabled={coverUploading}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setCoverUploading(true);
                  try {
                    const r = await uploadCatalogCover(track.path, file);
                    setCoverBust(r.coverBust || Date.now());
                    toast.success('کاور ذخیره شد');
                    await onSaved();
                  } catch (err) {
                    toast.error(err instanceof Error && err.message !== 'cover_failed' ? err.message : 'آپلود کاور ناموفق بود');
                  } finally {
                    setCoverUploading(false);
                  }
                  e.target.value = '';
                }}
              />
              <div className="text-center pointer-events-none flex items-center gap-2">
                {coverUploading ? <Loader2 size={14} className="animate-spin text-teal-400" /> : null}
                <div>
                  <span className="text-sm font-bold text-teal-400">
                    {coverUploading ? 'در حال ذخیره کاور…' : 'انتخاب فایل عکس'}
                  </span>
                  <p className="text-[10px] text-slate-500 mt-0.5">JPG، PNG یا WebP</p>
                </div>
              </div>
            </div>
          </div>
        </label>
      </div>

      <div className="pt-2 border-t border-white/10 space-y-2">
        <p className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
          <Bell size={13} className="text-teal-400" /> اعلان اختیاری هنگام «ثبت در اپ»
        </p>
        <div className="flex flex-wrap gap-3 text-xs text-slate-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(notifyOnPublish.push)}
              onChange={(e) => setNotifyOnPublish((n) => ({ ...n, push: e.target.checked }))}
              className="accent-teal-500"
            />
            <span>پوش و اپ</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(notifyOnPublish.eitaaChannel)}
              onChange={(e) => setNotifyOnPublish((n) => ({ ...n, eitaaChannel: e.target.checked }))}
              className="accent-teal-500"
            />
            <span>کانال ایتا</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(notifyOnPublish.eitaaUsers)}
              onChange={(e) => setNotifyOnPublish((n) => ({ ...n, eitaaUsers: e.target.checked }))}
              className="accent-teal-500"
            />
            <span>کاربران مجوزدار ایتا</span>
          </label>
        </div>
      </div>
    </ModalShell>
  );
}

type BulkMetaModalProps = {
  paths: string[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

export function CatalogBulkMetaModal({ paths, onClose, onSaved }: BulkMetaModalProps) {
  const [form, setForm] = useState({ title: '', artist: '', album: '', albumEn: '', created_date: '' });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const metadata: { title?: string; artist?: string; album?: string; albumEn?: string; created_date?: string | null } = {};
    if (form.title.trim()) metadata.title = form.title.trim();
    if (form.artist.trim()) metadata.artist = form.artist.trim();
    if (form.album.trim()) metadata.album = form.album.trim();
    if (form.albumEn.trim()) metadata.albumEn = form.albumEn.trim();
    if (form.created_date.trim()) metadata.created_date = form.created_date.trim();
    
    if (!Object.keys(metadata).length) {
      toast.error('حداقل یکی از فیلدها را پر کنید');
      return;
    }
    setSaving(true);
    try {
      await batchAssignMetadata(paths, metadata);
      toast.success(`برای ${paths.length.toLocaleString('fa-IR')} نوحه اعمال شد`);
      await onSaved();
      onClose();
    } catch {
      toast.error('اعمال ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="ویرایش گروهی — عنوان، مداح، آلبوم دوزبانه"
      subtitle={`${paths.length.toLocaleString('fa-IR')} نوحه · فیلد خالی = بدون تغییر`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold">
            انصراف
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="flex-1 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
          >
            اعمال
          </button>
        </>
      }
    >
      <p className="text-[11px] text-slate-400 leading-relaxed">
        فقط فیلدهایی که پر کنید روی همهٔ انتخاب‌شده‌ها اعمال می‌شود. برای تغییر جداگانهٔ عنوان هر نوحه، تک‌تک ویرایش کنید.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(['title', 'artist', 'album', 'albumEn', 'created_date'] as const).map((field) => (
          <label key={field} className={`block text-xs font-bold text-slate-500 ${field === 'created_date' ? 'sm:col-span-2' : ''}`}>
            {field === 'title'
              ? 'عنوان'
              : field === 'artist'
                ? 'مداح'
                : field === 'album'
                  ? 'آلبوم (فارسی)'
                  : field === 'albumEn'
                    ? 'آلبوم (انگلیسی)'
                    : 'تاریخ انتشار (YYYY-MM-DD)'}
            <input
              type={field === 'created_date' ? 'date' : 'text'}
              className={`mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white ${field === 'created_date' || field === 'albumEn' ? 'text-left' : ''}`}
              dir={field === 'created_date' || field === 'albumEn' ? 'ltr' : 'rtl'}
              value={form[field]}
              placeholder="خالی = بدون تغییر"
              onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
            />
          </label>
        ))}
      </div>
    </ModalShell>
  );
}

type BulkGenresModalProps = {
  paths: string[];
  catalogGenres: CatalogGenreRow[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

export function CatalogBulkGenresModal({ paths, catalogGenres, onClose, onSaved }: BulkGenresModalProps) {
  const [genres, setGenres] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);

  const apply = async (mode: 'add' | 'replace' | 'remove') => {
    if (!genres.length) {
      toast.error('حداقل یک سبک انتخاب کنید');
      return;
    }
    setApplying(true);
    try {
      await batchAssignGenres(paths, genres, mode);
      const verb = mode === 'add' ? 'اضافه شد' : mode === 'remove' ? 'حذف شد' : 'جایگزین شد';
      toast.success(`سبک‌ها ${verb}`);
      await onSaved();
      onClose();
    } catch {
      toast.error('اعمال سبک ناموفق بود');
    } finally {
      setApplying(false);
    }
  };

  return (
    <ModalShell
      title="سبک گروهی"
      subtitle={`${paths.length.toLocaleString('fa-IR')} نوحه`}
      onClose={onClose}
    >
      <AdminGenreMultiSelect compact genres={catalogGenres} value={genres} onChange={setGenres} />
      <div className="grid grid-cols-3 gap-2 pt-1">
        <button
          type="button"
          disabled={applying || !genres.length}
          onClick={() => void apply('add')}
          className="py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold text-xs disabled:opacity-40"
        >
          افزودن
        </button>
        <button
          type="button"
          disabled={applying || !genres.length}
          onClick={() => void apply('replace')}
          className="py-2.5 rounded-xl bg-teal-700 text-white font-bold text-xs disabled:opacity-40"
        >
          جایگزین
        </button>
        <button
          type="button"
          disabled={applying || !genres.length}
          onClick={() => void apply('remove')}
          className="py-2.5 rounded-xl bg-white/10 text-slate-200 font-bold text-xs disabled:opacity-40"
        >
          حذف
        </button>
      </div>
    </ModalShell>
  );
}

type LyricsModalProps = {
  track: CatalogTrack;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
};

export function CatalogLyricsModal({ track, onClose, onSaved }: LyricsModalProps) {
  const editorRef = useRef<{ loading: boolean; saving: boolean; save: () => Promise<void> } | null>(null);
  const [btnState, setBtnState] = useState({ loading: true, saving: false });

  return (
    <ModalShell
      title="مدیریت متن نوا و Synced Lyrics"
      subtitle={track.title || track.name || track.path}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold"
          >
            بستن
          </button>
          <button
            type="button"
            disabled={btnState.loading || btnState.saving}
            onClick={() => void editorRef.current?.save()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
          >
            {btnState.saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} ذخیره
          </button>
        </>
      }
    >
      <UnifiedLyricsEditor
        track={track}
        hideFooter
        onSaved={async () => {
          if (onSaved) await onSaved();
          onClose();
        }}
        onReadyStateChange={(s) => {
          editorRef.current = s;
          if (s.loading !== btnState.loading || s.saving !== btnState.saving) {
            setBtnState({ loading: s.loading, saving: s.saving });
          }
        }}
      />
    </ModalShell>
  );
}

export function formatReleaseNotificationSummary(summary: ReleaseNotificationSummary): string {
  const parts: string[] = [];
  if (summary.push.requested) {
    parts.push(`پوش: ${summary.push.accepted.toLocaleString('fa-IR')}`);
  }
  if (summary.eitaaChannel.requested) {
    parts.push(summary.eitaaChannel.ok ? 'کانال ایتا: ارسال شد' : 'کانال ایتا: ناموفق');
  }
  if (summary.eitaaUsers.requested) {
    parts.push(`کاربران ایتا: ${summary.eitaaUsers.sent.toLocaleString('fa-IR')}/${summary.eitaaUsers.attempted.toLocaleString('fa-IR')}`);
  }
  return parts.join(' · ') || 'اعلان ثبت شد';
}

type ReleaseNotifyModalProps = {
  paths?: string[];
  trackTitle?: string;
  allowPublishFirst?: boolean;
  onClose: () => void;
  onCompleted?: () => void | Promise<void>;
};

export function CatalogReleaseNotifyModal({
  paths,
  trackTitle,
  allowPublishFirst = false,
  onClose,
  onCompleted,
}: ReleaseNotifyModalProps) {
  const [push, setPush] = useState(true);
  const [eitaaChannel, setEitaaChannel] = useState(true);
  const [eitaaUsers, setEitaaUsers] = useState(false);
  const [publishFirst, setPublishFirst] = useState(allowPublishFirst);
  const [customTitle, setCustomTitle] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [sending, setSending] = useState(false);

  const countLabel = paths?.length
    ? trackTitle || `${paths.length.toLocaleString('fa-IR')} نوا انتخاب‌شده`
    : 'آخرین نواهای منتشرشده کاتالوگ';

  const handleSend = async () => {
    if (!push && !eitaaChannel && !eitaaUsers) {
      toast.error('حداقل یک کانال ارسال را انتخاب کنید');
      return;
    }
    setSending(true);
    try {
      const opts: ReleaseNotifyOptions = {
        push,
        eitaaChannel,
        eitaaUsers,
        ...(customTitle.trim() ? { customTitle: customTitle.trim() } : {}),
        ...(customMessage.trim() ? { customMessage: customMessage.trim() } : {}),
      };
      if (publishFirst) {
        const res = await publishCatalogToApp(paths?.length ? paths : undefined, opts);
        const msg = res.releaseNotification
          ? formatReleaseNotificationSummary(res.releaseNotification)
          : `انتشار ${res.tracks.toLocaleString('fa-IR')} نوا انجام شد`;
        toast.success(`ثبت و اعلان انتشار: ${msg}`);
      } else {
        const res = await notifyCatalogRelease({
          ...(paths?.length ? { paths } : {}),
          ...opts,
        });
        toast.success(formatReleaseNotificationSummary(res.releaseNotification));
      }
      if (onCompleted) await onCompleted();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ارسال اعلان ناموفق بود');
    } finally {
      setSending(false);
    }
  };

  return (
    <ModalShell
      title="اعلان هماهنگ انتشار نوا"
      subtitle={countLabel}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={sending || (!push && !eitaaChannel && !eitaaUsers)}
            onClick={() => void handleSend()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
          >
            {sending ? <Loader2 size={15} className="animate-spin" /> : <Bell size={15} />}
            {sending ? 'در حال ارسال…' : 'ارسال اعلان انتشار'}
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] cursor-pointer hover:border-teal-500/35">
          <input
            type="checkbox"
            checked={push}
            onChange={(e) => setPush(e.target.checked)}
            className="mt-1 accent-teal-500"
          />
          <div>
            <p className="text-xs font-bold text-white">پوش و اعلان داخل اپ</p>
            <p className="text-[11px] text-slate-400">ارسال به دستگاه‌های مشترک‌شده وب و ثبت در صندوق اعلان کاربران</p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] cursor-pointer hover:border-teal-500/35">
          <input
            type="checkbox"
            checked={eitaaChannel}
            onChange={(e) => setEitaaChannel(e.target.checked)}
            className="mt-1 accent-teal-500"
          />
          <div>
            <p className="text-xs font-bold text-white">کانال رسمی ایتا</p>
            <p className="text-[11px] text-slate-400">انتشار پیام معرفی به همراه لینک مستقیم پخش در وب و برنامک ایتا</p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] cursor-pointer hover:border-teal-500/35">
          <input
            type="checkbox"
            checked={eitaaUsers}
            onChange={(e) => setEitaaUsers(e.target.checked)}
            className="mt-1 accent-teal-500"
          />
          <div>
            <p className="text-xs font-bold text-white">کاربران دارای مجوز پیام ایتا (Opt-In)</p>
            <p className="text-[11px] text-slate-400">فقط برای کاربرانی که مجوز دریافت پیام از ربات را فعال کرده‌اند (با فاصله اطمینان ۵ دقیقه‌ای)</p>
          </div>
        </label>

        {allowPublishFirst ? (
          <label className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-teal-500/10 border border-teal-500/25 cursor-pointer text-xs text-teal-100">
            <input
              type="checkbox"
              checked={publishFirst}
              onChange={(e) => setPublishFirst(e.target.checked)}
              className="accent-teal-500"
            />
            <span>ابتدا تغییرات کاتالوگ در اپ ثبت و همگام‌سازی شود</span>
          </label>
        ) : null}
      </div>

      <div className="space-y-3 pt-1">
        <label className="block text-xs font-bold text-slate-400">
          عنوان سفارشی اعلان (اختیاری)
          <input
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="مثلاً: نوای جدید محرم در خیمه منتشر شد"
          />
        </label>
        <label className="block text-xs font-bold text-slate-400">
          توضیح کوتاه پیام (اختیاری)
          <textarea
            rows={2}
            className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white resize-none"
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            placeholder="متن دلخواه همراه لینک مستقیم پخش…"
          />
        </label>
      </div>
    </ModalShell>
  );
}
