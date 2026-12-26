import React, { useMemo, useState } from 'react';

const AVATAR_PALETTE = [
  '#0d9488',
  '#0284c7',
  '#059669',
  '#4f46e5',
  '#d97706',
  '#e11d48',
  '#7c3aed',
  '#0f766e',
];

function deterministicColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 33 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
}

export interface UserInitialAvatarProps {
  profilePic?: string | null;
  profileColor?: string | null;
  displayName?: string | null;
  username?: string | null;
  sizeClass?: string;
  className?: string;
}

/**
 * Circular avatar that displays profilePic if available,
 * or renders a deterministic colored circle containing the user's initial/name template.
 */
export const UserInitialAvatar: React.FC<UserInitialAvatarProps> = ({
  profilePic,
  profileColor,
  displayName,
  username,
  sizeClass = 'w-9 h-9',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const label = String(displayName || username || 'ک').trim();
  const initial = Array.from(label)[0] || 'ک';
  const bg = useMemo(
    () => profileColor || deterministicColor(username || label),
    [profileColor, username, label],
  );

  const hasPhoto = Boolean(profilePic && String(profilePic).trim()) && !failed;

  return (
    <span
      className={`relative inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 select-none border border-white/15 shadow-sm ${sizeClass} ${className}`}
      style={{ backgroundColor: hasPhoto ? '#1c2222' : bg }}
      title={label}
    >
      {hasPhoto ? (
        <img
          src={String(profilePic)}
          alt={label}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="text-xs sm:text-sm font-black text-white leading-none">
          {initial}
        </span>
      )}
    </span>
  );
};
