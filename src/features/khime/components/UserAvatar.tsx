import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, User } from 'lucide-react';

type UserAvatarProps = {
  profilePic?: string | null;
  profileColor?: string | null;
  className?: string;
  iconClassName?: string;
  roundedClassName?: string;
};

/** Profile circle with loading shimmer, soft fade-in, and teal fallback icon. */
export function UserAvatar({
  profilePic,
  profileColor,
  className = 'w-full h-full',
  iconClassName = 'w-[42%] h-[42%]',
  roundedClassName = 'rounded-full',
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const pic = String(profilePic || '').trim();
  const showPhoto = Boolean(pic) && !imgFailed;

  // When the avatar is opened from somewhere that already cached the image (e.g. the
  // namayeh feed → artist profile), the <img> can finish loading before React attaches the
  // onLoad handler, so onLoad never fires and the spinner sticks until a refresh. Detect an
  // already-complete image and clear the spinner immediately.
  const markIfComplete = useCallback(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) setImgLoaded(true);
  }, []);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
    if (!pic) return;
    // Run after paint in case the (cached) image is already decoded.
    const raf = requestAnimationFrame(markIfComplete);
    // Safety net: if the image neither loads nor errors within a few seconds (a hung
    // request), drop the spinner and show the fallback icon instead of spinning forever.
    const timer = setTimeout(() => {
      setImgLoaded((loaded) => {
        if (!loaded) setImgFailed(true);
        return loaded;
      });
    }, 8000);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [pic, markIfComplete]);

  return (
    <div
      className={`relative overflow-hidden shrink-0 ${roundedClassName} ${className}`}
      style={{ backgroundColor: showPhoto ? '#282828' : profileColor || '#14b8a6' }}
    >
      {!showPhoto ? (
        <div
          className="absolute inset-0 flex items-center justify-center text-white"
          aria-hidden
        >
          <User className={`${iconClassName} opacity-95`} strokeWidth={2.25} />
        </div>
      ) : null}

      {showPhoto && !imgLoaded ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#282828]" aria-hidden>
          <Loader2 className={`${iconClassName} animate-spin text-teal-400/80`} />
        </div>
      ) : null}

      {showPhoto ? (
        <img
          key={pic}
          ref={imgRef}
          src={pic}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          className={`absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-500 ease-out ${
            imgLoaded ? 'opacity-100 scale-100' : 'opacity-0 scale-[1.04]'
          }`}
          onLoad={() => setImgLoaded(true)}
          onError={() => {
            setImgFailed(true);
            setImgLoaded(false);
          }}
        />
      ) : null}
    </div>
  );
}
