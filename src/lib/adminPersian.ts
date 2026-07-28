/** Persian labels for admin panel UI (readiness items from API, status codes, etc.). */

export function readinessLabelFa(id: string, fallback: string): string {
  const map: Record<string, string> = {
    node_env: 'محیط NODE_ENV روی production',
    session_secure: 'کوکی نشست فقط روی HTTPS',
    session_secret: 'SESSION_SECRET تنظیم و طولانی',
    mongo: 'ذخیره‌سازی کاربران در MongoDB',
    trust_proxy: 'اعتماد به پروکسی (IP درست پشت nginx)',
    static_dist: 'سرو فایل‌های build فرانت (اختیاری)',
    trust_page: 'صفحه اعتماد / حریم خصوصی در پایگاه داده',
  };
  return map[id] || fallback;
}

export function readinessHintFa(id: string, hint: string): string {
  const map: Record<string, string> = {
    node_env: hint === 'production' ? 'production فعال است' : `وضعیت: ${hint || 'تنظیم نشده'}`,
    session_secure: 'برای HTTPS مقدار SESSION_COOKIE_SECURE=1 بگذارید',
    session_secret: 'در production از secret پیش‌فرض استفاده نکنید',
    mongo: hint.includes('Mongo') ? 'MongoDB متصل است' : 'فعلاً users/ روی دیسک (مناسب توسعه)',
    trust_proxy: 'برای IP واقعی کاربران پشت nginx فعال است',
    static_dist: 'پس از vite build در production توصیه می‌شود',
    trust_page: hint.includes('present')
      ? 'سند public_trust_page موجود است'
      : 'تا ذخیره از ادمین، متن پیش‌فرض نمایش داده می‌شود',
  };
  return map[id] || hint;
}

export function onlineStatusFa(status?: string): string {
  const s = String(status || '').toLowerCase();
  if (s === 'idle') return 'بیکار';
  if (s === 'playing' || s === 'listen') return 'در حال پخش';
  if (s === 'paused') return 'مکث';
  return status || '—';
}

export function translateAnalyticsNote(note?: string): string {
  const raw = String(note || '').trim();
  if (!raw) return '';
  if (raw.includes('hashed IPs'))
    return 'بازدیدکنندگان یکتا با هش IP (محدود) شمارش می‌شوند؛ جمع روزها به‌معنای یکتا در کل دوره نیست.';
  return raw;
}

export function translateVisitLogNote(note?: string): string {
  const raw = String(note || '').trim();
  if (!raw) return '';
  if (raw.includes('Montify shell') || raw.includes('page view'))
    return 'هر ردیف هنگام بازدید از پوسته خیمه ثبت می‌شود (همان بازه حدود ۷۵ ثانیه‌ای dedupe). ستون کاربر فقط اگر قبلاً وارد شده باشد پر می‌شود.';
  return raw;
}
