import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'artist_follows';

export type ArtistFollowsDoc = {
  version: 1;
  updatedAt: number;
  /** artistUsername -> follower usernames */
  byArtist: Record<string, string[]>;
};

function now() {
  return Date.now();
}

export async function loadArtistFollows(store: MontiboxDataStore): Promise<ArtistFollowsDoc> {
  const raw = await store.loadAppDocument(DOC_ID);
  if (raw && typeof raw === 'object' && (raw as any).byArtist) {
    return raw as ArtistFollowsDoc;
  }
  return { version: 1, updatedAt: now(), byArtist: {} };
}

export async function saveArtistFollows(store: MontiboxDataStore, doc: ArtistFollowsDoc): Promise<void> {
  doc.updatedAt = now();
  await store.saveAppDocument(DOC_ID, doc);
}

export function followerCountFromDoc(doc: ArtistFollowsDoc, artistUsername: string): number {
  return (doc.byArtist[artistUsername] || []).length;
}

export async function followerCount(store: MontiboxDataStore, artistUsername: string): Promise<number> {
  const doc = await loadArtistFollows(store);
  return followerCountFromDoc(doc, artistUsername);
}

export async function followState(
  store: MontiboxDataStore,
  artistUsername: string,
  viewerUsername: string | null,
): Promise<{ followerCount: number; isFollowing: boolean }> {
  const doc = await loadArtistFollows(store);
  const followers = doc.byArtist[artistUsername] || [];
  const isFollowing = viewerUsername ? followers.includes(viewerUsername) : false;
  return { followerCount: followers.length, isFollowing };
}

export async function followArtist(
  store: MontiboxDataStore,
  artistUsername: string,
  viewerUsername: string,
): Promise<{ followerCount: number; isFollowing: true }> {
  const doc = await loadArtistFollows(store);
  const followers = new Set(doc.byArtist[artistUsername] || []);
  followers.add(viewerUsername);
  doc.byArtist[artistUsername] = [...followers];
  await saveArtistFollows(store, doc);
  return { followerCount: doc.byArtist[artistUsername].length, isFollowing: true };
}

export async function unfollowArtist(
  store: MontiboxDataStore,
  artistUsername: string,
  viewerUsername: string,
): Promise<{ followerCount: number; isFollowing: false }> {
  const doc = await loadArtistFollows(store);
  const followers = (doc.byArtist[artistUsername] || []).filter((u) => u !== viewerUsername);
  doc.byArtist[artistUsername] = followers;
  await saveArtistFollows(store, doc);
  return { followerCount: followers.length, isFollowing: false };
}

/** Artist usernames the viewer follows (sorted). */
export async function listFollowingArtists(
  store: MontiboxDataStore,
  viewerUsername: string,
): Promise<string[]> {
  const doc = await loadArtistFollows(store);
  const viewer = String(viewerUsername || '').trim();
  if (!viewer) return [];
  const out: string[] = [];
  for (const [artistUsername, followers] of Object.entries(doc.byArtist)) {
    if (followers.includes(viewer)) out.push(artistUsername);
  }
  out.sort((a, b) => a.localeCompare(b, 'fa'));
  return out;
}

