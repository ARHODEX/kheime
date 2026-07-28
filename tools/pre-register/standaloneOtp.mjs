/**
 * Standalone OTP — sms.ir send + in-memory verify. No Khime app required.
 */

const pendingByMobile = new Map();

const OTP_TTL_MS = 120_000;
const RESEND_COOLDOWN_MS = 60_000;

export function generateOtpCode() {
  return String(Math.floor(10_000 + Math.random() * 90_000));
}

export function getPendingOtp(mobile) {
  return pendingByMobile.get(mobile) ?? null;
}

export function setPendingOtp(mobile, code, expires) {
  pendingByMobile.set(mobile, { mobile, code, expires, sentAt: Date.now() });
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
  if (!pending || pending.code !== String(code).trim()) {
    return false;
  }
  if (Date.now() > pending.expires) {
    pendingByMobile.delete(mobile);
    return false;
  }
  pendingByMobile.delete(mobile);
  return true;
}

export async function sendSmsOtp(mobile, code) {
  const apiKey = process.env.SMS_IR_API_KEY;
  const templateId = Number(process.env.SMS_IR_OTP_TEMPLATE_ID || 819945);

  if (!apiKey) {
    console.log(`\n[SMS skipped — no SMS_IR_API_KEY] Mobile: ${mobile}  Code: ${code}\n`);
    return { skipped: true };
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
    signal: AbortSignal.timeout(10_000),
  });

  let data;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const msg = data?.message || data?.Message || res.statusText || `HTTP ${res.status}`;
    throw new Error(`sms.ir: ${msg}`);
  }

  return { skipped: false, data };
}
