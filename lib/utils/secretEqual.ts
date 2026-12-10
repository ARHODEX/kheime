import crypto from 'crypto';

/** Constant-time string compare. Empty values never match. */
export function safeEqualString(left: unknown, right: unknown): boolean {
  const a = Buffer.from(typeof left === 'string' ? left : '', 'utf8');
  const b = Buffer.from(typeof right === 'string' ? right : '', 'utf8');
  if (a.length === 0 || b.length === 0) return false;
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}
