import React from 'react';

export type PlaylistTrackListSkeletonProps = {
  /** Number of ghost rows */
  rows?: number;
  kind?: 'playlist' | 'album';
};

/**
 * LinkedIn-style skeleton placeholders for playlist / album track lists
 * while the shell is fetching tracks from the API.
 */
export function PlaylistTrackListSkeleton({ rows = 10, kind = 'playlist' }: PlaylistTrackListSkeletonProps) {
  const keys = Array.from({ length: rows }, (_, i) => i);
  const label = kind === 'album' ? 'Loading album tracks' : 'Loading playlist tracks';
  return (
    <div className="relative" aria-busy="true" aria-live="polite" aria-label={label}>
      <p className="sr-only">{label}</p>
      <ul className="md:hidden divide-y divide-white/5">
        {keys.map((i) => (
          <li key={i} className="flex items-center gap-3 px-1 py-2.5">
            <span className="w-6 h-4 rounded bg-white/[0.08] animate-pulse shrink-0" />
            <div className="w-11 h-11 rounded-md bg-white/[0.08] animate-pulse shrink-0" />
            <div className="flex-1 min-w-0 space-y-2 py-0.5">
              <span className="block h-4 rounded-md bg-white/[0.1] animate-pulse w-[min(78%,15rem)]" />
              <span className="block h-3 rounded-md bg-white/[0.07] animate-pulse w-[min(52%,11rem)]" />
            </div>
            <span className="w-7 h-7 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
            <span className="w-7 h-7 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
            <span className="w-7 h-7 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
          </li>
        ))}
      </ul>
      <table className="hidden md:table w-full text-left border-collapse">
        <thead>
          <tr className="text-gray-500 text-xs uppercase tracking-widest border-b border-white/10">
            <th className="py-3 px-4 w-12">#</th>
            <th className="py-3 px-4">Title</th>
            <th className="py-3 px-4 hidden md:table-cell">Album</th>
            <th className="py-3 px-4 text-right">Time</th>
            <th className="py-3 px-4 w-12" />
          </tr>
        </thead>
        <tbody>
          {keys.map((i) => (
            <tr key={i} className="border-b border-white/[0.04]">
              <td className="py-3 px-4">
                <span className="inline-block w-4 h-4 rounded bg-white/[0.08] animate-pulse" />
              </td>
              <td className="py-3 px-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded bg-white/[0.08] animate-pulse shrink-0" />
                  <div className="flex-1 min-w-0 space-y-2">
                    <span className="block h-4 rounded-md bg-white/[0.1] animate-pulse w-[min(88%,24rem)]" />
                    <span className="block h-3 rounded-md bg-white/[0.07] animate-pulse w-[min(55%,14rem)]" />
                  </div>
                </div>
              </td>
              <td className="py-3 px-4 hidden md:table-cell">
                <span className="inline-block h-3 w-28 rounded-md bg-white/[0.07] animate-pulse" />
              </td>
              <td className="py-3 px-4 text-right">
                <span className="inline-block h-3 w-10 rounded-md bg-white/[0.07] animate-pulse ml-auto" />
              </td>
              <td className="py-3 px-4" />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
