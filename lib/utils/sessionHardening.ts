import type { CookieOptions } from 'express-session';

const WEAK_SECRETS = new Set([
  'change-me-in-production',
  'montify-secret-key',
  'manager-fallback-key',
  'dev-only-session-secret',
]);

export function isWeakSessionSecret(value: string | undefined): boolean {
  const secret = String(value || '').trim();
  return secret.length < 24 || WEAK_SECRETS.has(secret);
}

/** Production refuses to boot with a missing, short, or well-known session secret. */
export function assertProductionSessionSecret(): void {
  const secret = process.env.SESSION_SECRET;
  const managerSecret = process.env.MANAGER_SESSION_SECRET;
  if (managerSecret && isWeakSessionSecret(managerSecret) && process.env.NODE_ENV === 'production') {
    console.error('CRITICAL: MANAGER_SESSION_SECRET is shorter than 24 characters or a known default.');
    process.exit(1);
  }
  if (!isWeakSessionSecret(secret)) return;
  if (process.env.NODE_ENV === 'production') {
    console.error(
      'CRITICAL: SESSION_SECRET is missing, shorter than 24 characters, or a known default. Set a long random value in the environment before starting.',
    );
    process.exit(1);
  }
  console.warn('[security] SESSION_SECRET is weak — set a long random value before production');
}

/**
 * Secure when the request itself is HTTPS (trust proxy + x-forwarded-proto).
 * Local HTTP keeps working. httpOnly blocks script access to the cookie.
 */
export function sessionCookieOptions(maxAgeMs: number, sameSite: 'lax' | 'strict'): CookieOptions {
  return {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite,
    maxAge: maxAgeMs,
  };
}
