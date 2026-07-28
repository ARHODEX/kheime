import React from 'react';
import { NamayehFeed } from '../../../../components/khime/components/namayeh/NamayehFeed';
import type { Track } from '../../types';

type ReelsViewProps = {
  setView: (v: any) => void;
  navigate: (path: string) => void;
  openNamayehLinkedContext: (ctx: { itemId: string; scrollIndex: number; track: Track }) => void;
  goToArtistIfKnown: (artist: string | null, username?: string) => void;
  canUseArtistStudio: boolean;
  viewerUsername?: string;
  setIsNamayehUploadOpen: (open: boolean) => void;
};

export default function ReelsView({
  setView,
  navigate,
  openNamayehLinkedContext,
  goToArtistIfKnown,
  canUseArtistStudio,
  viewerUsername,
  setIsNamayehUploadOpen,
}: ReelsViewProps) {
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-0 md:px-4 py-0 md:py-4 -mx-3 sm:-mx-4 md:mx-0 -mb-[calc(9rem+env(safe-area-inset-bottom,0px))] md:mb-0 overflow-hidden bg-[#0a0a0a]">
      <NamayehFeed
        className="flex-1 min-h-0 w-full max-w-[430px]"
        onBack={() => {
          setView('home');
          navigate('/');
        }}
        onStartLinkedTrack={(t, ctx) => {
          openNamayehLinkedContext({ itemId: ctx.itemId, scrollIndex: ctx.scrollIndex, track: t as Track });
        }}
        onOpenLinkedContext={(ctx) => openNamayehLinkedContext(ctx as any)}
        onOpenArtist={(u) => goToArtistIfKnown(null, u)}
        canUpload={canUseArtistStudio}
        viewerUsername={viewerUsername}
        onUpload={() => setIsNamayehUploadOpen(true)}
      />
    </div>
  );
}
