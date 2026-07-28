import React, { useRef, useState } from 'react';

/** Pull-down-to-dismiss for full-screen mobile views (disabled on md+). */
export function PullToDismiss({
  children,
  onDismiss,
}: {
  children: React.ReactNode;
  onDismiss: () => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const startScroll = useRef<number>(0);
  const [dy, setDy] = useState(0);
  const THRESHOLD = 110;

  const findScrollableAncestor = (node: HTMLElement | null): HTMLElement | null => {
    let cur = node;
    while (cur && cur !== document.body) {
      const ov = window.getComputedStyle(cur).overflowY;
      if ((ov === 'auto' || ov === 'scroll') && cur.scrollHeight > cur.clientHeight) return cur;
      cur = cur.parentElement;
    }
    return null;
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (window.matchMedia('(min-width: 768px)').matches) return;
    const sa = findScrollableAncestor(wrapperRef.current);
    startScroll.current = sa ? sa.scrollTop : 0;
    startY.current = e.touches[0].clientY;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (startY.current == null) return;
    if (startScroll.current > 0) { startY.current = null; setDy(0); return; }
    const delta = e.touches[0].clientY - startY.current;
    if (delta <= 0) { setDy(0); return; }
    setDy(Math.min(delta, 240));
  };
  const onTouchEnd = () => {
    if (dy >= THRESHOLD) onDismiss();
    setDy(0);
    startY.current = null;
  };

  return (
    <div
      ref={wrapperRef}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      style={{
        transform: dy > 0 ? `translateY(${dy}px)` : undefined,
        transition: dy === 0 ? 'transform 0.22s ease-out' : 'none',
      }}
    >
      {dy > 6 ? (
        <div className="md:hidden flex justify-center pointer-events-none -mt-2 mb-1">
          <span
            className={`block rounded-full transition-colors ${dy >= THRESHOLD ? 'bg-teal-400' : 'bg-white/30'}`}
            style={{ width: 40, height: 4 }}
          />
        </div>
      ) : null}
      {children}
    </div>
  );
}
