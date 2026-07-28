/** Persian labels for server-driven suggestion playlists (UI only). */

export type SuggestionKind = 'daily' | 'taste' | 'preferences' | 'history' | string | undefined;

/** Editorial suffixes appended by auto daily builder — strip for display. */
export const PLAYLIST_FLAIR_EN = [
  'Daily Mix',
  'Heat',
  'Pulse',
  'Refuge',
  'Late Night',
  'Sunrise',
  'Throwback',
  'Fresh Cuts',
  'On Repeat',
  'Mood Board',
  'Slow Burn',
  'Heavy Rotation',
];

export function stripPlaylistFlairFromName(name: string): string {
  const raw = String(name || '').trim();
  if (!raw) return raw;
  const parts = raw.split(/\s*[•·]\s*/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1].trim();
    if (PLAYLIST_FLAIR_EN.some((f) => last.toLowerCase() === f.toLowerCase())) {
      return parts.slice(0, -1).join(' • ').trim() || raw;
    }
  }
  return raw;
}

export function khimePlaylistOwnerLabel(owner?: string | null): string {
  if (owner === 'khime-daily') return 'گلچین روزانه';
  if (owner === 'khime-taste') return 'پیشنهاد ویژه';
  if (owner === 'khime-prefs') return 'گلچین سبک‌ها';
  if (owner === 'khime-system') return 'لیست سیستمی خیمه';
  if (owner === 'khime') return 'خیمه';
  return owner || 'خیمه';
}

export function formatNoheCount(count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return `${n.toLocaleString('fa-IR')} نوحه / نوا`;
}

/** Short count for tight UI (number only). */
export function formatNoheCountMicro(count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return n.toLocaleString('fa-IR');
}

export function suggestionDisplayName(kind: SuggestionKind, fallbackName?: string): string {
  if (kind === 'taste' || kind === 'history') return 'پیشنهاد ویژه برای شما';
  if (kind === 'preferences') return 'گلچین برای شما';
  const name = stripPlaylistFlairFromName(String(fallbackName || '').trim());
  if (/suggested for you/i.test(name)) return 'پیشنهاد ویژه برای شما';
  if (/picked for you/i.test(name)) return 'گلچین برای شما';
  if (/khime/i.test(name) && /test/i.test(name)) return 'پیشنهاد ویژه برای شما';
  if (/^khime[-\s]/i.test(name)) return 'پیشنهاد ویژه برای شما';
  return name || 'پیشنهاد ویژه برای شما';
}

export function suggestionDisplayDescription(
  kind: SuggestionKind,
  fallback?: string,
  preferredGenres?: string[],
): string {
  const raw = String(fallback || '').trim();
  if (kind === 'taste' || kind === 'history') {
    if (/listening history/i.test(raw) || raw.includes('سابقه')) {
      return 'گلچین روزانه شخصی‌سازی شده بر اساس سابقه گوش دادن شما.';
    }
    return 'پیشنهادهایی بر اساس سبک‌ها و مداحانی که بیشتر گوش داده‌اید.';
  }
  if (kind === 'preferences') {
    const genres = (preferredGenres || []).filter(Boolean);
    if (genres.length > 0) {
      return `گلچین روزانه از سبک‌های مورد علاقه شما: ${genres.join('، ')}.`;
    }
    return 'گلچین روزانه بر اساس سبک‌های انتخابی شما.';
  }
  if (/fresh shuffle/i.test(raw) || /refreshed every day/i.test(raw)) {
    return 'نوحه‌های تازه هر روز — بر اساس این دسته‌بندی.';
  }
  if (/curated mix from/i.test(raw) || /curated tracks from/i.test(raw)) {
    return 'گلچین دستی از کتابخانه خیمه.';
  }
  if (/daily picks from your favorite genres/i.test(raw) && preferredGenres?.length) {
    return `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`;
  }
  if (/based on your love for/i.test(raw)) {
    return 'بر اساس سبک‌ها و مداحانی که بیشتر دوست دارید.';
  }
  const cleaned = sanitizeSuggestionDescription(raw);
  if (cleaned && !/^[a-z0-9\s•·\-]+$/i.test(cleaned)) return cleaned;
  if (kind === 'daily') return 'گلچین روزانه خیمه';
  return cleaned || 'پیشنهاد روزانه خیمه';
}

export const UPLOADED_PLAYLIST_DISPLAY_NAME = 'موسیقی‌های بارگذاری شده';

/** Strip legacy English fragments from server descriptions (e.g. "12 songs"). */
export function sanitizeSuggestionDescription(raw: string): string {
  return String(raw || '')
    .replace(/\b\d+\s*songs?\b/gi, (m) => m.replace(/songs?/gi, 'نوحه'))
    .replace(/\b\d+\s*tracks?\b/gi, (m) => m.replace(/tracks?/gi, 'نوحه'))
    .trim();
}
