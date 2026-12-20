import bcrypt from 'bcryptjs';
import { safeEqualString } from './secretEqual';

const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const BCRYPT_ROUNDS = 10;
const SENSITIVE_CONFIG_KEY_RE = /(password|secret|token|apikey|api_key|privatekey|private_key)/i;

/** Returns true when the value looks like a standard bcrypt hash ($2a$, $2b$, or $2y$). */
export function isBcryptHash(value: unknown): value is string {
  return typeof value === 'string' && BCRYPT_HASH_RE.test(value);
}

/** Hashes a File Manager password with bcrypt before persistence. */
export async function hashFmPassword(plain: string): Promise<string> {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

/**
 * Verifies a candidate File Manager password against a stored value.
 * Supports bcrypt hashes and constant-time fallback for legacy plaintext values.
 * Returns `needsMigration: true` when a legacy plaintext password matched.
 */
export async function verifyFmPassword(
  candidate: unknown,
  stored: unknown,
): Promise<{ ok: boolean; needsMigration: boolean }> {
  const pwd = typeof candidate === 'string' ? candidate : String(candidate ?? '');
  const storedStr = typeof stored === 'string' ? stored : '';
  if (!pwd || !storedStr) return { ok: false, needsMigration: false };

  if (isBcryptHash(storedStr)) {
    const ok = await bcrypt.compare(pwd, storedStr).catch(() => false);
    return { ok, needsMigration: false };
  }

  const ok = safeEqualString(pwd, storedStr);
  return { ok, needsMigration: ok };
}

/**
 * Strips passwords, hashes, tokens, and other sensitive keys from appConfig
 * before returning it in database exports or API responses.
 */
export function sanitizeAppConfigForExport(appConfig: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(appConfig || {})) {
    if (SENSITIVE_CONFIG_KEY_RE.test(key)) continue;
    safe[key] = value;
  }
  const hasFmPassword = Boolean(
    String(appConfig?.fmPassword || '').trim() || String(appConfig?.fmPasswordHash || '').trim(),
  );
  safe.fmPasswordConfigured = hasFmPassword;
  return safe;
}

/**
 * Strips binary blobs and secret/credential fields from a user row for DB export.
 */
export function sanitizeUserProfileForExport(profile: unknown): Record<string, unknown> {
  if (!profile || typeof profile !== 'object') return {};
  const copy = { ...(profile as Record<string, unknown>) };
  delete copy.password;
  delete copy.twoFactorSecret;
  delete copy.otp;
  delete copy.otpCode;
  delete copy.refreshToken;
  delete copy.accessToken;
  return copy;
}
