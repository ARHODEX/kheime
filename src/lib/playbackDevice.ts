const STORAGE_KEY = 'khime_device_id_v1';
const LABEL_KEY = 'khime_device_label_v1';

function randomId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getPlaybackDeviceId(): string {
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return randomId();
  }
}

export function getPlaybackDeviceLabel(): string {
  try {
    const saved = localStorage.getItem(LABEL_KEY);
    if (saved) return saved;
  } catch {
    /* ignore */
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'آیفون';
  if (/Android/i.test(ua)) return 'اندروید';
  if (/Macintosh|Mac OS/i.test(ua)) return 'مک';
  if (/Windows/i.test(ua)) return 'ویندوز';
  if (/Linux/i.test(ua)) return 'لینوکس';
  return 'مرورگر';
}
