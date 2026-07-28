import React, { useRef, useState } from 'react';
import { ListMusic } from 'lucide-react';

/** Mobile swipe-right to queue; tap only when not scrolling. */
export function SwipeableRow({
  children,
  onSwipeRight,
  onTap,
  className = '',
}: {
  children: React.ReactNode;
  onSwipeRight: () => void;
  /** Fired on intentional tap (not scroll). */
  onTap?: () => void;
  className?: string;
}) {
  const startRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const movedRef = useRef(false);
  const [dx, setDx] = useState(0);
  const [committing, setCommitting] = useState(false);
  const threshold = 90;
  const tapMoveThreshold = 12;
  const tapMaxMs = 450;

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    startRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
    movedRef.current = false;
    setCommitting(false);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!startRef.current) return;
    const t = e.touches[0];
    const deltaX = t.clientX - startRef.current.x;
    const deltaY = t.clientY - startRef.current.y;
    if (Math.abs(deltaX) > tapMoveThreshold || Math.abs(deltaY) > tapMoveThreshold) {
      movedRef.current = true;
    }
    if (Math.abs(deltaY) > Math.abs(deltaX)) {
      setDx(0);
      return;
    }
    if (deltaX < 0) {
      setDx(0);
      return;
    }
    setDx(Math.min(deltaX, 140));
  };

  const onTouchEnd = () => {
    const start = startRef.current;
    const elapsed = start ? Date.now() - start.time : 0;
    if (dx >= threshold) {
      setCommitting(true);
      onSwipeRight();
    } else if (onTap && start && !movedRef.current && dx < tapMoveThreshold && elapsed < tapMaxMs) {
      onTap();
    }
    setDx(0);
    startRef.current = null;
    setTimeout(() => setCommitting(false), 200);
  };

  const onTouchCancel = () => {
    setDx(0);
    startRef.current = null;
    movedRef.current = false;
  };

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <div
        className={`absolute inset-y-0 left-0 flex items-center pl-4 text-teal-300 font-bold text-sm ${dx > 16 ? 'opacity-100' : 'opacity-0'} transition-opacity`}
        style={{ width: Math.max(dx, 0) }}
      >
        <ListMusic size={18} className="mr-1" /> صف
      </div>
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        style={{
          transform: committing ? 'translateX(160px)' : `translateX(${dx}px)`,
          transition: dx === 0 ? 'transform 0.2s ease-out' : 'none',
        }}
        className={dx > 0 ? 'bg-teal-500/[0.06]' : ''}
      >
        {children}
      </div>
    </div>
  );
}
