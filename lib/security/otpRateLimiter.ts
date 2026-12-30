/**
 * Multi-layer atomic OTP rate limiter, abuse detector, atomic global SMS cost budget,
 * and SMS provider circuit breaker.
 *
 * Currency note:
 * - ALL monetary variables are explicitly denominated in Iranian Rials (IRR).
 * - Default tariff: OTP_SMS_COST_IRR = 2400 IRR (= 240 Toman).
 * - Budget checks AND spend accumulation happen atomically inside the shared backend
 *   so parallel requests can NEVER overshoot dailyCostCapIrr and tariff changes apply
 *   strictly to new sends without retroactively rewriting historical spend.
 */

import { getOtpBackend, type BudgetReservationResult } from './otpBackend';
import { isIpAllowlisted, isIpBlocked } from './clientIp';
import { emitOtpAlert, hashForAudit } from './otpAudit';

export interface OtpRateLimitConfig {
  // Per-IP send limits (enforced strictly ONLY when clientIpVerified === true)
  ipBurstMax: number;
  ipBurstWindowSec: number;
  ipHourlyMax: number;
  ipDailyMax: number;
  ipDistinctPhonesShortMax: number;
  ipDistinctPhonesShortWindowSec: number;
  ipDistinctPhonesDailyMax: number;

  // Per-Phone send limits (ALWAYS enforced)
  phoneCooldownSec: number;
  phoneCooldownEscalatedSec: number;
  phoneCooldownSevereSec: number;
  phoneShortMax: number;
  phoneShortWindowSec: number;
  phoneHourlyMax: number;
  phoneDailyMax: number;
  phoneAmbiguousCooldownSec: number;

  // Per-Session send limits (ALWAYS enforced when session present)
  sessionShortMax: number;
  sessionShortWindowSec: number;
  sessionDailyMax: number;
  sessionDistinctPhonesShortMax: number;
  sessionDistinctPhonesShortWindowSec: number;

  // Verify attempt limits
  verifyMaxPerOtp: number;
  verifyPhoneFailHourlyMax: number;
  verifyPhoneLockoutSec: number;
  verifyIpFailHourlyMax: number;

  // Global SMS budget & cost guard (explicitly in IRR — Iranian Rials)
  globalMaxPerMin: number;
  globalMaxPerHour: number;
  globalMaxPerDay: number;
  smsCostIrr: number;
  dailyCostCapIrr: number;

  // Circuit breaker
  cbFailureThreshold: number;
  cbOpenSec: number;
  cbInvalidKeyOpenSec: number;

  // In-flight lock TTL
  inFlightLockMs: number;
}

export const DEFAULT_SMS_COST_IRR = 2400; // 240 Toman
export const DEFAULT_DAILY_COST_CAP_IRR = 2_400_000; // 1,000 SMS/day @ 2,400 IRR

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function getOtpRateLimitConfig(): OtpRateLimitConfig {
  const smsCostIrr = envInt('OTP_SMS_COST_IRR', DEFAULT_SMS_COST_IRR);
  return {
    ipBurstMax: envInt('OTP_IP_BURST_MAX', 5),
    ipBurstWindowSec: envInt('OTP_IP_BURST_WINDOW_SEC', 5 * 60),
    ipHourlyMax: envInt('OTP_IP_HOURLY_MAX', 20),
    ipDailyMax: envInt('OTP_IP_DAILY_MAX', 60),
    ipDistinctPhonesShortMax: envInt('OTP_IP_DISTINCT_SHORT_MAX', 4),
    ipDistinctPhonesShortWindowSec: envInt('OTP_IP_DISTINCT_SHORT_WINDOW_SEC', 15 * 60),
    ipDistinctPhonesDailyMax: envInt('OTP_IP_DISTINCT_DAILY_MAX', 10),

    phoneCooldownSec: envInt('OTP_PHONE_COOLDOWN_SEC', 60),
    phoneCooldownEscalatedSec: envInt('OTP_PHONE_COOLDOWN_ESCALATED_SEC', 180),
    phoneCooldownSevereSec: envInt('OTP_PHONE_COOLDOWN_SEVERE_SEC', 600),
    phoneShortMax: envInt('OTP_PHONE_SHORT_MAX', 3),
    phoneShortWindowSec: envInt('OTP_PHONE_SHORT_WINDOW_SEC', 10 * 60),
    phoneHourlyMax: envInt('OTP_PHONE_HOURLY_MAX', 5),
    phoneDailyMax: envInt('OTP_PHONE_DAILY_MAX', 10),
    phoneAmbiguousCooldownSec: envInt('OTP_PHONE_AMBIGUOUS_COOLDOWN_SEC', 90),

    sessionShortMax: envInt('OTP_SESSION_SHORT_MAX', 4),
    sessionShortWindowSec: envInt('OTP_SESSION_SHORT_WINDOW_SEC', 10 * 60),
    sessionDailyMax: envInt('OTP_SESSION_DAILY_MAX', 12),
    sessionDistinctPhonesShortMax: envInt('OTP_SESSION_DISTINCT_SHORT_MAX', 3),
    sessionDistinctPhonesShortWindowSec: envInt('OTP_SESSION_DISTINCT_SHORT_WINDOW_SEC', 15 * 60),

    verifyMaxPerOtp: envInt('OTP_MAX_VERIFY_ATTEMPTS', 5),
    verifyPhoneFailHourlyMax: envInt('OTP_VERIFY_PHONE_FAIL_HOURLY_MAX', 15),
    verifyPhoneLockoutSec: envInt('OTP_VERIFY_PHONE_LOCKOUT_SEC', 15 * 60),
    verifyIpFailHourlyMax: envInt('OTP_VERIFY_IP_FAIL_HOURLY_MAX', 30),

    globalMaxPerMin: envInt('OTP_GLOBAL_MAX_PER_MIN', 60),
    globalMaxPerHour: envInt('OTP_GLOBAL_MAX_PER_HOUR', 600),
    globalMaxPerDay: envInt('OTP_GLOBAL_MAX_PER_DAY', 3000),
    smsCostIrr,
    dailyCostCapIrr: envInt('OTP_DAILY_COST_CAP_IRR', DEFAULT_DAILY_COST_CAP_IRR),

    cbFailureThreshold: envInt('OTP_CB_FAILURE_THRESHOLD', 5),
    cbOpenSec: envInt('OTP_CB_OPEN_SEC', 60),
    cbInvalidKeyOpenSec: envInt('OTP_CB_INVALID_KEY_OPEN_SEC', 10 * 60),

    inFlightLockMs: envInt('OTP_IN_FLIGHT_LOCK_MS', 15_000),
  };
}

export type RateLimitAction =
  | 'allow'
  | 'throttle'
  | 'challenge_required'
  | 'temp_block'
  | 'blocked_ip'
  | 'global_cap'
  | 'circuit_open'
  | 'in_flight';

export interface SendLimitDecision {
  allowed: boolean;
  action: RateLimitAction;
  reason: string;
  retryAfterSec: number;
  requireChallenge: boolean;
  riskScore: number;
  counts: Record<string, number>;
  appliedCooldownSec: number;
}

export interface CircuitBreakerState {
  open: boolean;
  reason: 'none' | 'provider_down' | 'key_invalid';
  consecutiveFailures: number;
  openedAt: number;
  openUntil: number;
}

const CB_STATE_KEY = 'khime:otp_cb:state';

export async function getCircuitBreakerState(): Promise<CircuitBreakerState> {
  const raw = await getOtpBackend().get(CB_STATE_KEY);
  if (!raw) {
    return { open: false, reason: 'none', consecutiveFailures: 0, openedAt: 0, openUntil: 0 };
  }
  try {
    const parsed = JSON.parse(raw) as CircuitBreakerState;
    if (parsed.open && Date.now() >= parsed.openUntil) {
      return { ...parsed, open: false };
    }
    return parsed;
  } catch {
    return { open: false, reason: 'none', consecutiveFailures: 0, openedAt: 0, openUntil: 0 };
  }
}

export async function recordProviderSuccess(): Promise<void> {
  await getOtpBackend().del(CB_STATE_KEY);
}

export async function recordProviderFailure(
  kind: 'invalid_key' | 'network_error' | 'provider_error',
  cfg = getOtpRateLimitConfig(),
): Promise<CircuitBreakerState> {
  const backend = getOtpBackend();
  const state = await backend.atomicUpdateJson<CircuitBreakerState, CircuitBreakerState>(
    CB_STATE_KEY,
    Math.max(cfg.cbOpenSec, cfg.cbInvalidKeyOpenSec) + 300,
    (current) => {
      const now = Date.now();
      const prevFails = current?.consecutiveFailures || 0;
      if (kind === 'invalid_key') {
        const next: CircuitBreakerState = {
          open: true,
          reason: 'key_invalid',
          consecutiveFailures: prevFails + 1,
          openedAt: now,
          openUntil: now + cfg.cbInvalidKeyOpenSec * 1000,
        };
        return { next, ttlSec: cfg.cbInvalidKeyOpenSec + 300, result: next };
      }
      const nextFails = prevFails + 1;
      const shouldOpen = nextFails >= cfg.cbFailureThreshold;
      const next: CircuitBreakerState = {
        open: shouldOpen,
        reason: shouldOpen ? 'provider_down' : 'none',
        consecutiveFailures: nextFails,
        openedAt: shouldOpen ? now : 0,
        openUntil: shouldOpen ? now + cfg.cbOpenSec * 1000 : 0,
      };
      return { next, ttlSec: cfg.cbOpenSec + 600, result: next };
    },
  );

  if (state.open && kind === 'invalid_key') {
    emitOtpAlert(
      'invalid_sms_key',
      'critical',
      'کلید API سرویس SMS.ir نامعتبر یا غیرفعال است؛ ارسال پیامک موقتاً متوقف شد.',
      { consecutiveFailures: state.consecutiveFailures, openUntil: state.openUntil },
      300_000,
    );
  } else if (state.open) {
    emitOtpAlert(
      'circuit_open',
      'critical',
      'به دلیل خطاهای متوالی سرویس پیامک، Circuit Breaker فعال شد.',
      { consecutiveFailures: state.consecutiveFailures, openUntil: state.openUntil },
      120_000,
    );
  }
  return state;
}

export async function resetCircuitBreaker(): Promise<void> {
  await getOtpBackend().del(CB_STATE_KEY);
}

/** Atomic per-phone in-flight lock to prevent concurrent duplicate SMS sends & billing. */
export async function acquireSendLock(phone: string, ownerToken: string, ttlMs?: number): Promise<boolean> {
  const cfg = getOtpRateLimitConfig();
  const ph = hashForAudit(phone, 'phone') || phone;
  return getOtpBackend().acquireLock(`khime:otp_lock:${ph}`, ownerToken, ttlMs ?? cfg.inFlightLockMs);
}

export async function releaseSendLock(phone: string, ownerToken: string): Promise<void> {
  const ph = hashForAudit(phone, 'phone') || phone;
  await getOtpBackend().releaseLock(`khime:otp_lock:${ph}`, ownerToken).catch(() => undefined);
}

export async function markPhoneAmbiguousTimeout(phone: string, cooldownSec?: number): Promise<void> {
  const cfg = getOtpRateLimitConfig();
  const ph = hashForAudit(phone, 'phone') || phone;
  const ttl = cooldownSec ?? cfg.phoneAmbiguousCooldownSec;
  await getOtpBackend().set(`khime:otp_ambig:${ph}`, String(Date.now() + ttl * 1000), ttl);
}

export async function getPhoneAmbiguousCooldown(phone: string): Promise<number> {
  const ph = hashForAudit(phone, 'phone') || phone;
  const raw = await getOtpBackend().get(`khime:otp_ambig:${ph}`);
  if (!raw) return 0;
  const until = Number(raw);
  if (!Number.isFinite(until) || Date.now() >= until) return 0;
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

export function computeProgressiveCooldown(phoneHourlyCount: number, phoneDailyCount: number, cfg: OtpRateLimitConfig): number {
  if (phoneDailyCount >= Math.max(6, cfg.phoneDailyMax - 2) || phoneHourlyCount >= cfg.phoneHourlyMax) {
    return cfg.phoneCooldownSevereSec;
  }
  if (phoneHourlyCount >= 3 || phoneDailyCount >= 5) {
    return cfg.phoneCooldownEscalatedSec;
  }
  return cfg.phoneCooldownSec;
}

/**
 * Evaluate per-IP (when verified), per-phone, per-session, circuit-breaker, and budget pre-checks.
 * Note: hard atomic budget reservation happens via reserveGlobalSmsBudget() right before calling SMS.ir!
 */
export async function evaluateOtpSendLimits(params: {
  phone: string;
  clientIp: string;
  clientIpVerified?: boolean;
  sessionId?: string;
  challengeVerified?: boolean;
  spoofDetected?: boolean;
  cfg?: OtpRateLimitConfig;
}): Promise<SendLimitDecision> {
  const cfg = params.cfg || getOtpRateLimitConfig();
  const backend = getOtpBackend();
  const ph = hashForAudit(params.phone, 'phone') || 'unknown';
  const ip = params.clientIp || 'unknown';
  const ipVerified = params.clientIpVerified !== false && ip !== 'unknown';
  const sh = params.sessionId ? hashForAudit(params.sessionId, 'session') || '' : '';

  const counts: Record<string, number> = {};
  const allowlisted = ipVerified && isIpAllowlisted(ip);

  // 1) Explicit IP blocklist (ONLY enforced when IP is reliably attributed to real client!)
  if (ipVerified && isIpBlocked(ip)) {
    return {
      allowed: false,
      action: 'blocked_ip',
      reason: 'ip_blocked',
      retryAfterSec: 3600,
      requireChallenge: false,
      riskScore: 100,
      counts,
      appliedCooldownSec: cfg.phoneCooldownSec,
    };
  }

  // 2) Provider circuit breaker (always enforced)
  const cb = await getCircuitBreakerState();
  if (cb.open) {
    const retryAfterSec = Math.max(5, Math.ceil((cb.openUntil - Date.now()) / 1000));
    return {
      allowed: false,
      action: 'circuit_open',
      reason: cb.reason === 'key_invalid' ? 'sms_key_invalid' : 'provider_circuit_open',
      retryAfterSec,
      requireChallenge: false,
      riskScore: 0,
      counts,
      appliedCooldownSec: cfg.phoneCooldownSec,
    };
  }

  // 3) Budget pre-check (real accumulated dailyCostIrr, not count * currentTariff)
  const budgetSnap = await backend.getBudgetSnapshot();
  counts.global1m = budgetSnap.global1m;
  counts.global1h = budgetSnap.global1h;
  counts.global24h = budgetSnap.global24h;
  counts.dailyCostIrr = budgetSnap.dailyCostIrr;
  counts.nextSmsCostIrr = cfg.smsCostIrr;

  if (budgetSnap.dailyCostIrr >= cfg.dailyCostCapIrr * 0.8 && budgetSnap.dailyCostIrr < cfg.dailyCostCapIrr) {
    emitOtpAlert(
      'quota_warning',
      'warning',
      'مصرف روزانه بودجه پیامک OTP به بیش از ۸۰٪ سقف رسیده است.',
      { dailyCostIrr: budgetSnap.dailyCostIrr, capIrr: cfg.dailyCostCapIrr, unitCostIrr: cfg.smsCostIrr },
      600_000,
    );
  }
  if (
    budgetSnap.global1m >= cfg.globalMaxPerMin ||
    budgetSnap.global1h >= cfg.globalMaxPerHour ||
    budgetSnap.global24h >= cfg.globalMaxPerDay ||
    budgetSnap.dailyCostIrr + cfg.smsCostIrr > cfg.dailyCostCapIrr
  ) {
    emitOtpAlert(
      'quota_exhausted',
      'critical',
      'سقف مجاز ارسال یا بودجه روزانه پیامک OTP (ریال) پر شد.',
      { ...budgetSnap, capIrr: cfg.dailyCostCapIrr, unitCostIrr: cfg.smsCostIrr },
      300_000,
    );
    return {
      allowed: false,
      action: 'global_cap',
      reason: budgetSnap.dailyCostIrr + cfg.smsCostIrr > cfg.dailyCostCapIrr ? 'daily_cost_cap' : 'global_sms_cap',
      retryAfterSec: budgetSnap.global1m >= cfg.globalMaxPerMin ? 60 : 300,
      requireChallenge: false,
      riskScore: 80,
      counts,
      appliedCooldownSec: cfg.phoneCooldownSec,
    };
  }

  // 4) Ambiguous-timeout guard
  const ambigLeft = await getPhoneAmbiguousCooldown(params.phone);
  if (ambigLeft > 0) {
    return {
      allowed: false,
      action: 'throttle',
      reason: 'ambiguous_delivery_cooldown',
      retryAfterSec: ambigLeft,
      requireChallenge: false,
      riskScore: 20,
      counts,
      appliedCooldownSec: ambigLeft,
    };
  }

  // 5) Per-phone cooldown check (ALWAYS enforced, independent of CDN IP)
  const phoneCdRaw = await backend.get(`khime:otp_cd:p:${ph}`);
  if (phoneCdRaw) {
    const until = Number(phoneCdRaw);
    if (Number.isFinite(until) && Date.now() < until) {
      const retryAfterSec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
      return {
        allowed: false,
        action: 'throttle',
        reason: 'phone_cooldown',
        retryAfterSec,
        requireChallenge: false,
        riskScore: 30,
        counts,
        appliedCooldownSec: retryAfterSec,
      };
    }
  }

  const [
    pShort,
    pHour,
    pDay,
    ipBurst,
    ipHour,
    ipDay,
    ipDistShort,
    ipDistDay,
    sShort,
    sDay,
    sDistShort,
  ] = await Promise.all([
    backend.getWindow(`khime:otp_rl:ps:${ph}`),
    backend.getWindow(`khime:otp_rl:ph:${ph}`),
    backend.getWindow(`khime:otp_rl:pd:${ph}`),
    ipVerified ? backend.getWindow(`khime:otp_rl:ib:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.getWindow(`khime:otp_rl:ih:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.getWindow(`khime:otp_rl:id:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.getWindow(`khime:otp_ds_cnt:is:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.getWindow(`khime:otp_ds_cnt:id:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.getWindow(`khime:otp_rl:ss:${sh}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.getWindow(`khime:otp_rl:sd:${sh}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.getWindow(`khime:otp_ds_cnt:ss:${sh}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
  ]);

  counts.phoneShort = pShort.count;
  counts.phoneHour = pHour.count;
  counts.phoneDay = pDay.count;
  counts.ipBurst = ipBurst.count;
  counts.ipHour = ipHour.count;
  counts.ipDay = ipDay.count;
  counts.ipDistinctShort = ipDistShort.count;
  counts.ipDistinctDay = ipDistDay.count;
  counts.sessionShort = sShort.count;
  counts.sessionDay = sDay.count;
  counts.sessionDistinctShort = sDistShort.count;

  const appliedCooldownSec = computeProgressiveCooldown(pHour.count + 1, pDay.count + 1, cfg);

  // 6) Hard per-phone limits (ALWAYS enforced)
  if (pShort.count >= cfg.phoneShortMax) {
    emitOtpAlert('burst_phone', 'warning', 'درخواست‌های رگباری OTP روی یک شماره شناسایی شد.', {
      phoneHash: ph,
      phoneShort: pShort.count,
      clientIp: ip,
    });
    return {
      allowed: false,
      action: 'temp_block',
      reason: 'phone_short_limit',
      retryAfterSec: Math.max(30, pShort.ttlSec || cfg.phoneShortWindowSec),
      requireChallenge: true,
      riskScore: 85,
      counts,
      appliedCooldownSec,
    };
  }
  if (pHour.count >= cfg.phoneHourlyMax) {
    return {
      allowed: false,
      action: 'temp_block',
      reason: 'phone_hourly_limit',
      retryAfterSec: Math.max(60, pHour.ttlSec || 3600),
      requireChallenge: true,
      riskScore: 90,
      counts,
      appliedCooldownSec,
    };
  }
  if (pDay.count >= cfg.phoneDailyMax) {
    return {
      allowed: false,
      action: 'temp_block',
      reason: 'phone_daily_limit',
      retryAfterSec: Math.max(300, pDay.ttlSec || 86400),
      requireChallenge: true,
      riskScore: 95,
      counts,
      appliedCooldownSec,
    };
  }

  // 7) Per-Session limits (ALWAYS enforced — protects even behind shared CDN edges!)
  if (sh && !allowlisted && (sShort.count >= cfg.sessionShortMax || sDay.count >= cfg.sessionDailyMax)) {
    return {
      allowed: false,
      action: 'temp_block',
      reason: sShort.count >= cfg.sessionShortMax ? 'session_short_limit' : 'session_daily_limit',
      retryAfterSec: Math.max(60, sShort.ttlSec || sDay.ttlSec || 600),
      requireChallenge: true,
      riskScore: 85,
      counts,
      appliedCooldownSec,
    };
  }

  // 8) Per-IP limits — ONLY enforced when real client IP is verified (avoids mass-blocking shared CDN edges!)
  if (ipVerified && !allowlisted) {
    if (ipBurst.count >= cfg.ipBurstMax) {
      return {
        allowed: false,
        action: 'temp_block',
        reason: 'ip_burst_limit',
        retryAfterSec: Math.max(30, ipBurst.ttlSec || cfg.ipBurstWindowSec),
        requireChallenge: true,
        riskScore: 85,
        counts,
        appliedCooldownSec,
      };
    }
    if (ipHour.count >= cfg.ipHourlyMax) {
      return {
        allowed: false,
        action: 'temp_block',
        reason: 'ip_hourly_limit',
        retryAfterSec: Math.max(60, ipHour.ttlSec || 3600),
        requireChallenge: true,
        riskScore: 90,
        counts,
        appliedCooldownSec,
      };
    }
    if (ipDay.count >= cfg.ipDailyMax) {
      return {
        allowed: false,
        action: 'temp_block',
        reason: 'ip_daily_limit',
        retryAfterSec: Math.max(300, ipDay.ttlSec || 86400),
        requireChallenge: true,
        riskScore: 95,
        counts,
        appliedCooldownSec,
      };
    }
    if (ipDistDay.count >= cfg.ipDistinctPhonesDailyMax) {
      emitOtpAlert('ip_spray', 'critical', 'تلاش spray از یک IP روی شماره‌های متعدد شناسایی شد.', {
        clientIp: ip,
        distinctDaily: ipDistDay.count,
      });
      return {
        allowed: false,
        action: 'temp_block',
        reason: 'ip_phone_spray_daily',
        retryAfterSec: Math.max(600, ipDistDay.ttlSec || 86400),
        requireChallenge: true,
        riskScore: 98,
        counts,
        appliedCooldownSec,
      };
    }
  }

  // 9) Adaptive risk score (ZERO friction for normal traffic)
  let riskScore = 0;
  if (params.spoofDetected) {
    riskScore += 45;
    emitOtpAlert('ip_spoof_detected', 'warning', 'تلاش جعل هدرهای Proxy/IP شناسایی شد.', { clientIp: ip });
  }
  if (ipVerified && !allowlisted && ipBurst.count >= Math.max(2, cfg.ipBurstMax - 2)) riskScore += 30;
  if (ipVerified && !allowlisted && ipDistShort.count >= Math.max(2, cfg.ipDistinctPhonesShortMax - 1)) riskScore += 40;
  if (!allowlisted && sh && sDistShort.count >= Math.max(2, cfg.sessionDistinctPhonesShortMax - 1)) riskScore += 35;
  if (pHour.count >= 2) riskScore += 25;
  if (pDay.count >= 4) riskScore += 25;

  const requireChallenge = riskScore >= 50 && !params.challengeVerified;
  if (requireChallenge) {
    return {
      allowed: false,
      action: 'challenge_required',
      reason: 'adaptive_risk_challenge',
      retryAfterSec: 0,
      requireChallenge: true,
      riskScore,
      counts,
      appliedCooldownSec,
    };
  }

  return {
    allowed: true,
    action: 'allow',
    reason: 'ok',
    retryAfterSec: 0,
    requireChallenge: false,
    riskScore,
    counts,
    appliedCooldownSec,
  };
}

/**
 * Atomically check AND reserve global SMS count & cost budget (IRR) before sending.
 * Concurrent calls CANNOT overshoot dailyCostCapIrr.
 */
export async function reserveGlobalSmsBudget(cfg = getOtpRateLimitConfig()): Promise<BudgetReservationResult> {
  return getOtpBackend().reserveBudgetAtomic({
    maxPerMin: cfg.globalMaxPerMin,
    maxPerHour: cfg.globalMaxPerHour,
    maxPerDay: cfg.globalMaxPerDay,
    dailyCostCapIrr: cfg.dailyCostCapIrr,
    costIrr: cfg.smsCostIrr,
  });
}

export async function refundGlobalSmsBudget(reservedCostIrr: number): Promise<void> {
  if (reservedCostIrr <= 0) return;
  await getOtpBackend().refundBudgetAtomic(reservedCostIrr).catch(() => undefined);
}

/** Commit per-phone/IP/session rate-limit counters (global budget is reserved atomically separately). */
export async function commitOtpEntityCounters(params: {
  phone: string;
  clientIp: string;
  clientIpVerified?: boolean;
  sessionId?: string;
  appliedCooldownSec?: number;
  cfg?: OtpRateLimitConfig;
}): Promise<Record<string, number>> {
  const cfg = params.cfg || getOtpRateLimitConfig();
  const backend = getOtpBackend();
  const ph = hashForAudit(params.phone, 'phone') || 'unknown';
  const ip = params.clientIp || 'unknown';
  const ipVerified = params.clientIpVerified !== false && ip !== 'unknown';
  const sh = params.sessionId ? hashForAudit(params.sessionId, 'session') || '' : '';
  const cooldownSec = params.appliedCooldownSec ?? cfg.phoneCooldownSec;

  const [
    pShort,
    pHour,
    pDay,
    ipBurst,
    ipHour,
    ipDay,
    ipDistShort,
    ipDistDay,
    sShort,
    sDay,
    sDistShort,
  ] = await Promise.all([
    backend.incrWindow(`khime:otp_rl:ps:${ph}`, cfg.phoneShortWindowSec),
    backend.incrWindow(`khime:otp_rl:ph:${ph}`, 3600),
    backend.incrWindow(`khime:otp_rl:pd:${ph}`, 86400),
    ipVerified ? backend.incrWindow(`khime:otp_rl:ib:${ip}`, cfg.ipBurstWindowSec) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.incrWindow(`khime:otp_rl:ih:${ip}`, 3600) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.incrWindow(`khime:otp_rl:id:${ip}`, 86400) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.addDistinct(`khime:otp_ds:is:${ip}`, ph, cfg.ipDistinctPhonesShortWindowSec) : Promise.resolve({ count: 0, ttlSec: 0 }),
    ipVerified ? backend.addDistinct(`khime:otp_ds:id:${ip}`, ph, 86400) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.incrWindow(`khime:otp_rl:ss:${sh}`, cfg.sessionShortWindowSec) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.incrWindow(`khime:otp_rl:sd:${sh}`, 86400) : Promise.resolve({ count: 0, ttlSec: 0 }),
    sh ? backend.addDistinct(`khime:otp_ds:ss:${sh}`, ph, cfg.sessionDistinctPhonesShortWindowSec) : Promise.resolve({ count: 0, ttlSec: 0 }),
    backend.set(`khime:otp_cd:p:${ph}`, String(Date.now() + cooldownSec * 1000), cooldownSec),
  ]);

  await Promise.all([
    ipVerified ? backend.set(`khime:otp_ds_cnt:is:${ip}`, String(ipDistShort.count), ipDistShort.ttlSec) : Promise.resolve(),
    ipVerified ? backend.set(`khime:otp_ds_cnt:id:${ip}`, String(ipDistDay.count), ipDistDay.ttlSec) : Promise.resolve(),
    sh ? backend.set(`khime:otp_ds_cnt:ss:${sh}`, String(sDistShort.count), sDistShort.ttlSec) : Promise.resolve(),
  ]);

  return {
    phoneShort: pShort.count,
    phoneHour: pHour.count,
    phoneDay: pDay.count,
    ipBurst: ipBurst.count,
    ipHour: ipHour.count,
    ipDay: ipDay.count,
    ipDistinctShort: ipDistShort.count,
    ipDistinctDay: ipDistDay.count,
    sessionShort: sShort.count,
    sessionDay: sDay.count,
    sessionDistinctShort: sDistShort.count,
  };
}

/** Check whether verify is locked out for a phone (and IP when verified). */
export async function checkVerifyLockout(
  phone: string,
  clientIp: string,
  clientIpVerified = true,
  cfg = getOtpRateLimitConfig(),
): Promise<{ allowed: boolean; reason: string; retryAfterSec: number }> {
  const backend = getOtpBackend();
  const ph = hashForAudit(phone, 'phone') || 'unknown';
  const ip = clientIp || 'unknown';

  const [lockRaw, ipFails] = await Promise.all([
    backend.get(`khime:otp_vlock:p:${ph}`),
    clientIpVerified && ip !== 'unknown' ? backend.getWindow(`khime:otp_vf:i:${ip}`) : Promise.resolve({ count: 0, ttlSec: 0 }),
  ]);
  if (lockRaw) {
    const until = Number(lockRaw);
    if (Number.isFinite(until) && Date.now() < until) {
      return {
        allowed: false,
        reason: 'phone_verify_locked',
        retryAfterSec: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
      };
    }
  }
  if (clientIpVerified && ipFails.count >= cfg.verifyIpFailHourlyMax) {
    return {
      allowed: false,
      reason: 'ip_verify_locked',
      retryAfterSec: Math.max(30, ipFails.ttlSec || 3600),
    };
  }
  return { allowed: true, reason: 'ok', retryAfterSec: 0 };
}

export async function recordVerifyFailure(
  phone: string,
  clientIp: string,
  clientIpVerified = true,
  cfg = getOtpRateLimitConfig(),
): Promise<{ locked: boolean; phoneFailsHour: number; ipFailsHour: number }> {
  const backend = getOtpBackend();
  const ph = hashForAudit(phone, 'phone') || 'unknown';
  const ip = clientIp || 'unknown';

  const [pFails, iFails] = await Promise.all([
    backend.incrWindow(`khime:otp_vf:p:${ph}`, 3600),
    clientIpVerified && ip !== 'unknown' ? backend.incrWindow(`khime:otp_vf:i:${ip}`, 3600) : Promise.resolve({ count: 0, ttlSec: 0 }),
  ]);

  let locked = false;
  if (pFails.count >= cfg.verifyPhoneFailHourlyMax) {
    locked = true;
    await backend.set(
      `khime:otp_vlock:p:${ph}`,
      String(Date.now() + cfg.verifyPhoneLockoutSec * 1000),
      cfg.verifyPhoneLockoutSec,
    );
    emitOtpAlert(
      'brute_force',
      'critical',
      'تلاش مکرر برای حدس کد OTP روی یک شماره مسدود شد.',
      { phoneHash: ph, phoneFailsHour: pFails.count, clientIp: ip },
      180_000,
    );
  }
  return { locked, phoneFailsHour: pFails.count, ipFailsHour: iFails.count };
}
