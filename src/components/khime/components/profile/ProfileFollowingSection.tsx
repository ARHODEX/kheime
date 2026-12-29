import React, { useEffect, useState } from 'react';
import { UserAvatar } from '../../../../features/khime/components/UserAvatar';
import { fetchUserFollowing, type FollowingArtistSummary } from '../../../../lib/namayehApi';
import { VerifiedBadge } from '../../../VerifiedBadge';
import { TrackRowSkeleton } from '../../../ui/Skeleton';

type Props = {
  onOpenArtist: (username: string) => void;
  className?: string;
};

export function ProfileFollowingSection({ onOpenArtist, className = '' }: Props) {
  const [artists, setArtists] = useState<FollowingArtistSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchUserFollowing()
      .then((data) => {
        if (!cancelled) setArtists(data.artists || []);
      })
      .catch(() => {
        if (!cancelled) setArtists([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={`mt-6 pt-5 border-t border-white/10 ${className}`} dir="rtl">
      <p className="text-xs font-bold text-gray-500 uppercase">فالویینگ</p>
      <p className="text-sm text-gray-300 mt-1">هنرمندانی که دنبال می‌کنید</p>
      {loading ? (
        <div className="mt-3 space-y-1">
          {Array.from({ length: 3 }).map((_, i) => (
            <TrackRowSkeleton key={i} />
          ))}
        </div>
      ) : artists.length === 0 ? (
        <p className="text-xs text-gray-500 mt-3">هنوز هنرمندی را فالو نکرده‌اید.</p>
      ) : (
        <ul className="mt-3 space-y-2 max-h-48 overflow-y-auto custom-scrollbar">
          {artists.map((a) => (
            <li key={a.username}>
              <button
                type="button"
                onClick={() => onOpenArtist(a.username)}
                className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-white/5 transition text-right"
              >
                <div className="w-10 h-10 rounded-full bg-[#282828] overflow-hidden shrink-0">
                  <UserAvatar profilePic={a.profilePic} className="w-full h-full" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-white truncate flex items-center gap-1">
                    <span className="truncate">{a.stageName || a.displayName}</span>
                    {a.verified ? <VerifiedBadge size={12} className="shrink-0" /> : null}
                  </p>
                  <p className="text-[10px] text-gray-500 truncate">@{a.username}</p>
                </div>
                <span className="text-[10px] font-bold text-teal-400 shrink-0">فالویینگ</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
