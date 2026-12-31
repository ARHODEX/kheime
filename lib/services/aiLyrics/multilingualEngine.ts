import { polishPersianOrthography } from '../../../src/shared/persianOrthography';
import type {
  SegmentLanguageCode,
  SegmentWordFlag,
  StudioLyricSegment,
  TrackLanguageSelection,
  TranscriptionCandidate,
} from '../../../src/shared/aiLyricsTypes';

/**
 * Deterministic Multilingual Identification, Orthography Preservation,
 * Religious Lexicon Guidance, Candidate Disagreement & Evaluation Engine.
 *
 * Core Principle: TRANSCRIPTION ONLY — NEVER translate, paraphrase, or silently
 * replace audible words in Arabic, Turkish (Türkiye), Azerbaijani Turkish, or Persian.
 */

// ─── Unicode Script Helpers ──────────────────────────────────────────────────

const PERSIAN_EXCLUSIVE_CHARS_RE = /[پچژگ]/g;
const ARABIC_EXCLUSIVE_CHARS_RE = /[ييكةىأإؤئء]/g; // excludes Persian ی/ک
const ARABIC_STRICT_LETTERS_RE = /[يكةىأإؤئء]/g;
const PERSIAN_YEH_KAF_RE = /[یک]/g;
const ARABIC_DIACRITICS_RE = /[\u064B-\u0652\u0670]/g;

export function countArabicDiacritics(text: string): number {
  const m = String(text || '').match(ARABIC_DIACRITICS_RE);
  return m ? m.length : 0;
}
const ARABO_PERSIAN_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;

const LATIN_AZ_EXCLUSIVE_RE = /[əƏ]/g;
const LATIN_AZ_STRONG_RE = /[əƏxXqQ]/g;
const LATIN_TR_AZ_SHARED_DIACRITICS_RE = /[ğĞıİöÖşŞüÜ]/g;
const LATIN_TR_EXCLUSIVE_RE = /[çÇ]/g; // also used in az, combined with lexical cues
const LATIN_WORD_RE = /[A-Za-zƏəĞğİıÖöŞşÜüÇçXxQq]+/g;

// ─── High-Signal Lexical Inventories (Disambiguation Only) ───────────────────

const ARABIC_WORDS = new Set([
  'في', 'على', 'إلى', 'الى', 'عن', 'هذا', 'هذه', 'الذي', 'التي', 'الذين',
  'كل', 'بين', 'حتى', 'عند', 'لقد', 'كان', 'كانت', 'إن', 'أن', 'ليس', 'ولا',
  'لبيك', 'عليك', 'السلام', 'اللهم', 'صلي', 'صل', 'ابو', 'أبو', 'أبي', 'ابن',
  'بنت', 'ليتنا', 'كنا', 'معكم', 'فنفوز', 'فوزا', 'عظيما', 'كربلاء',
  'عاشوراء', 'العباس', 'الحسين', 'حسين', 'زينب', 'الزهراء', 'المهدي', 'القائم',
  'شهيد', 'الشهداء', 'عطشان', 'نهر', 'الفرات', 'سيدي',
  'مولاي', 'اخي', 'أخي', 'امي', 'أمي', 'دموع', 'قلبي', 'روحي', 'يا', 'واحسيناه',
  'واعباساه', 'واغريباه', 'وامظلوماه', 'هي', 'نحن', 'أنت',
  'انت', 'أنا', 'انا', 'كيف', 'أين', 'اين', 'ربي',
  'جاء', 'قال', 'رايت', 'رأيت', 'أرى', 'ارى', 'عين', 'دماء', 'السماء', 'الارض',
  'الأرض', 'تراب', 'خيام', 'الخيام', 'طفوف', 'المظلوم', 'الغريب', 'القتيل',
  'عزاء', 'ماتم', 'مأتم', 'صوت', 'ليلة', 'نهار', 'شهر', 'ويلاه', 'خويه', 'يمه',
  'ياخويه', 'شسوي', 'ماكو', 'وينك', 'أبجي', 'ابجي', 'دمعي', 'جفني', 'گلبي',
]);

const PERSIAN_WORDS = new Set([
  'است', 'هست', 'نیست', 'که', 'در', 'از', 'به', 'با', 'برای', 'روی', 'توی',
  'شده', 'می‌شود', 'میشود', 'می‌کنم', 'میکنم', 'می‌روم', 'میروم', 'کردم', 'رفتم',
  'می‌آیم', 'میایم', 'می‌آید', 'میاید', 'می‌آیی', 'میایی', 'نمی‌شود', 'نمیشود',
  'نمی‌دانم', 'نمیدانم', 'می‌دانم', 'میدانم', 'نمی‌روم', 'نمیروم', 'نمی‌آیم',
  'می‌سوزم', 'می‌سوزد', 'می‌خوانم', 'می‌مانم', 'می‌بینم', 'نمی‌بینم', 'می‌بارد',
  'می‌گویم', 'می‌ریزد', 'می‌زند', 'میزند', 'می‌کشد', 'می‌گردد', 'می‌دهدم',
  'گفتم', 'دیدم', 'بودم', 'شدم', 'دارم', 'ندارم', 'دلم', 'چشمم', 'جانم', 'مادرم',
  'پدرم', 'برادرم', 'خواهرم', 'کجا', 'چرا', 'چه', 'این', 'آن', 'همه', 'هیچ',
  'اگر', 'ولی', 'اما', 'چون', 'تا', 'بی', 'پر', 'شد', 'آمد', 'رفت', 'گفت',
  'کرد', 'داد', 'ماند', 'خیمه', 'خیمه‌گاه', 'خیمه‌ها', 'گریه', 'اشک', 'آه', 'سینه', 'شام',
  'غریبان', 'ارباب', 'آقا', 'کربلا', 'نینوا', 'عباس', 'علمدار', 'رقیه',
  'رباب', 'قاسم', 'اکبر', 'اصغر', 'روضه', 'نوحه', 'شور', 'زمزمه', 'خدا',
  'خدایا', 'امام', 'عشق', 'وفا', 'فدا', 'شب', 'روز', 'دست', 'سر', 'لب', 'آب',
  'تشنه', 'تشنگان', 'مادر', 'خواهر', 'برادر', 'پسرم', 'دخترم', 'کودک',
  'خون', 'عالم', 'دنیا', 'دلها', 'دل‌ها', 'بر', 'سوی', 'آسمان', 'زمین', 'دشت',
  'صحرا', 'گودال', 'ذوالجناح', 'بیا', 'برو', 'بمان', 'ببین', 'بگو', 'بده',
  'شکسته', 'نشسته', 'افتاده', 'مانده', 'رفته', 'آمده', 'کشیده', 'رسیده', 'ندیده',
  'چشم', 'ناله', 'فریاد', 'سوز', 'غم', 'درد', 'دیگه', 'مگه', 'واسه', 'آروم', 'تموم',
]);

const TURKISH_WORDS = new Set([
  'ben', 'sen', 'biz', 'siz', 'onlar', 'değil', 'için', 'gibi', 'kadar', 'olarak',
  'olan', 'ama', 'fakat', 'çünkü', 'sadece', 'şimdi', 'artık', 'nasıl', 'nerede',
  'neden', 'kim', 'yok', 'var', 'çok', 'bir', 'bu', 'şu', 'büyük', 'küçük',
  'yürek', 'yüreğim', 'güzel', 'akşam', 'sabah', 'gelecek', 'evet', 'hayır',
  'gözlerim', 'gözüm', 'ağlarım', 'ağlama', 'kardeş', 'kardeşim', 'anne', 'annem',
  'baba', 'babam', 'yavru', 'yavrum', 'oğlum', 'kızım', 'benim', 'senin', 'bizim',
  'onların', 'gel', 'gidelim', 'bak', 'duy', 'gör', 'ver', 'kal', 'git', 'oldu',
  'kaldı', 'gitti', 'geldi', 'dedi', 'söyledi', 'diyor', 'ağlıyor', 'yanıyor',
  'düşüyor', 'döktü', 'hüseyin', 'ali', 'zeynep', 'ebelfezl', 'kerbela', 'aşura',
  'ehlibeyt', 'şehit', 'şehitler', 'mazlum', 'garip', 'susuz', 'çadır', 'fırat',
  'nehrin', 'toprak', 'kan', 'gözyaşı', 'yas', 'matem', 'muharrem', 'efendim',
  'ağam', 'sultanım', 'feda', 'canım', 'ruh', 'dua', 'allah', 'mi', 'mı', 'mu',
  'mü', 'diye', 've', 'ile', 'ya', 'ey',
]);

const AZERBAIJANI_WORDS = new Set([
  'mən', 'sən', 'biz', 'siz', 'onlar', 'deyil', 'üçün', 'kimi', 'qədər', 'olaraq',
  'olan', 'amma', 'ancaq', 'çünki', 'yalnız', 'indi', 'artıq', 'necə', 'harda',
  'harada', 'niyə', 'kim', 'yox', 'var', 'çox', 'bir', 'bu', 'böyük', 'kiçik',
  'ürək', 'ürəyim', 'gözəl', 'axşam', 'səhər', 'gələcək', 'bəli', 'xeyr',
  'gözlərim', 'gözüm', 'ağlaram', 'ağlama', 'qardaş', 'qardaşım', 'ana', 'anam',
  'ata', 'atam', 'körpə', 'körpəm', 'oğlum', 'qızım', 'mənim', 'sənin', 'bizim',
  'onların', 'gəl', 'gedək', 'bax', 'eşit', 'gör', 'ver', 'qal', 'get', 'oldu',
  'qaldı', 'getdi', 'gəldi', 'dedi', 'söylədi', 'deyir', 'ağlayır', 'yanır',
  'düşür', 'tökdü', 'hüseyn', 'əli', 'zeynəb', 'əbəlfəzl', 'kərbəla', 'aşura',
  'əhli', 'əhlibeyt', 'şəhid', 'şühəda', 'məzlum', 'qərib', 'susuz', 'xeymə',
  'fərat', 'çay', 'torpaq', 'qan', 'gözyaşı', 'əza', 'matəm', 'məhərrəm',
  'ağam', 'mövlam', 'sultanım', 'fəda', 'canım', 'qurban', 'duamız', 'allah',
  'və', 'ilə', 'nə', 'həsrət', 'yaralı', 'qolları', 'qələm', 'bayraq', 'ələmdar',
  'yaşasın', 'salam', 'sənə', 'mənə', 'bizə', 'ya', 'ey',
]);

// ─── Religious & Devotional Reference Lexicon (Non-Destructive) ──────────────

export interface DevotionalLexiconEntry {
  canonical: string;
  language: 'ar' | 'fa' | 'tr' | 'az';
  category: 'ahl_al_bayt' | 'title' | 'place_event' | 'expression' | 'elegy_term';
  variants: string[];
}

export const DEVOTIONAL_LEXICON: DevotionalLexiconEntry[] = [
  // Arabic
  { canonical: 'الحسين', language: 'ar', category: 'ahl_al_bayt', variants: ['الحسین', 'حسين'] },
  { canonical: 'أبو الفضل العباس', language: 'ar', category: 'ahl_al_bayt', variants: ['ابو الفضل العباس', 'أبا الفضل العباس'] },
  { canonical: 'زينب', language: 'ar', category: 'ahl_al_bayt', variants: ['زینب'] },
  { canonical: 'الزهراء', language: 'ar', category: 'ahl_al_bayt', variants: ['الزهره'] },
  { canonical: 'كربلاء', language: 'ar', category: 'place_event', variants: ['کربلاء', 'كربلا'] },
  { canonical: 'عاشوراء', language: 'ar', category: 'place_event', variants: ['عاشورا'] },
  { canonical: 'لبيك يا حسين', language: 'ar', category: 'expression', variants: ['لبیک یا حسین'] },
  { canonical: 'يا ليتنا كنا معكم', language: 'ar', category: 'expression', variants: ['یا لیتنا کنا معکم'] },
  { canonical: 'السلام عليك', language: 'ar', category: 'expression', variants: ['السلام علیک'] },
  { canonical: 'واحسيناه', language: 'ar', category: 'expression', variants: ['واحسیناه'] },
  { canonical: 'واعباساه', language: 'ar', category: 'expression', variants: ['واعباس'] },
  { canonical: 'أهل البيت', language: 'ar', category: 'title', variants: ['اهل البيت'] },
  { canonical: 'سيد الشهداء', language: 'ar', category: 'title', variants: ['سید الشهداء'] },
  { canonical: 'أبا عبد الله', language: 'ar', category: 'title', variants: ['ابا عبدالله', 'أبا عبدالله'] },
  { canonical: 'الفرات', language: 'ar', category: 'place_event', variants: ['فرات'] },
  { canonical: 'المهدي', language: 'ar', category: 'ahl_al_bayt', variants: ['المهدی'] },
  { canonical: 'رقية', language: 'ar', category: 'ahl_al_bayt', variants: ['رقیة'] },
  { canonical: 'مظلوم', language: 'ar', category: 'elegy_term', variants: ['مظلوم'] },

  // Persian
  { canonical: 'حسین', language: 'fa', category: 'ahl_al_bayt', variants: ['حسين'] },
  { canonical: 'ابوالفضل العباس', language: 'fa', category: 'ahl_al_bayt', variants: ['ابوالفضل'] },
  { canonical: 'زینب کبری', language: 'fa', category: 'ahl_al_bayt', variants: ['زینب'] },
  { canonical: 'کربلا', language: 'fa', category: 'place_event', variants: ['كربلا'] },
  { canonical: 'عاشورا', language: 'fa', category: 'place_event', variants: ['عاشوراء'] },
  { canonical: 'علمدار', language: 'fa', category: 'title', variants: [] },
  { canonical: 'خیمه‌گاه', language: 'fa', category: 'place_event', variants: ['خیمه گاه'] },
  { canonical: 'نینوا', language: 'fa', category: 'place_event', variants: [] },
  { canonical: 'رقیه', language: 'fa', category: 'ahl_al_bayt', variants: ['رقية'] },
  { canonical: 'سیدالشهدا', language: 'fa', category: 'title', variants: ['سید الشهدا'] },

  // Turkish (Türkiye)
  { canonical: 'Hüseyin', language: 'tr', category: 'ahl_al_bayt', variants: ['Huseyin', 'Hüseyn'] },
  { canonical: 'Ehl-i Beyt', language: 'tr', category: 'title', variants: ['Ehlibeyt', 'Ehli Beyt'] },
  { canonical: 'Ebelfezl', language: 'tr', category: 'ahl_al_bayt', variants: ['Ebulfazl', 'Ebülfazl'] },
  { canonical: 'Zeynep', language: 'tr', category: 'ahl_al_bayt', variants: ['Zeyneb'] },
  { canonical: 'Kerbela', language: 'tr', category: 'place_event', variants: ['Kerbala'] },
  { canonical: 'Aşura', language: 'tr', category: 'place_event', variants: ['Asura', 'Aşure'] },
  { canonical: 'Şehit', language: 'tr', category: 'elegy_term', variants: ['Sehit'] },
  { canonical: 'Ağam', language: 'tr', category: 'title', variants: ['Agam'] },
  { canonical: 'Fırat', language: 'tr', category: 'place_event', variants: ['Firat'] },
  { canonical: 'Yüreğim', language: 'tr', category: 'elegy_term', variants: ['Yuregim'] },

  // Azerbaijani Turkish (Azərbaycan dili)
  { canonical: 'Hüseyn', language: 'az', category: 'ahl_al_bayt', variants: ['Huseyn', 'Hüseyin'] },
  { canonical: 'Əhli-Beyt', language: 'az', category: 'title', variants: ['Ehli-Beyt', 'Əhlibeyt'] },
  { canonical: 'Əbəlfəzl', language: 'az', category: 'ahl_al_bayt', variants: ['Ebelfezl', 'Əbülfəzl'] },
  { canonical: 'Zeynəb', language: 'az', category: 'ahl_al_bayt', variants: ['Zeyneb'] },
  { canonical: 'Kərbəla', language: 'az', category: 'place_event', variants: ['Kerbela', 'Kərbala'] },
  { canonical: 'Aşura', language: 'az', category: 'place_event', variants: ['Asura'] },
  { canonical: 'Şəhid', language: 'az', category: 'elegy_term', variants: ['Sehid', 'Şəhidlər'] },
  { canonical: 'Şühəda', language: 'az', category: 'elegy_term', variants: ['Suheda'] },
  { canonical: 'Ələmdar', language: 'az', category: 'title', variants: ['Elemdar'] },
  { canonical: 'Məzlum', language: 'az', category: 'elegy_term', variants: ['Mezlum'] },
  { canonical: 'Qərib', language: 'az', category: 'elegy_term', variants: ['Qerib'] },
  { canonical: 'Fərat', language: 'az', category: 'place_event', variants: ['Ferat'] },
  { canonical: 'Xeymə', language: 'az', category: 'elegy_term', variants: ['Xeyme'] },
  { canonical: 'Əli', language: 'az', category: 'ahl_al_bayt', variants: ['Eli'] },
  { canonical: 'Ağam', language: 'az', category: 'title', variants: ['Agam'] },
];

export function getLexiconPromptTerms(lang: TrackLanguageSelection | SegmentLanguageCode | undefined): string[] {
  if (!lang || lang === 'auto' || lang === 'unknown' || lang === 'mixed') {
    return [
      'الحسين / أبو الفضل العباس / زينب / كربلاء / عاشوراء / لبيك يا حسين',
      'Hüseyin / Ehl-i Beyt / Ebelfezl / Kerbela / Aşura / Fırat',
      'Hüseyn / Əhli-Beyt / Əbəlfəzl / Kərbəla / Şühəda / Ələmdar / Xeymə',
    ];
  }
  return DEVOTIONAL_LEXICON.filter((e) => e.language === lang)
    .slice(0, 14)
    .map((e) => e.canonical);
}

// ─── Language & Code-Switching Identification ────────────────────────────────

export interface LanguageDetectionResult {
  language: SegmentLanguageCode;
  confidence: number;
  uncertain: boolean;
  isCodeSwitched: boolean;
  scores: { fa: number; ar: number; tr: number; az: number };
  reason?: string;
}

function normalizeTokenBasic(raw: string): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[\u064B-\u0652\u0670]/g, '') // strip harakat for lexicon lookup only
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .toLowerCase();
}

export function identifySegmentLanguage(
  rawText: string,
  hintLang?: SegmentLanguageCode | TrackLanguageSelection,
): LanguageDetectionResult {
  const text = String(rawText || '').normalize('NFC').trim();
  const emptyScores = { fa: 0, ar: 0, tr: 0, az: 0 };

  if (!text || /^\[.*\]$/.test(text)) {
    return { language: 'unknown', confidence: 0, uncertain: false, isCodeSwitched: false, scores: emptyScores };
  }

  const arScriptMatches = (text.match(ARABO_PERSIAN_SCRIPT_RE) || []).length;
  const latinMatches = (text.match(/[A-Za-zƏəĞğİıÖöŞşÜüÇç]/g) || []).length;
  const totalLetters = arScriptMatches + latinMatches;

  if (totalLetters === 0) {
    return { language: 'unknown', confidence: 0, uncertain: true, isCodeSwitched: false, scores: emptyScores, reason: 'حروف قابل شناسایی در متن نیست.' };
  }

  const tokens = text
    .split(/\s+/)
    .map(normalizeTokenBasic)
    .filter((t) => t.length > 0);

  let faScore = 0;
  let arScore = 0;
  let trScore = 0;
  let azScore = 0;

  // Script-level features
  const faExclusiveCount = (text.match(PERSIAN_EXCLUSIVE_CHARS_RE) || []).length;
  const arStrictCount = (text.match(ARABIC_STRICT_LETTERS_RE) || []).length;
  const arDiacriticCount = (text.match(ARABIC_DIACRITICS_RE) || []).length;
  const persianYehKafCount = (text.match(PERSIAN_YEH_KAF_RE) || []).length;
  const azExclusiveCount = (text.match(LATIN_AZ_EXCLUSIVE_RE) || []).length;
  const azQXCount = (text.match(/[xXqQ]/g) || []).length;
  const trAzSharedDiacCount = (text.match(LATIN_TR_AZ_SHARED_DIACRITICS_RE) || []).length;
  const trExclusiveCount = (text.match(LATIN_TR_EXCLUSIVE_RE) || []).length;

  faScore += faExclusiveCount * 3.2;
  arScore += arStrictCount * 2.6 + arDiacriticCount * 0.9;
  if (persianYehKafCount > 0 && arStrictCount === 0) {
    faScore += Math.min(4, persianYehKafCount * 0.9);
  }
  azScore += azExclusiveCount * 4.5 + azQXCount * 2.6;
  if (trAzSharedDiacCount > 0) {
    // Slightly boost both tr and az equally
    trScore += trAzSharedDiacCount * 0.8;
    azScore += trAzSharedDiacCount * 0.8;
  }
  if (trExclusiveCount > 0) {
    trScore += trExclusiveCount * 0.5;
    azScore += trExclusiveCount * 0.5;
  }

  // Arabic definite article `الـ` heuristic
  for (const tok of tokens) {
    if (/^ال[\u0621-\u064A\u06CC\u06A9]{2,}/.test(tok)) arScore += 1.4;
    if (/^(می|نمی)[\u200c]/.test(tok)) faScore += 2.8;
    if (tok.endsWith('ها') && tok.length >= 4 && !ARABIC_WORDS.has(tok)) faScore += 1.2;

    if (ARABIC_WORDS.has(tok)) arScore += 2.2;
    if (PERSIAN_WORDS.has(tok)) faScore += 2.0;
    if (TURKISH_WORDS.has(tok)) trScore += 2.2;
    if (AZERBAIJANI_WORDS.has(tok)) azScore += 2.2;
  }

  // Distinguish shared devotional words in Latin script (e.g., "ya", "allah", "hüseyin" vs "hüseyn")
  const hasStrongFa = faScore >= 2.2 && faExclusiveCount > 0 || tokens.some((t) => PERSIAN_WORDS.has(t) && !ARABIC_WORDS.has(t));
  const hasStrongAr = arScore >= 2.2 && (arStrictCount > 0 || tokens.some((t) => ARABIC_WORDS.has(t) && !PERSIAN_WORDS.has(t)));
  const hasStrongAz = azExclusiveCount > 0 || azQXCount > 0 || tokens.some((t) => AZERBAIJANI_WORDS.has(t) && !TURKISH_WORDS.has(t));
  const hasStrongTr = tokens.some((t) => TURKISH_WORDS.has(t) && !AZERBAIJANI_WORDS.has(t));

  // Cross-script code switching check
  const scriptMixed = arScriptMatches >= 3 && latinMatches >= 3;
  // Intra-script code switching (e.g., Persian + Arabic phrase in one line)
  const arFaMixed = arScriptMatches >= 4 && hasStrongFa && hasStrongAr && Math.min(faScore, arScore) >= 3.2;
  const isCodeSwitched = scriptMixed || arFaMixed;

  const scores = {
    fa: Number(faScore.toFixed(2)),
    ar: Number(arScore.toFixed(2)),
    tr: Number(trScore.toFixed(2)),
    az: Number(azScore.toFixed(2)),
  };

  if (scriptMixed) {
    return {
      language: 'mixed',
      confidence: 0.72,
      uncertain: false,
      isCodeSwitched: true,
      scores,
      reason: 'ترکیب دو خط (لاتین و فارسی/عربی) در یک بخش تشخیص داده شد.',
    };
  }

  // Decide within dominant script
  if (latinMatches > arScriptMatches) {
    if (azScore === 0 && trScore === 0) {
      return {
        language: 'unknown',
        confidence: 0.25,
        uncertain: true,
        isCodeSwitched: false,
        scores,
        reason: 'تمایز بین ترکی استانبولی و آذربایجانی از روی این خط ممکن نیست.',
      };
    }

    const totalLat = Math.max(0.01, trScore + azScore);
    const diff = Math.abs(azScore - trScore);
    const topLang: SegmentLanguageCode = azScore > trScore ? 'az' : 'tr';
    const ratio = Math.max(azScore, trScore) / totalLat;

    // Respect honest uncertainty when shared words only (e.g. "Ya Allah Kerbela")
    if (diff < 1.2 || (!hasStrongAz && !hasStrongTr && azExclusiveCount === 0 && azQXCount === 0)) {
      const fallbackLang = hintLang === 'az' || hintLang === 'tr' ? hintLang : topLang;
      return {
        language: fallbackLang,
        confidence: Number(Math.min(0.56, 0.35 + ratio * 0.2).toFixed(2)),
        uncertain: true,
        isCodeSwitched: false,
        scores,
        reason: 'شواهد تمایز بین ترکی استانبولی و آذربایجانی ناکافی است؛ بازبینی انسانی توصیه می‌شود.',
      };
    }

    const conf = Number(Math.min(0.96, 0.55 + ratio * 0.4 + Math.min(0.15, diff * 0.02)).toFixed(2));
    return {
      language: topLang,
      confidence: conf,
      uncertain: conf < 0.65,
      isCodeSwitched: false,
      scores,
    };
  }

  // Perso-Arabic script
  if (faScore === 0 && arScore === 0) {
    const fallback = hintLang === 'ar' || hintLang === 'fa' ? hintLang : 'unknown';
    return {
      language: fallback,
      confidence: 0.3,
      uncertain: true,
      isCodeSwitched: false,
      scores,
      reason: 'تمایز قطعی بین فارسی و عربی در این خط ممکن نیست.',
    };
  }

  if (arFaMixed) {
    return {
      language: 'mixed',
      confidence: 0.68,
      uncertain: false,
      isCodeSwitched: true,
      scores,
      reason: 'ترکیب عبارات عربی و فارسی در یک بخش تشخیص داده شد.',
    };
  }

  const totalPa = Math.max(0.01, faScore + arScore);
  const diffPa = Math.abs(faScore - arScore);
  const topPa: SegmentLanguageCode = arScore > faScore ? 'ar' : 'fa';
  const ratioPa = Math.max(faScore, arScore) / totalPa;

  if (diffPa < 1.1) {
    const fallback = hintLang === 'ar' || hintLang === 'fa' ? hintLang : topPa;
    return {
      language: fallback,
      confidence: Number(Math.min(0.58, 0.35 + ratioPa * 0.22).toFixed(2)),
      uncertain: true,
      isCodeSwitched: false,
      scores,
      reason: 'شواهد تمایز بین فارسی و عربی در این خط ضعیف است.',
    };
  }

  const confPa = Number(Math.min(0.97, 0.56 + ratioPa * 0.38 + Math.min(0.12, diffPa * 0.02)).toFixed(2));
  return {
    language: topPa,
    confidence: confPa,
    uncertain: confPa < 0.65,
    isCodeSwitched: false,
    scores,
  };
}

export interface TrackLanguageSummary {
  detectedLanguage: SegmentLanguageCode;
  languageConfidence: number;
  languageUncertain: boolean;
  detectedLanguages: Partial<Record<SegmentLanguageCode, number>>;
  codeSwitchSegmentsCount: number;
  disagreesWithLock?: boolean;
}

export function identifyTrackLanguage(
  segments: StudioLyricSegment[],
  lockedSelection?: TrackLanguageSelection,
  isLocked?: boolean,
): TrackLanguageSummary {
  const counts: Partial<Record<SegmentLanguageCode, number>> = {};
  let confSum = 0;
  let totalValid = 0;
  let codeSwitchCount = 0;

  for (const s of segments) {
    if (s.status === 'instrumental') continue;
    const det = s.language && s.language !== 'unknown'
      ? { language: s.language, confidence: s.languageConfidence ?? 0.7, isCodeSwitched: Boolean(s.isCodeSwitched) }
      : identifySegmentLanguage(s.text, isLocked ? lockedSelection : undefined);

    if (det.isCodeSwitched || det.language === 'mixed') {
      codeSwitchCount += 1;
    }
    counts[det.language] = (counts[det.language] || 0) + 1;
    if (det.language !== 'unknown') {
      confSum += det.confidence;
      totalValid += 1;
    }
  }

  if (totalValid === 0) {
    return {
      detectedLanguage: isLocked && lockedSelection && lockedSelection !== 'auto' ? lockedSelection : 'unknown',
      languageConfidence: 0,
      languageUncertain: true,
      detectedLanguages: counts,
      codeSwitchSegmentsCount: codeSwitchCount,
    };
  }

  const ranked = Object.entries(counts)
    .filter(([k]) => k !== 'unknown')
    .sort((a, b) => (b[1] || 0) - (a[1] || 0)) as Array<[SegmentLanguageCode, number]>;

  const top = ranked[0];
  const second = ranked[1];
  const topRatio = top ? top[1] / totalValid : 0;
  const multiLangPresent =
    Boolean(second && second[1] >= 1 && second[1] / totalValid >= 0.18) ||
    codeSwitchCount >= 1;

  const detectedLanguage: SegmentLanguageCode =
    multiLangPresent && topRatio < 0.78 ? 'mixed' : (top?.[0] ?? 'unknown');

  const avgConf = confSum / totalValid;
  const languageConfidence = Number(Math.min(0.98, avgConf * (detectedLanguage === 'mixed' ? 0.9 : 1)).toFixed(2));
  const languageUncertain =
    detectedLanguage === 'unknown' ||
    languageConfidence < 0.65 ||
    (top && second && top[1] === second[1]);

  const disagreesWithLock = Boolean(
    isLocked &&
      lockedSelection &&
      lockedSelection !== 'auto' &&
      detectedLanguage !== 'unknown' &&
      detectedLanguage !== 'mixed' &&
      detectedLanguage !== lockedSelection &&
      languageConfidence >= 0.7,
  );

  return {
    detectedLanguage,
    languageConfidence,
    languageUncertain,
    detectedLanguages: counts,
    codeSwitchSegmentsCount: codeSwitchCount,
    ...(disagreesWithLock ? { disagreesWithLock: true } : {}),
  };
}

// ─── Script & Orthography Preservation ───────────────────────────────────────

/**
 * Normalizes raw Gemini text WITHOUT corrupting Arabic, Turkish, or Azerbaijani orthography!
 * - NEVER converts Arabic ي/ك into Persian ی/ک when language is Arabic, mixed, or uncertain.
 * - For explicitly verified Persian (`fa`), converts stray Arabic ي/ك to ی/ک and safely repairs
 *   detached `می` / `نمی` verbal prefixes with ZWNJ (`\u200c`) while preserving existing ZWNJ.
 * - Preserves Turkish (ı, İ, ğ, ş, ç, ö, ü) and Azerbaijani (ə, Ə, ğ, ı, İ, ö, ş, ü, x, q) in NFC.
 */
export function preserveOrthographyForLanguage(
  rawText: string,
  lang?: SegmentLanguageCode | TrackLanguageSelection,
): string {
  const nfc = String(rawText || '').normalize('NFC').trim();
  if (!nfc) return '';

  // Only normalize Arabic ي/ك -> Persian ی/ک and broken Persian ZWNJ when explicitly verified as pure Persian!
  if (lang === 'fa') {
    return polishPersianOrthography(nfc);
  }

  return nfc;
}

export interface OrthographyIssue {
  code:
    | 'PERSIAN_ORTHOGRAPHY_IN_ARABIC'
    | 'ARABIC_TASHKEEL_MISSING'
    | 'SCRIPT_MISMATCH'
    | 'TRANSLATION_SUSPECTED'
    | 'TR_AZ_ORTHOGRAPHY_WARNING';
  severity: 'error' | 'warning';
  message: string;
}

export function checkLanguageOrthography(
  text: string,
  detected: LanguageDetectionResult,
  lockedSelection?: TrackLanguageSelection,
  isLocked?: boolean,
): OrthographyIssue[] {
  const issues: OrthographyIssue[] = [];
  const trimmed = String(text || '').normalize('NFC').trim();
  if (!trimmed || /^\[.*\]$/.test(trimmed)) return issues;

  const arScriptCount = (trimmed.match(ARABO_PERSIAN_SCRIPT_RE) || []).length;
  const latinCount = (trimmed.match(LATIN_WORD_RE) || []).length;
  const effectiveTarget = isLocked && lockedSelection && lockedSelection !== 'auto' ? lockedSelection : detected.language;

  // 1) Arabic text containing Persian-only ی/ک characters
  if (
    effectiveTarget === 'ar' &&
    arScriptCount >= 4 &&
    (PERSIAN_YEH_KAF_RE.test(trimmed) || PERSIAN_EXCLUSIVE_CHARS_RE.test(trimmed))
  ) {
    PERSIAN_YEH_KAF_RE.lastIndex = 0;
    PERSIAN_EXCLUSIVE_CHARS_RE.lastIndex = 0;
    const hasPersianYehKaf = /[یک]/.test(trimmed);
    const hasPersianLetters = /[پچژگ]/.test(trimmed);
    if (hasPersianYehKaf && !hasPersianLetters) {
      issues.push({
        code: 'PERSIAN_ORTHOGRAPHY_IN_ARABIC',
        severity: 'warning',
        message: 'در متن عربی از نویسه‌های فارسی «ی/ک» به‌جای «ي/ك» استفاده شده است.',
      });
    }
  }

  // 1b) Non-blocking reminder when a full Arabic prayer/lyric line lacks Arabic tashkeel (harakat)
  if (
    effectiveTarget === 'ar' &&
    arScriptCount >= 18 &&
    !/[پچژگ]/.test(trimmed) &&
    !/(^|\s)(ن?می)\u200c/.test(trimmed) &&
    countArabicDiacritics(trimmed) === 0
  ) {
    issues.push({
      code: 'ARABIC_TASHKEEL_MISSING',
      severity: 'warning',
      message: 'این خط عربی بدون اعراب‌گذاری (فتحه، کسره، ضمه، تشدید) ثبت شده است؛ در دعاها و متون عربی می‌توانید اعراب را بررسی یا بازشنوایی کنید.',
    });
  }

  // 2) Locked Turkish / Azerbaijani receiving Persian/Arabic script (translation/transliteration error)
  if (
    isLocked &&
    (lockedSelection === 'tr' || lockedSelection === 'az') &&
    arScriptCount >= 4 &&
    latinCount === 0
  ) {
    issues.push({
      code: 'SCRIPT_MISMATCH',
      severity: 'error',
      message: `زبان ترک روی «${lockedSelection === 'tr' ? 'ترکی استانبولی' : 'ترکی آذربایجانی'}» قفل شده اما خروجی با خط فارسی/عربی ثبت شده است (احتمال ترجمه یا تبدیل خط).`,
    });
  }

  // 3) Locked Arabic / Turkish / Azerbaijani suspected of being translated into Persian
  // Note: Iraqi/Gulf Arabic dialects legitimately use گ/چ (e.g. گلبي, چفوف, ابچي), so for locked 'ar'
  // require actual Persian verbal morphology (می‌/نمی‌) or strong Persian score without Arabic markers.
  const hasPersianMiVerb = /(^|\s)(ن?می)\u200c/.test(trimmed);
  const hasStrongPersianOnly = /[پژ]/.test(trimmed) || hasPersianMiVerb;
  const clearNonArabicPersianLine =
    lockedSelection !== 'ar' ||
    hasStrongPersianOnly ||
    (detected.scores.fa >= 4.2 && detected.scores.ar < 1.5);
  if (
    isLocked &&
    (lockedSelection === 'ar' || lockedSelection === 'tr' || lockedSelection === 'az') &&
    detected.language === 'fa' &&
    detected.confidence >= 0.72 &&
    !detected.isCodeSwitched &&
    clearNonArabicPersianLine
  ) {
    issues.push({
      code: 'TRANSLATION_SUSPECTED',
      severity: 'error',
      message: `احتمال ترجمه خودکار به فارسی به‌جای رونویسی زبان اصلی (${lockedSelection.toUpperCase()}). لطفاً با صدای اصلی مطابقت دهید.`,
    });
  }

  // 4) Turkish vs Azerbaijani orthographic leakage warning
  if (isLocked && lockedSelection === 'tr' && /[əƏ]/.test(trimmed)) {
    issues.push({
      code: 'TR_AZ_ORTHOGRAPHY_WARNING',
      severity: 'warning',
      message: 'نویسه اختصاصی آذربایجانی «ə/Ə» در ترک قفل‌شده روی ترکی استانبولی دیده شد.',
    });
  }
  if (isLocked && lockedSelection === 'az' && /\b(değil|için|büyük|yürek|yüreğim|güzel|ağlarım|evet|hayır|çünkü|nerede|nasıl)\b/i.test(trimmed)) {
    issues.push({
      code: 'TR_AZ_ORTHOGRAPHY_WARNING',
      severity: 'warning',
      message: 'احتمال نرمال‌سازی اشتباه واژگان آذربایجانی به شکل ترکی استانبولی (مانند değil/için/büyük).',
    });
  }

  return issues;
}

// ─── Non-Destructive Lexicon Hints ───────────────────────────────────────────

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

/**
 * Generates non-destructive spelling hints for religious terms/names.
 * NEVER auto-replaces what the model heard in the audio.
 */
export function findLexiconSuggestions(
  text: string,
  lang?: SegmentLanguageCode,
): SegmentWordFlag[] {
  const flags: SegmentWordFlag[] = [];
  const words = String(text || '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
  const relevant = DEVOTIONAL_LEXICON.filter(
    (entry) =>
      !lang || lang === 'unknown' || lang === 'mixed' || entry.language === lang,
  );
  const singleWordEntries = relevant.filter((e) => !e.canonical.includes(' '));

  for (let i = 0; i < words.length; i++) {
    const rawW = words[i];
    const cleanW = rawW.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (cleanW.length < 4) continue;
    const lowW = cleanW.toLowerCase();

    for (const entry of singleWordEntries) {
      if (cleanW === entry.canonical || lowW === entry.canonical.toLowerCase()) break;
      const isKnownVariant = entry.variants.some((v) => v === cleanW || v.toLowerCase() === lowW);
      if (isKnownVariant) {
        flags.push({
          word: cleanW,
          index: i,
          reason: 'lexicon_hint',
          suggestion: entry.canonical,
          note: `املای رایج مرجع: «${entry.canonical}» (تنها پیشنهاد؛ در صورت تطابق با صوت اعمال کنید).`,
        });
        break;
      }
      // Strict edit-distance 1 suggestion for single religious terms >= 5 chars
      if (cleanW.length >= 5 && entry.canonical.length >= 5) {
        const d = levenshtein(lowW, entry.canonical.toLowerCase());
        if (d === 1) {
          flags.push({
            word: cleanW,
            index: i,
            reason: 'lexicon_hint',
            suggestion: entry.canonical,
            note: `نزدیک به واژه مذهبی «${entry.canonical}» — بررسی انسانی بدون جایگزینی خودکار.`,
          });
          break;
        }
      }
    }
  }

  return flags;
}

// ─── Candidate Comparison & Disagreement Detection ───────────────────────────

/**
 * Computes normalized disagreement ratio (0 = identical, 1 = completely different)
 * while preserving Arabic letters, Turkish diacritics, and Azerbaijani `ə/x/q`.
 */
export function computeTextDisagreement(aRaw: string, bRaw: string): number {
  const norm = (s: string) =>
    String(s || '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}\s\u200c]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  const a = norm(aRaw);
  const b = norm(bRaw);
  if (!a && !b) return 0;
  if (!a || !b) return 1;
  if (a === b) return 0;
  const maxLen = Math.max(a.length, b.length);
  return Number((levenshtein(a, b) / maxLen).toFixed(3));
}

export function findConflictingWordIndices(primaryText: string, alternateText: string): number[] {
  const pWords = String(primaryText || '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
  const aWords = new Set(
    String(alternateText || '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}\s\u200c]/gu, '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  );
  const indices: number[] = [];
  for (let i = 0; i < pWords.length; i++) {
    const clean = pWords[i].replace(/[^\p{L}\p{N}\u200c]/gu, '').toLowerCase();
    if (clean && !aWords.has(clean)) {
      indices.push(i);
    }
  }
  return indices;
}

export function reconcileTranscriptionCandidates(
  existing: StudioLyricSegment,
  incoming: StudioLyricSegment,
  incomingSource: TranscriptionCandidate['source'],
  model?: string,
): StudioLyricSegment {
  // Never overwrite human edits or approved lines
  if (
    existing.status === 'manually_corrected' ||
    existing.status === 'approved' ||
    existing.alignmentSource === 'manual'
  ) {
    return existing;
  }

  const now = Date.now();
  const baseCandidates: TranscriptionCandidate[] = [...(existing.candidates || [])];
  if (!baseCandidates.some((c) => c.text.trim() === existing.text.trim())) {
    baseCandidates.push({
      id: `cand_p1_${existing.id.slice(-6)}`,
      text: existing.text,
      source: 'pass1',
      confidence: existing.confidence,
      language: existing.language,
      at: now,
    });
  }

  const disagreement = computeTextDisagreement(existing.text, incoming.text);
  const incomingCandidate: TranscriptionCandidate = {
    id: `cand_${incomingSource}_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    text: incoming.text,
    source: incomingSource,
    model,
    confidence: incoming.confidence,
    language: incoming.language,
    disagreementScore: disagreement,
    at: now,
  };

  if (
    !baseCandidates.some(
      (c) => computeTextDisagreement(c.text, incoming.text) === 0 && c.text.trim() === incoming.text.trim(),
    )
  ) {
    baseCandidates.push(incomingCandidate);
  }
  const cappedCandidates = baseCandidates.slice(-5);

  // Significant disagreement -> preserve both candidates and force conflicting review!
  if (disagreement >= 0.22) {
    const diffIdx = findConflictingWordIndices(existing.text, incoming.text);
    const conflictFlags: SegmentWordFlag[] = diffIdx.slice(0, 8).map((idx) => {
      const w = existing.text.split(/\s+/)[idx] || '';
      return {
        word: w,
        index: idx,
        reason: 'conflict',
        note: `اختلاف با کاندیدای دوم (${Math.round(disagreement * 100)}٪ تفاوت).`,
      };
    });

    const mergedFlags = [
      ...(existing.wordFlags || []).filter((f) => f.reason !== 'conflict'),
      ...conflictFlags,
    ];

    return {
      ...existing,
      status: 'uncertain',
      reviewCategory: 'conflicting',
      confidence: Math.min(existing.confidence, 0.58),
      uncertainReason: `اختلاف بین دو بازشنوایی (${Math.round(disagreement * 100)}٪) — لطفاً با صوت تطبیق دهید و نسخه درست را انتخاب کنید.`,
      candidates: cappedCandidates,
      wordFlags: mergedFlags,
      language: existing.language || incoming.language,
      languageConfidence: existing.languageConfidence ?? incoming.languageConfidence,
      isCodeSwitched: Boolean(existing.isCodeSwitched || incoming.isCodeSwitched),
    };
  }

  // Minor/no disagreement -> prefer richer Arabic tashkeel when base letters match, else higher-confidence incoming
  const existingDiacritics = countArabicDiacritics(existing.text);
  const incomingDiacritics = countArabicDiacritics(incoming.text);
  const isArabicMatch =
    (existing.language === 'ar' || incoming.language === 'ar') &&
    disagreement === 0 &&
    incomingDiacritics > existingDiacritics &&
    incoming.confidence >= existing.confidence - 0.12;
  const useIncoming =
    isArabicMatch || (incoming.confidence > existing.confidence + 0.08 && !existing.unintelligible);
  return {
    ...existing,
    text: useIncoming ? incoming.text : existing.text,
    confidence: Number(Math.max(existing.confidence, Math.min(0.95, (existing.confidence + incoming.confidence) / 2)).toFixed(3)),
    candidates: cappedCandidates,
    language: existing.language || incoming.language,
    languageConfidence: existing.languageConfidence ?? incoming.languageConfidence,
  };
}

// ─── Multilingual WER / CER Evaluation Helpers ───────────────────────────────

export function normalizeTextForEval(text: string): string {
  // Strictly preserves script letters (Arabic ي/ك/ة/أ/إ, Turkish ı/İ/ğ/ş/ç/ö/ü, Azerbaijani ə/Ə/x/q)
  return String(text || '')
    .normalize('NFC')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s\u200c]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface ErrorCounts {
  substitutions: number;
  deletions: number;
  insertions: number;
  refLength: number;
  rate: number;
}

function editDistanceOps<T>(ref: T[], hyp: T[]): ErrorCounts {
  const m = ref.length;
  const n = hyp.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j - 1] + cost,
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
      );
    }
  }

  // Backtrack S / D / I counts
  let i = m;
  let j = n;
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      substitutions += 1;
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      deletions += 1;
      i -= 1;
    } else {
      insertions += 1;
      j -= 1;
    }
  }

  const refLength = Math.max(1, m);
  return {
    substitutions,
    deletions,
    insertions,
    refLength: m,
    rate: Number(((substitutions + deletions + insertions) / refLength).toFixed(4)),
  };
}

export function computeWer(reference: string, hypothesis: string): ErrorCounts {
  const refWords = normalizeTextForEval(reference).split(' ').filter(Boolean);
  const hypWords = normalizeTextForEval(hypothesis).split(' ').filter(Boolean);
  return editDistanceOps(refWords, hypWords);
}

export function computeCer(reference: string, hypothesis: string): ErrorCounts {
  const refChars = Array.from(normalizeTextForEval(reference).replace(/\s+/g, ''));
  const hypChars = Array.from(normalizeTextForEval(hypothesis).replace(/\s+/g, ''));
  return editDistanceOps(refChars, hypChars);
}
