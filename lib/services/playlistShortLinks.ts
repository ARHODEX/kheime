import { createHash } from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

/**
 * Privacy-safe short links for playlists. Maps an opaque `pl-xxxx` code to the
 * canonical { owner, id } pair so a shared URL never exposes the owner's username
 * (which is often a phone number). The mapping lives in a single app document.
 */

export type ShortLinkTarget = { owner: string; id: string; ts: number };

type ShortLinkDoc = {
  version: 1;
  // shortId -> target
  links: Record<string, ShortLinkTarget>;
  // sha1(owner|id) -> shortId (reverse index for dedupe)
  index: Record<string, string>;
};

const DOC_ID = 'playlist_short_links';

const emptyDoc = (): ShortLinkDoc => ({ version: 1, links: {}, index: {} });

// ASCII control chars (incl. null byte U+0000 and DEL U+007F). Built from escape sequences
// so the source stays pure ASCII. MongoDB rejects document keys/values with null bytes,
// which was breaking short-link saving.
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f]', 'g');

function sanitize(s: unknown): string {
  return String(s || '').replace(CONTROL_CHARS, '').trim();
}

// Reverse-index key is HASHED: owner/id are arbitrary strings (Persian names, dots, colons),
// and MongoDB forbids document keys containing '.', '$' or null bytes. A hex digest is
// always a safe BSON key.
function keyOf(owner: string, id: string): string {
  return createHash('sha1').update(`${owner}|${id}`).digest('hex');
}

async function loadDoc(store: MontiboxDataStore): Promise<ShortLinkDoc> {
  const raw = await store.loadAppDocument<ShortLinkDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.links !== 'object') return emptyDoc();
  return { version: 1, links: raw.links || {}, index: raw.index || {} };
}

function randomCode(): string {
  // pl- + 9 base36 chars, e.g. pl-mq41crjm
  let s = '';
  for (let i = 0; i < 9; i++) s += Math.floor(Math.random() * 36).toString(36);
  return `pl-${s}`;
}

/** Returns an existing short id for (owner,id) or creates and persists a new one. */
export async function getOrCreatePlaylistShortLink(
  store: MontiboxDataStore,
  owner: string,
  id: string,
): Promise<string> {
  const cleanOwner = sanitize(owner);
  const cleanId = sanitize(id);
  if (!cleanOwner || !cleanId) throw new Error('owner_and_id_required');

  const doc = await loadDoc(store);
  const k = keyOf(cleanOwner, cleanId);
  const existing = doc.index[k];
  if (existing && doc.links[existing]) return existing;

  let code = randomCode();
  let guard = 0;
  while (doc.links[code] && guard < 10) {
    code = randomCode();
    guard += 1;
  }
  doc.links[code] = { owner: cleanOwner, id: cleanId, ts: Date.now() };
  doc.index[k] = code;
  await store.saveAppDocument(DOC_ID, doc);
  return code;
}

/** Resolves a `pl-xxxx` code to its canonical target, or null if unknown. */
export async function resolvePlaylistShortLink(
  store: MontiboxDataStore,
  shortId: string,
): Promise<ShortLinkTarget | null> {
  const code = sanitize(shortId);
  if (!code) return null;
  const doc = await loadDoc(store);
  return doc.links[code] || null;
}

/** Updates playlist short-link owners when a user's username changes. */
export async function migratePlaylistShortLinkOwner(
  store: MontiboxDataStore,
  oldOwner: string,
  newOwner: string,
): Promise<number> {
  const cleanOld = sanitize(oldOwner);
  const cleanNew = sanitize(newOwner);
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return 0;
  const doc = await loadDoc(store);
  let changed = 0;
  for (const [code, target] of Object.entries(doc.links)) {
    if (target.owner === cleanOld) {
      const oldKey = keyOf(cleanOld, target.id);
      const newKey = keyOf(cleanNew, target.id);
      target.owner = cleanNew;
      if (doc.index[oldKey]) delete doc.index[oldKey];
      doc.index[newKey] = code;
      changed++;
    }
  }
  if (changed > 0) await store.saveAppDocument(DOC_ID, doc);
  return changed;
}
