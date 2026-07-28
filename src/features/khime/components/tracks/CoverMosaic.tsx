import React from 'react';
import {
  DEFAULT_COVER_FALLBACK_URL,
  applyCoverImageFallback,
  trackCoverSrc,
} from '../../../../lib/coverFallback';

function coverSrc(path: string): string {
  if (path.startsWith('http') || path.startsWith('/')) return path;
  return trackCoverSrc(path);
}

function MosaicImg({ src }: { src: string }) {
  return (
    <img
      src={src}
      alt=""
      className="absolute inset-0 w-full h-full object-cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={applyCoverImageFallback}
    />
  );
}

/** 2×2 cover mosaic from up to four track paths; falls back to single cover or default art. */
export function CoverMosaic({ paths, fallbackCover }: { paths?: string[] | null; fallbackCover?: string | null }) {
  const shellClass = 'relative block w-full h-full min-h-0 overflow-hidden';

  if (fallbackCover) {
    return (
      <div className={shellClass}>
        <MosaicImg src={fallbackCover} />
      </div>
    );
  }

  const valid = (paths || []).filter(Boolean).slice(0, 4);
  if (valid.length === 0) {
    return (
      <div className={shellClass}>
        <MosaicImg src={DEFAULT_COVER_FALLBACK_URL} />
      </div>
    );
  }

  if (valid.length === 1) {
    return (
      <div className={shellClass}>
        <MosaicImg src={coverSrc(valid[0])} />
      </div>
    );
  }

  return (
    <div className={`${shellClass} grid grid-cols-2 grid-rows-2 gap-[1px] bg-black/30`}>
      {Array.from({ length: 4 }).map((_, i) => {
        const p = valid[i] || valid[i % valid.length];
        return (
          <div key={i} className="relative min-h-0 overflow-hidden">
            <MosaicImg src={coverSrc(p)} />
          </div>
        );
      })}
    </div>
  );
}
