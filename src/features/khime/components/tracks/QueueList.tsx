import React, { useRef, useState } from 'react';
import { GripVertical, Music, Trash2, X } from 'lucide-react';
import type { Track } from '../../types';

export function QueueList({
  items,
  currentTrackPath,
  onPlay,
  onRemove,
  onReorder,
  onArtistClick,
}: {
  items: Track[];
  currentTrackPath?: string;
  onPlay: (index: number) => void;
  onRemove: (index: number) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onArtistClick?: (artist: string) => void;
}) {
  const dragSource = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [swipe, setSwipe] = useState<{ index: number; dx: number } | null>(null);
  const touchStart = useRef<{ x: number; y: number; index: number } | null>(null);
  const REMOVE_THRESHOLD = 90;

  const handleTouchStart = (e: React.TouchEvent, index: number) => {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY, index };
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStart.current;
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dy) > Math.abs(dx)) { setSwipe(null); return; }
    if (dx > 0) { setSwipe({ index: start.index, dx: 0 }); return; }
    setSwipe({ index: start.index, dx: Math.max(dx, -140) });
  };
  const handleTouchEnd = () => {
    const cur = swipe;
    if (cur && Math.abs(cur.dx) >= REMOVE_THRESHOLD) {
      onRemove(cur.index);
    }
    setSwipe(null);
    touchStart.current = null;
  };

  return (
    <ul className="space-y-1.5">
      {items.map((track, i) => {
        const isCurrent = currentTrackPath === track.path;
        const isThisSwiping = swipe?.index === i;
        const dx = isThisSwiping ? swipe!.dx : 0;
        const isDragTarget = dragOverIdx === i;
        return (
          <li
            key={`${track.path}-${i}`}
            className={`relative ${isDragTarget ? 'ring-2 ring-teal-400/60 rounded-xl' : ''}`}
            draggable
            onDragStart={(e) => {
              dragSource.current = i;
              try { e.dataTransfer.effectAllowed = 'move'; } catch {}
            }}
            onDragOver={(e) => { e.preventDefault(); setDragOverIdx(i); }}
            onDragLeave={() => setDragOverIdx((cur) => (cur === i ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              const from = dragSource.current;
              setDragOverIdx(null);
              dragSource.current = null;
              if (from == null || from === i) return;
              onReorder(from, i);
            }}
            onDragEnd={() => { dragSource.current = null; setDragOverIdx(null); }}
          >
            {isThisSwiping && dx < 0 ? (
              <div className="absolute inset-y-0 right-0 flex items-center pr-4 text-red-300 font-bold text-sm">
                <Trash2 size={16} className="mr-1" /> Remove
              </div>
            ) : null}
            <div
              onTouchStart={(e) => handleTouchStart(e, i)}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onClick={() => onPlay(i)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') onPlay(i); }}
              className={`flex items-center gap-3 p-2 pr-2.5 rounded-xl border cursor-pointer transition-colors ${isCurrent ? 'bg-teal-500/10 border-teal-500/30' : 'bg-white/[0.02] border-white/[0.06] hover:bg-white/5'} ${dx < 0 ? 'bg-red-500/[0.06]' : ''}`}
              style={{
                transform: `translateX(${dx}px)`,
                transition: dx === 0 ? 'transform 0.2s ease-out' : 'none',
              }}
            >
              <span className="hidden md:flex shrink-0 text-gray-500 cursor-grab active:cursor-grabbing" title="Drag to reorder">
                <GripVertical size={14} />
              </span>
              <div className="w-10 h-10 bg-[#282828] rounded-md flex items-center justify-center overflow-hidden shrink-0 relative">
                <Music size={16} className="text-gray-500 absolute z-0" />
                <img
                  src={`/api/cover?file=${encodeURIComponent(track.path)}`}
                  alt=""
                  className="w-full h-full object-cover absolute inset-0 z-10"
                  referrerPolicy="no-referrer"
                  onError={(e) => (e.currentTarget.style.display = 'none')}
                />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-black truncate leading-tight">{track.title || track.name}</p>
                <p className="text-[11px] text-gray-400 truncate mt-0.5">
                  {onArtistClick ? (
                    <>
                      <span className="hidden md:inline text-left truncate max-w-full min-w-0">
                        {(Array.isArray(track.artists) && track.artists.length
                          ? track.artists
                          : String(track.artist || '')
                              .split(/[,&،]+/)
                              .map((s) => s.trim())
                              .filter(Boolean)
                        ).slice(0, 4).map((a, idx) => (
                          <React.Fragment key={`${a}-${idx}`}>
                            <button
                              type="button"
                              className="hover:text-white hover:underline text-left"
                              onClick={(e) => {
                                e.stopPropagation();
                                onArtistClick(a);
                              }}
                            >
                              {a}
                            </button>
                            {idx < 3 ? <span className="text-gray-600 mx-1">·</span> : null}
                          </React.Fragment>
                        ))}
                      </span>
                      <span className="md:hidden truncate max-w-full">
                        {(Array.isArray(track.artists) && track.artists.length
                          ? track.artists
                          : String(track.artist || '')
                              .split(/[,&،]+/)
                              .map((s) => s.trim())
                              .filter(Boolean)
                        ).join(' · ') || 'Unknown Artist'}
                      </span>
                    </>
                  ) : (
                    <span>{track.artist || 'Unknown Artist'}</span>
                  )}
                  {track.addedByDisplayName ? (
                    <span className="ml-1.5 text-teal-300/80">• by {track.addedByDisplayName}</span>
                  ) : null}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRemove(i); }}
                className="shrink-0 p-1.5 rounded-full text-gray-400 hover:text-red-300 hover:bg-white/10"
                aria-label="حذف از صف"
              >
                <X size={14} />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
