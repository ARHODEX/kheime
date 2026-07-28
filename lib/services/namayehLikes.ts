import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'namayeh_likes';

export type NamayehLikesDoc = {
  version: 1;
  updatedAt: number;
  /** namayeh id → total likes */
  counts: Record<string, number>;
  /** `${username}:${namayehId}` → 1 */
  userVotes: Record<string, boolean>;
};

function voteKey(username: string, itemId: string): string {
  return `${username}:${itemId}`;
}

export async function loadNamayehLikes(store: MontiboxDataStore): Promise<NamayehLikesDoc> {
  const raw = await store.loadAppDocument<NamayehLikesDoc | null>(DOC_ID);
  if (raw && raw.version === 1 && raw.counts && raw.userVotes) return raw;
  return { version: 1, updatedAt: Date.now(), counts: {}, userVotes: {} };
}

async function saveNamayehLikes(store: MontiboxDataStore, doc: NamayehLikesDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export async function getNamayehLikeCounts(
  store: MontiboxDataStore,
  ids: string[],
): Promise<Record<string, number>> {
  const doc = await loadNamayehLikes(store);
  const out: Record<string, number> = {};
  for (const id of ids) {
    if (!id) continue;
    out[id] = doc.counts[id] ?? 0;
  }
  return out;
}

export async function userLikedNamayehIds(
  store: MontiboxDataStore,
  username: string,
  ids: string[],
): Promise<Record<string, boolean>> {
  const doc = await loadNamayehLikes(store);
  const out: Record<string, boolean> = {};
  for (const id of ids) {
    if (!id) continue;
    out[id] = !!doc.userVotes[voteKey(username, id)];
  }
  return out;
}

export async function toggleNamayehLike(
  store: MontiboxDataStore,
  itemId: string,
  username: string,
): Promise<{ likeCount: number; liked: boolean }> {
  const doc = await loadNamayehLikes(store);
  const key = voteKey(username, itemId);
  const had = !!doc.userVotes[key];
  let count = doc.counts[itemId] ?? 0;

  if (had) {
    delete doc.userVotes[key];
    count = Math.max(0, count - 1);
  } else {
    doc.userVotes[key] = true;
    count += 1;
  }

  doc.counts[itemId] = count;
  await saveNamayehLikes(store, doc);
  return { likeCount: count, liked: !had };
}
