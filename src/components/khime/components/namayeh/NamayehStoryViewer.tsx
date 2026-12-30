import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2, X } from 'lucide-react';
import type { NamayehFeedItem } from '../../../../lib/namayehApi';

type Props = {
  items: NamayehFeedItem[];
  startIndex: number;
  open: boolean;
  onClose: () => void;
};

export function NamayehStoryViewer({ items, startIndex, open, onClose }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(startIndex);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(startIndex);
    const t = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      const h = el.clientHeight || 1;
      el.scrollTop = startIndex * h;
    }, 50);
    return () => window.clearTimeout(t);
  }, [open, startIndex]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    const onScroll = () => {
      const h = el.clientHeight || 1;
      setActiveIndex(Math.round(el.scrollTop / h));
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [open]);

  const active = items[activeIndex];

  return (
    <AnimatePresence>
      {open && items.length > 0 ? (
        <motion.div
          key="namayeh-story-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[130] bg-black flex flex-col"
          dir="rtl"
        >
          <header className="shrink-0 flex items-center justify-between px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white"
            >
              <X size={20} />
            </button>
            <p className="text-sm font-bold text-white truncate px-2">{active?.title || 'نمایه'}</p>
            <span className="w-10" />
          </header>
          <div ref={scrollRef} className="flex-1 overflow-y-auto snap-y snap-mandatory namayeh-feed-scroll">
            {items.map((item) => (
              <section
                key={item.id}
                className="h-full min-h-[70dvh] snap-start snap-always flex items-center justify-center bg-black px-2"
              >
                <video
                  src={item.videoUrl}
                  className="max-h-full max-w-full w-full object-contain rounded-lg"
                  controlsList="nodownload noplaybackrate"
                  disablePictureInPicture
                  onContextMenu={(e) => e.preventDefault()}
                  playsInline
                  autoPlay
                  loop
                  muted
                />
              </section>
            ))}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
