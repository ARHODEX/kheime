/**
 * Real Challenge / CAPTCHA verifier for OTP endpoints.
 *
 * Security invariants:
 * - NEVER issues a pre-solved HMAC token that a client can echo back without solving a real challenge.
 * - Mode 1 (`turnstile` — REAL CAPTCHA): Active when TURNSTILE_SECRET_KEY is configured.
 *   Client solves Cloudflare Turnstile widget and submits `turnstileToken`.
 *   Server verifies remotely with Cloudflare, checks optional hostname allowlist, and atomically
 *   consumes `sha256(token)` so replay or parallel double-consume is impossible.
 *   Fails CLOSED if Turnstile is unreachable or rejects.
 * - Mode 2 (`proof_of_work` — computational rate-deterrent, explicitly NOT CAPTCHA):
 *   Available in non-production OR when OTP_POW_FALLBACK_ENABLED=true.
 *   Server stores a pending challenge record bound to (clientIp, phoneHash, sessionHash, purpose, expiresAt).
 *   Client must actually find `solution` where SHA-256(`${nonce}:${solution}`) has `difficultyBits` leading zero bits.
 *   Record is atomically consumed single-use on verification.
 * - Mode 3 (Production without TURNSTILE_SECRET_KEY and without OTP_POW_FALLBACK_ENABLED):
 *   Strict FAIL-CLOSED (`unavailable`) — rejects high-risk OTP request with HTTP 403 and NO bypass token!
 */

import crypto from 'crypto';
import { getOtpBackend } from './otpBackend';
import { hashForAudit } from './otpAudit';

export type ChallengeMode = 'turnstile' | 'proof_of_work' | 'unavailable';

export interface ChallengeIssueResult {
  type: ChallengeMode;
  challengeId: string;
  expiresAt: number;
  /** Only present when type === 'turnstile'. */
  siteKey?: string;
  /** Only present when type === 'proof_of_work' (NOT a solved token — client must compute solution!). */
  nonce?: string;
  difficultyBits?: number;
  /** Explicit human note clarifying PoW is NOT a CAPTCHA. */
  isCaptcha: boolean;
}

export interface ChallengeVerifyContext {
  clientIp: string;
  phone?: string;
  sessionId?: string;
  purpose?: string;
}

export interface ChallengeVerifyInput {
  challengeId?: string;
  turnstileToken?: string;
  challengeSolution?: string;
}

export interface ChallengeVerifyResult {
  ok: boolean;
  provider: ChallengeMode;
  reason:
    | 'verified'
    | 'challenge_unavailable'
    | 'missing_proof'
    | 'invalid_proof'
    | 'not_found_or_consumed'
    | 'expired'
    | 'context_mismatch'
    | 'provider_unreachable'
    | 'provider_rejected'
    | 'hostname_mismatch'
    | 'replayed';
}

interface StoredPowChallenge {
  id: string;
  nonce: string;
  difficultyBits: number;
  clientIp: string;
  phoneHash: string;
  sessionHash: string;
  purpose: string;
  expiresAt: number;
}

type TurnstileFetch = (url: string, init: RequestInit) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
let customTurnstileFetch: TurnstileFetch | null = null;

export function setTurnstileFetchForTest(fn: TurnstileFetch | null): void {
  customTurnstileFetch = fn;
}

const CHALLENGE_TTL_SEC = 5 * 60;

function powKey(challengeId: string): string {
  return `khime:otp_pow:${challengeId}`;
}

export function isTurnstileConfigured(): boolean {
  return Boolean((process.env.TURNSTILE_SECRET_KEY || '').trim());
}

export function isPowFallbackEnabled(): boolean {
  if (process.env.OTP_POW_FALLBACK_ENABLED === 'true') return true;
  if (process.env.OTP_POW_FALLBACK_ENABLED === 'false') return false;
  // Never silently substitute PoW for CAPTCHA in production unless explicitly opted in
  return process.env.NODE_ENV !== 'production';
}

export function getActiveChallengeMode(): ChallengeMode {
  if (isTurnstileConfigured()) return 'turnstile';
  if (isPowFallbackEnabled()) return 'proof_of_work';
  return 'unavailable';
}

function getPowDifficultyBits(): number {
  const n = Number(process.env.OTP_POW_DIFFICULTY_BITS);
  if (Number.isFinite(n) && n >= 8 && n <= 24) return Math.floor(n);
  return process.env.NODE_ENV === 'test' ? 12 : 16;
}

export function hasLeadingZeroBits(digest: Buffer, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8);
  const remBits = bits % 8;
  for (let i = 0; i < fullBytes; i++) {
    if (digest[i] !== 0) return false;
  }
  if (remBits > 0) {
    const mask = (0xff << (8 - remBits)) & 0xff;
    if ((digest[fullBytes]! & mask) !== 0) return false;
  }
  return true;
}

/** Deterministic helper used by tests and optional web worker PoW clients. */
export function solvePowChallenge(nonce: string, difficultyBits: number, maxIterations = 5_000_000): string {
  for (let i = 0; i < maxIterations; i++) {
    const candidate = i.toString(36);
    const digest = crypto.createHash('sha256').update(`${nonce}:${candidate}`).digest();
    if (hasLeadingZeroBits(digest, difficultyBits)) {
      return candidate;
    }
  }
  throw new Error('pow_solution_not_found');
}

/** Issue a real challenge descriptor (NEVER returns a solved/bypass token!). */
export async function issueOtpChallenge(ctx: ChallengeVerifyContext): Promise<ChallengeIssueResult> {
  const challengeId = crypto.randomUUID();
  const expiresAt = Date.now() + CHALLENGE_TTL_SEC * 1000;
  const mode = getActiveChallengeMode();

  if (mode === 'turnstile') {
    return {
      type: 'turnstile',
      challengeId,
      expiresAt,
      siteKey: (process.env.TURNSTILE_SITE_KEY || '').trim() || undefined,
      isCaptcha: true,
    };
  }

  if (mode === 'proof_of_work') {
    const nonce = crypto.randomBytes(16).toString('hex');
    const difficultyBits = getPowDifficultyBits();
    const record: StoredPowChallenge = {
      id: challengeId,
      nonce,
      difficultyBits,
      clientIp: ctx.clientIp || 'unknown',
      phoneHash: hashForAudit(ctx.phone, 'phone') || '',
      sessionHash: hashForAudit(ctx.sessionId, 'session') || '',
      purpose: ctx.purpose || 'auth',
      expiresAt,
    };
    await getOtpBackend().set(powKey(challengeId), JSON.stringify(record), CHALLENGE_TTL_SEC);
    return {
      type: 'proof_of_work',
      challengeId,
      nonce,
      difficultyBits,
      expiresAt,
      isCaptcha: false,
    };
  }

  // Production without Turnstile & without PoW opt-in -> Fail-Closed!
  return {
    type: 'unavailable',
    challengeId,
    expiresAt,
    isCaptcha: false,
  };
}

/**
 * Verify proof that the client actually completed a challenge.
 * Enforces context binding (IP, phoneHash, sessionHash, purpose), TTL, and atomic single-use consumption.
 */
export async function verifyOtpChallenge(
  input: ChallengeVerifyInput,
  ctx: ChallengeVerifyContext,
): Promise<ChallengeVerifyResult> {
  const mode = getActiveChallengeMode();

  if (mode === 'unavailable') {
    return { ok: false, provider: 'unavailable', reason: 'challenge_unavailable' };
  }

  // 1) Cloudflare Turnstile (real CAPTCHA)
  if (mode === 'turnstile') {
    const token = String(input.turnstileToken || '').trim();
    if (!token) {
      return { ok: false, provider: 'turnstile', reason: 'missing_proof' };
    }
    const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
    const allowedHostnames = (process.env.TURNSTILE_ALLOWED_HOSTNAMES || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const fetchImpl = customTurnstileFetch || (fetch as unknown as TurnstileFetch);

    try {
      const form = new URLSearchParams();
      form.set('secret', secret);
      form.set('response', token);
      if (ctx.clientIp && ctx.clientIp !== 'unknown') form.set('remoteip', ctx.clientIp);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          return { ok: false, provider: 'turnstile', reason: 'provider_unreachable' };
        }
        const data = (await res.json()) as { success?: boolean; hostname?: string };
        if (data?.success !== true) {
          return { ok: false, provider: 'turnstile', reason: 'provider_rejected' };
        }
        if (allowedHostnames.length > 0) {
          const gotHost = String(data.hostname || '').trim().toLowerCase();
          if (!gotHost || !allowedHostnames.includes(gotHost)) {
            return { ok: false, provider: 'turnstile', reason: 'hostname_mismatch' };
          }
        }
        // Atomic single-use token consumption bound to context
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
        const fresh = await getOtpBackend().consumeNonce(`khime:otp_ts_used:${tokenHash}`, CHALLENGE_TTL_SEC);
        if (!fresh) {
          return { ok: false, provider: 'turnstile', reason: 'replayed' };
        }
        return { ok: true, provider: 'turnstile', reason: 'verified' };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return { ok: false, provider: 'turnstile', reason: 'provider_unreachable' };
    }
  }

  // 2) Proof-of-Work verification (explicitly NOT CAPTCHA)
  const challengeId = String(input.challengeId || '').trim();
  const solution = String(input.challengeSolution || '').trim();
  if (!challengeId || !solution || solution.length > 64) {
    return { ok: false, provider: 'proof_of_work', reason: 'missing_proof' };
  }

  return getOtpBackend().atomicUpdateJson<StoredPowChallenge, ChallengeVerifyResult>(
    powKey(challengeId),
    CHALLENGE_TTL_SEC,
    (current) => {
      if (!current) {
        return { next: null, result: { ok: false, provider: 'proof_of_work', reason: 'not_found_or_consumed' } };
      }
      if (Date.now() > current.expiresAt) {
        return { next: null, result: { ok: false, provider: 'proof_of_work', reason: 'expired' } };
      }
      const expectedPh = hashForAudit(ctx.phone, 'phone') || '';
      const expectedSh = hashForAudit(ctx.sessionId, 'session') || '';
      const expectedPurpose = ctx.purpose || 'auth';
      if (
        current.clientIp !== (ctx.clientIp || 'unknown') ||
        current.phoneHash !== expectedPh ||
        current.sessionHash !== expectedSh ||
        current.purpose !== expectedPurpose
      ) {
        return { next: current, result: { ok: false, provider: 'proof_of_work', reason: 'context_mismatch' } };
      }

      const digest = crypto.createHash('sha256').update(`${current.nonce}:${solution}`).digest();
      if (!hasLeadingZeroBits(digest, current.difficultyBits)) {
        return { next: current, result: { ok: false, provider: 'proof_of_work', reason: 'invalid_proof' } };
      }

      // Single-use: delete atomically upon valid solution!
      return { next: null, result: { ok: true, provider: 'proof_of_work', reason: 'verified' } };
    },
  );
}
