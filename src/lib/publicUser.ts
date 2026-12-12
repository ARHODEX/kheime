import { isPhoneLikeHandle } from '../shared/usernameValidation';

export { isPhoneLikeHandle };

/** Label safe to show in UI — never exposes mobile-as-username. */
export function publicUserLabel(opts: {
  displayName?: string | null;
  username?: string | null;
  fallback?: string;
}): string {
  const dn = String(opts.displayName || '').trim();
  if (dn && !isPhoneLikeHandle(dn)) return dn;
  const un = String(opts.username || '').trim();
  if (un && !isPhoneLikeHandle(un)) return un;
  return opts.fallback || 'کاربر';
}

/** Username safe to display as @handle — returns null if handle is phone-like. */
export function publicSafeUsername(username?: string | null): string | null {
  const un = String(username || '').trim();
  if (!un || isPhoneLikeHandle(un)) return null;
  return un;
}
