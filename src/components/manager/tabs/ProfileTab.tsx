import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { managerApi, uploadWithProgress, type ManagerProfile } from '../lib/managerApi';

export default function ProfileTab() {
  const [profile, setProfile] = useState<ManagerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [stageName, setStageName] = useState('');
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const photoRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<'photo' | 'banner' | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);

  const load = async () => {
    setLoading(true);
    try {
      const p = await managerApi.getProfile();
      setProfile(p);
      setDisplayName(String(p.displayName || ''));
      setStageName(String(p.stageName || ''));
      setHeadline(String(p.headline || ''));
      setBio(String(p.bio || ''));
    } catch {
      toast.error('✗ بارگذاری پروفایل ناموفق بود');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await managerApi.updateProfile({ displayName, stageName, headline, bio });
      toast.success('✓ تغییرات ذخیره شد');
      void load();
    } catch {
      toast.error('✗ خطا در ذخیره — دوباره تلاش کنید');
    } finally { setSaving(false); }
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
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
      setProfile((prev) => prev ? { ...prev, profilePic: res.profilePic } : prev);
      toast.success('تصویر ذخیره شد');
    } catch {
      toast.error('خطا در آپلود');
    } finally {
      setUploading(null);
      setUploadProgress(0);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const handleBannerUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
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
      setProfile((prev) => prev ? { ...prev, bannerUrl: res.bannerUrl } : prev);
      toast.success('تصویر ذخیره شد');
    } catch {
      toast.error('خطا در آپلود');
    } finally {
      setUploading(null);
      setUploadProgress(0);
      if (bannerRef.current) bannerRef.current.value = '';
    }
  };

  if (loading) return <div className="text-center text-gray-400 py-16 text-sm">در حال بارگذاری...</div>;

  const busy = saving || uploading !== null;

  return (
    <div className="space-y-6">
      {/* Images section */}
      <div>
        <h3 className="text-sm font-black text-gray-400 mb-4">تصاویر</h3>

        {/* Banner */}
        <div
          onClick={() => !busy && bannerRef.current?.click()}
          className={`relative w-full h-28 rounded-2xl overflow-hidden bg-[#1a1a1a] border border-white/8 transition-colors mb-4 group ${busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-teal-500/30'}`}
        >
          {profile?.bannerUrl ? (
            <img src={profile.bannerUrl} alt="banner" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-gray-600 text-xs">
              کلیک کنید تا بنر آپلود کنید
            </div>
          )}
          {uploading === 'banner' ? (
            <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2">
              <div className="w-3/4 h-1.5 bg-white/20 rounded-full overflow-hidden">
                <div className="h-full bg-teal-500 rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
              <span className="text-white text-xs">{uploadProgress}%</span>
            </div>
          ) : (
            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>
            </div>
          )}
        </div>

        {/* Profile photo */}
        <div className="flex items-center gap-4">
          <div
            onClick={() => !busy && photoRef.current?.click()}
            className={`relative w-16 h-16 rounded-full overflow-hidden bg-teal-500/10 border-2 border-teal-500/20 transition-colors shrink-0 group ${busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-teal-500/50'}`}
          >
            {profile?.profilePic ? (
              <img src={profile.profilePic} alt="" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-teal-400 text-xl font-black">
                {(profile?.stageName || profile?.displayName || '?')[0]?.toUpperCase()}
              </div>
            )}
            {uploading === 'photo' ? (
              <div className="absolute inset-0 bg-black/70 rounded-full flex items-center justify-center">
                <span className="text-white text-[9px] font-bold">{uploadProgress}%</span>
              </div>
            ) : (
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity rounded-full flex items-center justify-center">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>
              </div>
            )}
          </div>
          <div>
            <div className="text-sm font-semibold text-white">{profile?.stageName || profile?.displayName}</div>
            <div className="text-xs text-gray-500 mt-0.5">کلیک کنید تا عکس پروفایل تغییر دهید</div>
          </div>
        </div>
      </div>

      {/* Info section */}
      <div>
        <h3 className="text-sm font-black text-gray-400 mb-4">اطلاعات</h3>
        <fieldset disabled={busy} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">نام نمایشی</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40 transition-colors disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">نام هنری</label>
            <input
              value={stageName}
              onChange={(e) => setStageName(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40 transition-colors disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">عنوان کوتاه</label>
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40 transition-colors disabled:opacity-50"
              placeholder="مثلاً: آهنگساز و نوازنده"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">بیوگرافی</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={4}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40 transition-colors resize-none disabled:opacity-50"
              placeholder="درباره آرتیست بنویسید..."
            />
          </div>
        </fieldset>
      </div>

      <button
        onClick={handleSave}
        disabled={busy}
        className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-black font-black text-sm py-3 rounded-xl transition-colors flex items-center justify-center gap-2"
      >
        {saving && (
          <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
          </svg>
        )}
        {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
      </button>

      <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
      <input ref={bannerRef} type="file" accept="image/*" className="hidden" onChange={handleBannerUpload} />
    </div>
  );
}
