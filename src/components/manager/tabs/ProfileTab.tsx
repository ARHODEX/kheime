import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, CheckCircle2, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { managerApi, uploadWithProgress, type ManagerProfile } from '../lib/managerApi';

export default function ProfileTab() {
  const [profile, setProfile] = useState<ManagerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [stageName, setStageName] = useState('');
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const photoRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<'photo' | 'banner' | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = await managerApi.getProfile();
      setProfile(p);
      setDisplayName(String(p.displayName || ''));
      setStageName(String(p.stageName || ''));
      setHeadline(String(p.headline || ''));
      setBio(String(p.bio || ''));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'بارگذاری پروفایل ناموفق بود';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isDirty = Boolean(
    profile &&
      (displayName !== String(profile.displayName || '') ||
        stageName !== String(profile.stageName || '') ||
        headline !== String(profile.headline || '') ||
        bio !== String(profile.bio || '')),
  );

  const handleSave = async () => {
    if (!displayName.trim() && !stageName.trim()) {
      toast.error('حداقل نام نمایشی یا نام هنری را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      await managerApi.updateProfile({
        displayName: displayName.trim(),
        stageName: stageName.trim(),
        headline: headline.trim(),
        bio: bio.trim(),
      });
      toast.success('تغییرات پروفایل ذخیره شد');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در ذخیره — دوباره تلاش کنید');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) {
      toast.error('حجم تصویر پروفایل نباید بیشتر از ۸ مگابایت باشد.');
      return;
    }
    setUploading('photo');
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('photo', f);
      const res = await uploadWithProgress<{ profilePic: string }>(
        '/api/manager/profile/photo',
        fd,
        setUploadProgress,
      );
      setProfile((prev) => (prev ? { ...prev, profilePic: res.profilePic } : prev));
      toast.success('تصویر پروفایل به‌روز شد');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در آپلود تصویر');
    } finally {
      setUploading(null);
      setUploadProgress(0);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const handleBannerUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 12 * 1024 * 1024) {
      toast.error('حجم بنر نباید بیشتر از ۱۲ مگابایت باشد.');
      return;
    }
    setUploading('banner');
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('banner', f);
      const res = await uploadWithProgress<{ bannerUrl: string }>(
        '/api/manager/banner',
        fd,
        setUploadProgress,
      );
      setProfile((prev) => (prev ? { ...prev, bannerUrl: res.bannerUrl } : prev));
      toast.success('تصویر بنر به‌روز شد');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در آپلود بنر');
    } finally {
      setUploading(null);
      setUploadProgress(0);
      if (bannerRef.current) bannerRef.current.value = '';
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
        <div className="lg:col-span-5 h-72 rounded-2xl bg-white/[0.05]" />
        <div className="lg:col-span-7 h-96 rounded-2xl bg-white/[0.05]" />
      </div>
    );
  }

  if (error && !profile) {
    return (
      <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-8 text-center space-y-3">
        <p className="text-sm text-red-200">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-xl bg-red-500/20 px-4 py-2 text-xs font-bold text-red-100 cursor-pointer"
        >
          <RefreshCw size={14} /> تلاش مجدد
        </button>
      </div>
    );
  }

  const busy = saving || uploading !== null;
  const previewName = stageName.trim() || displayName.trim() || 'مداح';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
      {/* Live Card & Visual Assets */}
      <section className="lg:col-span-5 rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/80 overflow-hidden">
        <div
          onClick={() => !busy && bannerRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && !busy && bannerRef.current?.click()}
          className={`relative w-full h-36 sm:h-40 bg-gradient-to-bl from-teal-900/50 via-[#101c1a] to-[var(--kh-bg-canvas)] group ${
            busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
          }`}
        >
          {profile?.bannerUrl ? (
            <img src={profile.bannerUrl} alt="بنر پروفایل" className="w-full h-full object-cover" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-[var(--kh-bg-elevated)] via-black/25 to-transparent" />
          {uploading === 'banner' ? (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 px-8">
              <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div className="h-full bg-[var(--kh-accent)] transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
              <span className="text-xs font-bold text-white tabular-nums">{uploadProgress}%</span>
            </div>
          ) : (
            <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 px-3 py-1.5 text-[11px] font-bold text-white group-hover:bg-black/75 transition-colors">
              <Camera size={13} />
              تغییر بنر
            </div>
          )}
        </div>

        <div className="px-5 pb-5 -mt-10 relative space-y-4">
          <div className="flex items-end gap-4">
            <div
              onClick={() => !busy && photoRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && !busy && photoRef.current?.click()}
              className={`relative h-20 w-20 rounded-2xl overflow-hidden bg-[var(--kh-accent-soft)] border-4 border-[var(--kh-bg-elevated)] shadow-xl shrink-0 group ${
                busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
              }`}
            >
              {profile?.profilePic ? (
                <img src={profile.profilePic} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[var(--kh-accent)] text-2xl font-black">
                  {previewName[0]?.toUpperCase()}
                </div>
              )}
              {uploading === 'photo' ? (
                <div className="absolute inset-0 bg-black/75 flex items-center justify-center text-xs font-bold text-white tabular-nums">
                  {uploadProgress}%
                </div>
              ) : (
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                  <Camera size={16} />
                </div>
              )}
            </div>
            <div className="min-w-0 pb-1">
              <div className="text-base font-black text-white truncate">{previewName}</div>
              {headline.trim() ? (
                <div className="text-xs text-[var(--kh-accent)] truncate mt-0.5">{headline.trim()}</div>
              ) : null}
            </div>
          </div>

          {bio.trim() ? (
            <p className="text-xs text-[var(--kh-text-secondary)] leading-relaxed whitespace-pre-line rounded-xl bg-black/20 border border-white/[0.06] p-3">
              {bio.trim()}
            </p>
          ) : (
            <p className="text-[11px] text-[var(--kh-text-muted)] rounded-xl bg-black/15 border border-dashed border-white/[0.08] p-3">
              معرفی‌نامه کوتاه مداح اینجا نمایش داده می‌شود.
            </p>
          )}

          <p className="text-[11px] text-[var(--kh-text-muted)] leading-relaxed">
            تصویر پروفایل تا ۸ مگابایت و بنر عریض تا ۱۲ مگابایت (JPG, PNG, WebP).
          </p>
        </div>
      </section>

      {/* Edit Form */}
      <section className="lg:col-span-7 rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/80 p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--kh-border-subtle)]">
          <div>
            <h3 className="text-sm font-black text-white">ویرایش اطلاعات صفحه مداح</h3>
            <p className="text-[11px] text-[var(--kh-text-muted)] mt-0.5">
              تغییرات بلافاصله در صفحه اختصاصی مداح نمایش داده می‌شوند.
            </p>
          </div>
          {isDirty ? (
            <span className="text-[11px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2.5 py-1 rounded-lg shrink-0">
              ذخیره‌نشده
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300/90 shrink-0">
              <CheckCircle2 size={13} /> به‌روز
            </span>
          )}
        </div>

        <fieldset disabled={busy} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--kh-text-secondary)] mb-1.5">
                نام نمایشی
              </label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60 disabled:opacity-50"
                placeholder="نام اصلی یا رسمی"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--kh-text-secondary)] mb-1.5">
                نام هنری / عنوان مداح
              </label>
              <input
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
                className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60 disabled:opacity-50"
                placeholder="مثلاً: حاج محمود کریمی"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--kh-text-secondary)] mb-1.5">
              عنوان کوتاه (زیر نام)
            </label>
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              maxLength={120}
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60 disabled:opacity-50"
              placeholder="مثلاً: مداح و ذاکر اهل بیت (ع)"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-[var(--kh-text-secondary)]">
                بیوگرافی و معرفی‌نامه
              </label>
              <span className="text-[11px] text-[var(--kh-text-muted)] tabular-nums">
                {bio.length.toLocaleString('fa-IR')} / ۱۰۰۰
              </span>
            </div>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 1000))}
              rows={5}
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-3 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60 resize-none leading-7 disabled:opacity-50"
              placeholder="معرفی کوتاهی از سوابق، هیئت و سبک مداحی بنویسید..."
            />
          </div>
        </fieldset>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={busy || !isDirty}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm px-6 transition-opacity cursor-pointer"
          >
            <Save size={15} />
            {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
          </button>
        </div>
      </section>

      <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
      <input ref={bannerRef} type="file" accept="image/*" className="hidden" onChange={handleBannerUpload} />
    </div>
  );
}
