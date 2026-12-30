/**
 * Unified, hardened OTP orchestration pipeline shared by ALL auth endpoints.
 *
 * Guarantees:
 * - Production fail-closed storage (503 otp_storage_unavailable if Redis & MongoDB both down).
 * - ParsPack/Nginx trusted-proxy IP resolution with shared-CDN-edge protection.
 * - Real challenge verification (Turnstile CAPTCHA or opt-in SHA-256 PoW; strict fail-closed if unavailable).
 * - Atomic global SMS count + IRR cost reservation (2400 IRR default) BEFORE calling SMS.ir.
 * - Strict single-purpose OTP isolation (no allowAnyPurpose bypass).
 */

import crypto from 'crypto';
import type { Request } from 'express';
import { isValidIranMobile, normalizePhone } from '../../src/shared/phoneNormalize';
import { resolveClientIp } from '../security/clientIp';
import { emitOtpAlert, logOtpAudit, type OtpAuditOperation } from '../security/otpAudit';
import { OtpStorageUnavailableError } from '../security/otpBackend';
import { issueOtpChallenge, verifyOtpChallenge, type ChallengeVerifyInput } from '../security/otpChallenge';
import {
  acquireSendLock,
  checkVerifyLockout,
  commitOtpEntityCounters,
  evaluateOtpSendLimits,
  markPhoneAmbiguousTimeout,
  recordProviderFailure,
  recordProviderSuccess,
  recordVerifyFailure,
  refundGlobalSmsBudget,
  releaseSendLock,
  reserveGlobalSmsBudget,
} from '../security/otpRateLimiter';
import { sendOtpViaSmsIr } from './smsIrProvider';
import {
  clearPendingOtp,
  generateOtpCode,
  markMobileVerified,
  OTP_TTL_S,
  setPendingOtpHashed,
  updatePendingOtpDelivery,
  verifyPendingOtpAtomic,
  type OtpPurpose,
} from '../utils/otpStore';

export interface OtpSendHttpResult {
  httpStatus: number;
  body: Record<string, unknown>;
  retryAfterSec?: number;
}

export interface OtpVerifyHttpResult {
  ok: boolean;
  httpStatus: number;
  mobile: string;
  body?: Record<string, unknown>;
  reason: string;
}

function getRequestId(req: Partial<Request>): string {
  const hdr = req.headers?.['x-request-id'];
  if (typeof hdr === 'string' && hdr.trim()) return hdr.trim().slice(0, 64);
  return crypto.randomUUID();
}

function getSessionId(req: Partial<Request>): string | undefined {
  return (req as { sessionID?: string }).sessionID || undefined;
}

function getUserAgent(req: Partial<Request>): string | undefined {
  const ua = req.headers?.['user-agent'];
  return typeof ua === 'string' ? ua : undefined;
}

function extractChallengeInput(req: Partial<Request>): ChallengeVerifyInput | null {
  const body = (req.body || {}) as Record<string, unknown>;
  const hdrTurnstile = req.headers?.['cf-turnstile-response'];
  const turnstileToken = String(
    body.turnstileToken || body.captchaToken || (typeof hdrTurnstile === 'string' ? hdrTurnstile : '') || '',
  ).trim();
  const challengeId = String(body.challengeId || '').trim();
  const challengeSolution = String(body.challengeSolution || '').trim();

  if (!turnstileToken && !challengeId && !challengeSolution) return null;
  return {
    ...(turnstileToken ? { turnstileToken } : {}),
    ...(challengeId ? { challengeId } : {}),
    ...(challengeSolution ? { challengeSolution } : {}),
  };
}

export function normalizeOtpPurpose(raw: unknown, fallback: OtpPurpose = 'auth'): OtpPurpose {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'login' || s === 'register' || s === 'pre_register' || s === 'recovery' || s === 'auth') {
    return s;
  }
  return fallback;
}

const UNIFORM_SEND_ACCEPTED_MSG = 'در صورت معتبر بودن شماره، درخواست ارسال کد تایید ثبت شد.';

export async function handleHardenedOtpSend(
  req: Partial<Request>,
  options: {
    operation: OtpAuditOperation;
    rawPhone: unknown;
    purpose: OtpPurpose;
    digits?: 5 | 6;
  },
): Promise<OtpSendHttpResult> {
  const requestId = getRequestId(req);
  const ipInfo = resolveClientIp(req as Pick<Request, 'headers' | 'socket' | 'ip'>);
  const sessionId = getSessionId(req);
  const userAgent = getUserAgent(req);
  const purpose = options.purpose;
  const digits = options.digits === 6 ? 6 : 5;

  const mobile = normalizePhone(String(options.rawPhone ?? '').trim());
  if (!mobile) {
    logOtpAudit({
      operation: options.operation,
      outcome: 'rejected',
      requestId,
      sessionId,
      clientIp: ipInfo.ip,
      ipSource: ipInfo.source,
      spoofDetected: ipInfo.spoofDetected,
      rejectionReason: 'missing_mobile',
      purpose,
      userAgent,
    });
    return {
      httpStatus: 400,
      body: { success: false, error: 'bad_request', message: 'شماره موبایل الزامی است.' },
    };
  }
  if (!isValidIranMobile(mobile)) {
    logOtpAudit({
      operation: options.operation,
      outcome: 'rejected',
      requestId,
      sessionId,
      phone: mobile,
      clientIp: ipInfo.ip,
      ipSource: ipInfo.source,
      spoofDetected: ipInfo.spoofDetected,
      rejectionReason: 'invalid_mobile',
      purpose,
      userAgent,
    });
    return {
      httpStatus: 400,
      body: {
        success: false,
        error: 'bad_request',
        message: 'شماره موبایل وارد شده معتبر نیست. باید ۱۱ رقم بوده و با ۰۹ شروع شود.',
      },
    };
  }

  let lockToken = '';
  let lockAcquired = false;

  try {
    lockToken = crypto.randomUUID();
    lockAcquired = await acquireSendLock(mobile, lockToken);
    if (!lockAcquired) {
      logOtpAudit({
        operation: options.operation,
        outcome: 'rate_limited',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: 'in_flight',
        rejectionReason: 'concurrent_send_blocked',
        purpose,
        userAgent,
      });
      return {
        httpStatus: 429,
        retryAfterSec: 15,
        body: {
          success: false,
          error: 'rate_limited',
          message: 'درخواست قبلی در حال پردازش است. لطفاً چند ثانیه صبر کنید.',
          retryAfterSec: 15,
        },
      };
    }

    // Verify submitted challenge proof (if provided)
    const challengeInput = extractChallengeInput(req);
    let challengeVerified = false;
    let challengeResultLabel = 'not_required';

    if (challengeInput) {
      const verifyChal = await verifyOtpChallenge(challengeInput, {
        clientIp: ipInfo.ip,
        phone: mobile,
        sessionId,
        purpose,
      });
      if (!verifyChal.ok) {
        logOtpAudit({
          operation: options.operation,
          outcome: 'challenge_failed',
          requestId,
          sessionId,
          phone: mobile,
          clientIp: ipInfo.ip,
          ipSource: ipInfo.source,
          spoofDetected: ipInfo.spoofDetected,
          challengeResult: verifyChal.reason,
          rejectionReason: 'challenge_invalid',
          purpose,
          userAgent,
        });
        const nextChallenge = await issueOtpChallenge({ clientIp: ipInfo.ip, phone: mobile, sessionId, purpose });
        return {
          httpStatus: 403,
          body: {
            success: false,
            error: nextChallenge.type === 'unavailable' ? 'challenge_unavailable' : 'challenge_failed',
            message: 'تایید امنیتی نامعتبر یا منقضی شده است. لطفاً دوباره تلاش کنید.',
            ...(nextChallenge.type !== 'unavailable' ? { challenge: nextChallenge } : {}),
          },
        };
      }
      challengeVerified = true;
      challengeResultLabel = `verified:${verifyChal.provider}`;
    }

    // Evaluate multi-layer limits (respects clientIpVerified for shared CDN edges!)
    const limit = await evaluateOtpSendLimits({
      phone: mobile,
      clientIp: ipInfo.ip,
      clientIpVerified: ipInfo.clientIpVerified,
      sessionId,
      challengeVerified,
      spoofDetected: ipInfo.spoofDetected,
    });

    if (!limit.allowed) {
      if (limit.action === 'challenge_required') {
        const challenge = await issueOtpChallenge({ clientIp: ipInfo.ip, phone: mobile, sessionId, purpose });
        logOtpAudit({
          operation: options.operation,
          outcome: 'challenge_required',
          requestId,
          sessionId,
          phone: mobile,
          clientIp: ipInfo.ip,
          ipSource: ipInfo.source,
          spoofDetected: ipInfo.spoofDetected,
          rateLimitResult: limit.reason,
          challengeResult: `required:${challenge.type}`,
          windowCounts: limit.counts,
          purpose,
          userAgent,
        });
        if (challenge.type === 'unavailable') {
          return {
            httpStatus: 403,
            body: {
              success: false,
              error: 'challenge_unavailable',
              message: 'به دلیل سطح ریسک بالا و در دسترس نبودن سرویس چالش امنیتی، ارسال موقتاً متوقف شد.',
            },
          };
        }
        return {
          httpStatus: 403,
          body: {
            success: false,
            error: 'challenge_required',
            message: 'برای ادامه، لطفاً چالش امنیتی را تکمیل کنید.',
            challenge,
          },
        };
      }

      if (limit.action === 'blocked_ip') {
        logOtpAudit({
          operation: options.operation,
          outcome: 'blocked',
          requestId,
          sessionId,
          phone: mobile,
          clientIp: ipInfo.ip,
          ipSource: ipInfo.source,
          spoofDetected: ipInfo.spoofDetected,
          rateLimitResult: limit.reason,
          rejectionReason: 'ip_blocked',
          windowCounts: limit.counts,
          purpose,
          userAgent,
        });
        return {
          httpStatus: 403,
          body: { success: false, error: 'forbidden', message: 'دسترسی موقتاً محدود شده است.' },
        };
      }

      if (limit.action === 'circuit_open' || limit.action === 'global_cap') {
        logOtpAudit({
          operation: options.operation,
          outcome: limit.action === 'circuit_open' ? 'circuit_open' : 'rate_limited',
          requestId,
          sessionId,
          phone: mobile,
          clientIp: ipInfo.ip,
          ipSource: ipInfo.source,
          spoofDetected: ipInfo.spoofDetected,
          rateLimitResult: limit.reason,
          rejectionReason: limit.reason,
          windowCounts: limit.counts,
          purpose,
          userAgent,
        });
        return {
          httpStatus: 503,
          retryAfterSec: limit.retryAfterSec,
          body: {
            success: false,
            error: 'sms_unavailable',
            message: 'سرویس ارسال پیامک موقتاً در دسترس نیست. لطفاً دقایقی دیگر تلاش کنید.',
            retryAfterSec: limit.retryAfterSec,
          },
        };
      }

      logOtpAudit({
        operation: options.operation,
        outcome: 'rate_limited',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: limit.reason,
        challengeResult: challengeResultLabel,
        rejectionReason: limit.reason,
        windowCounts: limit.counts,
        purpose,
        userAgent,
      });
      return {
        httpStatus: 429,
        retryAfterSec: limit.retryAfterSec,
        body: {
          success: false,
          error: 'rate_limited',
          message: 'تعداد درخواست بیش از حد مجاز است. لطفاً کمی صبر کرده و دوباره تلاش کنید.',
          retryAfterSec: limit.retryAfterSec,
        },
      };
    }

    // ATOMIC global count + IRR cost reservation BEFORE calling SMS.ir!
    const reservation = await reserveGlobalSmsBudget();
    if (!reservation.allowed) {
      emitOtpAlert(
        'quota_exhausted',
        'critical',
        'رزرو اتمیک بودجه روزانه پیامک OTP رد شد.',
        { reason: reservation.reason, ...reservation.counts },
        300_000,
      );
      logOtpAudit({
        operation: options.operation,
        outcome: 'rate_limited',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: reservation.reason,
        rejectionReason: reservation.reason,
        windowCounts: reservation.counts,
        purpose,
        userAgent,
      });
      return {
        httpStatus: 503,
        retryAfterSec: reservation.retryAfterSec || 300,
        body: {
          success: false,
          error: 'sms_unavailable',
          message: 'سرویس ارسال پیامک موقتاً در دسترس نیست. لطفاً دقایقی دیگر تلاش کنید.',
          retryAfterSec: reservation.retryAfterSec || 300,
        },
      };
    }

    const code = generateOtpCode(digits);
    await setPendingOtpHashed(mobile, code, {
      purpose,
      ttlSec: OTP_TTL_S,
      deliveryStatus: 'pending_send',
    });

    const entityCounts = await commitOtpEntityCounters({
      phone: mobile,
      clientIp: ipInfo.ip,
      clientIpVerified: ipInfo.clientIpVerified,
      sessionId,
      appliedCooldownSec: limit.appliedCooldownSec,
    });
    const combinedCounts = { ...entityCounts, ...reservation.counts };

    const smsRes = await sendOtpViaSmsIr(mobile, code);

    if (smsRes.ok && smsRes.status === 'accepted') {
      await Promise.all([
        updatePendingOtpDelivery(mobile, 'accepted', smsRes.messageId),
        recordProviderSuccess(),
      ]);
      logOtpAudit({
        operation: options.operation,
        outcome: 'accepted',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: 'allow',
        challengeResult: challengeResultLabel,
        providerStatus: 'accepted',
        messageId: smsRes.messageId,
        windowCounts: combinedCounts,
        purpose,
        userAgent,
      });
      return {
        httpStatus: 200,
        body: {
          success: true,
          message: UNIFORM_SEND_ACCEPTED_MSG,
          expiresInSec: OTP_TTL_S,
          cooldownSec: limit.appliedCooldownSec,
          deliveryState: 'accepted_by_provider',
        },
      };
    }

    // Ambiguous timeout: KEEP budget reservation (conservative worst-case cost!) & set cooldown
    if (smsRes.ambiguous) {
      await Promise.all([
        updatePendingOtpDelivery(mobile, 'ambiguous_timeout'),
        markPhoneAmbiguousTimeout(mobile),
        recordProviderFailure('network_error'),
      ]);
      logOtpAudit({
        operation: options.operation,
        outcome: 'ambiguous_timeout',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: 'allow',
        challengeResult: challengeResultLabel,
        providerStatus: smsRes.status,
        rejectionReason: smsRes.sanitizedReason,
        windowCounts: combinedCounts,
        purpose,
        userAgent,
      });
      return {
        httpStatus: 503,
        retryAfterSec: 90,
        body: {
          success: false,
          error: 'sms_delivery_uncertain',
          message: 'وضعیت ارسال پیامک نامشخص است. برای جلوگیری از ارسال تکراری، لطفاً ۹۰ ثانیه صبر کرده و در صورت عدم دریافت دوباره تلاش کنید.',
          retryAfterSec: 90,
        },
      };
    }

    // Definitive failure: invalidate OTP and refund budget ONLY if definitively non-billable
    await clearPendingOtp(mobile);
    if (
      smsRes.status === 'unconfigured' ||
      smsRes.status === 'invalid_key' ||
      smsRes.status === 'network_error' ||
      smsRes.status === 'rate_limited'
    ) {
      await refundGlobalSmsBudget(reservation.reservedCostIrr);
    }

    if (smsRes.status === 'invalid_key') {
      await recordProviderFailure('invalid_key');
    } else if (smsRes.status === 'network_error' || smsRes.status === 'provider_rejected') {
      await recordProviderFailure(smsRes.status === 'network_error' ? 'network_error' : 'provider_error');
    }

    logOtpAudit({
      operation: options.operation,
      outcome: 'provider_error',
      requestId,
      sessionId,
      phone: mobile,
      clientIp: ipInfo.ip,
      ipSource: ipInfo.source,
      spoofDetected: ipInfo.spoofDetected,
      rateLimitResult: 'allow',
      challengeResult: challengeResultLabel,
      providerStatus: smsRes.status,
      rejectionReason: smsRes.sanitizedReason,
      windowCounts: combinedCounts,
      purpose,
      userAgent,
    });

    const httpStatus = smsRes.status === 'unconfigured' || smsRes.status === 'invalid_key' ? 503 : 502;
    return {
      httpStatus,
      body: {
        success: false,
        error: smsRes.status === 'unconfigured' || smsRes.status === 'invalid_key' ? 'sms_unavailable' : 'sms_send_failed',
        message: 'ارسال پیامک تایید انجام نشد. لطفاً دقایقی دیگر دوباره تلاش کنید.',
      },
    };
  } catch (err) {
    if (err instanceof OtpStorageUnavailableError) {
      emitOtpAlert('circuit_open', 'critical', 'ذخیره‌ساز اتمیک مشترک OTP (Redis/MongoDB) در Production در دسترس نیست؛ ارسال متوقف شد.', {});
      return {
        httpStatus: 503,
        body: {
          success: false,
          error: 'otp_storage_unavailable',
          message: 'سرویس احراز هویت موقتاً در دسترس نیست. لطفاً دقایقی دیگر تلاش کنید.',
        },
      };
    }
    throw err;
  } finally {
    if (lockAcquired) {
      await releaseSendLock(mobile, lockToken).catch(() => undefined);
    }
  }
}

export async function handleHardenedOtpVerify(
  req: Partial<Request>,
  options: {
    operation: OtpAuditOperation;
    rawPhone: unknown;
    rawCode: unknown;
    purpose: OtpPurpose;
  },
): Promise<OtpVerifyHttpResult> {
  const requestId = getRequestId(req);
  const ipInfo = resolveClientIp(req as Pick<Request, 'headers' | 'socket' | 'ip'>);
  const sessionId = getSessionId(req);
  const userAgent = getUserAgent(req);
  const purpose = options.purpose;

  const mobile = normalizePhone(String(options.rawPhone ?? '').trim());
  const code = String(options.rawCode ?? '').trim();

  if (!mobile || !code || !isValidIranMobile(mobile)) {
    logOtpAudit({
      operation: options.operation,
      outcome: 'rejected',
      requestId,
      sessionId,
      phone: mobile || undefined,
      clientIp: ipInfo.ip,
      ipSource: ipInfo.source,
      spoofDetected: ipInfo.spoofDetected,
      rejectionReason: !mobile || !code ? 'missing_fields' : 'invalid_mobile',
      purpose,
      userAgent,
    });
    return {
      ok: false,
      httpStatus: 400,
      mobile,
      reason: 'bad_request',
      body: { success: false, error: 'bad_request', message: 'شماره موبایل و کد تایید معتبر الزامی هستند.' },
    };
  }

  try {
    const lockout = await checkVerifyLockout(mobile, ipInfo.ip, ipInfo.clientIpVerified);
    if (!lockout.allowed) {
      logOtpAudit({
        operation: options.operation,
        outcome: 'locked',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rateLimitResult: lockout.reason,
        rejectionReason: lockout.reason,
        purpose,
        userAgent,
      });
      return {
        ok: false,
        httpStatus: 429,
        mobile,
        reason: lockout.reason,
        body: {
          success: false,
          error: 'rate_limited',
          message: 'به دلیل تلاش‌های ناموفق متعدد، تایید کد موقتاً مسدود شده است. لطفاً کمی بعد تلاش کنید.',
          retryAfterSec: lockout.retryAfterSec,
        },
      };
    }

    // STRICT single-purpose verification — no allowAnyPurpose bypass!
    const res = await verifyPendingOtpAtomic(mobile, code, { purpose });

    if (!res.ok) {
      const failStats = await recordVerifyFailure(mobile, ipInfo.ip, ipInfo.clientIpVerified);
      logOtpAudit({
        operation: options.operation,
        outcome: res.reason === 'locked' || failStats.locked ? 'locked' : 'rejected',
        requestId,
        sessionId,
        phone: mobile,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        spoofDetected: ipInfo.spoofDetected,
        rejectionReason: res.reason,
        windowCounts: {
          phoneFailsHour: failStats.phoneFailsHour,
          ipFailsHour: failStats.ipFailsHour,
          attemptsLeft: res.attemptsLeft,
        },
        purpose,
        userAgent,
      });
      const isLocked = res.reason === 'locked' || failStats.locked;
      return {
        ok: false,
        httpStatus: isLocked ? 429 : 400,
        mobile,
        reason: res.reason,
        body: {
          success: false,
          error: isLocked ? 'otp_locked' : 'invalid_code',
          message: isLocked
            ? 'تعداد تلاش‌های ناموفق به سقف رسید. لطفاً کد جدید درخواست کنید.'
            : 'کد تایید وارد شده نادرست یا منقضی شده است.',
        },
      };
    }

    await markMobileVerified(mobile, purpose);
    logOtpAudit({
      operation: options.operation,
      outcome: 'verified',
      requestId,
      sessionId,
      phone: mobile,
      clientIp: ipInfo.ip,
      ipSource: ipInfo.source,
      spoofDetected: ipInfo.spoofDetected,
      purpose,
      userAgent,
    });

    return { ok: true, httpStatus: 200, mobile, reason: 'ok' };
  } catch (err) {
    if (err instanceof OtpStorageUnavailableError) {
      return {
        ok: false,
        httpStatus: 503,
        mobile,
        reason: 'otp_storage_unavailable',
        body: {
          success: false,
          error: 'otp_storage_unavailable',
          message: 'سرویس احراز هویت موقتاً در دسترس نیست. لطفاً دقایقی دیگر تلاش کنید.',
        },
      };
    }
    throw err;
  }
}
