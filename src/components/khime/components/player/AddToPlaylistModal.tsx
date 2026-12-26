import React from 'react';
import { Check, Heart, ListMusic, Music, Plus, X } from 'lucide-react';
import type { Playlist, Track } from '../../../../features/khime/types';
import { PlaylistCoverThumb } from '../PlaylistCoverThumb';

export interface AddToPlaylistModalProps {
  track: Track | null;
  playlists: Playlist[];
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreatePlaylist: () => void;
}

export const AddToPlaylistModal: React.FC<AddToPlaylistModalProps> = ({
  track,
  playlists,
  isFavorite,
  onClose,
  onToggleFavorite,
  onAddToPlaylist,
  onCreatePlaylist,
}) => {
  if (!track) return null;

  return (
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="افزودن به پلی‌لیست"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#181c1c] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#242929] overflow-hidden shrink-0 relative flex items-center justify-center">
              <Music size={15} className="text-slate-500" />
              <img
                src={`/api/cover?file=${encodeURIComponent(track.path)}`}
                alt=""
                referrerPolicy="no-referrer"
                onError={(e) => (e.currentTarget.style.display = 'none')}
                className="w-full h-full object-cover absolute inset-0"
              />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white truncate">افزودن به پلی‌لیست</h3>
              <p className="text-[11px] text-slate-400 truncate">{track.title || track.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-3 max-h-[60vh] overflow-y-auto space-y-1.5 custom-scrollbar">
          <button
            type="button"
            onClick={() => {
              onCreatePlaylist();
              onClose();
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-dashed border-white/15 text-teal-300 transition cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg bg-teal-500/15 flex items-center justify-center shrink-0">
              <Plus size={18} />
            </span>
            <span className="text-xs font-black">ساخت پلی‌لیست جدید</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleFavorite(track)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-white/[0.06] transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-purple-700 to-blue-500 flex items-center justify-center shrink-0">
                <Heart size={16} fill="white" className="text-white" />
              </span>
              <span className="text-xs font-bold text-white truncate">نواهای پسندیده‌شده</span>
            </span>
            {isFavorite ? (
              <Check size={16} className="text-teal-400 shrink-0" />
            ) : null}
          </button>

          {playlists.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <ListMusic size={20} className="opacity-60" />
              <span>هنوز پلی‌لیستی نساخته‌اید.</span>
            </div>
          ) : (
            playlists.map((pl) => {
              const id = String(pl.id || '');
              if (!id) return null;
              const alreadyIn = Boolean(pl.tracks?.some((t) => t.path === track.path));
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onAddToPlaylist(id, track);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-white/[0.06] transition cursor-pointer text-start"
                >
                  <span className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-lg bg-[#242929] overflow-hidden shrink-0">
                      <PlaylistCoverThumb playlist={pl} className="w-full h-full object-cover" iconSize={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-white truncate">{pl.name}</span>
                      <span className="block text-[10px] text-slate-400 tabular-nums">
                        {(pl.tracks?.length || 0).toLocaleString('fa-IR')} نوا
                      </span>
                    </span>
                  </span>
                  {alreadyIn ? <Check size={16} className="text-teal-400 shrink-0" /> : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
