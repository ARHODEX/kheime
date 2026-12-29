import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getArtistProfile, isArtistUser, publicStageName } from './namayehStore';
import { isPhoneLikeHandle } from '../../src/shared/usernameValidation';
import { toPhoneticTokenSkeletons } from './smartAudioMetadata';
import { parseSmartQuery, scoreFieldAgainstQuery } from './smartPersianSearch';

export type ArtistIndexDoc = {
  version: 1;
  updatedAt: number;
  /** normalized display/stage/alias name -> username (artist account id) */
  byName: Record<string, string>;
};

const INDEX_ID = 'artist_index';

const IGNORED_ARTIST_KEYS = new Set([
  '',
  'unknown artist',
  'unknown',
  'na',
  'n/a',
  'various artists',
  'various',
  'ناشناس',
  'نامشخص',
  'بدون نام',
  'نامعلوم',
]);

// Multi-word Persian/Islamic honorifics first (longest-first matching)
const MULTI_WORD_PREFIXES = [
  'حجت الاسلام والمسلمین',
  'حجه الاسلام والمسلمین',
  'آیت الله العظمی',
  'حضرت آیت الله',
  'حجت الاسلام',
  'حجه الاسلام',
  'آیت الله',
  'مداح اهل بیت',
  'ذاکر اهل بیت',
  'حاج اقا',
  'حاج آقا',
  'جناب آقای',
  'جناب آقا',
  'سرکار خانم',
  'زنده یاد',
  'کربلایی حاج',
  'کربلائی حاج',
  'حاج کربلایی',
  'حاج کربلائی',
];

const SINGLE_WORD_PREFIXES = new Set([
  'حاجی',
  'حاج',
  'الحاج',
  'کربلایی',
  'کربلائی',
  'کربلايي',
  'مداح',
  'ذاکر',
  'مشهدی',
  'مشدی',
  'الشیخ',
  'شیخ',
  'استاد',
  'دکتر',
  'آقای',
  'آقا',
  'اقای',
  'اقا',
  'جناب',
  'برادر',
  'خواهر',
  'بانو',
  'خانم',
  'مرحوم',
  'شادروان',
  'شهید',
  'خادم',
]);

const TRAILING_HONORIFICS = [
  'مداح اهل بیت',
  'ذاکر اهل بیت',
  'حفظه الله',
  'رحمه الله',
  'ره',
];

const LINEAGE_PREFIXES = new Set(['سید', 'سیده', 'سادات', 'میر']);

export function normalizePersianText(s: string): string {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic diacritics & tatweel
    .replace(/[\u064A\u0649\u06D2]/g, 'ی') // Arabic Yeh / Alef Maksura -> Persian Yeh
    .replace(/\u0643/g, 'ک') // Arabic Kaf -> Persian Kaf
    .replace(/\u0629/g, 'ه') // Teh Marbuta -> Heh
    .replace(/[\u0623\u0625\u0671]/g, 'ا') // Alef forms (keep آ intact)
    .replace(/\u0624/g, 'و')
    .replace(/[\u200C-\u200F\uFEFF]/g, ' ') // ZWNJ / direction marks -> space
    .replace(/[«»"'`()[\]{}،,.;:!?@#$%^&*+=~|\\/<>_\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArtistExactKey(s: string): string {
  return normalizePersianText(s).toLowerCase();
}

export function isIgnoredArtistName(s: string): boolean {
  const k = normalizeArtistExactKey(s);
  return IGNORED_ARTIST_KEYS.has(k);
}

/**
 * Strips Persian religious/honorific prefixes (e.g. "حاج", "کربلایی", "کربلائی", "آقا", ...)
 * while keeping the display casing/Persian script intact when possible.
 */
export function stripPersianHonorificsDisplay(raw: string): string {
  let text = normalizePersianText(raw);
  if (!text) return '';

  // Normalize "کربلائی" -> "کربلایی" internally for stripping
  let working = text.replace(/کربلائی/g, 'کربلایی');

  let changed = true;
  while (changed) {
    changed = false;
    const lower = working.toLowerCase();

    for (const prefix of MULTI_WORD_PREFIXES) {
      if (lower.startsWith(prefix + ' ')) {
        const rest = working.slice(prefix.length).trim();
        if (rest.length > 0) {
          working = rest;
          changed = true;
          break;
        }
      }
    }
    if (changed) continue;

    const parts = working.split(' ').filter(Boolean);
    if (parts.length > 1 && SINGLE_WORD_PREFIXES.has(parts[0].toLowerCase())) {
      working = parts.slice(1).join(' ').trim();
      changed = true;
      continue;
    }

    for (const suffix of TRAILING_HONORIFICS) {
      if (lower.endsWith(' ' + suffix)) {
        const rest = working.slice(0, working.length - suffix.length).trim();
        if (rest.length > 0) {
          working = rest;
          changed = true;
          break;
        }
      }
    }
  }

  return working || text;
}

/**
 * Base key after stripping Persian honorifics:
 * "حاج مهدی رسولی" === "کربلایی مهدی رسولی" === "مهدی رسولی" -> "مهدی رسولی"
 */
export function normalizeArtistBaseKey(s: string): string {
  const stripped = stripPersianHonorificsDisplay(s);
  return stripped.toLowerCase();
}

/**
 * Secondary stem key that also strips "سید/سیده" ONLY when >= 2 name tokens remain
 * (so "سید مجید بنی فاطمه" <-> "مجید بنی فاطمه", while "سید علی" stays distinct from "علی").
 */
export function normalizeArtistStemKey(s: string): string {
  const base = normalizeArtistBaseKey(s);
  if (!base) return '';
  const parts = base.split(' ').filter(Boolean);
  if (parts.length >= 3 && LINEAGE_PREFIXES.has(parts[0])) {
    return parts.slice(1).join(' ');
  }
  return base;
}

export function artistCandidateKeys(name: string): {
  exactKey: string;
  baseKey: string;
  stemKey: string;
} {
  const exactKey = normalizeArtistExactKey(name);
  const baseKey = normalizeArtistBaseKey(name);
  const stemKey = normalizeArtistStemKey(name);
  return { exactKey, baseKey, stemKey };
}

export function splitArtistCredits(raw: string): string[] {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  // Split on explicit delimiters like "،", ",", "|", "/", "&" (do NOT split on spaces or "و")
  const parts = trimmed
    .split(/[،,|/&]+/)
    .map((s) => s.trim())
    .filter((s) => s && !isIgnoredArtistName(s));
  if (parts.length > 0) return parts;
  return isIgnoredArtistName(trimmed) ? [] : [trimmed];
}

function normalizeKey(s: string): string {
  return normalizeArtistExactKey(s);
}

const emptyIndex = (): ArtistIndexDoc => ({
  version: 1,
  updatedAt: 0,
  byName: {},
});

const PHONETIC_KEY_PREFIX = '__ph:';

export function artistPhoneticKey(name: string): string {
  const skeletons = toPhoneticTokenSkeletons(name);
  if (!skeletons.length) return '';
  return `${PHONETIC_KEY_PREFIX}${skeletons.join('').toLowerCase()}`;
}

function collectProfileKeys(username: string, profile: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  const ap = getArtistProfile(profile);
  const apAny = ap as Record<string, unknown>;
  const aliases = Array.isArray(apAny.aliases) ? (apAny.aliases as unknown[]).map(String) : [];

  const names = [
    publicStageName(profile, username),
    String(profile.displayName || ''),
    ...aliases,
  ];

  for (const name of names) {
    if (!name || isIgnoredArtistName(name)) continue;
    const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
    if (exactKey) keys.add(exactKey);
    if (baseKey) keys.add(baseKey);
    if (stemKey && stemKey !== baseKey) keys.add(stemKey);
    const phKey = artistPhoneticKey(name);
    if (phKey) keys.add(phKey);
  }

  const userKey = normalizeKey(username);
  if (userKey && !isPhoneLikeHandle(userKey)) keys.add(userKey);
  return [...keys];
}

export async function loadArtistIndex(store: MontiboxDataStore): Promise<ArtistIndexDoc> {
  const raw = await store.loadAppDocument<ArtistIndexDoc | null>(INDEX_ID);
  if (!raw || raw.version !== 1 || !raw.byName || typeof raw.byName !== 'object') return emptyIndex();
  return raw;
}

export async function saveArtistIndex(store: MontiboxDataStore, doc: ArtistIndexDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(INDEX_ID, doc);
}

export async function rebuildArtistIndex(store: MontiboxDataStore): Promise<ArtistIndexDoc> {
  const doc = emptyIndex();
  const usernames = await store.listUsernames();
  for (const username of usernames) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) continue;
    for (const k of collectProfileKeys(username, profile)) {
      if (!doc.byName[k]) doc.byName[k] = username;
    }
  }
  await saveArtistIndex(store, doc);
  return doc;
}

export async function upsertArtistIndexEntry(
  store: MontiboxDataStore,
  username: string,
  profile: Record<string, unknown>,
): Promise<void> {
  const doc = await loadArtistIndex(store);
  if (!isArtistUser(profile)) {
    for (const [k, v] of Object.entries(doc.byName)) {
      if (v === username) {
        delete doc.byName[k];
      }
    }
    await saveArtistIndex(store, doc);
    return;
  }
  for (const k of collectProfileKeys(username, profile)) {
    doc.byName[k] = username;
  }
  await saveArtistIndex(store, doc);
}

/** Resolve artist account id (username) from stage/display/variant name — exact, base, then stem. */
export async function resolveArtistUsername(
  store: MontiboxDataStore,
  name: string,
): Promise<string | null> {
  if (!name || isIgnoredArtistName(name)) return null;
  const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
  const phKey = artistPhoneticKey(name);
  if (!exactKey && !baseKey && !phKey) return null;

  let doc = await loadArtistIndex(store);
  const lookup = (d: ArtistIndexDoc): string | null =>
    d.byName[exactKey] ||
    d.byName[baseKey] ||
    (stemKey ? d.byName[stemKey] : '') ||
    (phKey ? d.byName[phKey] : '') ||
    null;

  let hit = lookup(doc);
  if (!hit) {
    doc = await rebuildArtistIndex(store);
    hit = lookup(doc);
  }
  return hit;
}

/**
 * Remove entries from the artist index whose names don't appear in any catalog track.
 * Verified/registered artist accounts are kept so profiles remain reachable.
 */
export async function cleanupEmptyArtistsFromIndex(
  store: MontiboxDataStore,
  catalogTracks: Array<{ artist?: unknown; artists?: unknown[] }>,
): Promise<number> {
  const present = new Set<string>();
  for (const t of catalogTracks) {
    const names = Array.isArray(t.artists) && t.artists.length ? t.artists : [t.artist];
    for (const n of names) {
      const raw = String(n || '').trim();
      if (!raw || isIgnoredArtistName(raw)) continue;
      const { exactKey, baseKey, stemKey } = artistCandidateKeys(raw);
      const phKey = artistPhoneticKey(raw);
      if (exactKey) present.add(exactKey);
      if (baseKey) present.add(baseKey);
      if (stemKey) present.add(stemKey);
      if (phKey) present.add(phKey);
    }
  }
  const doc = await loadArtistIndex(store);
  let removed = 0;
  for (const [key, username] of Object.entries(doc.byName)) {
    if (present.has(key)) continue;
    const row = await store.getUserRow(username).catch(() => null);
    if (row && isArtistUser(row.profile as Record<string, unknown>)) {
      const prof = row.profile as Record<string, unknown>;
      // Keep canonical keys for manually verified artists; prune stale orphan keys
      if (prof.artistVerification) continue;
    }
    delete doc.byName[key];
    removed++;
  }
  if (removed > 0) await saveArtistIndex(store, doc);
  return removed;
}

export function searchArtistIndex(
  doc: ArtistIndexDoc,
  q: string,
  query: { offset: number; limit: number },
): { username: string; stageName: string }[] {
  const low = normalizeKey(q);
  const baseLow = normalizeArtistBaseKey(q);
  const parsed = parseSmartQuery(baseLow || q);
  const phQ = artistPhoneticKey(q).slice(PHONETIC_KEY_PREFIX.length);
  const bestByUser = new Map<string, { score: number; username: string; stageName: string }>();

  for (const [nameKey, username] of Object.entries(doc.byName)) {
    const isPhEntry = nameKey.startsWith(PHONETIC_KEY_PREFIX);
    let score = 0;

    if (!low) {
      score = 1;
    } else if (!isPhEntry) {
      if (nameKey === low || (baseLow && nameKey === baseLow) || username.toLowerCase() === low) {
        score = 400;
      } else {
        const sName = scoreFieldAgainstQuery(nameKey, parsed);
        const sUser = scoreFieldAgainstQuery(username, parsed);
        const bestField = Math.max(sName.score, sUser.score);
        if (bestField >= 32) {
          score = bestField;
        } else if (baseLow && baseLow.length >= 4 && nameKey.startsWith(baseLow)) {
          score = 110;
        }
      }
    } else if (phQ.length >= 4 && nameKey.slice(PHONETIC_KEY_PREFIX.length) === phQ) {
      score = 95;
    }

    if (score <= 0) continue;
    const prev = bestByUser.get(username);
    if (!prev || score > prev.score) {
      bestByUser.set(username, { score, username, stageName: isPhEntry ? username : nameKey });
    }
  }

  const ranked = Array.from(bestByUser.values())
    .sort((a, b) => b.score - a.score)
    .map(({ username, stageName }) => ({ username, stageName }));
  return ranked.slice(query.offset, query.offset + query.limit);
}
