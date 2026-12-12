import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Loader2, PlusSquare, X, XCircle } from 'lucide-react';
import type { KhimeUser } from '../../types';
import { UserAvatar } from '../UserAvatar';
import { ProfileFollowingSection } from '../../../../components/khime/components/profile/ProfileFollowingSection';
import {
  BANNER_MAX_BYTES,
  BANNER_MIN_BYTES,
  formatProfilePhotoSize,
  PROFILE_PHOTO_MAX_BYTES,
  PROFILE_PHOTO_MIN_BYTES,
  validateBannerFile,
  validateProfilePhotoFile,
} from '../../../../lib/profileUpload';
import { publicSafeUsername } from '../../../../lib/publicUser';
import { checkUsernameAvailability } from '../../../../lib/namayehApi';
import { normalizeUsernameInput, validateCustomUsername } from '../../../../shared/usernameValidation';

type FileStatus = { ok: boolean; text: string } | null;

type Props = {
  user: KhimeUser & { bannerUrl?: string | null; profilePhotoUrl?: string | null };
  onClose: () => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onBannerUpload: (file: File) => Promise<void>;
  profileUploadProgress: number | null;
  bannerUploadProgress: number | null;
  preferredGenres: string[];
  onOpenGenrePicker: () => void;
  onOpenArtist: (username: string) => void;
};

export function UserProfileSheet({
  user,
  onClose,
  onSubmit,
  onBannerUpload,
  profileUploadProgress,
  bannerUploadProgress,
  preferredGenres,
  onOpenGenrePicker,
  onOpenArtist,
}: Props) {
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoStatus, setPhotoStatus] = useState<FileStatus>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const [bannerStatus, setBannerStatus] = useState<FileStatus>(null);

  const initialSafeUsername = publicSafeUsername(user.username) || '';
  const [usernameInput, setUsernameInput] = useState(initialSafeUsername);
  const [usernameCheck, setUsernameCheck] = useState<{
    state: 'idle' | 'checking' | 'ok' | 'error';
    text?: string;
  }>({ state: 'idle' });

  useEffect(() => {
    const nextSafe = publicSafeUsername(user.username) || '';
    setUsernameInput(nextSafe);
    setUsernameCheck({ state: 'idle' });
  }, [user.username]);

  useEffect(() => {
    const normalized = normalizeUsernameInput(usernameInput);
    if (!normalized || normalized === initialSafeUsername) {
      setUsernameCheck({ state: 'idle' });
      return;
    }
    const localCheck = validateCustomUsername(normalized);
    if ('message' in localCheck) {
      setUsernameCheck({ state: 'error', text: localCheck.message });
      return;
    }
    setUsernameCheck({ state: 'checking', text: 'در حال بررسی در دسترس بودن…' });
    let cancelled = false;
    const tid = setTimeout(() => {
      void checkUsernameAvailability(normalized).then((res) => {
        if (cancelled) return;
        if (res.available) {
          setUsernameCheck({ state: 'ok', text: 'این نام کاربری قابل انتخاب است' });
        } else {
          setUsernameCheck({ state: 'error', text: res.message || 'این نام کاربری قبلاً انتخاب شده است' });
        }
      });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(tid);
    };
  }, [usernameInput, initialSafeUsername]);

  const largePhotoSrc =
    photoPreview || user.profilePhotoUrl || user.profilePic || null;
  const bannerSrc = bannerPreview || user.bannerUrl || null;

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
      if (bannerPreview) URL.revokeObjectURL(bannerPreview);
    };
  }, [photoPreview, bannerPreview]);

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (photoPreview) {
      URL.revokeObjectURL(photoPreview);
      setPhotoPreview(null);
    }
    if (!file) {
      setPhotoStatus(null);
      return;
    }
    const err = validateProfilePhotoFile(file);
    if (err) {
      setPhotoStatus({ ok: false, text: err });
      if (photoInputRef.current) photoInputRef.current.value = '';
      return;
    }
    setPhotoStatus({
      ok: true,
      text: `حجم مناسب است (${formatProfilePhotoSize(file.size)}) — با «ذخیره تغییرات» آپلود می‌شود`,
    });
    setPhotoPreview(URL.createObjectURL(file));
  };

  const handleBannerChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (bannerPreview) {
      URL.revokeObjectURL(bannerPreview);
      setBannerPreview(null);
    }
    if (!file) {
      setBannerStatus(null);
      return;
    }
    const err = validateBannerFile(file);
    if (err) {
      setBannerStatus({ ok: false, text: err });
      return;
    }
    setBannerStatus({ ok: true, text: `در حال آپلود… (${formatProfilePhotoSize(file.size)})` });
    const previewUrl = URL.createObjectURL(file);
    setBannerPreview(previewUrl);
    try {
      await onBannerUpload(file);
      setBannerStatus({ ok: true, text: 'بنر با موفقیت آپلود شد' });
    } catch (bannerErr) {
      URL.revokeObjectURL(previewUrl);
      setBannerPreview(null);
      setBannerStatus({
        ok: false,
        text: bannerErr instanceof Error ? bannerErr.message : 'آپلود بنر ناموفق بود',
      });
    }
  };

  const uploading = profileUploadProgress != null || bannerUploadProgress != null;

  return (
    <div className="fixed inset-0 z-[100] bg-[#0a0a0a] flex flex-col animate-in fade-in duration-200" dir="rtl">
      <header className="shrink-0 flex items-center gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-white/10 bg-[#121212]/95 backdrop-blur-md">
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 rounded-full flex items-center justify-center bg-white/5 border border-white/10 text-white hover:bg-white/10 active:scale-95 transition-transform"
          aria-label="بستن"
        >
          <ArrowRight size={20} />
        </button>
        <h1 className="text-lg font-black text-white flex-1 text-right">پروفایل من</h1>
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 rounded-full flex items-center justify-center text-gray-400 hover:text-white md:hidden"
          aria-label="بستن"
        >
          <X size={22} />
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar smooth-scroll-y pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
        <form onSubmit={onSubmit} className="max-w-lg mx-auto w-full px-4 sm:px-6 py-5 space-y-5">
          <div className="rounded-2xl overflow-hidden bg-[#181818] border border-white/10">
            {bannerSrc ? (
              <img src={bannerSrc} alt="" className="w-full h-32 sm:h-36 object-cover" referrerPolicy="no-referrer" />
            ) : (
              <div className="w-full h-32 sm:h-36 bg-gradient-to-br from-violet-900/40 to-teal-900/30 flex items-center justify-center text-xs text-gray-500">
                بنری انتخاب نشده
              </div>
            )}
            <label className="block px-4 py-2.5 text-xs font-black text-teal-300 cursor-pointer hover:text-teal-200 text-right">
              {bannerUploadProgress != null ? 'در حال آپلود بنر…' : 'تغییر بنر'}
              <input
                type="file"
                className="hidden"
                accept="image/jpeg,image/png,image/webp,image/gif"
                disabled={bannerUploadProgress != null}
                onChange={(e) => void handleBannerChange(e)}
              />
            </label>
            {bannerUploadProgress != null ? (
              <div className="px-4 pb-3 space-y-1.5">
                <div className="h-1.5 bg-black/40 rounded-full overflow-hidden" dir="ltr">
                  <div
                    className="h-full bg-teal-500 transition-[width] duration-150"
                    style={{ width: `${bannerUploadProgress}%` }}
                  />
                </div>
              </div>
            ) : null}
            {bannerStatus ? (
              <p
                className={`px-4 pb-3 text-[11px] font-bold flex items-center gap-1.5 justify-end ${
                  bannerStatus.ok ? 'text-teal-300' : 'text-red-400'
                }`}
              >
                {bannerStatus.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {bannerStatus.text}
              </p>
            ) : (
              <p className="px-4 pb-3 text-[10px] text-gray-500 text-right">
                حجم مجاز: {formatProfilePhotoSize(BANNER_MIN_BYTES)} تا {formatProfilePhotoSize(BANNER_MAX_BYTES)}
              </p>
            )}
          </div>

          <div className="flex flex-col items-center gap-3">
            <label
              htmlFor="profile-photo-input"
              className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden group cursor-pointer border-4 border-[#1a1a1a] shadow-xl bg-[#282828]"
            >
              <UserAvatar
                profilePic={largePhotoSrc}
                profileColor={user.profileColor}
                className="w-full h-full"
                iconClassName="w-[36%] h-[36%]"
              />
              <span className="absolute inset-0 z-20 bg-black/45 flex items-center justify-center opacity-0 group-hover:opacity-100 group-active:opacity-100 transition-opacity">
                <PlusSquare size={26} className="text-white" />
              </span>
            </label>
            <input
              ref={photoInputRef}
              id="profile-photo-input"
              name="photo"
              type="file"
              className="hidden"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handlePhotoChange}
            />
            {photoStatus ? (
              <p
                className={`text-xs font-bold text-center flex items-center gap-1.5 ${
                  photoStatus.ok ? 'text-teal-300' : 'text-red-400'
                }`}
              >
                {photoStatus.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {photoStatus.text}
              </p>
            ) : (
              <p className="text-xs text-gray-400 text-center leading-relaxed">
                برای تغییر عکس، روی تصویر بزنید
                <br />
                حجم مجاز: {formatProfilePhotoSize(PROFILE_PHOTO_MIN_BYTES)} تا{' '}
                {formatProfilePhotoSize(PROFILE_PHOTO_MAX_BYTES)}
              </p>
            )}
          </div>

          {profileUploadProgress != null ? (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-gray-400 font-bold">
                <span className="flex items-center gap-1.5">
                  <Loader2 size={14} className="animate-spin text-teal-400" />
                  در حال آپلود عکس پروفایل…
                </span>
                <span>{profileUploadProgress}%</span>
              </div>
              <div className="h-2 bg-black/40 rounded-full overflow-hidden" dir="ltr">
                <div
                  className="h-full bg-teal-500 transition-[width] duration-150"
                  style={{ width: `${profileUploadProgress}%` }}
                />
              </div>
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-bold text-gray-500 mb-1.5 text-right">نام نمایشی</label>
            <input
              name="displayName"
              type="text"
              defaultValue={user.displayName}
              className="w-full bg-[#1e1e1e] border border-white/10 rounded-xl px-4 py-3 text-sm text-white text-right focus:ring-2 focus:ring-teal-500/50 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 mb-1.5 text-right">
              نام کاربری (انگلیسی)
            </label>
            <div className="relative" dir="ltr">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-500 select-none">
                @
              </span>
              <input
                name="username"
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                placeholder="danial_abbasi"
                maxLength={32}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full bg-[#1e1e1e] border border-white/10 rounded-xl pl-8 pr-4 py-3 text-sm text-white text-left font-mono focus:ring-2 focus:ring-teal-500/50 outline-none"
              />
            </div>
            {usernameCheck.state !== 'idle' && usernameCheck.text ? (
              <p
                className={`mt-1.5 text-[11px] font-bold flex items-center gap-1.5 justify-end ${
                  usernameCheck.state === 'ok'
                    ? 'text-teal-300'
                    : usernameCheck.state === 'checking'
                      ? 'text-gray-400'
                      : 'text-red-400'
                }`}
              >
                {usernameCheck.state === 'checking' ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : usernameCheck.state === 'ok' ? (
                  <CheckCircle2 size={13} />
                ) : (
                  <XCircle size={13} />
                )}
                {usernameCheck.text}
              </p>
            ) : (
              <p className="mt-1.5 text-[10px] text-gray-500 text-right">
                این شناسه عمومی جایگزین شماره موبایل در آدرس پروفایل شماست (حروف کوچک انگلیسی، عدد و _).
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-500 mb-1.5 text-right">بیو</label>
            <textarea
              name="bio"
              defaultValue={user.bio || ''}
              className="w-full bg-[#1e1e1e] border border-white/10 rounded-xl px-4 py-3 text-sm text-white text-right focus:ring-2 focus:ring-teal-500/50 outline-none min-h-[96px] resize-y"
            />
          </div>

          <div className="flex items-center justify-between bg-[#1a1a1a] border border-white/10 rounded-xl px-4 py-3 gap-3">
            <div className="min-w-0 flex-1 text-right">
              <p className="text-sm font-black text-white">پروفایل عمومی</p>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                فقط وقتی روشن باشد دیگران می‌توانند پروفایل شما را ببینند.
              </p>
            </div>
            <label className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center">
              <input
                type="checkbox"
                name="publicProfileEnabled"
                defaultChecked={Boolean((user as KhimeUser & { publicProfileEnabled?: boolean }).publicProfileEnabled)}
                className="peer sr-only"
              />
              <span className="absolute inset-0 rounded-full bg-slate-700 peer-checked:bg-teal-500 transition-colors" />
              <span className="absolute right-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow peer-checked:-translate-x-5 transition-transform" />
            </label>
          </div>

          <button
            type="submit"
            disabled={
              uploading ||
              (photoStatus != null && !photoStatus.ok) ||
              usernameCheck.state === 'error' ||
              usernameCheck.state === 'checking'
            }
            className="w-full bg-teal-500 text-black font-black py-3.5 rounded-xl hover:bg-teal-400 active:scale-[0.99] transition-all disabled:opacity-50"
          >
            {profileUploadProgress != null ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
          </button>
        </form>

        <div className="max-w-lg mx-auto w-full px-4 sm:px-6 pb-6 space-y-6">
          <section className="rounded-2xl border border-white/10 bg-[#141414] p-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <button
                type="button"
                onClick={onOpenGenrePicker}
                className="text-xs font-black text-teal-300 hover:text-teal-200 shrink-0"
              >
                ویرایش
              </button>
              <div className="min-w-0 text-right">
                <p className="text-xs font-bold text-gray-500">سبک‌های مورد علاقه</p>
                <p className="text-sm text-gray-300 mt-0.5">برای پیشنهادهای روزانه</p>
              </div>
            </div>
            {preferredGenres.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 justify-end">
                {preferredGenres.map((g) => (
                  <span
                    key={g}
                    className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-teal-500/15 text-teal-200 border border-teal-400/20"
                  >
                    {g}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-500 text-right">هنوز سبکی انتخاب نشده است.</p>
            )}
          </section>

          <section className="rounded-2xl border border-white/10 bg-[#141414] p-4">
            <ProfileFollowingSection
              className="mt-0 pt-0 border-t-0"
              onOpenArtist={(uname) => {
                onClose();
                onOpenArtist(uname);
              }}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
