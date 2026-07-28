import React from 'react';
import type { NamayehFeedItem } from '../../../../lib/namayehApi';

type Props = {
  items: NamayehFeedItem[];
  artistLabel: string;
  onOpen: (index: number) => void;
};

export function NamayehStoryRow({ items, artistLabel, onOpen }: Props) {
  if (items.length === 0) return null;

  return (
    <div className="flex gap-3 overflow-x-auto pb-2 namayeh-feed-scroll -mx-1 px-1">
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onOpen(index)}
          className="shrink-0 flex flex-col items-center gap-1.5 w-[4.5rem]"
        >
          <span className="p-[2.5px] rounded-full bg-gradient-to-tr from-teal-500 via-teal-400 to-cyan-300">
            <span className="block w-[4rem] h-[4rem] rounded-full overflow-hidden bg-[#282828] border-2 border-[#121212]">
              <video
                src={item.videoUrl}
                className="w-full h-full object-cover pointer-events-none"
                muted
                playsInline
                preload="metadata"
              />
            </span>
          </span>
          <span className="text-[10px] font-bold text-slate-400 truncate w-full text-center">
            {index === 0 ? artistLabel : item.title}
          </span>
        </button>
      ))}
    </div>
  );
}
