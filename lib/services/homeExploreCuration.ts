import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type FeaturedArtistRef =
  | { kind: 'username'; username: string }
  | { kind: 'catalog'; name: string };

export type NewReleaseRef =
  | { kind: 'catalog-playlist'; path: string; title?: string }
  | { kind: 'album'; path: string; title?: string }
  | { kind: 'curated-daily'; path: string; title?: string };

export type HomeSectionKind =
  | 'promo_slides'
  | 'genres'
  | 'top_tracks'
  | 'top_artists'
  | 'new_releases'
  | 'top_collections'
  | 'artist_albums'
  | 'my_playlists'
  | 'custom_genre'
  | 'custom_artist';

export type HomeSectionConfig = {
  id: string;
  kind: HomeSectionKind;
  title: string;
  visible: boolean;
  customValue?: string;
};

export type NavVisibilityConfig = {
  home: boolean;
  search: boolean;
  stats: boolean;
  explore: boolean;
  namayeh: boolean;
  mahfel: boolean;
};

export type HomeExploreCurationDoc = {
  version: 1;
  updatedAt: number;
  featuredArtists: FeaturedArtistRef[];
  newReleases: NewReleaseRef[];
  /** Display-name overrides for catalog-only artist strings (normalized key → label). */
  catalogArtistAliases: Record<string, string>;
  homeSections: HomeSectionConfig[];
  navVisibility: NavVisibilityConfig;
};

const DOC_ID = 'home_explore_curation';

export const DEFAULT_HOME_SECTIONS = (): HomeSectionConfig[] => [
  { id: 'promo_slides', kind: 'promo_slides', title: 'اسلایدر پیشنهاد ویژه', visible: true },
  { id: 'genres', kind: 'genres', title: 'سبک‌ها', visible: true },
  { id: 'top_tracks', kind: 'top_tracks', title: 'برترین نواها', visible: true },
  { id: 'top_artists', kind: 'top_artists', title: 'برترین هنرمندان', visible: true },
  { id: 'new_releases', kind: 'new_releases', title: 'انتشارات جدید', visible: true },
  { id: 'top_collections', kind: 'top_collections', title: 'برترین گلچین‌ها', visible: true },
  { id: 'artist_albums', kind: 'artist_albums', title: 'آلبوم‌های مداحان', visible: true },
  { id: 'my_playlists', kind: 'my_playlists', title: 'پلی‌لیست‌های من', visible: true },
];

export const DEFAULT_NAV_VISIBILITY = (): NavVisibilityConfig => ({
  home: true,
  search: true,
  stats: true,
  explore: true,
  namayeh: false, // Hidden by default per product request; re-enableable from Admin Panel
  mahfel: true,
});

const VALID_SECTION_KINDS = new Set<HomeSectionKind>([
  'promo_slides',
  'genres',
  'top_tracks',
  'top_artists',
  'new_releases',
  'top_collections',
  'artist_albums',
  'my_playlists',
  'custom_genre',
  'custom_artist',
]);

export function normalizeHomeSections(raw: unknown): HomeSectionConfig[] {
  const defaults = DEFAULT_HOME_SECTIONS();
  if (!Array.isArray(raw) || raw.length === 0) return defaults;

  const seenIds = new Set<string>();
  const out: HomeSectionConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<HomeSectionConfig>;
    const kindRaw = String(rec.kind || '') as HomeSectionKind;
    if (!VALID_SECTION_KINDS.has(kindRaw)) continue;
    const id = String(rec.id || kindRaw).trim().slice(0, 64);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const defMatch = defaults.find((d) => d.kind === kindRaw);
    out.push({
      id,
      kind: kindRaw,
      title: String(rec.title || defMatch?.title || id).trim().slice(0, 80),
      visible: rec.visible !== false,
      ...(rec.customValue ? { customValue: String(rec.customValue).trim().slice(0, 120) } : {}),
    });
  }

  // Ensure all built-in sections exist even when loading older docs
  for (const def of defaults) {
    if (!out.some((x) => x.kind === def.kind)) {
      out.push({ ...def });
    }
  }
  return out;
}

export function normalizeNavVisibility(raw: unknown): NavVisibilityConfig {
  const def = DEFAULT_NAV_VISIBILITY();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<Record<keyof NavVisibilityConfig, unknown>>;
  return {
    home: r.home !== false,
    search: r.search !== false,
    stats: r.stats !== false,
    explore: r.explore !== false,
    namayeh: r.namayeh === true, // strictly false unless explicitly enabled
    mahfel: r.mahfel !== false,
  };
}

export const emptyHomeExploreCuration = (): HomeExploreCurationDoc => ({
  version: 1,
  updatedAt: 0,
  featuredArtists: [],
  newReleases: [],
  catalogArtistAliases: {},
  homeSections: DEFAULT_HOME_SECTIONS(),
  navVisibility: DEFAULT_NAV_VISIBILITY(),
});

export async function loadHomeExploreCuration(store: MontiboxDataStore): Promise<HomeExploreCurationDoc> {
  const raw = await store.loadAppDocument<Partial<HomeExploreCurationDoc> | null>(DOC_ID);
  if (!raw || raw.version !== 1) return emptyHomeExploreCuration();
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt) || 0,
    featuredArtists: Array.isArray(raw.featuredArtists) ? raw.featuredArtists : [],
    newReleases: Array.isArray(raw.newReleases) ? raw.newReleases : [],
    catalogArtistAliases:
      raw.catalogArtistAliases && typeof raw.catalogArtistAliases === 'object'
        ? raw.catalogArtistAliases
        : {},
    homeSections: normalizeHomeSections(raw.homeSections),
    navVisibility: normalizeNavVisibility(raw.navVisibility),
  };
}

export async function saveHomeExploreCuration(
  store: MontiboxDataStore,
  doc: HomeExploreCurationDoc,
): Promise<HomeExploreCurationDoc> {
  const next: HomeExploreCurationDoc = {
    ...doc,
    version: 1,
    updatedAt: Date.now(),
    featuredArtists: doc.featuredArtists || [],
    newReleases: doc.newReleases || [],
    catalogArtistAliases: doc.catalogArtistAliases || {},
    homeSections: normalizeHomeSections(doc.homeSections),
    navVisibility: normalizeNavVisibility(doc.navVisibility),
  };
  await store.saveAppDocument(DOC_ID, next);
  return next;
}

export function normalizeCatalogArtistKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function resolveCatalogArtistDisplay(
  name: string,
  aliases: Record<string, string>,
): string {
  const raw = String(name || '').trim();
  if (!raw) return raw;
  const alias = aliases[normalizeCatalogArtistKey(raw)];
  return String(alias || raw).trim() || raw;
}

/** Match browse URL artist param against track metadata (aliases + artists[]). */
export function trackMatchesCatalogArtist(
  artistQuery: string,
  track: { artist?: string; artists?: string[] },
  aliases: Record<string, string>,
): boolean {
  let decoded = String(artistQuery || '').trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* ignore */
  }
  const q = normalizeCatalogArtistKey(resolveCatalogArtistDisplay(decoded, aliases));
  if (!q) return false;

  const keys = new Set<string>();
  const add = (raw: string) => {
    const s = String(raw || '').trim();
    if (!s) return;
    keys.add(normalizeCatalogArtistKey(s));
    keys.add(normalizeCatalogArtistKey(resolveCatalogArtistDisplay(s, aliases)));
  };

  add(track.artist || '');
  for (const a of track.artists || []) add(String(a || ''));

  return keys.has(q);
}
