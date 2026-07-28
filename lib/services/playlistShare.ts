/** Short codes for sharing playlists (not raw web paths). */

export type PlaylistShareRecord = {
  code: string;
  scope: 'public' | 'album' | 'user';
  name: string;
  path?: string;
  owner?: string;
  playlistId?: string;
  createdAt: number;
  createdBy?: string;
};

export function generatePlaylistShareCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 7; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function formatPlaylistShareMessage(code: string, playlistName: string, origin: string): string {
  const link = `${origin}/montify?pl=${encodeURIComponent(code)}`;
  return `${playlistName} on Khime\nCode: ${code}\n${link}`;
}
