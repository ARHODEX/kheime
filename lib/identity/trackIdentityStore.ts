import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { TrackIdentityBook } from './trackIdentity.ts';

/** One app document. Links are updated in place; this store never deletes the document. */
export const TRACK_IDENTITY_DOC_ID = 'track_identity_ledger';

export async function loadTrackIdentityBook(
  store: MontiboxDataStore,
): Promise<{ book: TrackIdentityBook; writable: boolean }> {
  try {
    const raw = await store.loadAppDocument(TRACK_IDENTITY_DOC_ID);
    return { book: TrackIdentityBook.fromJSON(raw), writable: true };
  } catch (err) {
    console.error('[TrackIdentity] Ledger read failed; in-memory book will not be written back.', err);
    return { book: TrackIdentityBook.empty(), writable: false };
  }
}

export async function saveTrackIdentityBook(store: MontiboxDataStore, book: TrackIdentityBook): Promise<void> {
  await store.saveAppDocument(TRACK_IDENTITY_DOC_ID, book.toJSON());
}
