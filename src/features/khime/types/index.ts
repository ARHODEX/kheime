/** Domain types for the Khime music app feature. */

export type Track = {
  name: string;
  path: string;
  trackId?: string;
  mediaAssetId?: string;
  slug?: string;
  coverBust?: number;
  size: number;
  modified: number;
  artist?: string;
  artists?: string[];
  album?: string;
  albumEn?: string;
  title?: string;
  titleEn?: string;
  duration?: number;
  hasCover?: boolean;
  hasLyrics?: boolean;
  lyricsKind?: 'synced' | 'plain' | null;
  genres?: string[];
  addedByUsername?: string;
  addedByDisplayName?: string;
  addedAt?: number;
  uploadedBy?: string;
};

export type Playlist = {
  id?: string;
  name: string;
  path?: string;
  cover?: string | null;
  coverMosaic?: string[] | null;
  tracks?: Track[];
  owner?: string;
  catalogRef?: string;
  curatorId?: string;
  source?: string;
  kind?: string;
  showOnHome?: boolean;
  isPublic?: boolean;
};

export type KhimeUser = {
  id?: string;
  username: string;
  displayName: string;
  profilePic: string | null;
  profilePhotoUrl?: string | null;
  bannerUrl?: string | null;
  profileColor?: string;
  role?: 'user' | 'artist' | string;
  isArtist?: boolean;
  bio?: string;
  isAdmin?: boolean;
  canUseArtistStudio?: boolean;
};

export type JamMember = {
  socketId: string;
  username: string;
  displayName: string;
  profilePic?: string | null;
  joinedAt?: number;
};

export type JamPlaybackState = {
  track: Track | null;
  progress: number;
  isPlaying: boolean;
  updatedAt?: number;
  updatedBy?: string;
};

export type JamSession = {
  id: string;
  hostId: string;
  hostUsername: string;
  hostName: string;
  members: JamMember[];
  playbackState: JamPlaybackState;
  queue: Track[];
  history?: Track[];
  isPublic: boolean;
  controlPolicy?: 'everyone' | 'host' | 'invited';
  controllerUsernames?: string[];
};

export type JamChatMessage = {
  id: string;
  jamId: string;
  authorUsername: string;
  authorDisplayName: string;
  body: string;
  createdAt: number;
  kind?: 'user' | 'system';
  clientMessageId?: string;
  actorUsername?: string;
  replyTo?: {
    id: string;
    body: string;
    authorDisplayName: string;
  };
};

export type KhimeView =
  | 'home'
  | 'playlist'
  | 'user'
  | 'favorites'
  | 'admin'
  | 'search'
  | 'stats'
  | 'genre'
  | 'artist'
  | 'category'
  | 'genres_list'
  | 'jam'
  | 'public_library'
  | 'trust'
  | 'namayeh'
  | 'artist_profile';

export type DailyPlaylist = {
  id: string;
  kind: 'daily' | 'taste' | 'preferences';
  curatorId?: string;
  name: string;
  description?: string;
  genre?: string;
  coverPath?: string | null;
  coverMosaic?: string[] | null;
  trackCount: number;
  tracks: Track[];
};

export type ForYouResponse = {
  date: string;
  tracks: Track[];
  coverMosaic?: string[] | null;
  onboarding?: boolean;
};

export type PublicTrustDoc = {
  version?: number;
  title?: string;
  updatedAt?: number;
  sections?: { title: string; body: string }[];
};
