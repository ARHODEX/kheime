import { toAsciiDigits } from './phoneNormalize';

/** Usernames that must never be claimed as custom handles. */
export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'sys',
  'api',
  'auth',
  'login',
  'logout',
  'register',
  'signup',
  'signin',
  'otp',
  'manager',
  'managers',
  'artist',
  'artists',
  'user',
  'users',
  'profile',
  'public',
  'public_album',
  'public-album',
  'montify',
  'khime',
  'kheime',
  'namayeh',
  'studio',
  'jam',
  'playlist',
  'playlists',
  'album',
  'albums',
  'track',
  'tracks',
  'stream',
  'cover',
  'guest',
  'anonymous',
  'null',
  'undefined',
  'me',
  'self',
  'support',
  'help',
  'static',
  'assets',
  'favicon',
]);

/** True if the handle looks like a phone number or long digit sequence. */
export function isPhoneLikeHandle(value: unknown): boolean {
  const raw = toAsciiDigits(String(value ?? '').trim());
  if (!raw) return false;
  const compact = raw.replace(/[\s\-().+]/g, '');
  if (/^(?:00?98|98)?0?9\d{9}$/.test(compact)) return true;
  if (/^9\d{9}$/.test(compact)) return true;
  // Pure digits of 7+ chars or user_<phone>
  if (/^\d{7,}$/.test(compact)) return true;
  if (/^(?:user|artist|u)_?(?:00?98|98)?0?9\d{9}$/i.test(compact)) return true;
  return false;
}

export function normalizeUsernameInput(raw: unknown): string {
  return toAsciiDigits(String(raw ?? ''))
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export type UsernameValidationResult =
  | { ok: true; username: string }
  | { ok: false; code: 'username_invalid' | 'phone_not_allowed' | 'username_reserved'; message: string };

export function validateCustomUsername(raw: unknown): UsernameValidationResult {
  const username = normalizeUsernameInput(raw);

  if (isPhoneLikeHandle(username)) {
    return {
      ok: false,
      code: 'phone_not_allowed',
      message: 'شماره موبایل یا اعداد مشابه آن نمی‌تواند به عنوان نام کاربری استفاده شود.',
    };
  }

  if (username.length < 3 || username.length > 32) {
    return {
      ok: false,
      code: 'username_invalid',
      message: 'نام کاربری باید بین ۳ تا ۳۲ کاراکتر باشد.',
    };
  }

  if (!/^[a-z0-9_]+$/.test(username)) {
    return {
      ok: false,
      code: 'username_invalid',
      message: 'نام کاربری فقط می‌تواند شامل حروف کوچک انگلیسی (a-z)، اعداد و _ باشد.',
    };
  }

  if (username.startsWith('_') || username.endsWith('_') || username.includes('__')) {
    return {
      ok: false,
      code: 'username_invalid',
      message: 'نام کاربری نباید با _ شروع یا تمام شود یا دو _ پشت سر هم داشته باشد.',
    };
  }

  if (!/[a-z]/.test(username)) {
    return {
      ok: false,
      code: 'username_invalid',
      message: 'نام کاربری باید حداقل یک حرف انگلیسی داشته باشد.',
    };
  }

  if (RESERVED_USERNAMES.has(username)) {
    return {
      ok: false,
      code: 'username_reserved',
      message: 'این نام کاربری قابل انتخاب نیست.',
    };
  }

  return { ok: true, username };
}

// Common Persian first/last names & maddahi honorific-adjacent tokens for readable English handles
const PERSIAN_WORD_MAP: Record<string, string> = {
  // Common first names
  'علی': 'ali',
  'حسین': 'hossein',
  'حسن': 'hassan',
  'مهدی': 'mehdi',
  'محمد': 'mohammad',
  'محمدحسین': 'mohammadhossein',
  'محمدرضا': 'mohammadreza',
  'محمدعلی': 'mohammadali',
  'امیر': 'amir',
  'امیرحسین': 'amirhossein',
  'امیرعباس': 'amirabbas',
  'امیرعلی': 'amirali',
  'رضا': 'reza',
  'علیرضا': 'alireza',
  'حمیدرضا': 'hamidreza',
  'جواد': 'javad',
  'سجاد': 'sajjad',
  'صادق': 'sadegh',
  'باقر': 'bagher',
  'کاظم': 'kazem',
  'هادی': 'hadi',
  'داود': 'davood',
  'داوود': 'davood',
  'دانیال': 'danial',
  'میثم': 'meysam',
  'محمود': 'mahmoud',
  'محسن': 'mohsen',
  'مجید': 'majid',
  'مسعود': 'masoud',
  'سعید': 'saeed',
  'احمد': 'ahmad',
  'اکبر': 'akbar',
  'اصغر': 'asghar',
  'ابوالفضل': 'abolfazl',
  'عباس': 'abbas',
  'مرتضی': 'morteza',
  'مصطفی': 'mostafa',
  'مجتبی': 'mojtaba',
  'پویا': 'pouya',
  'پارسا': 'parsa',
  'سینا': 'sina',
  'سروش': 'soroush',
  'نیما': 'nima',
  'کیان': 'kian',
  'آرش': 'arash',
  'عرفان': 'erfan',
  'سبحان': 'sobhan',
  'یاسین': 'yasin',
  'طاها': 'taha',
  'مبین': 'mobin',
  'متین': 'matin',
  'فاطمه': 'fatemeh',
  'زهرا': 'zahra',
  'زینب': 'zeynab',
  'مریم': 'maryam',
  'سارا': 'sara',
  'نرگس': 'narges',
  'هانیه': 'haniyeh',
  'نازنین': 'nazanin',
  'کوثر': 'kosar',
  'ریحانه': 'reyhaneh',
  'رقیه': 'roghayeh',
  // Common surnames / artists
  'عباسی': 'abbasi',
  'رسولی': 'rasouli',
  'محمدی': 'mohammadi',
  'حسینی': 'hosseini',
  'حسنی': 'hasani',
  'رضایی': 'rezaei',
  'موسوی': 'mousavi',
  'کریمی': 'karimi',
  'نریمانی': 'narimani',
  'پویانفر': 'pouyanfar',
  'هلالی': 'helali',
  'مطیعی': 'motiee',
  'خلج': 'khalaj',
  'حیدری': 'heydari',
  'بنی': 'bani',
  'سیب': 'sib',
  'سرخی': 'sorkhi',
  'طاهری': 'taheri',
  'احمدی': 'ahmadi',
  'کاظمی': 'kazemi',
  'مرادی': 'moradi',
  'صادقی': 'sadeghi',
  'نجفی': 'najafi',
  'باقری': 'bagheri',
  'اکبری': 'akbari',
  'قاسمی': 'ghasemi',
  'جعفری': 'jafari',
  'شریفی': 'sharifi',
  'سلیمانی': 'soleimani',
  'رحیمی': 'rahimi',
  'زارع': 'zare',
  'اسماعیلی': 'esmaeili',
  'میرداماد': 'mirdamad',
  'سلحشور': 'salahshour',
  'حدادیان': 'hadadian',
  'مقدم': 'moghadam',
  'علیمی': 'alimi',
  'بخشنده': 'bakhshandeh',
  'فخلعی': 'fakhlai',
  'پناهی': 'panahi',
  'رعنایی': 'ranaei',
  'پیرهادی': 'pirhadi',
  'بندانی': 'bandani',
  'نیشابوری': 'neyshabouri',
  'آهنگران': 'ahangaran',
  'کویتی': 'koveyti',
  'پور': 'pour',
  // Honorifics if kept
  'سید': 'seyed',
  'حاج': 'haj',
  'کربلایی': 'karbalaei',
  'آقا': 'agha',
};

const PERSIAN_CHAR_MAP: Record<string, string> = {
  'آ': 'a',
  'ا': 'a',
  'أ': 'a',
  'إ': 'e',
  'ب': 'b',
  'پ': 'p',
  'ت': 't',
  'ث': 's',
  'ج': 'j',
  'چ': 'ch',
  'ح': 'h',
  'خ': 'kh',
  'د': 'd',
  'ذ': 'z',
  'ر': 'r',
  'ز': 'z',
  'ژ': 'zh',
  'س': 's',
  'ش': 'sh',
  'ص': 's',
  'ض': 'z',
  'ط': 't',
  'ظ': 'z',
  'ع': 'a',
  'غ': 'gh',
  'ف': 'f',
  'ق': 'gh',
  'ک': 'k',
  'ك': 'k',
  'گ': 'g',
  'ل': 'l',
  'م': 'm',
  'ن': 'n',
  'و': 'o',
  'ؤ': 'o',
  'ه': 'h',
  'ة': 'eh',
  'ی': 'i',
  'ي': 'i',
  'ئ': 'i',
  'ى': 'a',
};

function normalizePersianForSlug(raw: string): string {
  return toAsciiDigits(String(raw || ''))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u064A\u0649\u06D2]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0629/g, 'ه')
    .replace(/[\u200C-\u200F\uFEFF]/g, ' ')
    .trim();
}

function transliteratePersianToken(token: string): string {
  const mapped = PERSIAN_WORD_MAP[token];
  if (mapped) return mapped;

  // Handle common "-ی" (ye-ye nesbat) suffix when stem is in dictionary
  if (token.endsWith('ی') && token.length > 2) {
    const stem = token.slice(0, -1);
    if (PERSIAN_WORD_MAP[stem]) {
      const base = PERSIAN_WORD_MAP[stem];
      return base.endsWith('a') || base.endsWith('o') ? `${base}ei` : `${base}i`;
    }
  }

  let out = '';
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
      continue;
    }
    if (i === 0 && ch === 'ا') {
      out += 'a';
      continue;
    }
    if (ch === 'و') {
      out += i === 0 ? 'v' : i === token.length - 1 ? 'o' : 'ou';
      continue;
    }
    if (ch === 'ه' && i === token.length - 1 && token.length > 2) {
      out += 'eh';
      continue;
    }
    if (ch === 'ی') {
      out += i === 0 ? 'y' : 'i';
      continue;
    }
    if (ch === 'ع' && i > 0) {
      out += i === token.length - 1 ? '' : 'a';
      continue;
    }
    out += PERSIAN_CHAR_MAP[ch] ?? '';
  }
  return out;
}

/**
 * Converts a Persian (or mixed) display name into a readable lowercase ASCII handle slug.
 * Never returns phone numbers, reserved words, or invalid characters.
 */
export function transliterateDisplayNameToSlug(
  displayName: string,
  opts?: { extraLatinFallback?: (text: string) => string },
): string {
  const cleaned = normalizePersianForSlug(displayName);
  if (!cleaned || isPhoneLikeHandle(cleaned)) return '';

  const rawTokens = cleaned
    .split(/[\s\-_.،,|/&]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const latinParts: string[] = [];
  for (const tok of rawTokens) {
    if (isPhoneLikeHandle(tok) || /^\d+$/.test(tok)) continue;
    let ascii = '';
    if (/^[a-zA-Z0-9]+$/.test(tok)) {
      ascii = tok.toLowerCase();
    } else if (/[\u0600-\u06FF]/.test(tok)) {
      ascii = transliteratePersianToken(tok);
    } else if (opts?.extraLatinFallback) {
      ascii = opts.extraLatinFallback(tok).toLowerCase();
    }
    const safePart = ascii.replace(/[^a-z0-9]/g, '');
    if (safePart) latinParts.push(safePart);
  }

  let slug = latinParts.join('_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (slug.length > 24) {
    slug = slug.slice(0, 24).replace(/_+$/g, '');
  }

  if (!slug || slug.length < 3 || !/[a-z]/.test(slug) || isPhoneLikeHandle(slug) || RESERVED_USERNAMES.has(slug)) {
    return '';
  }
  return slug;
}
