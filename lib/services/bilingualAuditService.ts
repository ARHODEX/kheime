import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { MusicIndexCacheFile } from './index';
import {
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
} from './geminiSettings';
import {
  executeGeminiInteractionWithFallback,
  extractInteractionJson,
} from './geminiTextExecutor';
import {
  bumpCatalogVersion,
  loadMetadataOverrides,
  saveMetadataOverrides,
  setManyTrackOverrides,
  type TrackMetadataOverride,
} from './musicMetadataOverrides';
import { loadCatalogGenreRegistry, saveCatalogGenreRegistry } from './catalogGenreRegistry';
import { loadNamayehCatalog, saveNamayehCatalog } from './namayehStore';
import { containsLatinScript, containsPersianScript } from './smartAudioMetadata';

export const BILINGUAL_I18N_CONFIG_DOC_ID = 'bilingual_i18n_config';
export const BILINGUAL_AUDIT_DOC_ID = 'bilingual_ai_audit';
export const CATALOG_GENRE_I18N_DOC_ID = 'catalog_genre_i18n';

export type BilingualScope =
  | 'tracks'
  | 'albums'
  | 'artists'
  | 'genres'
  | 'playlists'
  | 'namayehs'
  | 'site_settings';

export type ScopeDisplayMode = 'fa' | 'en' | 'bilingual';

export type BilingualVerdict =
  | 'ok'
  | 'fake_or_mismatch'
  | 'finglish'
  | 'missing_en'
  | 'missing_fa'
  | 'needs_review';

export type BilingualAuditStatus = 'pending' | 'approved' | 'rejected' | 'applied';

export interface BilingualUiTextEntry {
  key: string;
  group: string;
  label: string;
  fa: string;
  en: string;
}

export interface BilingualI18nConfig {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  scopeDisplayModes: Record<BilingualScope, ScopeDisplayMode>;
  verifyExistingEnglish: boolean;
  uiTexts: BilingualUiTextEntry[];
}

export interface BilingualAuditItem {
  id: string;
  scope: BilingualScope;
  targetKey: string; // track path, album key, artist username, playlist id, namayeh id, or uiText key
  context?: string;
  currentFa: string;
  currentEn: string;
  verdict: BilingualVerdict;
  isExistingEnFake: boolean;
  confidence: number; // 0..100
  reason: string;
  suggestedFa: string;
  suggestedEn: string;
  status: BilingualAuditStatus;
  scannedAt: number;
  model: string;
  sourceHash?: string;
  appliedAt?: number;
  appliedBy?: string;
}

export interface BilingualAuditDoc {
  version: 1;
  updatedAt: number;
  lastScanAt: number | null;
  lastScanScope: BilingualScope | null;
  lastScanModel: string | null;
  verifiedHashes?: Record<string, string>;
  items: BilingualAuditItem[];
}

export interface BilingualScopeSummary {
  scope: BilingualScope;
  total: number;
  withBoth: number;
  missingEn: number;
  missingFa: number;
  pendingIssues: number;
  fakeFlagged: number;
  verifiedOk: number;
}

export const DEFAULT_UI_TEXT_ENTRIES: BilingualUiTextEntry[] = [
  { key: 'app.name', group: 'برند و اپلیکیشن', label: 'نام اپلیکیشن / وب‌اپ', fa: 'خیمه', en: 'Khime' },
  { key: 'app.tagline', group: 'برند و اپلیکیشن', label: 'شعار سایت', fa: 'آرشیو تخصصی مداحی و نواهای مذهبی', en: 'Curated Archive of Persian Spiritual Chants' },
  { key: 'nav.home', group: 'منو و ناوبری', label: 'خانه', fa: 'خانه', en: 'Home' },
  { key: 'nav.explore', group: 'منو و ناوبری', label: 'کاوش', fa: 'کاوش', en: 'Explore' },
  { key: 'nav.library', group: 'منو و ناوبری', label: 'کتابخانه من', fa: 'کتابخانه من', en: 'Your Library' },
  { key: 'nav.search', group: 'منو و ناوبری', label: 'جستجو', fa: 'جستجو', en: 'Search' },
  { key: 'nav.namayeh', group: 'منو و ناوبری', label: 'نمایه', fa: 'نمایه', en: 'Namayeh' },
  { key: 'section.playlists', group: 'فهرست‌های پخش', label: 'فهرست‌های پخش ویژه', fa: 'فهرست‌های پخش ویژه', en: 'Featured Playlists' },
  { key: 'section.latest', group: 'فهرست‌های پخش', label: 'تازه‌ترین نواها', fa: 'تازه‌ترین نواها', en: 'Latest Releases' },
  { key: 'section.albums', group: 'فهرست‌های پخش', label: 'آلبوم‌ها و مجموعه‌ها', fa: 'آلبوم‌ها و مجموعه‌ها', en: 'Albums & Collections' },
  { key: 'section.artists', group: 'فهرست‌های پخش', label: 'مداحان و هنرمندان', fa: 'مداحان و هنرمندان', en: 'Artists & Reciters' },
  { key: 'playlist.latest_50', group: 'فهرست‌های پخش', label: '۵۰ نوای اخیراً منتشر شده', fa: '۵۰ نوای اخیراً منتشر شده', en: '50 Latest Releases' },
  { key: 'pwa.install', group: 'PWA و دانلود', label: 'نصب وب‌اپلیکیشن', fa: 'نصب اپلیکیشن خیمه', en: 'Install Khime App' },
  { key: 'pwa.offline', group: 'PWA و دانلود', label: 'پخش آفلاین', fa: 'پخش آفلاین', en: 'Offline Playback' },
  { key: 'player.lyrics', group: 'پلیر', label: 'متن نوا', fa: 'متن نوا', en: 'Lyrics' },
  { key: 'player.queue', group: 'پلیر', label: 'صف پخش', fa: 'صف پخش', en: 'Up Next' },
];

const MAX_AUDIT_ITEMS = 600;

export function getDefaultBilingualConfig(): BilingualI18nConfig {
  return {
    version: 1,
    updatedAt: 0,
    updatedBy: '',
    scopeDisplayModes: {
      tracks: 'fa',
      albums: 'fa',
      artists: 'fa',
      genres: 'fa',
      playlists: 'fa',
      namayehs: 'fa',
      site_settings: 'fa',
    },
    verifyExistingEnglish: true,
    uiTexts: DEFAULT_UI_TEXT_ENTRIES.map((x) => ({ ...x })),
  };
}

function emptyAuditDoc(): BilingualAuditDoc {
  return {
    version: 1,
    updatedAt: 0,
    lastScanAt: null,
    lastScanScope: null,
    lastScanModel: null,
    verifiedHashes: {},
    items: [],
  };
}

function compositeCandidateKey(scope: BilingualScope, targetKey: string): string {
  return `${scope}:${targetKey}`;
}

function computeCandidateHash(cand: {
  scope: BilingualScope;
  targetKey: string;
  currentFa: string;
  currentEn: string;
  context?: string;
}): string {
  return crypto
    .createHash('sha1')
    .update(
      `${cand.scope}|${cand.targetKey}|${cand.currentFa.trim()}|${cand.currentEn.trim()}|${String(cand.context || '').trim()}`,
    )
    .digest('hex')
    .slice(0, 16);
}

export async function loadBilingualConfig(store: MontiboxDataStore): Promise<BilingualI18nConfig> {
  const raw = await store.loadAppDocument<Partial<BilingualI18nConfig> | null>(BILINGUAL_I18N_CONFIG_DOC_ID);
  const def = getDefaultBilingualConfig();
  if (!raw || typeof raw !== 'object') return def;

  const validMode = (v: unknown): ScopeDisplayMode =>
    v === 'en' || v === 'bilingual' ? v : 'fa';

  const existingModes = raw.scopeDisplayModes || ({} as Record<BilingualScope, ScopeDisplayMode>);
  const storedUi = Array.isArray(raw.uiTexts) ? raw.uiTexts : [];
  const mergedMap = new Map<string, BilingualUiTextEntry>();
  for (const item of DEFAULT_UI_TEXT_ENTRIES) mergedMap.set(item.key, { ...item });
  for (const item of storedUi) {
    if (!item || typeof item !== 'object') continue;
    const key = String(item.key || '').trim();
    if (!key) continue;
    const prev = mergedMap.get(key);
    mergedMap.set(key, {
      key,
      group: String(item.group || prev?.group || 'عمومی').slice(0, 60),
      label: String(item.label || prev?.label || key).slice(0, 120),
      fa: String(item.fa ?? prev?.fa ?? '').slice(0, 300),
      en: String(item.en ?? prev?.en ?? '').slice(0, 300),
    });
  }

  return {
    version: 1,
    updatedAt: Number(raw.updatedAt || 0),
    updatedBy: String(raw.updatedBy || ''),
    scopeDisplayModes: {
      tracks: validMode(existingModes.tracks),
      albums: validMode(existingModes.albums),
      artists: validMode(existingModes.artists),
      genres: validMode(existingModes.genres),
      playlists: validMode(existingModes.playlists),
      namayehs: validMode(existingModes.namayehs),
      site_settings: validMode(existingModes.site_settings),
    },
    verifyExistingEnglish: raw.verifyExistingEnglish !== false,
    uiTexts: Array.from(mergedMap.values()),
  };
}

export async function saveBilingualConfig(
  store: MontiboxDataStore,
  patch: Partial<BilingualI18nConfig>,
  actor: string,
): Promise<BilingualI18nConfig> {
  const cur = await loadBilingualConfig(store);
  const validMode = (v: unknown, fb: ScopeDisplayMode): ScopeDisplayMode =>
    v === 'fa' || v === 'en' || v === 'bilingual' ? v : fb;

  const pm = patch.scopeDisplayModes || ({} as Partial<Record<BilingualScope, ScopeDisplayMode>>);
  const next: BilingualI18nConfig = {
    version: 1,
    updatedAt: Date.now(),
    updatedBy: String(actor || 'owner').slice(0, 64),
    scopeDisplayModes: {
      tracks: validMode(pm.tracks, cur.scopeDisplayModes.tracks),
      albums: validMode(pm.albums, cur.scopeDisplayModes.albums),
      artists: validMode(pm.artists, cur.scopeDisplayModes.artists),
      genres: validMode(pm.genres, cur.scopeDisplayModes.genres),
      playlists: validMode(pm.playlists, cur.scopeDisplayModes.playlists),
      namayehs: validMode(pm.namayehs, cur.scopeDisplayModes.namayehs),
      site_settings: validMode(pm.site_settings, cur.scopeDisplayModes.site_settings),
    },
    verifyExistingEnglish:
      patch.verifyExistingEnglish !== undefined
        ? Boolean(patch.verifyExistingEnglish)
        : cur.verifyExistingEnglish,
    uiTexts: Array.isArray(patch.uiTexts)
      ? patch.uiTexts
          .filter((x) => x && typeof x === 'object' && String(x.key || '').trim())
          .slice(0, 200)
          .map((x) => ({
            key: String(x.key).trim().slice(0, 120),
            group: String(x.group || 'عمومی').trim().slice(0, 60),
            label: String(x.label || x.key).trim().slice(0, 120),
            fa: String(x.fa ?? '').trim().slice(0, 300),
            en: String(x.en ?? '').trim().slice(0, 300),
          }))
      : cur.uiTexts,
  };

  await store.saveAppDocument(BILINGUAL_I18N_CONFIG_DOC_ID, next);
  return next;
}

export async function loadBilingualAuditDoc(store: MontiboxDataStore): Promise<BilingualAuditDoc> {
  const raw = await store.loadAppDocument<Partial<BilingualAuditDoc> | null>(BILINGUAL_AUDIT_DOC_ID);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return emptyAuditDoc();
  const seen = new Set<string>();
  const deduped: BilingualAuditItem[] = [];
  for (const item of raw.items as BilingualAuditItem[]) {
    if (!item || typeof item !== 'object' || !item.scope || !item.targetKey) continue;
    const ck = compositeCandidateKey(item.scope, item.targetKey);
    if (seen.has(ck)) continue;
    seen.add(ck);
    deduped.push(item);
    if (deduped.length >= MAX_AUDIT_ITEMS) break;
  }
  const verifiedHashes: Record<string, string> = {};
  if (raw.verifiedHashes && typeof raw.verifiedHashes === 'object') {
    for (const [k, v] of Object.entries(raw.verifiedHashes as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) verifiedHashes[k] = v.trim();
    }
  }
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt || 0),
    lastScanAt: raw.lastScanAt ? Number(raw.lastScanAt) : null,
    lastScanScope: raw.lastScanScope || null,
    lastScanModel: raw.lastScanModel || null,
    verifiedHashes,
    items: deduped,
  };
}

export async function saveBilingualAuditDoc(
  store: MontiboxDataStore,
  doc: BilingualAuditDoc,
): Promise<void> {
  doc.updatedAt = Date.now();
  const seen = new Set<string>();
  const clean: BilingualAuditItem[] = [];
  for (const item of doc.items) {
    if (!item || !item.scope || !item.targetKey) continue;
    const ck = compositeCandidateKey(item.scope, item.targetKey);
    if (seen.has(ck)) continue;
    seen.add(ck);
    clean.push(item);
    if (clean.length >= MAX_AUDIT_ITEMS) break;
  }
  doc.items = clean;
  if (!doc.verifiedHashes || typeof doc.verifiedHashes !== 'object') {
    doc.verifiedHashes = {};
  }
  const vhKeys = Object.keys(doc.verifiedHashes);
  if (vhKeys.length > 10000) {
    for (const k of vhKeys.slice(0, vhKeys.length - 10000)) {
      delete doc.verifiedHashes[k];
    }
  }
  await store.saveAppDocument(BILINGUAL_AUDIT_DOC_ID, doc);
}

type RawScanCandidate = {
  scope: BilingualScope;
  targetKey: string;
  context?: string;
  currentFa: string;
  currentEn: string;
};

async function collectScopeCandidates(
  store: MontiboxDataStore,
  scope: BilingualScope,
  musicIndex: any[],
): Promise<RawScanCandidate[]> {
  if (scope === 'tracks') {
    const out: RawScanCandidate[] = [];
    for (const t of musicIndex) {
      const rel = String(t?.path || '').trim();
      if (!rel) continue;
      const rawTitle = String(t?.title || t?.name || '').trim();
      const rawTitleEn = String(t?.titleEn || '').trim();
      const hasFa = containsPersianScript(rawTitle);
      out.push({
        scope: 'tracks',
        targetKey: rel,
        context: String(t?.artist || '').trim() || undefined,
        currentFa: hasFa ? rawTitle : '',
        currentEn: rawTitleEn || (!hasFa && containsLatinScript(rawTitle) ? rawTitle : ''),
      });
    }
    return out;
  }

  if (scope === 'albums') {
    const seen = new Map<string, RawScanCandidate>();
    for (const t of musicIndex) {
      const albFa = String(t?.album || '').trim();
      const albEn = String(t?.albumEn || '').trim();
      if (!albFa && !albEn) continue;
      const artist = String(t?.artist || '').trim();
      const key = `${artist.toLowerCase()}::${(albFa || albEn).toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.set(key, {
        scope: 'albums',
        targetKey: key,
        context: artist || undefined,
        currentFa: containsPersianScript(albFa) ? albFa : '',
        currentEn: albEn || (!containsPersianScript(albFa) && containsLatinScript(albFa) ? albFa : ''),
      });
    }
    return Array.from(seen.values());
  }

  if (scope === 'artists') {
    const usernames = await store.listUsernames();
    const out: RawScanCandidate[] = [];
    const seenArtistKeys = new Set<string>();
    for (const u of usernames) {
      const row = await store.getUserRow(u);
      if (!row) continue;
      const p = (row.profile || {}) as Record<string, unknown>;
      if (!p.isArtist && p.role !== 'artist') continue;
      const stageFa = String(p.stageName || p.displayName || '').trim();
      const nameEn = String(p.nameEn || '').trim();
      const hasFa = containsPersianScript(stageFa);
      if (stageFa) seenArtistKeys.add(stageFa.toLowerCase());
      if (nameEn) seenArtistKeys.add(nameEn.toLowerCase());
      seenArtistKeys.add(row.username.toLowerCase());
      out.push({
        scope: 'artists',
        targetKey: row.username,
        context: `@${row.username}`,
        currentFa: hasFa ? stageFa : '',
        currentEn: nameEn || (!hasFa && containsLatinScript(stageFa) ? stageFa : ''),
      });
    }
    // Also include catalog-only artist names from musicIndex (especially English-only artist tags)
    for (const t of musicIndex) {
      const names = Array.isArray(t?.artists) && t.artists.length > 0
        ? t.artists.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : t?.artist
          ? [String(t.artist).trim()]
          : [];
      for (const rawName of names) {
        if (!rawName || rawName === 'Unknown Artist') continue;
        const low = rawName.toLowerCase();
        if (seenArtistKeys.has(low)) continue;
        seenArtistKeys.add(low);
        const hasFa = containsPersianScript(rawName);
        out.push({
          scope: 'artists',
          targetKey: `catalog::${low}`,
          context: 'هنرمند کاتالوگ',
          currentFa: hasFa ? rawName : '',
          currentEn: !hasFa && containsLatinScript(rawName) ? rawName : '',
        });
      }
    }
    return out;
  }

  if (scope === 'genres') {
    const [registry, genreI18n] = await Promise.all([
      loadCatalogGenreRegistry(store).catch(() => [] as string[]),
      store.loadAppDocument<Record<string, { fa?: string; en?: string }>>(CATALOG_GENRE_I18N_DOC_ID).catch(() => null),
    ]);
    const map = genreI18n && typeof genreI18n === 'object' ? genreI18n : {};
    const names = new Set<string>(registry.filter(Boolean));
    for (const t of musicIndex) {
      if (!Array.isArray(t?.genres)) continue;
      for (const g of t.genres) {
        const s = String(g || '').trim();
        if (s) names.add(s);
      }
    }
    return Array.from(names).map((g) => {
      const saved = map[g];
      const hasFa = containsPersianScript(g);
      return {
        scope: 'genres' as const,
        targetKey: g,
        context: 'سبک / ژانر',
        currentFa: String(saved?.fa || (hasFa ? g : '')).trim(),
        currentEn: String(saved?.en || (!hasFa && containsLatinScript(g) ? g : '')).trim(),
      };
    });
  }

  if (scope === 'playlists') {
    const cfg = (await store.loadAppDocument<any>('suggestions_config')) || {};
    const list = Array.isArray(cfg.customDailyPlaylists) ? cfg.customDailyPlaylists : [];
    const out: RawScanCandidate[] = [];
    for (const pl of list) {
      const id = String(pl?.id || '').trim();
      if (!id) continue;
      const rawName = String(pl?.name || '').trim();
      const rawEn = String(pl?.nameEn || '').trim();
      const hasFa = containsPersianScript(rawName);
      out.push({
        scope: 'playlists',
        targetKey: id,
        context: 'Curated playlist',
        currentFa: hasFa ? rawName : '',
        currentEn: rawEn || (!hasFa && containsLatinScript(rawName) ? rawName : ''),
      });
    }
    return out;
  }

  if (scope === 'namayehs') {
    const cat = await loadNamayehCatalog(store);
    return cat.items.map((item) => {
      const rawTitle = String(item.title || '').trim();
      const rawEn = String(item.titleEn || '').trim();
      const hasFa = containsPersianScript(rawTitle);
      return {
        scope: 'namayehs' as const,
        targetKey: item.id,
        context: item.artistDisplayName || item.artistUsername,
        currentFa: hasFa ? rawTitle : '',
        currentEn: rawEn || (!hasFa && containsLatinScript(rawTitle) ? rawTitle : ''),
      };
    });
  }

  // site_settings
  const cfg = await loadBilingualConfig(store);
  return cfg.uiTexts.map((entry) => ({
    scope: 'site_settings' as const,
    targetKey: entry.key,
    context: entry.group,
    currentFa: entry.fa,
    currentEn: entry.en,
  }));
}

export async function buildBilingualOverview(
  store: MontiboxDataStore,
  musicIndex: any[],
): Promise<{
  keyConfigured: boolean;
  config: BilingualI18nConfig;
  audit: BilingualAuditDoc;
  summaries: BilingualScopeSummary[];
}> {
  const [config, audit] = await Promise.all([
    loadBilingualConfig(store),
    loadBilingualAuditDoc(store),
  ]);

  const scopes: BilingualScope[] = ['tracks', 'albums', 'artists', 'genres', 'playlists', 'namayehs', 'site_settings'];
  const summaries: BilingualScopeSummary[] = [];

  for (const scope of scopes) {
    const cands = await collectScopeCandidates(store, scope, musicIndex);
    let withBoth = 0;
    let missingEn = 0;
    let missingFa = 0;
    for (const c of cands) {
      const hasFa = Boolean(c.currentFa.trim());
      const hasEn = Boolean(c.currentEn.trim());
      if (hasFa && hasEn) withBoth += 1;
      if (!hasEn) missingEn += 1;
      if (!hasFa) missingFa += 1;
    }
    const verifiedHashes = audit.verifiedHashes || {};
    let verifiedOk = 0;
    for (const c of cands) {
      const ck = compositeCandidateKey(scope, c.targetKey);
      if (verifiedHashes[ck] && verifiedHashes[ck] === computeCandidateHash(c)) {
        verifiedOk += 1;
      }
    }
    const pendingIssues = audit.items.filter(
      (i) => i.scope === scope && i.status === 'pending' && i.verdict !== 'ok',
    ).length;
    const fakeFlagged = audit.items.filter(
      (i) => i.scope === scope && i.status !== 'rejected' && i.isExistingEnFake,
    ).length;
    summaries.push({
      scope,
      total: cands.length,
      withBoth,
      missingEn,
      missingFa,
      pendingIssues,
      fakeFlagged,
      verifiedOk,
    });
  }

  return {
    keyConfigured: Boolean(String(process.env.GEMINI_API_KEY || '').trim()),
    config,
    audit,
    summaries,
  };
}

const BILINGUAL_AUDIT_SYSTEM_INSTRUCTION = `You are a strict multilingual (Persian / Arabic / Turkish / Azerbaijani <-> English) metadata quality auditor for Khime, a Persian Shia/Islamic audio archive (maddahi, noheh, duas/prayers, spiritual chants, albums, artists, playlists, and app UI labels).
You do NOT translate full poetry or lyrics — ONLY short titles, collection/playlist names, album names, artist names, genres, and UI labels.

Critical rules:
1. Default assumption for Latin text: MOST Latin text in this catalog is Finglish / romanized Persian, Arabic, Turkish, or Azerbaijani (Azeri) — NOT genuine English.
   - If currentFa is empty and currentEn is Finglish/romanized FA/AR/TR/AZ, restore it accurately in Persian script (standard ی/ک and ZWNJ, NO Arabic tashkeel on Persian) in suggestedFa, and provide a clean natural English/transliterated equivalent in suggestedEn (verdict: "finglish" or "missing_fa").
   - Distinguish Azerbaijani (ə/q/x: mən, sən, qədər, ürək, ağlaram, qardaş, Hüseyn) from Turkish (e/k/h: ben, sen, kadar, yürek, ağlarım) — restore original words faithfully in Persian script (ş→ش، ç→چ، ğ→غ/گ، ı→ی، ö/ü→و/ؤ، ə→ا/ه، x→خ، q→ق، c→ج).
   - If currentEn is unmistakably an Arabic prayer/dua title (e.g., "Allahumma Rabban Noor", "Ya Arhamar Rahimin"), restore it with FULL accurate Arabic tashkeel (َ ِ ُ ْ ّ ً ٍ ٌ ٰ) in suggestedFa.
2. Checking existing English titles (FAKE / MISMATCH detection):
   - Compare currentFa and currentEn carefully!
   - Mark isExistingEnFake: true and verdict: "fake_or_mismatch" if currentEn looks auto-generated from an unrelated filename, a Telegram channel tag/handle, random numbers/codes, garbage/noise tokens ("Track 01", "Audio", "mp3", "new_voice"), wrong artist name, or clearly does NOT match currentFa.
   - If currentEn is authentic and matches currentFa accurately (whether faithful translation or clean standard romanization for proper names/reciters), keep verdict: "ok" and isExistingEnFake: false.
3. Missing English title:
   - Provide an accurate, concise, dignified English title/name in suggestedEn (translate descriptive titles idiomatically; cleanly romanize sacred/proper names like "Karbala", "Ashura", "Imam Hussain", "Zainab", "Abolfazl", or reciter names like "Mahmoud Karimi"). Verdict: "missing_en".
4. Always keep Persian script clean (ی/ک, natural ZWNJ, zero harakat on Persian). Never invent fake facts.
5. For scope "genres": provide crisp, standard bilingual labels (e.g. نوحه <-> Noheh / Lamentation, شور <-> Shour / Rhythmic Chant, مناجات <-> Monajat / Supplication).
6. If currentFa is empty and currentEn is pure English (NOT Finglish), translate it into natural, dignified Persian in suggestedFa while keeping currentEn (cleaned if needed) in suggestedEn (verdict: "missing_fa").
7. Give a very short Persian explanation in "reason" (under 15 words).
8. Return ONLY valid JSON matching the requested schema, keeping the exact same "id" for each item.`;

export type ScanFilter =
  | 'all'
  | 'missing_en'
  | 'missing_fa'
  | 'missing_fa_pure_en'
  | 'has_en_check'
  | 'unscanned';

const COMMON_ENGLISH_WORDS_RE =
  /\b(the|and|for|with|from|into|over|under|about|night|day|time|love|heart|tears|cry|rain|sky|light|dark|soul|god|lord|peace|mercy|grace|pain|grief|sorrow|hope|faith|dream|prayer|pray|song|track|album|mix|live|part|vol|version|acoustic|instrumental|intro|outro|echo|whisper|silence|shadow|flame|fire|river|ocean|wind|storm|star|moon|sun|earth|heaven|angel|king|father|mother|brother|sister|child|world|life|death|blood|sword|flag|tent|desert|road|path|home|forever|never|always|again|remember|calling|rise|fall|mourning|lament|chant|supplication|ode|elegy|hymn|anthem|salute|blessing|martyr|shrine|pilgrim|lantern)\b/i;

function isLikelyPureEnglishText(text: string): boolean {
  const s = text.trim();
  if (!s || containsPersianScript(s)) return false;
  if (!containsLatinScript(s)) return false;
  return COMMON_ENGLISH_WORDS_RE.test(s) || /^[A-Za-z0-9\s\-_'"():.,!&]+$/.test(s);
}

export async function runBilingualAiScan(opts: {
  store: MontiboxDataStore;
  musicIndex: any[];
  scope: BilingualScope;
  filter: ScanFilter;
  limit: number;
  verifyExistingEnglish: boolean;
  forceRescan?: boolean;
}): Promise<{
  ok: boolean;
  scannedCount: number;
  addedOrUpdated: number;
  fakeFound: number;
  verifiedOkCount: number;
  skippedAlreadyVerified: number;
  alreadyPending?: number;
  totalMatching?: number;
  remainingUnscanned: number;
  model: string;
  durationMs: number;
  items: BilingualAuditItem[];
  message?: string;
}> {
  const { store, musicIndex, scope, filter, verifyExistingEnglish, forceRescan = false } = opts;
  const limit = Math.max(1, Math.min(200, Math.floor(opts.limit || 25)));
  const CHUNK_SIZE = 15;

  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('کلید GEMINI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.');
  }

  const geminiCfg = await getEffectiveGeminiConfig();
  if (!geminiCfg.enabled) {
    throw new Error('سرویس هوش مصنوعی (Gemini) در تنظیمات غیرفعال است.');
  }

  const model = geminiCfg.model || 'gemini-3.5-flash-lite';
  const thinkingLevel = normalizeThinkingLevelForModel(model, geminiCfg.thinkingLevel || 'high');
  const timeoutMs = Math.max(20_000, Math.min(120_000, Math.round(geminiCfg.timeoutMs || 60_000)));

  const [candidates, auditDoc] = await Promise.all([
    collectScopeCandidates(store, scope, musicIndex),
    loadBilingualAuditDoc(store),
  ]);

  const verifiedHashes = auditDoc.verifiedHashes || (auditDoc.verifiedHashes = {});
  const existingByKey = new Map<string, BilingualAuditItem>();
  for (const item of auditDoc.items) {
    if (item.scope === scope) existingByKey.set(item.targetKey, item);
  }

  let pool = candidates;
  if (filter === 'missing_en') {
    pool = candidates.filter((c) => c.currentFa && !c.currentEn);
  } else if (filter === 'missing_fa') {
    pool = candidates.filter((c) => !c.currentFa && c.currentEn);
  } else if (filter === 'missing_fa_pure_en') {
    const pureEn = candidates.filter((c) => !c.currentFa && c.currentEn && isLikelyPureEnglishText(c.currentEn));
    pool = pureEn.sort((a, b) => {
      const aMatch = COMMON_ENGLISH_WORDS_RE.test(a.currentEn) ? 1 : 0;
      const bMatch = COMMON_ENGLISH_WORDS_RE.test(b.currentEn) ? 1 : 0;
      return bMatch - aMatch;
    });
  } else if (filter === 'has_en_check') {
    pool = candidates.filter((c) => c.currentEn);
  }

  let skippedAlreadyVerified = 0;
  let alreadyPending = 0;
  const totalMatching = pool.length;

  const eligible = forceRescan
    ? pool
    : pool.filter((c) => {
        const ck = compositeCandidateKey(scope, c.targetKey);
        const hash = computeCandidateHash(c);
        const alreadyVerified = verifiedHashes[ck] === hash;
        const existing = existingByKey.get(c.targetKey);
        const sameExisting =
          existing &&
          (existing.sourceHash === hash || (!existing.sourceHash && existing.currentFa === c.currentFa && existing.currentEn === c.currentEn));

        if (alreadyVerified) {
          skippedAlreadyVerified += 1;
          return false;
        }
        if (sameExisting && (existing.verdict === 'ok' || existing.status === 'applied' || existing.status === 'rejected')) {
          skippedAlreadyVerified += 1;
          return false;
        }
        if (sameExisting && existing.status === 'pending') {
          alreadyPending += 1;
          // In `unscanned` filter skip items already in review queue; in targeted filters (missing_en/missing_fa/has_en_check) also skip only when already pending and tell the user clearly!
          if (filter === 'unscanned') return false;
          return false;
        }
        return true;
      });

  const batch = eligible.slice(0, limit);
  const remainingUnscanned = Math.max(0, eligible.length - batch.length);

  if (batch.length === 0) {
    let message = 'موردی با این فیلتر برای اسکن پیدا نشد.';
    if (alreadyPending > 0 && skippedAlreadyVerified > 0) {
      message = `${alreadyPending.toLocaleString('fa-IR')} مورد هم‌اکنون در صف بررسی پایین صفحه هستند و ${skippedAlreadyVerified.toLocaleString('fa-IR')} مورد قبلاً تأیید شده‌اند. برای اسکن دوباره، گزینه «اسکن مجدد اجباری» را فعال کنید.`;
    } else if (alreadyPending > 0) {
      message = `${alreadyPending.toLocaleString('fa-IR')} مورد مطابق این فیلتر هم‌اکنون در صف بررسی پایین صفحه قرار دارند. برای اسکن دوباره، گزینه «اسکن مجدد اجباری» را فعال کنید.`;
    } else if (skippedAlreadyVerified > 0) {
      message = `تمام ${skippedAlreadyVerified.toLocaleString('fa-IR')} مورد این فیلتر قبلاً بررسی و تأیید شده‌اند. برای بررسی دوباره، گزینه «اسکن مجدد اجباری» را فعال کنید.`;
    }
    return {
      ok: true,
      scannedCount: 0,
      addedOrUpdated: 0,
      fakeFound: 0,
      verifiedOkCount: 0,
      skippedAlreadyVerified,
      alreadyPending,
      totalMatching,
      remainingUnscanned: 0,
      model,
      durationMs: 0,
      items: [],
      message,
    };
  }

  const started = Date.now();
  let effectiveModelUsed = model;
  const newItems: BilingualAuditItem[] = [];
  let fakeFound = 0;
  let verifiedOkCount = 0;
  let scannedSoFar = 0;

  try {
    for (let offset = 0; offset < batch.length; offset += CHUNK_SIZE) {
      const subBatch = batch.slice(offset, offset + CHUNK_SIZE);
      const payload = subBatch.map((c, idx) => ({
        id: String(idx),
        context: c.context || '',
        currentFa: c.currentFa,
        currentEn: c.currentEn,
        verifyExistingEn: verifyExistingEnglish && Boolean(c.currentEn),
      }));
    const execRes = await executeGeminiInteractionWithFallback({
      apiKey,
      requestedModel: model,
      requestedThinking: thinkingLevel,
      timeoutMs,
      systemInstruction: BILINGUAL_AUDIT_SYSTEM_INSTRUCTION,
      input: JSON.stringify({ scope, items: payload }),
      taskKind: 'bilingual_audit',
      responseFormat: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  verdict: {
                    type: 'string',
                    enum: ['ok', 'fake_or_mismatch', 'finglish', 'missing_en', 'missing_fa', 'needs_review'],
                  },
                  isExistingEnFake: { type: 'boolean' },
                  confidence: { type: 'number' },
                  suggestedFa: { type: 'string' },
                  suggestedEn: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['id', 'verdict', 'isExistingEnFake', 'confidence', 'suggestedFa', 'suggestedEn', 'reason'],
              },
            },
          },
          required: ['results'],
        },
      },
    });
      const interaction = execRes.interaction;
      const effectiveModel = execRes.modelUsed;
      effectiveModelUsed = effectiveModel;
      const effectiveThinking = execRes.thinkingLevelUsed;
      const chunkDurationMs = execRes.durationMs;
      const parsed = extractInteractionJson<{ results?: Array<Record<string, unknown>> }>(interaction);

      const resultRows = Array.isArray(parsed.results) ? parsed.results : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const r of resultRows) {
        if (r && r.id != null) byId.set(String(r.id), r);
      }

      recordGeminiTranslationUsage({
        model: effectiveModel,
        thinkingLevel: effectiveThinking,
        sourceTitle: `[bilingual-audit:${scope}] ${subBatch.length} items`,
        resultTitle: execRes.fallbackFrom
          ? `${resultRows.length} audited (fallback:${execRes.fallbackFrom})`
          : `${resultRows.length} audited`,
        status: 'ok',
        durationMs: chunkDurationMs,
      });

      const validVerdicts = new Set<BilingualVerdict>([
        'ok', 'fake_or_mismatch', 'finglish', 'missing_en', 'missing_fa', 'needs_review',
      ]);

      const now = Date.now();
      subBatch.forEach((cand, idx) => {
        const r = byId.get(String(idx));
        if (!r) return;
        const rawVerdict = String(r.verdict || 'needs_review') as BilingualVerdict;
        const verdict: BilingualVerdict = validVerdicts.has(rawVerdict) ? rawVerdict : 'needs_review';
        const isFake = Boolean(r.isExistingEnFake) || verdict === 'fake_or_mismatch';
        if (isFake) fakeFound += 1;

        const suggestedFa = String(r.suggestedFa ?? cand.currentFa ?? '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
        const suggestedEn = String(r.suggestedEn ?? cand.currentEn ?? '').trim();
        const confidence = Math.max(0, Math.min(100, Math.round(Number(r.confidence) || 75)));
        const reason = String(r.reason || '').trim().slice(0, 200);
        const sourceHash = computeCandidateHash(cand);
        const ck = compositeCandidateKey(scope, cand.targetKey);

        const faChanged = Boolean(suggestedFa && suggestedFa !== cand.currentFa.trim());
        const enChanged = Boolean(suggestedEn && suggestedEn !== cand.currentEn.trim());

        // Do not clutter review queue with already-valid/unchanged items
        if ((verdict === 'ok' && !isFake) || (!isFake && !faChanged && !enChanged)) {
          verifiedHashes[ck] = sourceHash;
          verifiedOkCount += 1;
          const staleIdx = auditDoc.items.findIndex(
            (x) => x.scope === scope && x.targetKey === cand.targetKey && x.status === 'pending',
          );
          if (staleIdx >= 0) {
            auditDoc.items.splice(staleIdx, 1);
          }
          return;
        }

        const idHash = crypto.createHash('sha1').update(`${scope}:${cand.targetKey}`).digest('hex').slice(0, 14);
        const item: BilingualAuditItem = {
          id: `${scope}_${idHash}`,
          scope,
          targetKey: cand.targetKey,
          context: cand.context,
          currentFa: cand.currentFa,
          currentEn: cand.currentEn,
          verdict,
          isExistingEnFake: isFake,
          confidence,
          reason,
          suggestedFa,
          suggestedEn,
          status: 'pending',
          scannedAt: now,
          model: effectiveModel,
          sourceHash,
        };
        newItems.push(item);

        const existingIdx = auditDoc.items.findIndex(
          (x) => x.id === item.id || (x.scope === scope && x.targetKey === cand.targetKey),
        );
        if (existingIdx >= 0) {
          auditDoc.items[existingIdx] = item;
        } else {
          auditDoc.items.unshift(item);
        }
      });

      scannedSoFar += subBatch.length;
      auditDoc.lastScanAt = now;
      auditDoc.lastScanScope = scope;
      auditDoc.lastScanModel = effectiveModel;
      // Save progress after every chunk so partial progress is never lost on error!
      await saveBilingualAuditDoc(store, auditDoc);
    }

    return {
      ok: true,
      scannedCount: scannedSoFar,
      addedOrUpdated: newItems.length,
      fakeFound,
      verifiedOkCount,
      skippedAlreadyVerified,
      alreadyPending,
      totalMatching,
      remainingUnscanned,
      model: effectiveModelUsed,
      durationMs: Date.now() - started,
      items: newItems,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    const isTimeout = /timeout|timed out|abort/i.test(msg);
    recordGeminiTranslationUsage({
      model: effectiveModelUsed,
      thinkingLevel,
      sourceTitle: `[bilingual-audit:${scope}] ${batch.length} items (done=${scannedSoFar})`,
      status: isTimeout ? 'timeout' : 'error',
      durationMs,
      error: msg.slice(0, 200),
    });
    const partialNote = scannedSoFar > 0 ? ` (${scannedSoFar.toLocaleString('fa-IR')} مورد قبل از خطا ذخیره شد)` : '';
    throw new Error(
      isTimeout
        ? `مهلت انتظار (${Math.round(timeoutMs / 1000)} ثانیه) به پایان رسید${partialNote}.`
        : `${msg}${partialNote}`,
    );
  }
}

export async function applyBilingualAuditItems(opts: {
  store: MontiboxDataStore;
  itemIds: string[];
  actor: string;
  musicIndex: any[];
  loadMusicIndexCache: () => Promise<MusicIndexCacheFile>;
  saveMusicIndexCache: (cache: MusicIndexCacheFile) => void;
}): Promise<{
  appliedCount: number;
  failedCount: number;
  version: number | null;
  errors: string[];
}> {
  const { store, itemIds, actor, musicIndex, loadMusicIndexCache, saveMusicIndexCache } = opts;
  const idSet = new Set(itemIds);
  const auditDoc = await loadBilingualAuditDoc(store);
  const targets = auditDoc.items.filter((i) => idSet.has(i.id) && i.status !== 'rejected');

  if (targets.length === 0) {
    return { appliedCount: 0, failedCount: 0, version: null, errors: [] };
  }

  let appliedCount = 0;
  let failedCount = 0;
  const errors: string[] = [];
  let catalogDirty = false;
  const trackOverrides = new Map<string, TrackMetadataOverride>();
  const cache = await loadMusicIndexCache();
  let cacheDirty = false;
  const now = Date.now();

  // Preload mutable configs only if needed
  const hasPlaylists = targets.some((t) => t.scope === 'playlists');
  const hasNamayehs = targets.some((t) => t.scope === 'namayehs');
  const hasSiteSettings = targets.some((t) => t.scope === 'site_settings');
  const hasGenres = targets.some((t) => t.scope === 'genres');

  const suggestionsRaw = hasPlaylists ? ((await store.loadAppDocument<any>('suggestions_config')) || {}) : null;
  let suggestionsDirty = false;

  const namayehCatalog = hasNamayehs ? await loadNamayehCatalog(store) : null;
  let namayehDirty = false;

  const bilingualCfg = hasSiteSettings ? await loadBilingualConfig(store) : null;
  let bilingualCfgDirty = false;

  const genreI18nDoc = hasGenres
    ? (((await store.loadAppDocument<Record<string, { fa?: string; en?: string }>>(CATALOG_GENRE_I18N_DOC_ID)) || {}) as Record<string, { fa?: string; en?: string }>)
    : null;
  let genreRegistry = hasGenres ? await loadCatalogGenreRegistry(store).catch(() => [] as string[]) : [];
  let genresDirty = false;

  for (const item of targets) {
    try {
      const nextFa = item.suggestedFa.trim();
      const nextEn = item.suggestedEn.trim();

      if (item.scope === 'tracks') {
        const idx = musicIndex.findIndex((t) => String(t?.path || '') === item.targetKey);
        if (idx < 0) throw new Error(`Track not found: ${item.targetKey}`);
        const tr = musicIndex[idx] as Record<string, unknown>;
        const patch: TrackMetadataOverride = {};
        if (nextFa) {
          tr.title = nextFa;
          tr.name = nextFa;
          patch.title = nextFa;
        }
        if (nextEn) {
          tr.titleEn = nextEn;
          patch.titleEn = nextEn;
        } else if (item.isExistingEnFake && !nextEn) {
          delete tr.titleEn;
          patch.titleEn = '';
        }
        trackOverrides.set(item.targetKey, { ...(trackOverrides.get(item.targetKey) || {}), ...patch });
        if (cache.tracks && cache.tracks[item.targetKey]) {
          const cachedTrack = { ...(cache.tracks[item.targetKey].track as Record<string, unknown>) };
          if (nextFa) {
            cachedTrack.title = nextFa;
            cachedTrack.name = nextFa;
          }
          if (nextEn) cachedTrack.titleEn = nextEn;
          else if (item.isExistingEnFake && !nextEn) delete cachedTrack.titleEn;
          cache.tracks[item.targetKey].track = cachedTrack as any;
          cacheDirty = true;
        }
        catalogDirty = true;
      } else if (item.scope === 'albums') {
        const [artistPart, albumPart] = item.targetKey.split('::');
        let matched = 0;
        for (const t of musicIndex as Array<Record<string, unknown>>) {
          const tArtist = String(t.artist || '').trim().toLowerCase();
          const tAlb = String(t.album || t.albumEn || '').trim().toLowerCase();
          if (tArtist === artistPart && tAlb === albumPart) {
            const p = String(t.path || '');
            if (!p) continue;
            const patch: TrackMetadataOverride = {};
            if (nextFa) {
              t.album = nextFa;
              patch.album = nextFa;
            }
            if (nextEn) {
              t.albumEn = nextEn;
              patch.albumEn = nextEn;
            }
            trackOverrides.set(p, { ...(trackOverrides.get(p) || {}), ...patch });
            if (cache.tracks && cache.tracks[p]) {
              const cachedTrack = { ...(cache.tracks[p].track as Record<string, unknown>) };
              if (nextFa) cachedTrack.album = nextFa;
              if (nextEn) cachedTrack.albumEn = nextEn;
              cache.tracks[p].track = cachedTrack as any;
              cacheDirty = true;
            }
            matched += 1;
          }
        }
        if (matched === 0) throw new Error(`Album not found: ${item.targetKey}`);
        catalogDirty = true;
      } else if (item.scope === 'artists') {
        if (item.targetKey.startsWith('catalog::')) {
          const oldLow = item.targetKey.slice('catalog::'.length).toLowerCase();
          let matched = 0;
          for (const t of musicIndex as Array<Record<string, unknown>>) {
            const curArtist = String(t.artist || '').trim();
            const curArtists = Array.isArray(t.artists)
              ? t.artists.map((x) => String(x || '').trim()).filter(Boolean)
              : [];
            const hitSingle = curArtist.toLowerCase() === oldLow;
            const hitArr = curArtists.some((a) => a.toLowerCase() === oldLow);
            if (!hitSingle && !hitArr) continue;
            const p = String(t.path || '');
            if (!p) continue;
            const nextDisplay = nextFa || curArtist;
            const nextArtists = curArtists.length
              ? curArtists.map((a) => (a.toLowerCase() === oldLow ? nextDisplay : a))
              : [nextDisplay];
            t.artist = hitSingle ? nextDisplay : curArtist;
            t.artists = nextArtists;
            trackOverrides.set(p, {
              ...(trackOverrides.get(p) || {}),
              artist: String(t.artist || ''),
              artists: nextArtists,
            });
            if (cache.tracks && cache.tracks[p]) {
              const cachedTrack = { ...(cache.tracks[p].track as Record<string, unknown>) };
              cachedTrack.artist = t.artist;
              cachedTrack.artists = nextArtists;
              cache.tracks[p].track = cachedTrack as any;
              cacheDirty = true;
            }
            matched += 1;
          }
          if (matched === 0) throw new Error(`Catalog artist not found: ${item.targetKey}`);
          catalogDirty = true;
        } else {
          const row = await store.getUserRow(item.targetKey);
          if (!row) throw new Error(`Artist not found: ${item.targetKey}`);
          const prof = (row.profile && typeof row.profile === 'object' ? { ...row.profile } : {}) as Record<string, unknown>;
          if (nextFa) prof.stageName = nextFa;
          if (nextEn) prof.nameEn = nextEn;
          row.profile = prof;
          await store.saveUserRow(row);
        }
      } else if (item.scope === 'genres' && genreI18nDoc) {
        const oldName = item.targetKey;
        const newCanonical = nextFa || oldName;
        genreI18nDoc[newCanonical] = { fa: newCanonical, ...(nextEn ? { en: nextEn } : {}) };
        if (nextFa && nextFa !== oldName) {
          delete genreI18nDoc[oldName];
          genreRegistry = genreRegistry.map((g) => (g === oldName ? nextFa : g));
          for (const t of musicIndex as Array<Record<string, unknown>>) {
            if (!Array.isArray(t.genres)) continue;
            if (!t.genres.some((g) => String(g || '').trim() === oldName)) continue;
            const nextGenres = [...new Set(t.genres.map((g) => (String(g || '').trim() === oldName ? nextFa : String(g || '').trim())).filter(Boolean))];
            t.genres = nextGenres;
            const p = String(t.path || '');
            if (p) {
              trackOverrides.set(p, { ...(trackOverrides.get(p) || {}), genres: nextGenres });
              if (cache.tracks && cache.tracks[p]) {
                const cachedTrack = { ...(cache.tracks[p].track as Record<string, unknown>) };
                cachedTrack.genres = nextGenres;
                cache.tracks[p].track = cachedTrack as any;
                cacheDirty = true;
              }
            }
          }
          catalogDirty = true;
        }
        genresDirty = true;
      } else if (item.scope === 'playlists' && suggestionsRaw) {
        const list = Array.isArray(suggestionsRaw.customDailyPlaylists) ? suggestionsRaw.customDailyPlaylists : [];
        const pl = list.find((x: any) => String(x?.id || '') === item.targetKey);
        if (!pl) throw new Error(`Playlist not found: ${item.targetKey}`);
        if (nextFa) pl.name = nextFa;
        if (nextEn) pl.nameEn = nextEn;
        suggestionsDirty = true;
      } else if (item.scope === 'namayehs' && namayehCatalog) {
        const nm = namayehCatalog.items.find((x) => x.id === item.targetKey);
        if (!nm) throw new Error(`Namayeh not found: ${item.targetKey}`);
        if (nextFa) nm.title = nextFa;
        if (nextEn) nm.titleEn = nextEn;
        namayehDirty = true;
      } else if (item.scope === 'site_settings' && bilingualCfg) {
        const entry = bilingualCfg.uiTexts.find((x) => x.key === item.targetKey);
        if (entry) {
          if (nextFa) entry.fa = nextFa;
          if (nextEn) entry.en = nextEn;
          bilingualCfgDirty = true;
        }
      }

      item.status = 'applied';
      item.appliedAt = now;
      item.appliedBy = actor;
      if (nextFa) item.currentFa = nextFa;
      if (nextEn) item.currentEn = nextEn;
      item.isExistingEnFake = false;
      item.verdict = 'ok';
      const newHash = computeCandidateHash({
        scope: item.scope,
        targetKey: item.targetKey,
        currentFa: item.currentFa,
        currentEn: item.currentEn,
        context: item.context,
      });
      item.sourceHash = newHash;
      if (!auditDoc.verifiedHashes) auditDoc.verifiedHashes = {};
      auditDoc.verifiedHashes[compositeCandidateKey(item.scope, item.targetKey)] = newHash;
      appliedCount += 1;
    } catch (err) {
      failedCount += 1;
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  let version: number | null = null;
  if (trackOverrides.size > 0) {
    // Also merge cleanly so existing override keys are preserved
    await setManyTrackOverrides(store, trackOverrides);
    // Double-ensure empty string deletes titleEn cleanly when clearing a fake English title
    const hasClearTitleEn = Array.from(trackOverrides.values()).some((v) => v.titleEn === '');
    if (hasClearTitleEn) {
      const overridesDoc = await loadMetadataOverrides(store);
      for (const [k, v] of trackOverrides.entries()) {
        if (v.titleEn === '' && overridesDoc.byPath[k]) {
          delete overridesDoc.byPath[k].titleEn;
        }
      }
      await saveMetadataOverrides(store, overridesDoc);
    }
  }
  if (cacheDirty) {
    cache.updatedAt = Date.now();
    saveMusicIndexCache(cache);
  }
  if (catalogDirty) {
    version = await bumpCatalogVersion(store);
  }
  if (suggestionsDirty && suggestionsRaw) {
    suggestionsRaw.cacheBustNonce = (Number(suggestionsRaw.cacheBustNonce) || 0) + 1;
    await store.saveAppDocument('suggestions_config', suggestionsRaw);
  }
  if (namayehDirty && namayehCatalog) {
    await saveNamayehCatalog(store, namayehCatalog);
  }
  if (bilingualCfgDirty && bilingualCfg) {
    bilingualCfg.updatedAt = now;
    bilingualCfg.updatedBy = actor;
    await store.saveAppDocument(BILINGUAL_I18N_CONFIG_DOC_ID, bilingualCfg);
  }
  if (genresDirty && genreI18nDoc) {
    await store.saveAppDocument(CATALOG_GENRE_I18N_DOC_ID, genreI18nDoc);
    if (genreRegistry.length > 0) {
      await saveCatalogGenreRegistry(store, genreRegistry);
    }
  }

  await saveBilingualAuditDoc(store, auditDoc);
  return { appliedCount, failedCount, version, errors };
}
