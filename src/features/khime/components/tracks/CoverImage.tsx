import React from 'react';
import {
  DEFAULT_COVER_FALLBACK_URL,
  applyCoverImageFallback,
  trackCoverSrc,
} from '../../../../lib/coverFallback';

type Props = {
  path?: string | null;
  src?: string | null;
  alt?: string;
  className?: string;
};

/** Square cover with a global fallback image when loading fails. */
export function CoverImage({ path, src, alt = '', className = 'absolute inset-0 w-full h-full object-cover' }: Props) {
  const resolved = src || (path ? trackCoverSrc(path) : DEFAULT_COVER_FALLBACK_URL);
  return (
    <img
      src={resolved}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={applyCoverImageFallback}
    />
  );
}
