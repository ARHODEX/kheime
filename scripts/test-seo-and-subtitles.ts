import assert from 'node:assert/strict';
import type { Request } from 'express';
import { GEMINI_MODEL_CATALOG } from '../src/shared/geminiModels';
import { validateGeminiModelId } from '../lib/services/geminiSettings';
import { slugifyLyricPhraseUnicode } from '../src/shared/seoSlug';
import {
  extractInteractionJson,
  extractInteractionText,
} from '../lib/services/geminiTextExecutor';
import {
  shouldRunFlashLiteAlignment,
  splitTranscriptDeterministicallyToTimedLines,
} from '../lib/services/aiLyrics/geminiAudioEngine';
import {
  ensureCompleteVersionLabel,
  extractDeterministicFocusLyrics,
  extractPlainLyricsFromEntry,
  mergePreservingLockedEntries,
  saveFocusLyricSeoDoc,
  invalidateFocusLyricSeoCache,
  type FocusLyricSeoDoc,
} from '../lib/services/focusLyricSeo';
import {
  buildUniversalShareLinks,
  ensureTrackShareCode,
  invalidateUniversalShareCache,
} from '../lib/services/universalShare';
import {
  isAllowedSubtitleUrl,
  normalizeSubtitleLines,
  parseLrcToSyncedLines,
  parseSrtToSyncedLines,
  parseTimedTextXmlToSyncedLines,
  parseVttToSyncedLines,
  parseYouTubeJson3ToSyncedLines,
  synthesizeLrcFromLines,
} from '../lib/services/subtitleSearchService';
import {
  injectSeoIntoHtml,
  invalidateSeoSettingsCache,
  resolveSsrSeoMeta,
} from '../lib/services/seoService';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

function createMemoryStore(initialDocs: Record<string, unknown> = {}): MontiboxDataStore {
  const docs = new Map<string, unknown>(Object.entries(initialDocs));
  return {
    async loadAppDocument<T>(id: string): Promise<T | null> {
      return (docs.has(id) ? (docs.get(id) as T) : null);
    },
    async saveAppDocument(id: string, data: unknown): Promise<void> {
      docs.set(id, data);
    },
  } as unknown as MontiboxDataStore;
}

function fakeReq(pathname: string): Request {
  return {
    path: pathname,
    protocol: 'https',
    headers: { host: 'web.khime.app' },
    get: (k: string) => (k.toLowerCase() === 'host' ? 'web.khime.app' : undefined),
  } as unknown as Request;
}

async function runTests() {
  console.log('=== Testing Free Models, 2-Stage Transcribe, /s/<code> Persian SEO, Subtitles & AI Parsing ===');

  // 1. Free-tier Gemini models ONLY (zero paidTier: true models in catalog, deprecated paid IDs rejected)
  const paidGemini = GEMINI_MODEL_CATALOG.filter((m) => m.provider === 'gemini' && m.paidTier === true);
  assert.equal(paidGemini.length, 0, 'Catalog must contain ZERO paid-tier Gemini models');
  assert.ok(
    GEMINI_MODEL_CATALOG.some((m) => m.id === 'gemini-3.5-flash-lite'),
    'gemini-3.5-flash-lite must remain available',
  );
  assert.ok(
    GEMINI_MODEL_CATALOG.some((m) => m.id === 'gemini-3.5-transcribe'),
    'gemini-3.5-transcribe must remain available',
  );
  assert.throws(() => validateGeminiModelId('gemini-4-neon'), 'Paid model gemini-4-neon must be rejected');
  assert.throws(() => validateGeminiModelId('gemini-4-carbon'), 'Paid model gemini-4-carbon must be rejected');
  assert.throws(() => validateGeminiModelId('lyria-4'), 'Paid model lyria-4 must be rejected');
  console.log('PASS 1: Free-tier Gemini model catalog enforced & paid models blocked');

  // 2. extractInteractionText & extractInteractionJson (supports output_text, steps blocks, markdown JSON fences)
  const fromSteps = extractInteractionText({
    steps: [
      { role: 'user', content: [{ type: 'text', text: 'ignore user prompt' }] },
      { role: 'model', content: [{ type: 'text', text: '```json\n{"entries":[{"phrase":"سلام"}]}\n```' }] },
    ],
  });
  const parsedFromSteps = extractInteractionJson<{ entries: Array<{ phrase: string }> }>({
    steps: [{ role: 'model', content: [{ type: 'text', text: fromSteps }] }],
  });
  assert.equal(parsedFromSteps.entries[0].phrase, 'سلام');
  assert.throws(() => extractInteractionJson({ output_text: '' }), 'Empty output must throw');
  console.log('PASS 2: extractInteractionText/Json parses nested steps blocks & markdown fences');

  // 3. Two-stage gemini-3.5-transcribe detection & deterministic acoustic fallback splitter
  const longParagraphs = [
    'سیاهی می‌گیره تمام دنیا رو باید فراموش کرد در این شب‌های تاریک که صدای زنگ کاروان می‌آید از دشت نینوا.',
    'هرمله دنبال منه تو این کوچه پس‌کوچه‌های غم‌انگیز و چشم امیدم به نگاه مهربان توست ای مولا و سرور من.',
    'برای ایران قوی باید برخاست از میان طوفان و باران اشک می‌بارد بر خاک سرخ کربلا تا روز قیامت.',
  ].join('\n');
  const naiveParsed = {
    segments: longParagraphs.split('\n').map((t, i) => ({
      text: t,
      approxStartSec: i * 60,
      approxEndSec: (i + 1) * 60,
      confidence: 0.8,
      status: 'recognized' as const,
    })),
  };
  assert.equal(
    shouldRunFlashLiteAlignment(longParagraphs, naiveParsed, 180),
    true,
    '3 giant paragraphs on a 180s song MUST trigger Stage 2 Flash Lite alignment',
  );
  const splitOut = splitTranscriptDeterministicallyToTimedLines(
    longParagraphs,
    180,
    [
      { startSec: 5, endSec: 55 },
      { startSec: 65, endSec: 120 },
      { startSec: 130, endSec: 175 },
    ],
    'fa',
  );
  assert.ok(splitOut.segments.length >= 6, `Expected >=6 timed lines, got ${splitOut.segments.length}`);
  assert.ok(splitOut.segments[0].approxStartSec >= 5, 'First segment must respect acoustic vocal window start');
  for (let i = 1; i < splitOut.segments.length; i += 1) {
    assert.ok(
      splitOut.segments[i].approxStartSec >= splitOut.segments[i - 1].approxStartSec,
      'Timestamps must be monotonically increasing',
    );
  }
  console.log('PASS 3: 2-stage gemini-3.5-transcribe alignment trigger & acoustic splitter verified');

  // 4. Unicode Persian/Arabic/TR/AZ lyric phrase slugs (NO Finglish!) + XSS safety
  const faSlug = slugifyLyricPhraseUnicode('سیاهی می‌گیره، تمام دنیا رو! <script>alert(1)</script>');
  assert.ok(faSlug.includes('سیاهی'), 'Persian phrase slug must stay Persian, never Finglish');
  assert.ok(faSlug.includes('تمام-دنیا'), 'Spaces must become hyphens');
  assert.ok(!faSlug.includes('<') && !faSlug.includes('>'), 'Must strip HTML/XSS chars');
  assert.ok(slugifyLyricPhraseUnicode('اللَّهُمَّ رَبَّ النُّورِ').includes('اللَّهُمَّ'), 'Arabic tashkeel preserved');
  assert.ok(slugifyLyricPhraseUnicode('Journey to Karbala!').includes('Journey-to-Karbala'), 'English lyrics stay English');
  console.log('PASS 4: Unicode lyric phrase slugs preserve original script & strip unsafe chars');

  // 5. ensureCompleteVersionLabel idempotency & pipe placement
  assert.equal(
    ensureCompleteVersionLabel('نوحه علمدار — محمود کریمی | خیمه'),
    'نوحه علمدار — محمود کریمی (نسخه کامل) | خیمه',
  );
  assert.equal(
    ensureCompleteVersionLabel('نوحه علمدار (نسخه کامل) | خیمه'),
    'نوحه علمدار (نسخه کامل) | خیمه',
  );
  console.log('PASS 5: ensureCompleteVersionLabel is deterministic & idempotent');

  // 6. Focus Lyric Extractor supports text, rawLrc, syncedLines & Persian slugs
  const lrcOnly = extractPlainLyricsFromEntry({ rawLrc: '[00:10.00]هرمله دنبال منه\n[00:20.00]برای ایران قوی' });
  assert.ok(lrcOnly.lyricsText.includes('هرمله دنبال منه'), 'Must extract plain text from rawLrc');

  const sampleTrack = {
    trackId: 'trk_karbala_01',
    path: 'audio/karbala.mp3',
    title: 'علمدار حرم',
    artist: 'محمود کریمی',
    lyricsSlug: 'alamdar-haram',
  };
  const sampleLyrics = [
    'یا حسین یا حسین',
    'یا حسین',
    'سیاهی می گیره تمام دنیا رو باید فراموش کرد',
    'هرمله دنبال منه تو این شبهای تاریک',
    'اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ وَ رَبَّ الْكُرْسِيِّ الرَّفِيعِ',
    'برای ایران قوی باید برخاست از میان طوفان',
    'چشم امیدم به نگاه مهربان توست ای مولا',
    'شب‌های دلتنگی دوباره یاد تو زنده می‌شود',
    'صدای زنگ کاروان می‌آید از دشت نینوا',
  ].join('\n');

  const store = createMemoryStore({
    seo_settings: {
      version: 1,
      updatedAt: Date.now(),
      siteUrl: 'https://web.khime.app',
      siteName: 'خیمه',
    },
  });
  invalidateUniversalShareCache();
  const shareCode = await ensureTrackShareCode(store, sampleTrack);
  assert.ok(/^[A-HJ-NP-Z2-9]{6,12}$/.test(shareCode), 'Must generate valid short shareCode');
  const shareLinks = buildUniversalShareLinks({
    origin: 'https://web.khime.app',
    record: {
      code: shareCode,
      targetKey: `track:${sampleTrack.trackId}`,
      kind: 'track',
      trackId: sampleTrack.trackId,
      slug: sampleTrack.lyricsSlug,
      createdAt: Date.now(),
    },
  });
  assert.equal(
    shareLinks.canonicalUrl,
    `https://web.khime.app/s/${shareCode}`,
    'Canonical track URL in universalShare must be /s/<code> (NOT /track/...)',
  );

  const group = extractDeterministicFocusLyrics({
    track: { ...sampleTrack, shareCode },
    lyricsText: sampleLyrics,
    siteName: 'خیمه',
  });
  assert.ok(group.entries.length >= 4 && group.entries.length <= 6);
  assert.ok(
    group.entries.some((e) => /[\u0600-\u06FF]/.test(e.lyricSlug)),
    'Focus lyric slugs must contain real Persian/Arabic script (no Finglish)',
  );
  assert.ok(
    !group.entries.some((e) => e.phrase === 'یا حسین' || e.phrase === 'یا حسین یا حسین'),
    'Must filter out pure chant filler lines',
  );
  assert.ok(group.entries.every((e) => e.seoTitle.includes('(نسخه کامل)')));

  const lockedEntry = { ...group.entries[0], seoTitle: 'عنوان قفل‌شده (نسخه کامل)', manualLocked: true, source: 'manual' as const };
  const merged = mergePreservingLockedEntries({ ...group, entries: [lockedEntry] }, group);
  assert.equal(merged.entries.find((e) => e.lyricSlug === lockedEntry.lyricSlug)?.manualLocked, true);
  console.log('PASS 6: Focus lyric extractor, Persian slugs, shareCode & lock preservation verified');

  // 7. Unified /s/<shareCode> & /s/<shareCode>/<persian-lyric> SSR canonical + XSS + no og:audio
  invalidateSeoSettingsCache();
  invalidateFocusLyricSeoCache();
  const focusDoc: FocusLyricSeoDoc = {
    version: 1,
    updatedAt: Date.now(),
    groups: { [group.trackKey]: group },
  };
  await saveFocusLyricSeoDoc(store, focusDoc);

  const xssTrack = { ...sampleTrack, title: 'علمدار <script>alert(1)</script>' };
  const deps = {
    store,
    getMusicIndex: () => [xssTrack],
    loadLyricsDoc: async () => ({ entries: { [sampleTrack.path]: { text: sampleLyrics } } }),
  };

  const indexSelfEntry = group.entries.find((e) => e.status === 'index_self')!;
  const selfMeta = await resolveSsrSeoMeta(
    fakeReq(`/s/${shareCode}/${encodeURIComponent(indexSelfEntry.lyricSlug)}`),
    deps,
  );
  assert.equal(
    selfMeta.canonicalUrl,
    `https://web.khime.app/s/${shareCode}/${encodeURIComponent(indexSelfEntry.lyricSlug)}`,
    'Curated index_self lyric phrase must self-canonicalize at /s/<code>/<فارسی>',
  );
  assert.ok(!selfMeta.canonicalUrl.includes('/track/'), 'Canonical URL must never use /track/');

  const parentMeta = await resolveSsrSeoMeta(
    fakeReq(`/s/${shareCode}/${encodeURIComponent('یک-بیت-اضافی-ثبت-نشده')}`),
    deps,
  );
  assert.equal(
    parentMeta.canonicalUrl,
    `https://web.khime.app/s/${shareCode}`,
    'Uncurated extra lyric URL must point canonical to parent /s/<code>',
  );

  const injected = injectSeoIntoHtml('<html><head><title>old</title></head><body></body></html>', parentMeta);
  assert.ok(!injected.includes('<script>alert(1)</script>'), 'Must escape XSS payloads');
  assert.ok(!injected.includes('og:audio'), 'Must never expose og:audio');
  console.log('PASS 7: Unified /s/<code> SSR canonical, Persian lyric self-canonical, XSS & zero og:audio verified');

  // 8. Subtitle parsers & SSRF allowlist
  const srt = `1\n00:00:10,500 --> 00:00:14,000\nسلام بر حسین\n\n2\n00:00:11,000 --> 00:00:14,500\nسلام بر حسین\n\n3\n00:00:15,250 --> 00:00:19,000\nاللَّهُمَّ رَبَّ النُّورِ\n`;
  assert.equal(normalizeSubtitleLines(parseSrtToSyncedLines(srt)).length, 2);
  assert.equal(parseVttToSyncedLines(`WEBVTT\n\n00:01:02.300 --> 00:01:06.000\n<i>یا علمدار کربلا</i>\n`)[0].time, 62.3);
  assert.equal(parseLrcToSyncedLines(`[00:12.50][01:05.00]هرمله دنبال منه\n`).length, 2);
  assert.equal(parseYouTubeJson3ToSyncedLines(JSON.stringify({ events: [{ tStartMs: 4200, segs: [{ utf8: 'ایران' }] }] }))[0].time, 4.2);
  assert.equal(parseTimedTextXmlToSyncedLines(`<transcript><text start="8.5" dur="3.1">چشم امیدم &amp; توست</text></transcript>`)[0].text, 'چشم امیدم & توست');
  assert.ok(synthesizeLrcFromLines(normalizeSubtitleLines(parseSrtToSyncedLines(srt))).includes('[00:10.50]سلام بر حسین'));
  assert.equal(isAllowedSubtitleUrl('https://lrclib.net/api/get/123'), true);
  assert.equal(isAllowedSubtitleUrl('http://lrclib.net/api/get/123'), false);
  assert.equal(isAllowedSubtitleUrl('https://127.0.0.1/secret'), false);
  assert.equal(isAllowedSubtitleUrl('https://169.254.169.254/latest/meta-data/'), false);
  console.log('PASS 8: Multi-platform subtitle parsers & SSRF allowlist verified');

  console.log('ALL TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
