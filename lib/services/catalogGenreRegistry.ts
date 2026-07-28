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
