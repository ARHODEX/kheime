import React from 'react';
import { Clapperboard } from 'lucide-react';

type Props = {
  onReturn: () => void;
  className?: string;
};

export function ReturnToNamayehBar({ onReturn, className = '' }: Props) {
  return (
    <button
      type="button"
      onClick={onReturn}
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-violet-600/90 hover:bg-violet-500 text-white text-xs font-bold shadow-lg border border-violet-400/30 ${className}`}
    >
      <Clapperboard size={14} />
      بازگشت به نمایه‌ها
    </button>
  );
}
