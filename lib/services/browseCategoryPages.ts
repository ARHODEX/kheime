import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type BrowseCategoryPage = {
  id: string;
  label: string;
};

export type BrowseCategoryPagesDoc = {
  version: 1;
  updatedAt: number;
  pages: BrowseCategoryPage[];
};

const DOC_ID = 'browse_category_pages';

const emptyDoc = (): BrowseCategoryPagesDoc => ({
  version: 1,
  updatedAt: 0,
  pages: [],
});

export async function loadBrowseCategoryPages(store: MontiboxDataStore): Promise<BrowseCategoryPagesDoc> {
  const raw = await store.loadAppDocument<BrowseCategoryPagesDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1 || !Array.isArray(raw.pages)) return emptyDoc();
  return raw;
}

export async function saveBrowseCategoryPages(
  store: MontiboxDataStore,
  doc: BrowseCategoryPagesDoc,
): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export function slugifyCategoryId(label: string): string {
  return String(label || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .slice(0, 64) || `cat-${Date.now().toString(36)}`;
}
