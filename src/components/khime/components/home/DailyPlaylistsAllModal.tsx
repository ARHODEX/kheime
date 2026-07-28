import React, { useMemo, useState } from 'react';
import { Play, Search, X } from 'lucide-react';
import { CoverMosaic } from '../../../../features/khime/components/tracks/CoverMosaic';
import {
  formatNoheCount,
  suggestionDisplayDescription,
  suggestionDisplayName,
} from '../../../../lib/suggestionLabels';

export type DailyPlaylistCard = {
  id: string;
  name: string;
  kind?: string;
  description?: string;
  genre?: string;
  trackCount?: number;
  tracks?: unknown[];
  coverPath?: string | null;
  coverMosaic?: string[];
};

type Props = {
  playlists: DailyPlaylistCard[];
  onClose: () => void;
  onOpen: (pl: DailyPlaylistCard) => void;
};

export function DailyPlaylistsAllModal({ playlists, onClose, onOpen }: Props) {
  const [q, setQ] = useState('');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return playlists;
    return playlists.filter((pl) => {
      const name = String(pl.name || '').toLowerCase();
      const desc = String(pl.description || pl.genre || '').toLowerCase();
      return name.includes(needle) || desc.includes(needle);
    });
  }, [playlists, q]);

  return (
    <div
      className="fixed inset-0 z-[180] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-6"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col bg-[#181818] border border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
          <div>
            <h2 className="text-lg font-black text-white">همه پلی‌لیست‌ها</h2>
            <p className="text-[11px] text-gray-400 mt-0.5">
              {filtered.length.toLocaleString('fa-IR')} از {playlists.length.toLocaleString('fa-IR')}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-white/10 text-gray-400" aria-label="بستن">
            <X size={20} />
          </button>
        </div>
        <div className="px-4 py-3 border-b border-white/5">
          <label className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
            <Search size={16} className="text-gray-500 shrink-0" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="جستجوی نام پلی‌لیست…"
              className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
              autoFocus
            />
          </label>
        </div>
        <ul className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-white/5">
          {filtered.length === 0 ? (
            <li className="py-12 text-center text-sm text-gray-500">موردی یافت نشد</li>
          ) : (
            filtered.map((pl) => (
              <li key={pl.id}>
                <button
                  type="button"
                  onClick={() => {
                    onOpen(pl);
                    onClose();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 text-right transition-colors"
                >
                  <div className="w-14 h-14 rounded-lg overflow-hidden shrink-0 bg-gradient-to-br from-teal-500/30 to-cyan-500/20 relative">
                    <CoverMosaic
                      paths={pl.coverMosaic}
                      fallbackCover={pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : null}
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 hover:opacity-100">
                      <Play size={18} className="text-white" fill="white" />
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-white truncate">{suggestionDisplayName(pl.kind, pl.name)}</p>
                    <p className="text-xs text-gray-400 truncate mt-0.5">
                      {suggestionDisplayDescription(pl.kind, pl.description, pl.genre ? [pl.genre] : undefined) ||
                        'گلچین روزانه'}{' '}
                      · {formatNoheCount(pl.trackCount ?? (pl.tracks as unknown[] | undefined)?.length ?? 0)}
                    </p>
                  </div>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
