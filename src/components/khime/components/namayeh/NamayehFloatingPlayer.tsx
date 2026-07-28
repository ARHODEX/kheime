import React from 'react';
import { LinkedTrackPreviewBar, type LinkedTrackPreview } from './LinkedTrackPreviewBar';

type Props = {
  track: LinkedTrackPreview;
  discSpinning: boolean;
  loading?: boolean;
  uploaderName?: string;
  onDiscPlay: () => void;
  onOpenContext: () => void;
  /** Tap uploader name → uploader's profile */
  onUploaderClick?: () => void;
  /** Tap music artist name → artist profile page */
  onArtistClick?: () => void;
};

export function NamayehFloatingPlayer({ track, discSpinning, loading, uploaderName, onDiscPlay, onOpenContext, onUploaderClick, onArtistClick }: Props) {
  return (
    <div className="pointer-events-auto">
      <LinkedTrackPreviewBar
        track={track}
        playing={discSpinning}
        loading={loading}
        uploaderName={uploaderName}
        onBarClick={onOpenContext}
        onDiscPlay={onDiscPlay}
        onUploaderClick={onUploaderClick}
        onArtistClick={onArtistClick}
        className="bg-black/60 border-white/20 shadow-2xl backdrop-blur-xl"
      />
    </div>
  );
}
