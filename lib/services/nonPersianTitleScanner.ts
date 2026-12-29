import { smartTranslateEnglishTitleToPersian } from './smartAudioMetadata';

export type NonPersianLanguageCode = 'en' | 'tr' | 'az' | 'latin';

export interface NonPersianTrackItem {
  path: string;
  trackId?: string;
  title: string;
  rawName: string;
  artist: string;
  album: string;
  titleEn?: string;
  language: NonPersianLanguageCode;
  languageLabel: string;
  confidence: 'high' | 'medium';
  reason: string;
}

export interface NonPersianScanCounts {
  total: number;
  en: number;
  tr: number;
  az: number;
  latin: number;
}

export interface NonPersianScanResult {
  counts: NonPersianScanCounts;
  items: NonPersianTrackItem[];
}

const LANGUAGE_LABELS: Record<NonPersianLanguageCode, string> = {
  en: 'انگلیسی',
  tr: 'ترکی استانبولی',
  az: 'ترکی آذری',
  latin: 'لاتین / فینگلیش',
};

const PERSIAN_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;
const AZ_UNIQUE_CHAR_RE = /[əƏ]/;
const TR_AZ_DIACRITIC_RE = /[ğĞşŞıİöÖüÜçÇ]/;
const TR_UNIQUE_CUE_RE = /\b(ve|bir|ile|için|icin|aşk|ask|aşkı|kalp|kalbim|gece|gün|gun|yeni|güzel|guzel|gönül|gonul|şehit|sehit|ağıt|agit|ilahi|ilâhi|ezgi|ezgisi|müzik|muzik|hüseyin|huseyin|kerbela|ben|sen|sana|bana|olsun|gibi|kadar|çok|cok|değil|degil|yok|var|canım|canim|yarim|göz|goz|ağla|agla|ağlama|aglama|ağlarım|aglarim|yüreğim|yuregim|vatan|hasret|özlem|ozlem|söz|soz|müslüman|musluman)\b/i;
const AZ_CUE_RE = /\b(mərsiyə|mersiye|məhərrəm|meherrem|kərbəla|kerbela|hüseyn|huseyn|vətən|veten|şəhid|sehid|gözəl|gozel|ürək|urek|sən|mən|dünya|dunya|eşq|esq|novhə|novhe|rovhə|rovhe|əza|əzadarlıq|ezadarliq|axşam|axsam|gecə|gece|ana|ata|qardaş|qardas|qan|ağla|ağlaram|aglaram|qurban|olam|canim|feda|olsun|ebelfezl|əbəlfəzl|zeyneb|zeynəb|salam|göz|gözyaşı|gozyasi|dərdi|derdi|dərd|xanım|xanim|ağa|aga|yox|var|mənə|sənə|bizim|sizə|ürəyim|ureyim|bacı|baci|qəlb|qelb|şəhriyar|azərbaycan|azerbaycan|təbriz|tebriz|bakı|baki)\b/i;
const ENGLISH_COMMON_RE = /\b(the|and|for|with|from|into|of|to|in|on|at|my|your|our|his|her|their|you|me|we|love|night|day|tears|cry|silent|prayer|heart|soul|light|dark|journey|rain|wind|sky|star|dream|forever|always|never|alone|broken|memory|memories|song|music|audio|track|part|live|slow|remix|version|cover|original|official|new|sad|happy|peace|hope|faith|god|lord|time|life|world|road|home|mother|father|brother|sister|moon|sun|fire|water|blood|grief|sorrow|lament|elegy|story|voice|echo|whisper|dawn|dusk|evening|morning)\b/i;
const FINGLISH_CUE_RE = /\b(ya|ey|bar|dar|ba|be|az|ke|to|man|delam|dast|shab|shabe|rooz|roze|nohe|madahi|ashura|arbaeen|moharam|muharram|hossein|hosein|husein|abbas|abalfazl|zeynab|zainab|mahdi|fateme|fatemeh|ali|karbala|agha|salam|sarban|alamdar|khoda|ashegh|eshgh|gham|ashk|gerye|bigharar|biya|mirim|mikham|nemidunam|goftam|didi|jaan|jan|mowla|mawla|sayyed|seyed|imam|emam|shahid|shohada)\b/i;

function stripFileExtension(raw: string): string {
  return String(raw || '').replace(/\.(mp3|wav|flac|m4a|ogg|aac|wma|opus|webm)$/i, '').trim();
}

function normalizeDisplayText(raw: string): string {
  return stripFileExtension(raw).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function classifyTrackTitleLanguage(
  rawTitle: string,
  rawName?: string,
  artistContext?: string,
): {
  needsTranslation: boolean;
  language: NonPersianLanguageCode | 'fa';
  confidence: 'high' | 'medium';
  reason: string;
} {
  const title = normalizeDisplayText(rawTitle || rawName || '');
  if (!title) {
    return { needsTranslation: false, language: 'fa', confidence: 'high', reason: 'خالی' };
  }

  // Count script characters
  let persianCount = 0;
  let latinCount = 0;
  for (const ch of title) {
    if (PERSIAN_ARABIC_RE.test(ch)) persianCount++;
    else if (LATIN_LETTER_RE.test(ch)) latinCount++;
  }

  if (latinCount === 0) {
    return { needsTranslation: false, language: 'fa', confidence: 'high', reason: 'فارسی' };
  }

  // Skip tracks that already have a real Persian title (unless almost entirely Latin noise like "Track 1 (صوت)")
  const scriptRatio = latinCount / (latinCount + persianCount);
  if (persianCount >= 2 && scriptRatio < 0.72) {
    return { needsTranslation: false, language: 'fa', confidence: 'high', reason: 'دارای عنوان فارسی' };
  }

  const lower = title.toLowerCase();
  const hasAzUnique = AZ_UNIQUE_CHAR_RE.test(title);
  const hasTrAzDiacritics = TR_AZ_DIACRITIC_RE.test(title);
  const hasAzWord = AZ_CUE_RE.test(lower);
  const hasTrWord = TR_UNIQUE_CUE_RE.test(lower);
  const hasEnWord = ENGLISH_COMMON_RE.test(lower);
  const hasFinglishWord = FINGLISH_CUE_RE.test(lower);

  const artistHint = String(artistContext || '').toLowerCase();
  const artistLooksAz = /(باکویی|تبریز|اردبیل|آذری|آذربایجان|موذن|زنجانی|بختیاری|azar|azer|baku|tabriz|ardabil|mirmohammad|səlim|selim)/i.test(artistHint);
  const artistLooksTr = /(استانبول|ترکیه|turkey|istanbul|türk|turk|ilahi|sami|maher|yusuf)/i.test(artistHint);

  // Azerbaijani Turkish — "ə" is unique to Azerbaijani Latin alphabet
  if (hasAzUnique) {
    return {
      needsTranslation: true,
      language: 'az',
      confidence: 'high',
      reason: 'دارای حروف اختصاصی ترکی آذری (ə)',
    };
  }

  // Strong Azerbaijani lexical cues
  if (hasAzWord && !hasEnWord) {
    return {
      needsTranslation: true,
      language: 'az',
      confidence: hasTrAzDiacritics || artistLooksAz ? 'high' : 'medium',
      reason: 'واژگان ترکی آذری',
    };
  }

  // Turkish diacritics or strong Turkish words
  if (hasTrAzDiacritics) {
    if (artistLooksAz || /\b(qardas|novhe|rovhe|ezadarliq|aglaram|gozel|veten|sehid|urek|ebelfezl)\b/i.test(lower)) {
      return {
        needsTranslation: true,
        language: 'az',
        confidence: 'medium',
        reason: 'نشانه ترکی آذری (حروف خاص + زمینه مداح)',
      };
    }
    return {
      needsTranslation: true,
      language: 'tr',
      confidence: 'high',
      reason: 'دارای حروف اختصاصی ترکی استانبولی',
    };
  }

  if (hasTrWord && !hasEnWord && !hasFinglishWord) {
    return {
      needsTranslation: true,
      language: 'tr',
      confidence: artistLooksTr ? 'high' : 'medium',
      reason: 'واژگان ترکی استانبولی',
    };
  }

  if (hasEnWord && !hasFinglishWord) {
    return {
      needsTranslation: true,
      language: 'en',
      confidence: 'high',
      reason: 'ساختار و واژگان انگلیسی',
    };
  }

  if (hasFinglishWord) {
    return {
      needsTranslation: true,
      language: 'latin',
      confidence: 'medium',
      reason: 'عنوان فینگلیش / لاتین مذهبی',
    };
  }

  // Default fallback for pure Latin titles without clear Turkish/Azeri/Finglish markers
  if (latinCount >= 3 && persianCount === 0) {
    if (artistLooksAz) {
      return { needsTranslation: true, language: 'az', confidence: 'medium', reason: 'عنوان لاتین (زمینه آذری)' };
    }
    if (artistLooksTr) {
      return { needsTranslation: true, language: 'tr', confidence: 'medium', reason: 'عنوان لاتین (زمینه ترکی)' };
    }
    const wordCount = title.split(/\s+/).filter(Boolean).length;
    if (wordCount >= 2 && /[aeiou]{1,2}[a-z]+/i.test(title)) {
      return { needsTranslation: true, language: 'en', confidence: 'medium', reason: 'عنوان با حروف لاتین (نیاز به فارسی‌سازی)' };
    }
    return { needsTranslation: true, language: 'latin', confidence: 'medium', reason: 'عنوان با حروف لاتین بدون معادل فارسی' };
  }

  return { needsTranslation: false, language: 'fa', confidence: 'medium', reason: 'فارسی' };
}

export function scanNonPersianTitles(
  musicIndex: any[],
  opts?: { lang?: string; q?: string; limit?: number },
): NonPersianScanResult {
  const langFilter = String(opts?.lang || 'all').trim().toLowerCase();
  const query = String(opts?.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(500, Number(opts?.limit) || 250));

  const counts: NonPersianScanCounts = { total: 0, en: 0, tr: 0, az: 0, latin: 0 };
  const matched: NonPersianTrackItem[] = [];

  for (const track of Array.isArray(musicIndex) ? musicIndex : []) {
    if (!track || !track.path) continue;
    const displayTitle = normalizeDisplayText(track.title || track.name || '');
    const rawName = String(track.name || '');
    const artist = String(track.artist || (Array.isArray(track.artists) ? track.artists.join('، ') : '') || '').trim();
    const album = String(track.album || '').trim();

    const check = classifyTrackTitleLanguage(displayTitle, rawName, artist);
    if (!check.needsTranslation || check.language === 'fa') continue;

    counts.total++;
    counts[check.language]++;

    if (langFilter && langFilter !== 'all' && check.language !== langFilter) {
      continue;
    }

    if (query) {
      const hay = `${displayTitle} ${rawName} ${artist} ${album} ${track.titleEn || ''}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }

    if (matched.length < limit) {
      matched.push({
        path: String(track.path),
        trackId: track.trackId ? String(track.trackId) : undefined,
        title: displayTitle,
        rawName: stripFileExtension(rawName),
        artist,
        album,
        titleEn: track.titleEn ? String(track.titleEn) : undefined,
        language: check.language,
        languageLabel: LANGUAGE_LABELS[check.language],
        confidence: check.confidence,
        reason: check.reason,
      });
    }
  }

  // Sort high-confidence items first, then alphabetically by language & title
  matched.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'high' ? -1 : 1;
    if (a.language !== b.language) return a.language.localeCompare(b.language);
    return a.title.localeCompare(b.title);
  });

  return { counts, items: matched };
}

export async function suggestPersianTitleForTrack(input: {
  title: string;
  artist?: string;
  rawName?: string;
  language?: NonPersianLanguageCode;
  bypassCache?: boolean;
}) {
  const cleanTitle = normalizeDisplayText(input.title || input.rawName || '');
  if (!cleanTitle) {
    return { ok: false as const, reason: 'empty_or_persian' as const, error: 'عنوان نامعتبر است.' };
  }
  const langTag = input.language ? `[${LANGUAGE_LABELS[input.language]}] ` : '';
  return smartTranslateEnglishTitleToPersian(cleanTitle, {
    artistContext: input.artist || undefined,
    filenameHint: input.rawName ? `${langTag}${input.rawName}` : langTag || undefined,
    bypassCache: input.bypassCache,
  });
}

export async function applyPersianTitlesToCatalog(params: {
  updates: Array<{ path: string; titleFa: string }>;
  musicIndex: any[];
  loadMusicIndexCache: () => any | Promise<any>;
  saveMusicIndexCache: (cache: any) => void | Promise<void>;
}): Promise<{ appliedCount: number; failedCount: number; updated: Array<{ path: string; titleFa: string }> }> {
  const { updates, musicIndex, loadMusicIndexCache, saveMusicIndexCache } = params;
  const byPath = new Map<string, any>();
  for (const t of Array.isArray(musicIndex) ? musicIndex : []) {
    if (t?.path) byPath.set(String(t.path), t);
  }

  let cache: any = null;
  try {
    cache = await loadMusicIndexCache();
  } catch {
    cache = null;
  }

  let appliedCount = 0;
  let failedCount = 0;
  const updated: Array<{ path: string; titleFa: string }> = [];

  for (const raw of updates) {
    const trackPath = String(raw?.path || '').trim();
    const cleanFa = String(raw?.titleFa || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);

    if (!trackPath || !cleanFa || !PERSIAN_ARABIC_RE.test(cleanFa)) {
      failedCount++;
      continue;
    }

    const memTrack = byPath.get(trackPath);
    if (!memTrack) {
      failedCount++;
      continue;
    }

    const oldTitle = String(memTrack.title || '').trim();
    if (oldTitle && !PERSIAN_ARABIC_RE.test(oldTitle) && !memTrack.titleEn) {
      memTrack.titleEn = oldTitle;
    }
    memTrack.title = cleanFa;

    if (cache && typeof cache === 'object') {
      const entry = cache[trackPath] || (cache.files && cache.files[trackPath]);
      if (entry && typeof entry === 'object') {
        if (oldTitle && !PERSIAN_ARABIC_RE.test(oldTitle) && !entry.titleEn) {
          entry.titleEn = oldTitle;
        }
        entry.title = cleanFa;
      }
    }

    appliedCount++;
    updated.push({ path: trackPath, titleFa: cleanFa });
  }

  if (appliedCount > 0 && cache && typeof cache === 'object') {
    await saveMusicIndexCache(cache);
  }

  return { appliedCount, failedCount, updated };
}
