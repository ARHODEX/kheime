/**
 * Standalone OTP — sms.ir send + in-memory verify. No Khime app required.
 */

import crypto from 'crypto';

const pendingByMobile = new Map();
const hmacSecret = process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString('hex');

const OTP_TTL_MS = 120_000;
const RESEND_COOLDOWN_MS = 60_000;
const MAX_VERIFY_ATTEMPTS = 5;

function digestOtp(mobile, code) {
  return crypto.createHmac('sha256', hmacSecret).update(`pre_register:${mobile}:${code}`).digest('hex');
}

function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function generateOtpCode() {
  return String(crypto.randomInt(10_000, 100_000));
}

export function getPendingOtp(mobile) {
  const rec = pendingByMobile.get(mobile);
  if (!rec) return null;
  return { mobile, expires: rec.expires, sentAt: rec.sentAt, attempts: rec.attempts };
}

export function setPendingOtp(mobile, code, expires) {
  pendingByMobile.set(mobile, {
    hash: digestOtp(mobile, code),
    expires,
    sentAt: Date.now(),
    attempts: 0,
  });
}

export function clearPendingOtp(mobile) {
  pendingByMobile.delete(mobile);
}

export function canSendOtp(mobile) {
  const existing = pendingByMobile.get(mobile);
  if (!existing) return true;
  return Date.now() >= existing.sentAt + RESEND_COOLDOWN_MS;
}

export function issueOtp(mobile) {
  if (!canSendOtp(mobile)) {
    const err = new Error('لطفاً برای ارسال مجدد کد کمی صبر کنید.');
    err.code = 'rate_limited';
    throw err;
  }
  const code = generateOtpCode();
  const expires = Date.now() + OTP_TTL_MS;
  setPendingOtp(mobile, code, expires);
  return { code, expires };
}

export function verifyOtp(mobile, code) {
  const pending = pendingByMobile.get(mobile);
  if (!pending) return false;
  if (Date.now() > pending.expires) {
    pendingByMobile.delete(mobile);
    return false;
  }
  if (pending.attempts >= MAX_VERIFY_ATTEMPTS) {
    pendingByMobile.delete(mobile);
    return false;
  }
  const candidate = digestOtp(mobile, String(code || '').trim());
  if (safeEqualHex(candidate, pending.hash)) {
    pendingByMobile.delete(mobile);
    return true;
  }
  pending.attempts += 1;
  if (pending.attempts >= MAX_VERIFY_ATTEMPTS) {
    pendingByMobile.delete(mobile);
  }
  return false;
}

export async function sendSmsOtp(mobile, code) {
  const apiKey = (process.env.SMS_IR_API_KEY || '').trim();
  const templateId = Number(process.env.SMS_IR_OTP_TEMPLATE_ID || 819945);

  if (!apiKey) {
    const err = new Error('SMS_IR_API_KEY is not configured');
    err.code = 'sms_unconfigured';
    throw err;
  }

  const res = await fetch('https://api.sms.ir/v1/send/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/plain',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      mobile,
      templateId: Number.isFinite(templateId) ? templateId : 819945,
      parameters: [{ name: 'Code', value: code }],
    }),
    signal: AbortSignal.timeout(5_000),
  });

  let data;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || data?.status !== 1) {
    clearPendingOtp(mobile);
    const err = new Error('sms provider rejected request');
    err.code = res.status === 401 || res.status === 403 ? 'sms_invalid_key' : 'sms_send_failed';
    throw err;
  }

  return { skipped: false, messageId: data?.data?.messageId };
}
