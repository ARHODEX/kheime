/**
 * Khime AI Lyrics Studio — Multilingual Transcription Benchmark Harness (Stage 4)
 *
 * Modes:
 *   1. Offline scorer verification (NO Gemini calls, NO fake accuracy claims):
 *      npx tsx scripts/benchmark-multilingual-lyrics.ts --offline-fixture
 *
 *   2. Real manifest evaluation (pre-generated hypotheses or live Gemini with real audio):
 *      npx tsx scripts/benchmark-multilingual-lyrics.ts --manifest /path/to/manifest.json [--live]
 *
 * Manifest JSON schema:
 *   Array<{
 *     id: string;
 *     language: 'ar' | 'tr' | 'az' | 'fa' | 'mixed';
 *     referenceText: string;
 *     hypothesisText?: string;       // used when not running --live
 *     audioPath?: string;            // required for --live
 *     title?: string;
 *     artist?: string;
 *     keyTerms?: string[];           // devotional vocabulary to track recall
 *     chunkBoundaries?: string[];    // phrases spanning chunk seams
 *   }>
 */
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import {
  DEVOTIONAL_LEXICON,
  checkLanguageOrthography,
  computeCer,
  computeWer,
  identifySegmentLanguage,
  normalizeTextForEval,
} from '../lib/services/aiLyrics/multilingualEngine';
import {
  buildOverlappingChunkPlan,
  extractAudioChunkFile,
  prepareAudioWorkspace,
} from '../lib/services/aiLyrics/audioProcessor';
import { extractLyricsChunkWithGemini } from '../lib/services/aiLyrics/geminiAudioEngine';

type LangBucket = 'ar' | 'tr' | 'az' | 'fa' | 'mixed';

interface BenchmarkItem {
  id: string;
  language: LangBucket;
  referenceText: string;
  hypothesisText?: string;
  audioPath?: string;
  title?: string;
  artist?: string;
  keyTerms?: string[];
  chunkBoundaries?: string[];
}

interface ItemReport {
  id: string;
  expectedLang: LangBucket;
  detectedLang: string;
  lidCorrect: boolean;
  wer: number;
  cer: number;
  subs: number;
  dels: number;
  ins: number;
  refWords: number;
  orthoIssues: string[];
  boundaryMisses: number;
  keyTermsTotal: number;
  keyTermsHit: number;
  durationMs?: number;
}

const OFFLINE_FIXTURES: BenchmarkItem[] = [
  {
    id: 'ar_iraqi_01',
    language: 'ar',
    referenceText: 'لبيك يا حسين يا أبا عبد الله في كربلاء عاشوراء',
    hypothesisText: 'لبيك يا حسين يا أبا عبد الله في كربلاء عاشوراء',
    keyTerms: ['لبيك يا حسين', 'كربلاء', 'عاشوراء'],
    chunkBoundaries: ['يا أبا عبد الله'],
  },
  {
    id: 'ar_corrupted_yeh_kaf_02',
    language: 'ar',
    referenceText: 'السلام عليك يا سيد الشهداء في كربلاء',
    hypothesisText: 'السلام علیک یا سید الشهداء فی کربلاء',
    keyTerms: ['السلام عليك', 'سيد الشهداء', 'كربلاء'],
    chunkBoundaries: ['سيد الشهداء'],
  },
  {
    id: 'ar_translated_to_fa_03',
    language: 'ar',
    referenceText: 'يا ليتنا كنا معكم فنفوز فوزا عظيما',
    hypothesisText: 'ای کاش ما هم با شما بودیم تا به رستگاری بزرگی برسیم',
    keyTerms: ['يا ليتنا كنا معكم'],
  },
  {
    id: 'tr_mersiye_01',
    language: 'tr',
    referenceText: 'Yüreğim yanıyor Kerbela için Hüseyin kardeş ağlama',
    hypothesisText: 'Yüreğim yanıyor Kerbela için Hüseyin kardeş ağlama',
    keyTerms: ['Yüreğim', 'Kerbela', 'Hüseyin'],
    chunkBoundaries: ['Kerbela için'],
  },
  {
    id: 'tr_lost_diacritics_02',
    language: 'tr',
    referenceText: 'Gözlerim ağlar şehitler için Fırat kenarında',
    hypothesisText: 'Gozlerim aglar sehitler icin Firat kenarinda',
    keyTerms: ['şehit', 'Fırat'],
  },
  {
    id: 'az_mersiye_01',
    language: 'az',
    referenceText: 'Mən sənə qurbanam ya Hüseyn Kərbəla qəribidir',
    hypothesisText: 'Mən sənə qurbanam ya Hüseyn Kərbəla qəribidir',
    keyTerms: ['Hüseyn', 'Kərbəla', 'qərib'],
    chunkBoundaries: ['ya Hüseyn'],
  },
  {
    id: 'az_normalized_to_tr_02',
    language: 'az',
    referenceText: 'Sənin üçün ağlaram məzlum Əbəlfəzl qardaşım',
    hypothesisText: 'Senin için ağlarım mazlum Ebelfezl kardeşim',
    keyTerms: ['Əbəlfəzl', 'məzlum'],
  },
  {
    id: 'fa_nohe_01',
    language: 'fa',
    referenceText: 'شب عاشورا و غم کربلا در خیمه‌گاه می‌سوزد دلم',
    hypothesisText: 'شب عاشورا و غم کربلا در خیمه‌گاه می‌سوزد دلم',
    keyTerms: ['عاشورا', 'کربلا', 'خیمه‌گاه'],
  },
  {
    id: 'mixed_fa_ar_01',
    language: 'mixed',
    referenceText: 'دلم تنگ کربلاست لبيك يا حسين يا أبا عبد الله',
    hypothesisText: 'دلم تنگ کربلاست لبيك يا حسين يا أبا عبد الله',
    keyTerms: ['لبيك يا حسين', 'كربلا'],
  },
];

function evaluateItem(item: BenchmarkItem, hypText: string, durationMs?: number): ItemReport {
  const werRes = computeWer(item.referenceText, hypText);
  const cerRes = computeCer(item.referenceText, hypText);
  const det = identifySegmentLanguage(hypText);
  const expectedLock = item.language === 'mixed' ? undefined : item.language;
  const ortho = checkLanguageOrthography(
    hypText,
    det,
    expectedLock,
    Boolean(expectedLock),
  );

  const normHyp = normalizeTextForEval(hypText);
  const terms =
    item.keyTerms && item.keyTerms.length > 0
      ? item.keyTerms
      : DEVOTIONAL_LEXICON.filter(
          (e) =>
            (item.language === 'mixed' || e.language === item.language) &&
            normalizeTextForEval(item.referenceText).includes(normalizeTextForEval(e.canonical)),
        ).map((e) => e.canonical);

  let keyTermsHit = 0;
  for (const t of terms) {
    if (normHyp.includes(normalizeTextForEval(t))) keyTermsHit += 1;
  }

  let boundaryMisses = 0;
  for (const b of item.chunkBoundaries || []) {
    if (!normHyp.includes(normalizeTextForEval(b))) boundaryMisses += 1;
  }

  return {
    id: item.id,
    expectedLang: item.language,
    detectedLang: det.language,
    lidCorrect: det.language === item.language,
    wer: werRes.rate,
    cer: cerRes.rate,
    subs: werRes.substitutions,
    dels: werRes.deletions,
    ins: werRes.insertions,
    refWords: werRes.refLength,
    orthoIssues: ortho.map((o) => o.code),
    boundaryMisses,
    keyTermsTotal: terms.length,
    keyTermsHit,
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}

function summarizeReports(reports: ItemReport[], modeLabel: string) {
  console.log(`\n=== Khime Multilingual Lyrics Benchmark ===`);
  console.log(`Mode: ${modeLabel}`);
  console.log(`Items evaluated: ${reports.length}`);

  const byLang = new Map<LangBucket, ItemReport[]>();
  for (const r of reports) {
    const arr = byLang.get(r.expectedLang) || [];
    arr.push(r);
    byLang.set(r.expectedLang, arr);
  }

  console.log('\nPer-Item Details:');
  for (const r of reports) {
    console.log(
      `  [${r.id}] exp=${r.expectedLang} det=${r.detectedLang} LID=${r.lidCorrect ? 'OK' : 'MISS'} ` +
        `WER=${(r.wer * 100).toFixed(1)}% CER=${(r.cer * 100).toFixed(1)}% ` +
        `(S=${r.subs} D=${r.dels} I=${r.ins}) ` +
        `lex=${r.keyTermsHit}/${r.keyTermsTotal} ` +
        `ortho=[${r.orthoIssues.join(',') || 'none'}]` +
        (r.boundaryMisses > 0 ? ` boundaryMiss=${r.boundaryMisses}` : ''),
    );
  }

  console.log('\nPer-Language Aggregate:');
  for (const [lang, arr] of byLang.entries()) {
    const avgWer = arr.reduce((a, x) => a + x.wer, 0) / arr.length;
    const avgCer = arr.reduce((a, x) => a + x.cer, 0) / arr.length;
    const lidAcc = arr.filter((x) => x.lidCorrect).length / arr.length;
    const orthoErrs = arr.reduce((a, x) => a + x.orthoIssues.length, 0);
    const lexHit = arr.reduce((a, x) => a + x.keyTermsHit, 0);
    const lexTot = arr.reduce((a, x) => a + x.keyTermsTotal, 0);
    const bMiss = arr.reduce((a, x) => a + x.boundaryMisses, 0);
    console.log(
      `  ${lang.toUpperCase().padEnd(5)} n=${arr.length}  avgWER=${(avgWer * 100).toFixed(1)}%  avgCER=${(avgCer * 100).toFixed(1)}%  ` +
        `LID=${(lidAcc * 100).toFixed(0)}%  lexRecall=${lexTot > 0 ? `${Math.round((lexHit / lexTot) * 100)}%` : 'n/a'}  ` +
        `orthoFlags=${orthoErrs}  boundaryMiss=${bMiss}`,
    );
  }

  const totalLid = reports.filter((r) => r.lidCorrect).length;
  console.log(
    `\nOverall LID match: ${totalLid}/${reports.length} (${((totalLid / Math.max(1, reports.length)) * 100).toFixed(1)}%)`,
  );
  console.log('NOTE: Offline fixture mode verifies scoring, script/orthography preservation, anti-translation detection, and lexicon recall logic ONLY.');
  console.log('      It is NOT a measurement of live Gemini transcription accuracy on real singing audio.\n');
}

async function runLiveOnAudio(item: BenchmarkItem): Promise<{ text: string; durationMs: number }> {
  if (!item.audioPath || !fs.existsSync(item.audioPath)) {
    throw new Error(`Audio file not found for live item ${item.id}: ${item.audioPath}`);
  }
  const abs = path.resolve(item.audioPath);
  const storageDir = path.dirname(abs);
  const relKey = path.basename(abs);
  const started = Date.now();
  const ws = await prepareAudioWorkspace(storageDir, relKey, `bench_${item.id}`);
  try {
    const plan = buildOverlappingChunkPlan(ws.audioInfo.durationMs);
    const texts: string[] = [];
    for (const chunkSpec of plan) {
      const chunk = await extractAudioChunkFile(ws, chunkSpec);
      const out = await extractLyricsChunkWithGemini({
        chunk,
        trackTitle: item.title || item.id,
        trackArtist: item.artist || 'benchmark',
        totalDurationMs: ws.audioInfo.durationMs,
        ragMemory: null,
        passName: 'benchmark_live',
        requestedLanguage: 'auto',
      });
      for (const s of out.segments) {
        if (s.status !== 'instrumental') texts.push(s.text);
      }
    }
    return { text: texts.join(' '), durationMs: Date.now() - started };
  } finally {
    await ws.cleanup().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  const offlineFixture = args.includes('--offline-fixture');
  const live = args.includes('--live');
  const manifestIdx = args.indexOf('--manifest');

  if (offlineFixture) {
    const reports = OFFLINE_FIXTURES.map((item) => evaluateItem(item, item.hypothesisText || ''));
    summarizeReports(reports, 'OFFLINE_FIXTURE (scorer & detector verification — NOT live Gemini audio)');
    return;
  }

  if (manifestIdx >= 0 && args[manifestIdx + 1]) {
    const manifestPath = path.resolve(args[manifestIdx + 1]);
    const raw = await fsp.readFile(manifestPath, 'utf8');
    const items = JSON.parse(raw) as BenchmarkItem[];
    if (live && !String(process.env.GEMINI_API_KEY || '').trim()) {
      console.error('ERROR: --live requires GEMINI_API_KEY in environment.');
      process.exit(1);
    }
    const reports: ItemReport[] = [];
    for (const item of items) {
      if (live) {
        const res = await runLiveOnAudio(item);
        reports.push(evaluateItem(item, res.text, res.durationMs));
      } else {
        reports.push(evaluateItem(item, item.hypothesisText || ''));
      }
    }
    summarizeReports(reports, live ? 'LIVE_GEMINI_AUDIO' : 'MANIFEST_HYPOTHESES');
    return;
  }

  console.error(
    'Usage:\n  npx tsx scripts/benchmark-multilingual-lyrics.ts --offline-fixture\n  npx tsx scripts/benchmark-multilingual-lyrics.ts --manifest <file.json> [--live]',
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
