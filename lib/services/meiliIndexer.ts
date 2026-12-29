import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { meili, LYRICS_INDEX } from './meiliClient';

function meiliDocId(trackPath: string): string {
  return Buffer.from(trackPath).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
}

/**
 * Indexes all tracks (with their lyrics if available) into Meilisearch.
 * Safe to call fire-and-forget on startup; awaitable for admin endpoint.
 */
export async function indexAllLyricsToMeili(
  store: MontiboxDataStore,
  musicIndex: Record<string, unknown>[],
): Promise<{ indexed: number }> {
  const doc = (await store.loadAppDocument('lyrics')) as { entries?: Record<string, { text?: string }> } | null;
  const entries = doc?.entries || {};

  const batch = musicIndex
    .filter((track) => track.path)
    .map((track) => {
      const p = String(track.path || '');
      return {
        id: meiliDocId(p),
        path: p,
        title: String(track.title || track.name || ''),
        artist: String(track.artist || ''),
        lyrics: entries[p]?.text || '',
        coverUrl: String(track.coverUrl || ''),
        createdDate: Number(track.createdDate || track.created_date || 0),
      };
    });

  if (batch.length === 0) return { indexed: 0 };

  // Configure settings first (idempotent): tighten typo tolerance so short Persian words never match random fragments
  await meili.index(LYRICS_INDEX).updateSettings({
    searchableAttributes: ['title', 'artist', 'lyrics'],
    displayedAttributes: ['path', 'title', 'artist', 'lyrics', 'coverUrl', 'createdDate'],
    rankingRules: ['exactness', 'words', 'proximity', 'attribute', 'typo', 'sort'],
    typoTolerance: {
      enabled: true,
      minWordSizeForTypos: {
        oneTypo: 6,
        twoTypos: 10,
      },
    },
  });

  const BATCH_SIZE = 200;
  for (let i = 0; i < batch.length; i += BATCH_SIZE) {
    await meili.index(LYRICS_INDEX).addDocuments(batch.slice(i, i + BATCH_SIZE));
  }

  return { indexed: batch.length };
}
