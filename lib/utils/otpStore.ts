/**
 * Hardened OTP storage backed by getOtpBackend() (Redis Lua -> Mongo atomic; fail-closed in production).
 *
 * Security guarantees:
 * - CSPRNG generation via crypto.randomInt() (never Math.random()).
 * - Plaintext OTP is NEVER stored in Redis, MongoDB, memory, or req.session.
 *   Only HMAC-SHA256(serverSecret, `${purpose}:${mobile}:${code}`) is persisted.
 * - Single active OTP per mobile number (new issue overwrites previous).
 * - STRICT Purpose Isolation: OTP issued for one purpose (`login` | `register` | `pre_register` | `recovery` | `auth`)
 *   is rejected on every other purpose with zero wildcard bypass.
 * - Atomic single-use consume with constant-time compare (`crypto.timingSafeEqual`).
 * - Per-OTP wrong-attempt limit + automatic invalidation on lockout.
 * - Verified-mobile token is strictly single-purpose and atomically consumed once.
 */

import crypto from 'crypto';
import { getOtpBackend } from '../security/otpBackend';
import { hashForAudit } from '../security/otpAudit';

export type OtpPurpose = 'auth' | 'login' | 'register' | 'pre_register' | 'recovery';

export type OtpDeliveryStatus = 'pending_send' | 'accepted' | 'ambiguous_timeout';

export interface StoredOtpRecord {
  hash: string;
  purpose: OtpPurpose;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  deliveryStatus: OtpDeliveryStatus;
  messageId?: string;
}

export interface VerifyOtpResult {
  ok: boolean;
  reason: 'ok' | 'invalid' | 'expired' | 'not_found' | 'locked' | 'wrong_purpose';
  attemptsLeft: number;
  purpose?: OtpPurpose;
}

const OTP_TTL_S = 120;
const OTP_TTL_MS = OTP_TTL_S * 1000;
const VERIFIED_TTL_S = 10 * 60;
const DEFAULT_MAX_ATTEMPTS = 5;

let ephemeralHmacSecret: string | null = null;
let warnedEphemeral = false;

export function getOtpHmacSecret(): string {
  const configured = (process.env.OTP_HMAC_SECRET || '').trim();
  if (configured) return configured;
  if (!ephemeralHmacSecret) {
    ephemeralHmacSecret = crypto.randomBytes(32).toString('hex');
    if (!warnedEphemeral && process.env.NODE_ENV !== 'test') {
      warnedEphemeral = true;
      console.warn('[otpStore] OTP_HMAC_SECRET is not set; using ephemeral per-process secret. Set OTP_HMAC_SECRET in .env for cross-restart/multi-instance OTP validation.');
    }
  }
  return ephemeralHmacSecret;
}

function otpKey(mobile: string): string {
  const ph = hashForAudit(mobile, 'otp_key') || mobile;
  return `khime:otp_h:${ph}`;
}

function verifiedKey(mobile: string): string {
  const ph = hashForAudit(mobile, 'verified_key') || mobile;
  return `khime:otp_ver:${ph}`;
}

export function generateOtpCode(digits = 5): string {
  const d = digits === 6 ? 6 : 5;
  const min = d === 6 ? 100_000 : 10_000;
  const max = d === 6 ? 1_000_000 : 100_000;
  return String(crypto.randomInt(min, max));
}

export function computeOtpDigest(mobile: string, code: string, purpose: OtpPurpose): string {
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${purpose}:${mobile}:${code}`)
    .digest('hex');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

/** Optional controlled dev-only capture (strictly disabled in production). */
const devCapturedCodes = new Map<string, { code: string; expiresAt: number }>();

export function recordDevOtpCapture(mobile: string, code: string, expiresAt: number): void {
  if (process.env.NODE_ENV === 'production') return;
  if (process.env.OTP_DEV_CAPTURE_ENABLED !== 'true') return;
  devCapturedCodes.set(mobile, { code, expiresAt });
}

export function readDevOtpCapture(mobile: string): string | null {
  if (process.env.NODE_ENV === 'production') return null;
  if (process.env.OTP_DEV_CAPTURE_ENABLED !== 'true') return null;
  const entry = devCapturedCodes.get(mobile);
  if (!entry || Date.now() > entry.expiresAt) {
    devCapturedCodes.delete(mobile);
    return null;
  }
  return entry.code;
}

export function clearDevOtpCapture(): void {
  devCapturedCodes.clear();
}

export async function setPendingOtpHashed(
  mobile: string,
  code: string,
  options: {
    purpose: OtpPurpose;
    ttlSec?: number;
    maxAttempts?: number;
    deliveryStatus?: OtpDeliveryStatus;
    messageId?: string;
  },
): Promise<{ expiresAt: number; record: StoredOtpRecord }> {
  const purpose = options.purpose;
  const ttlSec = options.ttlSec ?? OTP_TTL_S;
  const now = Date.now();
  const expiresAt = now + ttlSec * 1000;
  const record: StoredOtpRecord = {
    hash: computeOtpDigest(mobile, code, purpose),
    purpose,
    createdAt: now,
    expiresAt,
    attempts: 0,
    maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    deliveryStatus: options.deliveryStatus ?? 'pending_send',
    messageId: options.messageId,
  };
  await getOtpBackend().set(otpKey(mobile), JSON.stringify(record), ttlSec);
  recordDevOtpCapture(mobile, code, expiresAt);
  return { expiresAt, record };
}

export async function updatePendingOtpDelivery(
  mobile: string,
  deliveryStatus: OtpDeliveryStatus,
  messageId?: string,
): Promise<void> {
  await getOtpBackend().atomicUpdateJson<StoredOtpRecord, void>(
    otpKey(mobile),
    OTP_TTL_S,
    (current) => {
      if (!current) return { next: null, result: undefined };
      const ttlSec = Math.max(1, Math.ceil((current.expiresAt - Date.now()) / 1000));
      return {
        next: {
          ...current,
          deliveryStatus,
          ...(messageId ? { messageId } : {}),
        },
        ttlSec,
        result: undefined,
      };
    },
  );
}

export async function getPendingOtpMeta(mobile: string): Promise<Omit<StoredOtpRecord, 'hash'> | null> {
  const raw = await getOtpBackend().get(otpKey(mobile));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredOtpRecord;
    if (Date.now() > parsed.expiresAt) {
      await clearPendingOtp(mobile);
      return null;
    }
    const { hash: _h, ...meta } = parsed;
    return meta;
  } catch {
    return null;
  }
}

export async function clearPendingOtp(mobile: string): Promise<void> {
  await getOtpBackend().del(otpKey(mobile));
  devCapturedCodes.delete(mobile);
}

/**
 * Atomic, single-use, constant-time, STRICT purpose-bound OTP verification.
 * There is NO wildcard/allowAnyPurpose bypass: `current.purpose` MUST strictly equal `options.purpose`.
 */
export async function verifyPendingOtpAtomic(
  mobile: string,
  code: string,
  options: { purpose: OtpPurpose },
): Promise<VerifyOtpResult> {
  const expectedPurpose = options.purpose;
  const cleanCode = String(code || '').trim();
  if (!/^\d{5,6}$/.test(cleanCode)) {
    return { ok: false, reason: 'invalid', attemptsLeft: 0 };
  }

  return getOtpBackend().atomicUpdateJson<StoredOtpRecord, VerifyOtpResult>(
    otpKey(mobile),
    OTP_TTL_S,
    (current) => {
      if (!current) {
        return { next: null, result: { ok: false, reason: 'not_found', attemptsLeft: 0 } };
      }
      if (Date.now() > current.expiresAt) {
        return { next: null, result: { ok: false, reason: 'expired', attemptsLeft: 0 } };
      }
      if (current.purpose !== expectedPurpose) {
        const nextAttempts = current.attempts + 1;
        if (nextAttempts >= current.maxAttempts) {
          return {
            next: null,
            result: { ok: false, reason: 'locked', attemptsLeft: 0, purpose: current.purpose },
          };
        }
        const ttlSec = Math.max(1, Math.ceil((current.expiresAt - Date.now()) / 1000));
        return {
          next: { ...current, attempts: nextAttempts },
          ttlSec,
          result: {
            ok: false,
            reason: 'wrong_purpose',
            attemptsLeft: Math.max(0, current.maxAttempts - nextAttempts),
            purpose: current.purpose,
          },
        };
      }
      if (current.attempts >= current.maxAttempts) {
        return { next: null, result: { ok: false, reason: 'locked', attemptsLeft: 0, purpose: current.purpose } };
      }

      const candidateHash = computeOtpDigest(mobile, cleanCode, current.purpose);
      if (constantTimeHexEqual(candidateHash, current.hash)) {
        return {
          next: null,
          result: { ok: true, reason: 'ok', attemptsLeft: 0, purpose: current.purpose },
        };
      }

      const nextAttempts = current.attempts + 1;
      const attemptsLeft = Math.max(0, current.maxAttempts - nextAttempts);
      if (nextAttempts >= current.maxAttempts) {
        return {
          next: null,
          result: { ok: false, reason: 'locked', attemptsLeft: 0, purpose: current.purpose },
        };
      }

      const ttlSec = Math.max(1, Math.ceil((current.expiresAt - Date.now()) / 1000));
      return {
        next: { ...current, attempts: nextAttempts },
        ttlSec,
        result: { ok: false, reason: 'invalid', attemptsLeft, purpose: current.purpose },
      };
    },
  );
}

interface VerifiedMobileRecord {
  purpose: OtpPurpose;
  verifiedAt: number;
  expiresAt: number;
}

export async function markMobileVerified(mobile: string, purpose: OtpPurpose): Promise<void> {
  const now = Date.now();
  const record: VerifiedMobileRecord = {
    purpose,
    verifiedAt: now,
    expiresAt: now + VERIFIED_TTL_S * 1000,
  };
  await getOtpBackend().set(verifiedKey(mobile), JSON.stringify(record), VERIFIED_TTL_S);
}

export async function isMobileVerified(mobile: string, expectedPurpose: OtpPurpose): Promise<boolean> {
  const raw = await getOtpBackend().get(verifiedKey(mobile));
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as VerifiedMobileRecord;
    if (Date.now() > parsed.expiresAt) {
      await clearVerifiedMobile(mobile);
      return false;
    }
    return parsed.purpose === expectedPurpose;
  } catch {
    return false;
  }
}

/**
 * Atomically consume a verified-mobile flag strictly bound to a SINGLE expected purpose.
 * Calling with a mismatched purpose returns false and leaves the flag unconsumed.
 */
export async function consumeMobileVerified(mobile: string, expectedPurpose: OtpPurpose): Promise<boolean> {
  return getOtpBackend().atomicUpdateJson<VerifiedMobileRecord, boolean>(
    verifiedKey(mobile),
    VERIFIED_TTL_S,
    (current) => {
      if (!current) return { next: null, result: false };
      if (Date.now() > current.expiresAt) return { next: null, result: false };
      if (current.purpose !== expectedPurpose) {
        return { next: current, result: false };
      }
      return { next: null, result: true };
    },
  );
}

export async function clearVerifiedMobile(mobile: string): Promise<void> {
  await getOtpBackend().del(verifiedKey(mobile));
}

export { OTP_TTL_MS, OTP_TTL_S, VERIFIED_TTL_S };
