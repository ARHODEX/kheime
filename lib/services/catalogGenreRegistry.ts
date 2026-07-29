import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'catalog_genre_registry';

export async function loadCatalogGenreRegistry(store: MontiboxDataStore): Promise<string[]> {
  const raw = await store.loadAppDocument<{ version?: number; names?: string[] } | null>(DOC_ID);
  if (!raw || !Array.isArray(raw.names)) return [];
  return raw.names.map((n) => String(n).trim()).filter(Boolean);
}

export async function saveCatalogGenreRegistry(store: MontiboxDataStore, names: string[]): Promise<string[]> {
  const unique = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
  await store.saveAppDocument(DOC_ID, { version: 1, names: unique });
  return unique;
}

export function buildGenreRowsFromRegistry(
  registry: string[],
  counts: Record<string, number>,
): { name: string; count: number }[] {
  const merged = { ...counts };
  for (const name of registry) {
    if (!(name in merged)) merged[name] = 0;
  }
  return Object.entries(merged)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fa'));
}

/** Attach up to 4 cover track paths per genre for client collage tiles. */
export function enrichGenreRowsWithCoverMosaic<T extends { name: string; count: number }>(
  rows: T[],
  musicIndex: any[],
  pickMosaic: (tracks: any[], count?: number) => string[],
): Array<T & { coverMosaic: string[] }> {
  const byGenre = new Map<string, any[]>();
  for (const track of musicIndex) {
    if (!Array.isArray(track?.genres)) continue;
    for (const g of track.genres) {
      if (!g) continue;
      const list = byGenre.get(g);
      if (list) list.push(track);
      else byGenre.set(g, [track]);
    }
  }

  return rows.map((row) => {
    const matches = (byGenre.get(row.name) || []).slice();
    matches.sort(
      (a, b) =>
        (Number(b?.modified) || Number(b?.createdDate) || 0) -
        (Number(a?.modified) || Number(a?.createdDate) || 0),
    );
    return {
      ...row,
      coverMosaic: pickMosaic(matches, 4),
    };
  });
}
