import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play } from 'lucide-react';
import type { Playlist } from '../../types';
import { PlaylistCoverThumb } from '../../../../components/khime/components/PlaylistCoverThumb';

export function UserPlaylistsView({
  username,
  setCurrentPlaylist,
  setView,
}: {
  username: string;
  setCurrentPlaylist: (p: Playlist) => void;
  setView: (v: string) => void;
}) {
  const navigate = useNavigate();
  const [userPlaylists, setUserPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadPlaylistsList = async () => {
      try {
        const res = await fetch(`/api/users/${username}/playlists`);
        const data = await res.json();
        setUserPlaylists(data.playlists || []);
      } catch (err) {
        console.error('Failed to load user playlists:', err);
      } finally {
        setLoading(false);
      }
    };
    loadPlaylistsList();
  }, [username]);

  if (loading) return <div className="text-gray-500 italic">Loading playlists...</div>;
  if (userPlaylists.length === 0) return <div className="text-gray-500 italic">بدون لیست پخش عمومی.</div>;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
      {userPlaylists.map((playlist) => (
        <div
          key={playlist.id}
          onClick={() => {
            setCurrentPlaylist(playlist);
            setView('playlist');
            navigate(`/playlist/${username}/${playlist.id}`);
          }}
          className="bg-[#181818] p-4 rounded-lg hover:bg-[#282828] transition-all cursor-pointer group shadow-lg"
        >
          <div className="aspect-square bg-[#282828] rounded-md mb-4 shadow-xl overflow-hidden relative">
            <PlaylistCoverThumb playlist={{ ...playlist, owner: playlist.owner || username }} className="w-full h-full object-cover" />
            <button className="absolute bottom-2 right-2 w-12 h-12 bg-[#14b8a6] rounded-full flex items-center justify-center text-black opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all shadow-xl">
              <Play fill="black" size={24} className="ml-1" />
            </button>
          </div>
          <h3 className="font-bold truncate mb-1">{playlist.name}</h3>
          <p className="text-xs text-gray-400 line-clamp-2">Playlist • {username}</p>
        </div>
      ))}
    </div>
  );
}
