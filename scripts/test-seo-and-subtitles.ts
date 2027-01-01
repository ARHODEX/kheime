import assert from 'node:assert/strict';
import type { Request } from 'express';
import {
  ensureCompleteVersionLabel,
  extractDeterministicFocusLyrics,
  mergePreservingLockedEntries,
  saveFocusLyricSeoDoc,
  invalidateFocusLyricSeoCache,
  type FocusLyricSeoDoc,
} from '../lib/services/focusLyricSeo';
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
  console.log('=== Testing Focus Lyric SEO & Multi-Platform Timed Subtitles ===');

  // 1. ensureCompleteVersionLabel idempotency & pipe placement
  assert.equal(
    ensureCompleteVersionLabel('نوحه علمدار — محمود کریمی | خیمه'),
    'نوحه علمدار — محمود کریمی (نسخه کامل) | خیمه',
  );
  assert.equal(
    ensureCompleteVersionLabel('نوحه علمدار (نسخه کامل) | خیمه'),
    'نوحه علمدار (نسخه کامل) | خیمه',
  );
  assert.equal(ensureCompleteVersionLabel('شنیدن نوا'), 'شنیدن نوا (نسخه کامل)');
  console.log('PASS 1: ensureCompleteVersionLabel is deterministic & idempotent');

  // 2. Deterministic Focus Lyric Extractor (dedup, chant filtering, ZWNJ, Arabic tashkeel)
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
    'سیاهی می‌گیره تمام دنیا رو باید فراموش کرد',
    'هرمله دنبال منه تو این شبهای تاریک',
    'اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ وَ رَبَّ الْكُرْسِيِّ الرَّفِيعِ',
    'برای ایران قوی باید برخاست از میان طوفان',
    'چشم امیدم به نگاه مهربان توست ای مولا',
    'شب‌های دلتنگی دوباره یاد تو زنده می‌شود',
    'صدای زنگ کاروان می‌آید از دشت نینوا',
    'باران اشک می‌بارد بر خاک سرخ کربلا',
  ].join('\n');

  const group = extractDeterministicFocusLyrics({
    track: sampleTrack,
    lyricsText: sampleLyrics,
    syncedLines: [
      { time: 12.5, text: 'سیاهی می گیره تمام دنیا رو باید فراموش کرد' },
      { time: 24.0, text: 'هرمله دنبال منه تو این شبهای تاریک' },
      { time: 38.2, text: 'اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ وَ رَبَّ الْكُرْسِيِّ الرَّفِيعِ' },
      { time: 52.0, text: 'برای ایران قوی باید برخاست از میان طوفان' },
      { time: 65.0, text: 'چشم امیدم به نگاه مهربان توست ای مولا' },
      { time: 79.0, text: 'شب‌های دلتنگی دوباره یاد تو زنده می‌شود' },
      { time: 92.0, text: 'صدای زنگ کاروان می‌آید از دشت نینوا' },
    ],
    siteName: 'خیمه',
  });

  assert.ok(group.entries.length >= 4 && group.entries.length <= 6, 'Should extract 4–6 entries');
  assert.ok(
    !group.entries.some((e) => e.phrase === 'یا حسین' || e.phrase === 'یا حسین یا حسین'),
    'Must filter out pure chant filler lines',
  );
  const arabicCheckGroup = extractDeterministicFocusLyrics({
    track: sampleTrack,
    lyricsText: [
      'یا حسین یا حسین',
      'اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ وَ رَبَّ الْكُرْسِيِّ الرَّفِيعِ',
      'سیاهی می گیره تمام دنیا رو باید فراموش کرد',
    ].join('\n'),
    siteName: 'خیمه',
  });
  const arabicEntry = arabicCheckGroup.entries.find((e) => e.phrase.includes('اللَّهُمَّ'));
  assert.ok(arabicEntry, 'Must preserve Arabic tashkeel without stripping diacritics');
  assert.ok(
    group.entries.length >= 4 && group.entries.length <= 6,
    'Should extract 4–6 entries',
  );
  const slugs = new Set(group.entries.map((e) => e.lyricSlug));
  assert.equal(slugs.size, group.entries.length, 'All lyric slugs must be unique');
  assert.ok(
    group.entries.every((e) => e.seoTitle.includes('(نسخه کامل)')),
    'Every entry title must contain (نسخه کامل)',
  );
  assert.equal(
    group.entries.filter((e) => e.status === 'index_self').length,
    Math.min(5, group.entries.length),
    'Top <=5 entries marked index_self',
  );
  assert.ok(
    group.entries.slice(5).every((e) => e.status === 'canonical_parent'),
    'Overflow entries marked canonical_parent',
  );
  console.log('PASS 2: extractDeterministicFocusLyrics filters, preserves tashkeel, and enforces status caps');

  // 3. mergePreservingLockedEntries strictly preserves admin locks
  const lockedEntry = {
    ...group.entries[0],
    seoTitle: 'عنوان قفل‌شده ادمین (نسخه کامل) | خیمه',
    manualLocked: true,
    source: 'manual' as const,
  };
  const merged = mergePreservingLockedEntries(
    { ...group, entries: [lockedEntry, ...group.entries.slice(1)] },
    group,
  );
  const foundLocked = merged.entries.find((e) => e.lyricSlug === lockedEntry.lyricSlug);
  assert.equal(foundLocked?.seoTitle, lockedEntry.seoTitle);
  assert.equal(foundLocked?.manualLocked, true);
  console.log('PASS 3: mergePreservingLockedEntries preserves manualLocked admin edits');

  // 4. Multi-format subtitle parsers & rolling caption dedup
  const srt = `1\n00:00:10,500 --> 00:00:14,000\nسلام بر حسین\n\n2\n00:00:11,000 --> 00:00:14,500\nسلام بر حسین\n\n3\n00:00:15,250 --> 00:00:19,000\nاللَّهُمَّ رَبَّ النُّورِ\n`;
  const srtLines = normalizeSubtitleLines(parseSrtToSyncedLines(srt));
  assert.equal(srtLines.length, 2, 'Rolling duplicate within 2.2s must be deduped');
  assert.equal(srtLines[0].time, 10.5);
  assert.ok(srtLines[1].text.includes('اللَّهُمَّ'), 'Arabic diacritics preserved in subtitle normalization');

  const vtt = `WEBVTT\n\n00:01:02.300 --> 00:01:06.000\n<i>یا علمدار کربلا</i>\n`;
  assert.equal(parseVttToSyncedLines(vtt)[0].time, 62.3);

  const lrc = `[00:12.50][01:05.00]هرمله دنبال منه\n`;
  const lrcLines = parseLrcToSyncedLines(lrc);
  assert.equal(lrcLines.length, 2, 'Multi-tag LRC lines expand cleanly');
  assert.equal(lrcLines[1].time, 65);

  const json3 = JSON.stringify({
    events: [{ tStartMs: 4200, segs: [{ utf8: 'برای ایران قوی' }] }],
  });
  assert.equal(parseYouTubeJson3ToSyncedLines(json3)[0].time, 4.2);

  const xml = `<transcript><text start="8.5" dur="3.1">چشم امیدم &amp; توست</text></transcript>`;
  const xmlLines = parseTimedTextXmlToSyncedLines(xml);
  assert.equal(xmlLines[0].text, 'چشم امیدم & توست');

  const synthesized = synthesizeLrcFromLines(srtLines);
  assert.ok(synthesized.includes('[00:10.50]سلام بر حسین'));
  console.log('PASS 4: SRT/VTT/LRC/JSON3/XML parsers, dedup & LRC synthesis verified');

  // 5. SSRF protection allowlist
  assert.equal(isAllowedSubtitleUrl('https://lrclib.net/api/get/123'), true);
  assert.equal(isAllowedSubtitleUrl('https://www.youtube.com/watch?v=abc12345'), true);
  assert.equal(isAllowedSubtitleUrl('http://lrclib.net/api/get/123'), false, 'Reject plain HTTP');
  assert.equal(isAllowedSubtitleUrl('https://127.0.0.1/secret'), false, 'Reject loopback');
  assert.equal(isAllowedSubtitleUrl('https://169.254.169.254/latest/meta-data/'), false, 'Reject metadata IP');
  assert.equal(isAllowedSubtitleUrl('https://10.0.0.1/internal'), false, 'Reject RFC1918');
  assert.equal(isAllowedSubtitleUrl('https://evil.example.com/payload'), false, 'Reject untrusted host');
  console.log('PASS 5: SSRF allowlist blocks HTTP, loopback, metadata IP, private IP & untrusted hosts');

  // 6. SSR SEO Meta + Anti-Duplicate Canonical + XSS escaping + no og:audio + BreadcrumbList
  const focusDoc: FocusLyricSeoDoc = {
    version: 1,
    updatedAt: Date.now(),
    groups: { [group.trackKey]: group },
  };
  const store = createMemoryStore({
    seo_settings: {
      version: 1,
      updatedAt: Date.now(),
      siteUrl: 'https://web.khime.app',
      siteName: 'خیمه',
    },
  });
  invalidateSeoSettingsCache();
  invalidateFocusLyricSeoCache();
  await saveFocusLyricSeoDoc(store, focusDoc);

  const xssTrack = {
    ...sampleTrack,
    title: 'علمدار <script>alert(1)</script>',
  };
  const deps = {
    store,
    getMusicIndex: () => [xssTrack],
    loadLyricsDoc: async () => ({ entries: { [sampleTrack.path]: { text: sampleLyrics } } }),
  };

  // Curated index_self lyric URL gets self-canonical
  const indexSelfEntry = group.entries.find((e) => e.status === 'index_self')!;
  const selfMeta = await resolveSsrSeoMeta(
    fakeReq(`/track/alamdar-haram/${encodeURIComponent(indexSelfEntry.lyricSlug)}`),
    deps,
  );
  assert.equal(
    selfMeta.canonicalUrl,
    `https://web.khime.app/track/alamdar-haram/${encodeURIComponent(indexSelfEntry.lyricSlug)}`,
  );
  assert.ok(selfMeta.title.includes('(نسخه کامل)'));
  assert.ok(selfMeta.robots.includes('index, follow'));
  const breadcrumbs = selfMeta.jsonLd.find((n) => n['@type'] === 'BreadcrumbList') as {
    itemListElement: unknown[];
  };
  assert.ok(breadcrumbs && breadcrumbs.itemListElement.length >= 3, 'BreadcrumbList includes lyric phrase');

  // Uncurated extra lyric URL returns canonical pointing to parent track
  const parentMeta = await resolveSsrSeoMeta(
    fakeReq('/track/alamdar-haram/some-random-uncurated-line'),
    deps,
  );
  assert.equal(parentMeta.canonicalUrl, 'https://web.khime.app/track/alamdar-haram');
  assert.ok(parentMeta.title.includes('(نسخه کامل)'));

  const injected = injectSeoIntoHtml('<html><head><title>old</title></head><body></body></html>', parentMeta);
  assert.ok(!injected.includes('<script>alert(1)</script>'), 'Must escape XSS payloads in HTML');
  assert.ok(!injected.includes('og:audio'), 'Must never expose og:audio scraper metadata');
  assert.ok(injected.includes('application/ld+json'), 'Must include JSON-LD schema');
  console.log('PASS 6: SSR SEO meta, anti-duplicate canonical, XSS escaping & zero og:audio verified');

  console.log('ALL SEO & SUBTITLE TESTS PASSED');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
