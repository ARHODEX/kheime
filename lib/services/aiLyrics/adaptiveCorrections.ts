import crypto from 'crypto';
import type { MontiboxDataStore } from '../../persistence/montiboxDataStore';
import { atomicMutateAppDocument } from '../../persistence/atomicDocHelper';
import type { StudioLyricSegment, TrackLanguageSelection } from '../../../src/shared/aiLyricsTypes';
import { identifySegmentLanguage } from './multilingualEngine';

export const ADAPTIVE_CORRECTIONS_DOC_ID = 'ai_lyrics_adaptive_corrections';
const MAX_RULES = 250;
const MAX_TRACK_KEYS_PER_RULE = 10;
const MAX_PROMPT_RULES = 25;
const MAX_DIFF_WORDS = 4;
const MAX_DIFF_CHARS = 40;

export type AdaptiveRuleLang = 'fa' | 'ar' | 'tr' | 'az';

export interface AdaptiveCorrectionRule {
  id: string;
  lang: AdaptiveRuleLang;
  wrong: string;
  right: string;
  count: number;
  trackKeys: string[];
  enabled: boolean;
  lastSeenAt: number;
  lastBy: string;
}

export interface AdaptiveCorrectionsDoc {
  version: 1;
  updatedAt: number;
  rules: AdaptiveCorrectionRule[];
}

export interface ShortWordDiff {
  wrong: string;
  right: string;
}

const VALID_RULE_LANGS = new Set<AdaptiveRuleLang>(['fa', 'ar', 'tr', 'az']);

function isAdaptiveRuleLang(lang: unknown): lang is AdaptiveRuleLang {
  return typeof lang === 'string' && VALID_RULE_LANGS.has(lang as AdaptiveRuleLang);
}

function emptyDoc(): AdaptiveCorrectionsDoc {
  return {
    version: 1,
    updatedAt: Date.now(),
    rules: [],
  };
}

function collapseSpaces(raw: string): string {
  return String(raw || '')
    .replace(/[^\S\r\n]+/g, ' ')
    .trim();
}

function stripOuterPunctuation(raw: string): string {
  return raw
    .replace(/^[«»"'`.,;:!?؟،؛()[\]{}…\-—–_]+/g, '')
    .replace(/[«»"'`.,;:!?؟،؛()[\]{}…\-—–_]+$/g, '')
    .trim();
}

function stripComparable(raw: string): string {
  return stripOuterPunctuation(raw)
    .replace(/[\s\u200c\u200f\u200e.,;:!?؟،؛«»"'`…\-—–_()[\]{}]/g, '')
    .toLowerCase();
}

function normalizeTokenForMatch(raw: string): string {
  return stripOuterPunctuation(raw).toLowerCase();
}

function tokenCharSimilarity(a: string, b: string): number {
  const s1 = stripComparable(a);
  const s2 = stripComparable(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const set1 = new Set(s1.split(''));
  const set2 = new Set(s2.split(''));
  let inter = 0;
  for (const ch of set1) {
    if (set2.has(ch)) inter += 1;
  }
  const union = set1.size + set2.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Extracts ONLY concise, safe word/short-phrase substitutions (1–4 words, <=40 chars)
 * from a single edited lyric line. Intentionally rejects full-line rewrites so lyric
 * verses NEVER leak across tracks.
 */
export function extractShortWordDiffs(originalText: string, correctedText: string): ShortWordDiff[] {
  const origClean = collapseSpaces(originalText);
  const corrClean = collapseSpaces(correctedText);
  if (!origClean || !corrClean || origClean === corrClean) return [];

  const origWords = origClean.split(' ').filter(Boolean);
  const corrWords = corrClean.split(' ').filter(Boolean);
  if (!origWords.length || !corrWords.length) return [];

  // Trim longest matching prefix
  let prefix = 0;
  while (
    prefix < origWords.length &&
    prefix < corrWords.length &&
    origWords[prefix] === corrWords[prefix]
  ) {
    prefix += 1;
  }

  // Trim longest matching suffix (without crossing prefix)
  let suffix = 0;
  while (
    suffix < origWords.length - prefix &&
    suffix < corrWords.length - prefix &&
    origWords[origWords.length - 1 - suffix] === corrWords[corrWords.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const wrongSlice = origWords.slice(prefix, origWords.length - suffix);
  const rightSlice = corrWords.slice(prefix, corrWords.length - suffix);

  if (!wrongSlice.length || !rightSlice.length) return [];
  if (wrongSlice.length > MAX_DIFF_WORDS || rightSlice.length > MAX_DIFF_WORDS) return [];

  // Guard against leaking full lines / verses into global memory
  if (origWords.length >= 6 && wrongSlice.length / origWords.length > 0.55) {
    return [];
  }
  if (corrWords.length >= 6 && rightSlice.length / corrWords.length > 0.55) {
    return [];
  }
  // Even for 4–5 word lines, reject replacing the entire line wholesale
  if (origWords.length >= 4 && prefix === 0 && suffix === 0) {
    return [];
  }

  const wrong = stripOuterPunctuation(wrongSlice.join(' '));
  const right = stripOuterPunctuation(rightSlice.join(' '));
  if (!wrong || !right) return [];
  if (wrong.length > MAX_DIFF_CHARS || right.length > MAX_DIFF_CHARS) return [];
  if (wrong === right) return [];

  // Ignore pure punctuation-only edits (keep ZWNJ/space merges like "می آیم" → "می‌آیم"!)
  const wrongNoPunct = stripOuterPunctuation(wrong).replace(/[.,;:!?؟،؛«»"'`…\-—–_()[\]{}]/g, '');
  const rightNoPunct = stripOuterPunctuation(right).replace(/[.,;:!?؟،؛«»"'`…\-—–_()[\]{}]/g, '');
  if (!wrongNoPunct || !rightNoPunct || wrongNoPunct === rightNoPunct) return [];

  // Reject unrelated 3–4 word phrase rewrites
  if (wrongSlice.length >= 3 && tokenCharSimilarity(wrong, right) < 0.35) {
    return [];
  }

  // Reject pure digits / timestamps
  if (/^[\d:.,\s\-۰-۹]+$/.test(wrong) && /^[\d:.,\s\-۰-۹]+$/.test(right)) {
    return [];
  }

  return [{ wrong, right }];
}

function makeRuleId(lang: AdaptiveRuleLang, wrong: string, right: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${lang}::${normalizeTokenForMatch(wrong)}::${normalizeTokenForMatch(right)}`)
    .digest('hex')
    .slice(0, 12);
  return `adp_${lang}_${hash}`;
}

function normalizeDoc(raw: unknown): AdaptiveCorrectionsDoc {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<AdaptiveCorrectionsDoc>) : null;
  if (!obj || obj.version !== 1 || !Array.isArray(obj.rules)) {
    return emptyDoc();
  }
  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    rules: obj.rules.filter(
      (r): r is AdaptiveCorrectionRule =>
        Boolean(r) &&
        typeof r.id === 'string' &&
        isAdaptiveRuleLang(r.lang) &&
        typeof r.wrong === 'string' &&
        typeof r.right === 'string' &&
        r.wrong.length > 0 &&
        r.right.length > 0,
    ),
  };
}

function sortRules(rules: AdaptiveCorrectionRule[]): AdaptiveCorrectionRule[] {
  return [...rules].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.lastSeenAt - a.lastSeenAt;
  });
}

function resolveSegmentRuleLang(
  prevSeg: StudioLyricSegment,
  nextSeg: StudioLyricSegment,
): AdaptiveRuleLang | null {
  if (isAdaptiveRuleLang(nextSeg.language)) return nextSeg.language;
  if (isAdaptiveRuleLang(prevSeg.language)) return prevSeg.language;
  const det = identifySegmentLanguage(nextSeg.text);
  if (!det || det.isCodeSwitched || det.uncertain) return null;
  return isAdaptiveRuleLang(det.language) ? det.language : null;
}

/**
 * Records concise language-scoped word corrections learned from an operator save.
 * Safe to invoke inside a non-fatal try/catch after saving a draft.
 */
export async function recordAdaptiveCorrectionsFromDiff(
  store: MontiboxDataStore,
  trackKey: string,
  prevSegments: StudioLyricSegment[],
  nextSegments: StudioLyricSegment[],
  actor: string,
): Promise<{ added: number; incremented: number }> {
  const prevById = new Map(prevSegments.map((s) => [s.id, s]));
  const pending: Array<{ lang: AdaptiveRuleLang; wrong: string; right: string }> = [];

  for (const nextSeg of nextSegments) {
    if (nextSeg.status === 'instrumental') continue;
    const prevSeg = prevById.get(nextSeg.id);
    if (!prevSeg || prevSeg.status === 'instrumental') continue;
    if (collapseSpaces(prevSeg.text) === collapseSpaces(nextSeg.text)) continue;

    const lang = resolveSegmentRuleLang(prevSeg, nextSeg);
    if (!lang) continue;

    const diffs = extractShortWordDiffs(prevSeg.text, nextSeg.text);
    for (const d of diffs) {
      pending.push({ lang, wrong: d.wrong, right: d.right });
    }
  }

  if (!pending.length) {
    return { added: 0, incremented: 0 };
  }

  const now = Date.now();
  const cleanTrackKey = String(trackKey || '').trim().slice(0, 220);

  return atomicMutateAppDocument<AdaptiveCorrectionsDoc, { added: number; incremented: number }>(
    store,
    ADAPTIVE_CORRECTIONS_DOC_ID,
    (currentRaw) => {
      const doc = normalizeDoc(currentRaw);
      const byId = new Map(doc.rules.map((r) => [r.id, r]));
      let added = 0;
      let incremented = 0;

      for (const item of pending) {
        const id = makeRuleId(item.lang, item.wrong, item.right);
        const existing = byId.get(id);
        if (existing) {
          existing.count += 1;
          existing.lastSeenAt = now;
          existing.lastBy = actor;
          existing.right = item.right;
          if (cleanTrackKey && !existing.trackKeys.includes(cleanTrackKey)) {
            existing.trackKeys.unshift(cleanTrackKey);
            if (existing.trackKeys.length > MAX_TRACK_KEYS_PER_RULE) {
              existing.trackKeys.length = MAX_TRACK_KEYS_PER_RULE;
            }
          }
          incremented += 1;
        } else {
          const rule: AdaptiveCorrectionRule = {
            id,
            lang: item.lang,
            wrong: item.wrong,
            right: item.right,
            count: 1,
            trackKeys: cleanTrackKey ? [cleanTrackKey] : [],
            enabled: true,
            lastSeenAt: now,
            lastBy: actor,
          };
          byId.set(id, rule);
          doc.rules.push(rule);
          added += 1;
        }
      }

      if (doc.rules.length > MAX_RULES) {
        // Keep enabled + highest count + most recent rules
        doc.rules.sort((a, b) => {
          if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
          if (b.count !== a.count) return b.count - a.count;
          return b.lastSeenAt - a.lastSeenAt;
        });
        doc.rules.length = MAX_RULES;
      }

      doc.updatedAt = now;
      return {
        next: doc,
        result: { added, incremented },
        write: added > 0 || incremented > 0,
      };
    },
  );
}

/**
 * Loads concise, strictly language-scoped learned rules for Gemini prompt guidance.
 * Returns empty string for 'auto' or undefined store so cross-language contamination never happens.
 */
export async function loadAdaptiveCorrectionsPromptContext(
  store: MontiboxDataStore | undefined,
  lang: TrackLanguageSelection | AdaptiveRuleLang | undefined,
): Promise<string> {
  if (!store || !isAdaptiveRuleLang(lang)) return '';
  try {
    const raw = await store.loadAppDocument<AdaptiveCorrectionsDoc | null>(ADAPTIVE_CORRECTIONS_DOC_ID);
    const doc = normalizeDoc(raw);
    const matching = sortRules(doc.rules.filter((r) => r.enabled && r.lang === lang)).slice(0, MAX_PROMPT_RULES);
    if (!matching.length) return '';

    const lines = [
      `Learned operator spelling/morphology preferences for "${lang}" (apply ONLY when you genuinely hear the word sung in this clip — NEVER invent or force unrelated words):`,
      ...matching.map((r) => `- Avoid "${r.wrong}" → prefer "${r.right}"`),
    ];
    return lines.join('\n');
  } catch {
    return '';
  }
}

export async function listAdaptiveCorrectionRules(
  store: MontiboxDataStore,
  lang?: string,
): Promise<AdaptiveCorrectionRule[]> {
  const raw = await store.loadAppDocument<AdaptiveCorrectionsDoc | null>(ADAPTIVE_CORRECTIONS_DOC_ID);
  const doc = normalizeDoc(raw);
  const filtered = isAdaptiveRuleLang(lang) ? doc.rules.filter((r) => r.lang === lang) : doc.rules;
  return sortRules(filtered);
}

export async function deleteAdaptiveCorrectionRule(
  store: MontiboxDataStore,
  ruleId: string,
): Promise<{ deleted: boolean }> {
  const cleanId = String(ruleId || '').trim();
  if (!cleanId) return { deleted: false };
  return atomicMutateAppDocument<AdaptiveCorrectionsDoc, { deleted: boolean }>(
    store,
    ADAPTIVE_CORRECTIONS_DOC_ID,
    (currentRaw) => {
      const doc = normalizeDoc(currentRaw);
      const before = doc.rules.length;
      doc.rules = doc.rules.filter((r) => r.id !== cleanId);
      const deleted = doc.rules.length < before;
      if (deleted) doc.updatedAt = Date.now();
      return { next: doc, result: { deleted }, write: deleted };
    },
  );
}

export async function toggleAdaptiveCorrectionRule(
  store: MontiboxDataStore,
  ruleId: string,
  enabled?: boolean,
): Promise<{ rule: AdaptiveCorrectionRule | null }> {
  const cleanId = String(ruleId || '').trim();
  if (!cleanId) return { rule: null };
  return atomicMutateAppDocument<AdaptiveCorrectionsDoc, { rule: AdaptiveCorrectionRule | null }>(
    store,
    ADAPTIVE_CORRECTIONS_DOC_ID,
    (currentRaw) => {
      const doc = normalizeDoc(currentRaw);
      const target = doc.rules.find((r) => r.id === cleanId) || null;
      if (!target) return { next: doc, result: { rule: null }, write: false };
      target.enabled = typeof enabled === 'boolean' ? enabled : !target.enabled;
      doc.updatedAt = Date.now();
      return { next: doc, result: { rule: target }, write: true };
    },
  );
}
