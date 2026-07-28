/** Persian relative time for catalog / release timestamps. */

const faDigits = (n: number) => n.toLocaleString('fa-IR');

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Resolve best available release/upload timestamp from track metadata. */
export function trackReleaseTimestamp(track: {
  modified?: number | null;
  createdAt?: number | null;
  uploadDate?: number | string | null;
  releaseDate?: number | string | null;
}): number {
  const raw = [
    track.createdAt,
    track.uploadDate,
    track.releaseDate,
    track.modified,
  ];
  for (const v of raw) {
    if (v == null || v === '') continue;
    const n = typeof v === 'number' ? v : Date.parse(String(v));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/** e.g. «امروز»، «۲ روز پیش»، «۳ ماه پیش» */
export function formatRelativeTimeFa(inputMs: number, nowMs: number = Date.now()): string {
  if (!inputMs || !Number.isFinite(inputMs) || inputMs <= 0) return '';

  const todayStart = startOfLocalDay(nowMs);
  const dayStart = startOfLocalDay(inputMs);
  const dayDiff = Math.round((todayStart - dayStart) / 86_400_000);

  if (dayDiff <= 0) return 'امروز';
  if (dayDiff === 1) return 'دیروز';
  if (dayDiff < 7) return `${faDigits(dayDiff)} روز پیش`;

  const weekDiff = Math.floor(dayDiff / 7);
  if (dayDiff < 30) {
    return weekDiff <= 1 ? '۱ هفته پیش' : `${faDigits(weekDiff)} هفته پیش`;
  }

  const monthDiff = Math.floor(dayDiff / 30);
  if (dayDiff < 365) {
    return monthDiff <= 1 ? '۱ ماه پیش' : `${faDigits(monthDiff)} ماه پیش`;
  }

  const yearDiff = Math.floor(dayDiff / 365);
  return yearDiff <= 1 ? '۱ سال پیش' : `${faDigits(yearDiff)} سال پیش`;
}
