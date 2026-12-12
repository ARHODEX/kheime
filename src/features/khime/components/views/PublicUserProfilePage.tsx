import React, { useEffect, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { fetchUserByUsername } from '../../../../lib/namayehApi';
import { UserAvatar } from '../UserAvatar';
import type { Playlist } from '../../types';
import { UserPlaylistsView } from './UserPlaylistsView';
import { publicSafeUsername } from '../../../../lib/publicUser';

type PublicUser = {
  username: string;
  displayName: string;
  profilePic?: string | null;
  profileColor?: string | null;
  bio?: string;
  bannerUrl?: string | null;
};

type Props = {
  username: string;
  initialUser?: PublicUser | null;
  onBack: () => void;
  setCurrentPlaylist: (pl: Playlist) => void;
  setView: (v: string) => void;
};

export function PublicUserProfilePage({
  username,
  initialUser,
  onBack,
  setCurrentPlaylist,
  setView,
}: Props) {
  const [profile, setProfile] = useState<PublicUser | null>(initialUser ?? null);
  const [loading, setLoading] = useState(!initialUser);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    void fetchUserByUsername(username)
      .then((u) => {
        if (cancelled) return;
        setProfile((prev) => ({ ...prev, ...u, username: u.username || username }));
      })
      .catch(() => {
        if (!cancelled) setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [username]);

  if (loading && !profile) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="animate-spin text-teal-400" size={36} />
      </div>
    );
  }

  if (notFound || !profile) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 text-slate-400" dir="rtl">
        <p>پروفایل یافت نشد یا خصوصی است.</p>
        <button type="button" onClick={onBack} className="text-teal-400 font-bold text-sm">
          بازگشت
        </button>
      </div>
    );
  }

  const safeHandle = publicSafeUsername(profile.username);
  const title = profile.displayName || safeHandle || 'کاربر';

  return (
    <div className="w-full pb-32 animate-in fade-in" dir="rtl">
      <div className="relative h-36 sm:h-44 bg-gradient-to-br from-blue-900/40 to-[#081210]/80 overflow-hidden">
        {profile.bannerUrl ? (
          <img src={profile.bannerUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
        ) : null}
        <button
          type="button"
          onClick={onBack}
          className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white z-10"
          aria-label="بازگشت"
        >
          <ArrowRight size={20} />
        </button>
      </div>

      <div className="px-4 sm:px-8 -mt-10 relative z-10 max-w-3xl mx-auto">
        <div className="flex items-end gap-4">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full border-4 border-[#121212] overflow-hidden shrink-0 shadow-xl">
            <UserAvatar
              profilePic={profile.profilePic}
              profileColor={profile.profileColor}
              className="w-full h-full"
              iconClassName="w-[40%] h-[40%]"
            />
          </div>
          <div className="min-w-0 flex-1 pb-1">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1">پروفایل عمومی</p>
            <h1 className="text-2xl sm:text-4xl font-black text-white truncate">{title}</h1>
            {profile.bio ? (
              <p className="text-sm text-slate-300 mt-2 leading-relaxed whitespace-pre-wrap">{profile.bio}</p>
            ) : null}
          </div>
        </div>

        <section className="mt-8">
          <h2 className="text-lg font-black text-white mb-4">لیست‌پخش‌های عمومی</h2>
          <UserPlaylistsView
            username={profile.username}
            setCurrentPlaylist={setCurrentPlaylist}
            setView={setView}
          />
        </section>
      </div>
    </div>
  );
}
