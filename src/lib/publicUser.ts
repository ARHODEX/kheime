import { toAsciiDigits } from './phoneNormalize';

/** True if string looks like an Iranian mobile stored as username. */
export function isPhoneLikeHandle(value: string): boolean {
  const d = toAsciiDigits(String(value || '').trim()).replace(/\D/g, '');
  return /^09\d{9}$/.test(d);
}

/** Label safe to show in UI — never exposes mobile-as-username. */
export function publicUserLabel(opts: {
  displayName?: string | null;
  username?: string | null;
  fallback?: string;
}): string {
  const dn = String(opts.displayName || '').trim();
  if (dn) return dn;
  const un = String(opts.username || '').trim();
  if (un && !isPhoneLikeHandle(un)) return un;
  return opts.fallback || 'کاربر';
}
