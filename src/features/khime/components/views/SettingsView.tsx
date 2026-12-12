import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Check, PlusSquare } from 'lucide-react';
import type { KhimeUser } from '../../types';
import { UserAvatar } from '../UserAvatar';
import { ProfileFollowingSection } from '../../../../components/khime/components/profile/ProfileFollowingSection';
import { publicSafeUsername } from '../../../../lib/publicUser';

type SettingsViewProps = {
  isGenrePickerOpen: boolean;
  setIsGenrePickerOpen: (open: boolean) => void;
  genrePickerDraft: string[];
  setGenrePickerDraft: React.Dispatch<React.SetStateAction<string[]>>;
  genrePickerSaving: boolean;
  setGenrePickerSaving: (saving: boolean) => void;
  availableGenres: { name: string; count: number }[];
  preferredGenres: string[];
  saveGenrePreferences: (genres: string[]) => Promise<boolean>;
  toast: any;
  
  isProfileModalOpen: boolean;
  setIsProfileModalOpen: (open: boolean) => void;
  user: KhimeUser | null;
  handleProfileUpdate: (e: React.FormEvent<HTMLFormElement>) => void;
  handleUserBannerUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  openArtistProfile: (username: string) => void;
};

export default function SettingsView({
  isGenrePickerOpen,
  setIsGenrePickerOpen,
  genrePickerDraft,
  setGenrePickerDraft,
  genrePickerSaving,
  setGenrePickerSaving,
  availableGenres,
  preferredGenres,
  saveGenrePreferences,
  toast,
  isProfileModalOpen,
  setIsProfileModalOpen,
  user,
  handleProfileUpdate,
  handleUserBannerUpload,
  openArtistProfile,
}: SettingsViewProps) {
  return (
    <>
      {/* Genre Preferences Picker Modal */}
      <AnimatePresence>
        {isGenrePickerOpen && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setIsGenrePickerOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 12 }}
              transition={{ duration: 0.25 }}
              className="w-full max-w-lg bg-[#181818] rounded-2xl shadow-2xl relative border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-5 pb-3 border-b border-white/5">
                <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-300">انتخاب‌های روزانه</p>
                <h3 className="text-xl font-black tracking-tight mt-0.5">سبک‌های مورد علاقه شما</h3>
                <p className="text-xs sm:text-sm text-gray-400 mt-1.5 leading-6">
                  حداکثر ۱۲ سبک را انتخاب کنید. ما هر روز بر اساس این سبک‌ها یک لیست پخش ۲۵ قطعه‌ای جدید برای شما می‌سازیم.
                </p>
              </div>

              <div className="px-5 py-4 max-h-[60vh] overflow-y-auto">
                {availableGenres.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-6">هیچ سبکی در دسترس نیست.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {availableGenres.map((g) => {
                      const selected = genrePickerDraft.includes(g.name);
                      return (
                        <button
                          key={g.name}
                          type="button"
                          onClick={() => {
                            setGenrePickerDraft((prev) => {
                              if (prev.includes(g.name)) return prev.filter((x) => x !== g.name);
                              if (prev.length >= 12) return prev;
                              return [...prev, g.name];
                            });
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-sm font-bold transition-all ${
                            selected
                              ? 'bg-teal-400 text-black shadow-lg'
                              : 'bg-white/5 text-gray-200 hover:bg-white/10 border border-white/10'
                          }`}
                        >
                          {selected ? <Check size={14} /> : null}
                          <span>{g.name}</span>
                          <span className={`text-[10px] ${selected ? 'text-black/60' : 'text-gray-500'}`}>{g.count}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="px-5 pb-5 pt-1 flex items-center justify-between gap-2 border-t border-white/5">
                <p className="text-[11px] text-gray-500">
                  {genrePickerDraft.length}/12 selected
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsGenrePickerOpen(false)}
                    className="px-4 py-2 rounded-full text-sm font-bold text-gray-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={genrePickerSaving || genrePickerDraft.length === 0}
                    onClick={async () => {
                      if (genrePickerSaving || genrePickerDraft.length === 0) return;
                      setGenrePickerSaving(true);
                      try {
                        const ok = await saveGenrePreferences([...genrePickerDraft]);
                        if (ok) {
                          setIsGenrePickerOpen(false);
                          toast.success('سبک‌ها ذخیره شدند');
                        } else {
                          toast.error('خطا در ذخیره سبک‌ها. دوباره تلاش کنید.');
                        }
                      } finally {
                        setGenrePickerSaving(false);
                      }
                    }}
                    className="px-5 py-2 rounded-full text-sm font-black bg-teal-400 text-black hover:bg-teal-300 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {genrePickerSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Profile Modal */}
      <AnimatePresence>
        {isProfileModalOpen && user && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-md bg-[#282828] rounded-xl p-8 shadow-2xl relative"
            >
              <button 
                onClick={() => setIsProfileModalOpen(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-white"
              >
                <X size={24} />
              </button>
              <h2 className="text-2xl font-black mb-6">پروفایل</h2>
              <form onSubmit={handleProfileUpdate} className="space-y-6">
                <div className="rounded-xl overflow-hidden bg-[#181818] border border-white/10">
                  {user.bannerUrl ? (
                    <img src={user.bannerUrl} alt="" className="w-full h-28 object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    <div className="w-full h-28 bg-gradient-to-br from-violet-900/40 to-teal-900/30" />
                  )}
                  <label className="block px-3 py-2 text-xs font-black text-teal-300 cursor-pointer hover:text-teal-200">
                    تغییر بنر
                    <input type="file" className="hidden" accept="image/*" onChange={handleUserBannerUpload} />
                  </label>
                </div>
                <div className="flex flex-col items-center gap-4">
                  <div className="w-32 h-32 rounded-full bg-[#181818] overflow-hidden relative group cursor-pointer">
                    <UserAvatar
                      profilePic={user.profilePic}
                      profileColor={user.profileColor}
                      className="w-full h-full"
                      iconClassName="w-[36%] h-[36%]"
                    />
                    <label className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                      <PlusSquare size={24} />
                      <input name="photo" type="file" className="hidden" accept="image/*" />
                    </label>
                  </div>
                  <p className="text-xs text-gray-400">برای تغییر عکس، روی تصویر بزنید</p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1 ml-1">نام نمایشی</label>
                  <input 
                    name="displayName"
                    type="text" 
                    defaultValue={user.displayName}
                    className="w-full bg-[#3e3e3e] border-none rounded-md px-4 py-3 text-sm focus:ring-2 focus:ring-[#14b8a6] transition-all outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1 ml-1">نام کاربری (انگلیسی)</label>
                  <input 
                    name="username"
                    type="text" 
                    dir="ltr"
                    defaultValue={publicSafeUsername(user.username) || ''}
                    placeholder="danial_abbasi"
                    maxLength={32}
                    className="w-full bg-[#3e3e3e] border-none rounded-md px-4 py-3 text-sm font-mono focus:ring-2 focus:ring-[#14b8a6] transition-all outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1 ml-1">بیو</label>
                  <textarea
                    name="bio"
                    defaultValue={user.bio || ''}
                    className="w-full bg-[#3e3e3e] border-none rounded-md px-4 py-3 text-sm focus:ring-2 focus:ring-[#14b8a6] transition-all outline-none min-h-[84px]"
                  />
                </div>
                <div className="flex items-center justify-between bg-black/20 border border-white/10 rounded-xl px-4 py-3" dir="rtl">
                  <div>
                    <p className="text-sm font-black text-white">پروفایل عمومی</p>
                    <p className="text-xs text-slate-400 mt-1">فقط وقتی روشن باشد دیگران می‌توانند پروفایل شما را ببینند.</p>
                  </div>
                  <label className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center">
                    <input
                      type="checkbox"
                      name="publicProfileEnabled"
                      defaultChecked={Boolean((user as any).publicProfileEnabled)}
                      className="peer sr-only"
                    />
                    <span className="absolute inset-0 rounded-full bg-slate-700 peer-checked:bg-teal-500 transition-colors" />
                    <span className="absolute right-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow peer-checked:translate-x-5 transition-transform" />
                  </label>
                </div>
                <button 
                  type="submit"
                  className="w-full bg-white text-black font-bold py-3 rounded-full hover:scale-[1.02] active:scale-[0.98] transition-all"
                >
                  ذخیره
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-white/10">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <p className="text-xs font-bold text-gray-500 uppercase ml-1">سبک‌های مورد علاقه</p>
                    <p className="text-sm text-gray-300 mt-1 ml-1">برای پیشنهادهای روزانه</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsProfileModalOpen(false); setIsGenrePickerOpen(true); }}
                    className="text-xs font-black text-teal-300 hover:text-teal-200"
                  >
                    ویرایش
                  </button>
                </div>
                {preferredGenres.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {preferredGenres.map((g) => (
                      <span key={g} className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-teal-500/15 text-teal-200 border border-teal-400/20">
                        {g}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 mt-2">هنوز سبکی انتخاب نشده است.</p>
                )}
              </div>

              <ProfileFollowingSection
                onOpenArtist={(uname) => {
                  setIsProfileModalOpen(false);
                  openArtistProfile(uname);
                }}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
