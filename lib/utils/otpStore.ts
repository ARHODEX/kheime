/**
 * OTP store backed by Redis (survives restarts) with in-memory fallback.
 * All functions are async so callers must await them.
 */
import { redisClient } from '../persistence/redisClient';

type PendingOtp = { mobile: string; code: string; expires: number };

// In-memory fallback used when Redis is unavailable
const memPending = new Map<string, PendingOtp>();
const memVerified = new Map<string, number>();

const OTP_TTL_S = 120;        // 2 minutes
const VERIFIED_TTL_MS = 10 * 60 * 1000;
const VERIFIED_TTL_S = 10 * 60;

function otpKey(mobile: string) { return `khime:otp:${mobile}`; }
function verifiedKey(mobile: string) { return `khime:otp_verified:${mobile}`; }

async function redisOk(): Promise<boolean> {
  try {
    return redisClient.status === 'ready';
  } catch {
    return false;
  }
}

export async function setPendingOtp(mobile: string, code: string, expires: number): Promise<void> {
  const data = JSON.stringify({ mobile, code, expires });
  if (await redisOk()) {
    try {
      await redisClient.setex(otpKey(mobile), OTP_TTL_S, data);
      return;
    } catch { /* fall through to memory */ }
  }
  memPending.set(mobile, { mobile, code, expires });
}

export async function getPendingOtp(mobile: string): Promise<PendingOtp | null> {
  if (await redisOk()) {
    try {
      const raw = await redisClient.get(otpKey(mobile));
      if (!raw) return null;
      return JSON.parse(raw) as PendingOtp;
    } catch { /* fall through to memory */ }
  }
  return memPending.get(mobile) ?? null;
}

export async function clearPendingOtp(mobile: string): Promise<void> {
  if (await redisOk()) {
    try { await redisClient.del(otpKey(mobile)); } catch { /* ignore */ }
  }
  memPending.delete(mobile);
}

export async function verifyPendingOtp(mobile: string, code: string): Promise<boolean> {
  const pending = await getPendingOtp(mobile);
  if (!pending || pending.code !== code) return false;
  if (Date.now() > pending.expires) {
    await clearPendingOtp(mobile);
    return false;
  }
  await clearPendingOtp(mobile);
  return true;
}

export async function markMobileVerified(mobile: string): Promise<void> {
  if (await redisOk()) {
    try {
      await redisClient.setex(verifiedKey(mobile), VERIFIED_TTL_S, '1');
      return;
    } catch { /* fall through */ }
  }
  memVerified.set(mobile, Date.now() + VERIFIED_TTL_MS);
}

export async function isMobileVerified(mobile: string): Promise<boolean> {
  if (await redisOk()) {
    try {
      const val = await redisClient.get(verifiedKey(mobile));
      return val === '1';
    } catch { /* fall through */ }
  }
  const until = memVerified.get(mobile);
  if (!until) return false;
  if (Date.now() > until) { memVerified.delete(mobile); return false; }
  return true;
}

export async function clearVerifiedMobile(mobile: string): Promise<void> {
  if (await redisOk()) {
    try { await redisClient.del(verifiedKey(mobile)); } catch { /* ignore */ }
  }
  memVerified.delete(mobile);
}
