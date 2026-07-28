/** Persian UI labels for in-app notifications (display only; server logs stay English). */

const TITLE_MAP: Record<string, string> = {
  Welcome: 'خوش آمدید',
  'Welcome to Khime': 'به خیمه خوش آمدید',
  'New update': 'به‌روزرسانی جدید',
  Maintenance: 'تعمیر و نگهداری',
  Announcement: 'اطلاعیه',
};

export function notificationDisplayTitle(raw: string): string {
  const t = String(raw || '').trim();
  if (!t) return 'اعلان';
  return TITLE_MAP[t] || t;
}

export function notificationDisplayMessage(raw: string): string {
  let m = String(raw || '').trim();
  if (!m) return '';
  if (/we(?:'ll| will) surface updates here when they arrive/i.test(m)) {
    return 'وقتی خبری باشد اینجا نشان داده می‌شود.';
  }
  m = m.replace(/\b(\d+)\s*songs?\b/gi, '$1 نوحه');
  m = m.replace(/\b(\d+)\s*tracks?\b/gi, '$1 نوحه');
  return m;
}

export function formatNotificationRelativeTimeFa(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'همین الان';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m.toLocaleString('fa-IR')} دقیقه پیش`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h.toLocaleString('fa-IR')} ساعت پیش`;
  return new Date(ts).toLocaleString('fa-IR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
