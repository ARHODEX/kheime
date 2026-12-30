/**
 * Zero-PII Security Audit Logger & Anomaly Alerting Hook for OTP flows.
 *
 * Strictly forbids storing or logging:
 * - Raw OTP codes
 * - Full phone numbers (always masked + HMAC-hashed)
 * - API keys, Authorization headers, session secrets
 */

import crypto from 'crypto';
import type { ClientIpSource } from './clientIp';

export type OtpAuditOperation =
  | 'send_otp'
  | 'verify_otp'
  | 'register_otp'
  | 'pre_register_otp'
  | 'legacy_otp_send'
  | 'legacy_otp_verify'
  | 'challenge_issue'
  | 'challenge_verify'
  | 'circuit_breaker'
  | 'alert';

export type OtpAuditOutcome =
  | 'allowed'
  | 'accepted'
  | 'verified'
  | 'rejected'
  | 'rate_limited'
  | 'challenge_required'
  | 'challenge_failed'
  | 'blocked'
  | 'provider_error'
  | 'ambiguous_timeout'
  | 'circuit_open'
  | 'locked';

export interface OtpAuditEvent {
  eventId: string;
  ts: string;
  operation: OtpAuditOperation;
  outcome: OtpAuditOutcome;
  requestId?: string;
  sessionHash?: string;
  phoneMasked?: string;
  phoneHash?: string;
  clientIp: string;
  ipSource: ClientIpSource;
  spoofDetected?: boolean;
  rateLimitResult?: string;
  challengeResult?: string;
  providerStatus?: string;
  messageId?: string;
  rejectionReason?: string;
  windowCounts?: Record<string, number>;
  purpose?: string;
  userAgentHash?: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface OtpAlert {
  alertId: string;
  ts: string;
  severity: 'warning' | 'critical';
  kind:
    | 'burst_phone'
    | 'ip_spray'
    | 'brute_force'
    | 'provider_error_spike'
    | 'invalid_sms_key'
    | 'circuit_open'
    | 'quota_warning'
    | 'quota_exhausted'
    | 'ip_spoof_detected';
  message: string;
  metrics: Record<string, string | number | boolean>;
}

const MAX_AUDIT_BUFFER = 500;
const MAX_ALERT_BUFFER = 100;

const auditBuffer: OtpAuditEvent[] = [];
const alertBuffer: OtpAlert[] = [];

type AuditSink = (event: OtpAuditEvent) => Promise<void> | void;
type AlertSink = (alert: OtpAlert) => Promise<void> | void;

let externalAuditSink: AuditSink | null = null;
let externalAlertSink: AlertSink | null = null;
let silenceConsoleInTest = false;

let ephemeralAuditKey: string | null = null;
function getAuditHmacKey(): string {
  const envKey = (process.env.OTP_HMAC_SECRET || process.env.SESSION_SECRET || '').trim();
  if (envKey) return envKey;
  if (!ephemeralAuditKey) {
    ephemeralAuditKey = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralAuditKey;
}

export function setOtpAuditSink(sink: AuditSink | null): void {
  externalAuditSink = sink;
}

export function setOtpAlertSink(sink: AlertSink | null): void {
  externalAlertSink = sink;
}

export function setOtpAuditSilenceConsole(silent: boolean): void {
  silenceConsoleInTest = silent;
}

/** Mask Iranian mobile strictly to e.g. 0912***6789 (never full number). */
export function maskPhoneForAudit(phone: string | undefined | null): string | undefined {
  const raw = String(phone || '').replace(/\D/g, '');
  if (!raw) return undefined;
  if (raw.length < 7) return '***';
  return `${raw.slice(0, 4)}***${raw.slice(-4)}`;
}

/** Deterministic keyed hash for correlating phone/session/UA across logs without PII. */
export function hashForAudit(value: string | undefined | null, label = 'phone'): string | undefined {
  const v = String(value || '').trim();
  if (!v) return undefined;
  return crypto
    .createHmac('sha256', getAuditHmacKey())
    .update(`${label}:${v}`)
    .digest('hex')
    .slice(0, 16);
}

const SENSITIVE_KEY_PATTERN = /(otp|code|password|secret|token|apikey|api_key|authorization|cookie|mobile|phone)/i;
const RAW_PHONE_PATTERN = /(?:\+?98|0098|0)?9\d{9}\b/g;

function sanitizeString(value: string): string {
  return value.replace(RAW_PHONE_PATTERN, (match) => maskPhoneForAudit(match) || '***').slice(0, 240);
}

function sanitizeMeta(
  meta: Record<string, unknown> | undefined,
): Record<string, string | number | boolean | null> | undefined {
  if (!meta) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (v === null) {
      out[k] = null;
    } else if (typeof v === 'boolean') {
      out[k] = v;
    } else if (typeof v === 'number') {
      out[k] = Number.isNaN(v) ? null : v;
    } else if (typeof v === 'string') {
      out[k] = sanitizeString(v);
    } else {
      out[k] = '[OMITTED]';
    }
  }
  return out;
}

export function logOtpAudit(
  input: Omit<OtpAuditEvent, 'eventId' | 'ts' | 'phoneMasked' | 'phoneHash' | 'sessionHash' | 'userAgentHash'> & {
    phone?: string;
    sessionId?: string;
    userAgent?: string;
    meta?: Record<string, unknown>;
  },
): OtpAuditEvent {
  const event: OtpAuditEvent = {
    eventId: crypto.randomUUID(),
    ts: new Date().toISOString(),
    operation: input.operation,
    outcome: input.outcome,
    requestId: input.requestId,
    sessionHash: hashForAudit(input.sessionId, 'session'),
    phoneMasked: maskPhoneForAudit(input.phone),
    phoneHash: hashForAudit(input.phone, 'phone'),
    clientIp: input.clientIp || 'unknown',
    ipSource: input.ipSource || 'unknown',
    spoofDetected: Boolean(input.spoofDetected),
    rateLimitResult: input.rateLimitResult,
    challengeResult: input.challengeResult,
    providerStatus: input.providerStatus,
    messageId: input.messageId ? sanitizeString(String(input.messageId)) : undefined,
    rejectionReason: input.rejectionReason ? sanitizeString(input.rejectionReason) : undefined,
    windowCounts: input.windowCounts,
    purpose: input.purpose,
    userAgentHash: hashForAudit(input.userAgent, 'ua'),
    meta: sanitizeMeta(input.meta),
  };

  auditBuffer.push(event);
  if (auditBuffer.length > MAX_AUDIT_BUFFER) {
    auditBuffer.splice(0, auditBuffer.length - MAX_AUDIT_BUFFER);
  }

  if (!silenceConsoleInTest) {
    console.info('[otp-audit]', JSON.stringify(event));
  }

  if (externalAuditSink) {
    try {
      const maybePromise = externalAuditSink(event);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Never break auth flow because of audit sink failure
    }
  }

  return event;
}

// Throttle repeated identical alerts to prevent alert storms
const lastAlertByKey = new Map<string, number>();

export function emitOtpAlert(
  kind: OtpAlert['kind'],
  severity: OtpAlert['severity'],
  message: string,
  metrics: Record<string, string | number | boolean> = {},
  dedupeWindowMs = 60_000,
): OtpAlert | null {
  const now = Date.now();
  const dedupeKey = `${kind}:${String(metrics.phoneHash || metrics.clientIp || 'global')}`;
  const prev = lastAlertByKey.get(dedupeKey) || 0;
  if (now - prev < dedupeWindowMs) return null;
  lastAlertByKey.set(dedupeKey, now);

  // Prune old dedupe keys occasionally
  if (lastAlertByKey.size > 1000) {
    for (const [k, ts] of lastAlertByKey.entries()) {
      if (now - ts > 10 * 60_000) lastAlertByKey.delete(k);
    }
  }

  const alert: OtpAlert = {
    alertId: crypto.randomUUID(),
    ts: new Date().toISOString(),
    severity,
    kind,
    message: sanitizeString(message),
    metrics,
  };

  alertBuffer.push(alert);
  if (alertBuffer.length > MAX_ALERT_BUFFER) {
    alertBuffer.splice(0, alertBuffer.length - MAX_ALERT_BUFFER);
  }

  if (!silenceConsoleInTest) {
    const fn = severity === 'critical' ? console.error : console.warn;
    fn('[otp-alert]', JSON.stringify(alert));
  }

  if (externalAlertSink) {
    try {
      const maybePromise = externalAlertSink(alert);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch(() => undefined);
      }
    } catch {
      // ignore
    }
  }

  return alert;
}

export function getRecentOtpAuditEvents(limit = 100): OtpAuditEvent[] {
  const n = Math.max(1, Math.min(MAX_AUDIT_BUFFER, limit));
  return auditBuffer.slice(-n).reverse();
}

export function getRecentOtpAlerts(limit = 50): OtpAlert[] {
  const n = Math.max(1, Math.min(MAX_ALERT_BUFFER, limit));
  return alertBuffer.slice(-n).reverse();
}

export function clearOtpAuditBuffersForTest(): void {
  auditBuffer.length = 0;
  alertBuffer.length = 0;
  lastAlertByKey.clear();
}
