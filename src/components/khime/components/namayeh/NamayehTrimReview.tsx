import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, Scissors } from 'lucide-react';
import { formatTime } from '../../../../features/khime/utils/format';

type Props = {
  videoUrl: string;
  maxDurationSec: number;
  onConfirm: (startSec: number, endSec: number) => void;
};

export function NamayehTrimReview({ videoUrl, maxDurationSec, onConfirm }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(0);
  const [playing, setPlaying] = useState(false);

  const clipDuration = Math.max(0, endSec - startSec);
  const overMax = clipDuration > maxDurationSec;

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onMeta = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      setDuration(d);
      setStartSec(0);
      setEndSec(Math.min(d, maxDurationSec));
    };
    v.addEventListener('loadedmetadata', onMeta);
    if (v.readyState >= 1) onMeta();
    return () => v.removeEventListener('loadedmetadata', onMeta);
  }, [videoUrl, maxDurationSec]);

  const seekPreview = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.min(Math.max(0, t), duration || 0);
  }, [duration]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playing) return;
    const onTime = () => {
      if (v.currentTime >= endSec - 0.05) {
        v.pause();
        setPlaying(false);
        v.currentTime = startSec;
      }
    };
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, [playing, startSec, endSec]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) {
      v.pause();
      setPlaying(false);
      return;
    }
    if (v.currentTime < startSec || v.currentTime >= endSec) v.currentTime = startSec;
    void v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  const applyStart = (v: number) => {
    const next = Math.max(0, Math.min(v, duration));
    setStartSec(next);
    if (endSec <= next + 0.5) setEndSec(Math.min(duration, next + 1));
    seekPreview(next);
  };

  const applyEnd = (v: number) => {
    const next = Math.max(startSec + 0.5, Math.min(v, duration));
    setEndSec(next);
    seekPreview(next);
  };

  return (
    <div className="space-y-4">
      <div className="relative w-full max-h-[42vh] aspect-[9/16] mx-auto overflow-hidden rounded-2xl bg-black border border-violet-500/30">
        <video
          ref={videoRef}
          src={videoUrl}
          className="absolute inset-0 w-full h-full object-cover"
          playsInline
          onClick={togglePlay}
        />
        <button
          type="button"
          onClick={togglePlay}
          className="absolute bottom-3 left-3 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center text-white"
          aria-label={playing ? 'توقف' : 'پخش بخش انتخابی'}
        >
          {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
        </button>
      </div>

      <p className="text-xs text-slate-400 text-center">
        بازهٔ انتخابی: <span className="text-white font-bold">{formatTime(clipDuration)}</span>
        {duration > 0 ? (
          <span className="text-slate-600"> / {formatTime(duration)}</span>
        ) : null}
      </p>

      {overMax ? (
        <p className="text-xs text-red-400 text-center font-bold">
          حداکثر {maxDurationSec / 60} دقیقه برای نمایه — بازه را کوتاه‌تر کنید
        </p>
      ) : null}

      <label className="block text-xs text-slate-500">
        شروع ({formatTime(startSec)})
        <input
          type="range"
          min={0}
          max={Math.max(0, duration - 0.5)}
          step={0.1}
          value={startSec}
          disabled={!duration}
          onChange={(e) => applyStart(Number(e.target.value))}
          className="w-full mt-1 accent-violet-500"
        />
      </label>

      <label className="block text-xs text-slate-500">
        پایان ({formatTime(endSec)})
        <input
          type="range"
          min={0.5}
          max={duration || 1}
          step={0.1}
          value={endSec}
          disabled={!duration}
          onChange={(e) => applyEnd(Number(e.target.value))}
          className="w-full mt-1 accent-violet-500"
        />
      </label>

      <button
        type="button"
        disabled={!duration || clipDuration < 1 || overMax}
        onClick={() => onConfirm(startSec, endSec)}
        className="w-full py-3 rounded-2xl bg-violet-600 text-white font-black text-sm disabled:opacity-40 flex items-center justify-center gap-2"
      >
        <Scissors size={18} />
        تأیید برش و ادامه
      </button>
    </div>
  );
}
