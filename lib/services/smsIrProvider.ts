/**
 * Hardened SMS.ir Verification API Client.
 *
 * Security & honesty guarantees:
 * - Reads SMS_IR_API_KEY exclusively from server env (never hardcoded, logged, or returned).
 * - Never returns fake success when key is missing, invalid, rejected, or timed out.
 * - Distinguishes provider acceptance (`accepted`) from guaranteed handset delivery.
 * - Classifies `ambiguous_timeout` separately so callers do NOT blindly retry and double-bill.
 * - Supports injectable transport for deterministic zero-cost security tests.
 */

import axios, { type AxiosError } from 'axios';

export type SmsProviderStatus =
  | 'accepted'
  | 'unconfigured'
  | 'invalid_key'
  | 'rate_limited'
  | 'provider_rejected'
  | 'network_error'
  | 'ambiguous_timeout';

export interface SmsSendResult {
  ok: boolean;
  status: SmsProviderStatus;
  providerCode?: number;
  messageId?: string;
  httpStatus?: number;
  sanitizedReason: string;
  definitiveFailure: boolean;
  ambiguous: boolean;
}

export interface SmsTransportRequest {
  url: string;
  payload: {
    mobile: string;
    templateId: number;
    parameters: Array<{ name: string; value: string }>;
  };
  apiKey: string;
  timeoutMs: number;
}

export interface SmsTransportResponse {
  httpStatus: number;
  data: unknown;
}

export type SmsTransportFn = (req: SmsTransportRequest) => Promise<SmsTransportResponse>;

let customTransport: SmsTransportFn | null = null;

export function setSmsTransportForTest(fn: SmsTransportFn | null): void {
  customTransport = fn;
}

function getTimeoutMs(): number {
  const n = Number(process.env.SMS_IR_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 500 && n <= 15000 ? Math.floor(n) : 5000;
}

function getTemplateId(): number {
  const n = Number(process.env.SMS_IR_OTP_TEMPLATE_ID || 819945);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 819945;
}

function sanitizeProviderReason(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  // Never leak any accidentally echoed API key or phone number
  let cleaned = raw.trim().slice(0, 140);
  const key = (process.env.SMS_IR_API_KEY || '').trim();
  if (key && key.length >= 8) {
    cleaned = cleaned.split(key).join('[REDACTED]');
  }
  cleaned = cleaned.replace(/(?:\+?98|0098|0)?9\d{9}\b/g, '[PHONE]');
  return cleaned;
}

async function defaultAxiosTransport(req: SmsTransportRequest): Promise<SmsTransportResponse> {
  const response = await axios.post(req.url, req.payload, {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/plain',
      'x-api-key': req.apiKey,
    },
    timeout: req.timeoutMs,
    validateStatus: () => true, // handle all HTTP statuses explicitly
  });
  return {
    httpStatus: response.status,
    data: response.data,
  };
}

function isInvalidKeyProviderCode(httpStatus: number, providerCode?: number, rawMessage?: string): boolean {
  if (httpStatus === 401 || httpStatus === 403) return true;
  // Common SMS.ir auth/API-key status codes: 10 (invalid key), 11 (disabled key), 12 (IP restricted)
  if (providerCode === 10 || providerCode === 11 || providerCode === 12) return true;
  const msg = String(rawMessage || '').toLowerCase();
  return msg.includes('api key') || msg.includes('apikey') || msg.includes('unauthorized') || msg.includes('کلید');
}

export function isSmsProviderConfigured(): boolean {
  if (customTransport) return true;
  return Boolean((process.env.SMS_IR_API_KEY || '').trim());
}

/** Send an OTP code through SMS.ir verify endpoint with strict error classification. */
export async function sendOtpViaSmsIr(mobile: string, code: string): Promise<SmsSendResult> {
  const apiKey = (process.env.SMS_IR_API_KEY || '').trim();
  if (!customTransport && !apiKey) {
    return {
      ok: false,
      status: 'unconfigured',
      sanitizedReason: 'sms_api_key_missing',
      definitiveFailure: true,
      ambiguous: false,
    };
  }

  const transport = customTransport || defaultAxiosTransport;
  const templateId = getTemplateId();
  const timeoutMs = getTimeoutMs();

  try {
    const res = await transport({
      url: 'https://api.sms.ir/v1/send/verify',
      payload: {
        mobile,
        templateId,
        parameters: [{ name: 'Code', value: code }],
      },
      apiKey: apiKey || 'mock-test-key',
      timeoutMs,
    });

    const body = (res.data && typeof res.data === 'object' ? res.data : {}) as {
      status?: number;
      message?: string;
      data?: { messageId?: string | number };
    };
    const providerCode = typeof body.status === 'number' ? body.status : undefined;
    const rawMsg = typeof body.message === 'string' ? body.message : '';

    // Check auth/invalid-key FIRST
    if (isInvalidKeyProviderCode(res.httpStatus, providerCode, rawMsg)) {
      return {
        ok: false,
        status: 'invalid_key',
        providerCode,
        httpStatus: res.httpStatus,
        sanitizedReason: sanitizeProviderReason(rawMsg, 'invalid_or_disabled_api_key'),
        definitiveFailure: true,
        ambiguous: false,
      };
    }

    if (res.httpStatus === 429) {
      return {
        ok: false,
        status: 'rate_limited',
        providerCode,
        httpStatus: res.httpStatus,
        sanitizedReason: sanitizeProviderReason(rawMsg, 'provider_rate_limited'),
        definitiveFailure: true,
        ambiguous: false,
      };
    }

    // 5xx responses from gateway may indicate ambiguity or upstream outage
    if (res.httpStatus >= 500) {
      return {
        ok: false,
        status: 'provider_rejected',
        providerCode,
        httpStatus: res.httpStatus,
        sanitizedReason: sanitizeProviderReason(rawMsg, `http_${res.httpStatus}`),
        definitiveFailure: false,
        ambiguous: res.httpStatus === 502 || res.httpStatus === 504,
      };
    }

    // Strict success criteria: HTTP 2xx AND SMS.ir body status === 1
    if (res.httpStatus >= 200 && res.httpStatus < 300 && providerCode === 1) {
      const messageId = body.data?.messageId !== undefined ? String(body.data.messageId) : undefined;
      return {
        ok: true,
        status: 'accepted',
        providerCode: 1,
        messageId,
        httpStatus: res.httpStatus,
        sanitizedReason: 'accepted_by_provider',
        definitiveFailure: false,
        ambiguous: false,
      };
    }

    return {
      ok: false,
      status: 'provider_rejected',
      providerCode,
      httpStatus: res.httpStatus,
      sanitizedReason: sanitizeProviderReason(rawMsg, `provider_status_${providerCode ?? res.httpStatus}`),
      definitiveFailure: true,
      ambiguous: false,
    };
  } catch (err: unknown) {
    const axErr = err as AxiosError | undefined;
    const errCode = String((axErr as { code?: string } | undefined)?.code || '').toUpperCase();
    const errName = String((err as { name?: string } | undefined)?.name || '');
    const msg = String((err as { message?: string } | undefined)?.message || '');

    // Timeout after request may have reached SMS.ir -> AMBIGUOUS (do NOT blindly retry!)
    if (
      errCode === 'ECONNABORTED' ||
      errCode === 'ETIMEDOUT' ||
      errName === 'AbortError' ||
      msg.toLowerCase().includes('timeout')
    ) {
      return {
        ok: false,
        status: 'ambiguous_timeout',
        sanitizedReason: 'provider_timeout_ambiguous',
        definitiveFailure: false,
        ambiguous: true,
      };
    }

    // Definitive connection failure before server could accept request
    return {
      ok: false,
      status: 'network_error',
      sanitizedReason: sanitizeProviderReason(errCode || msg, 'network_error'),
      definitiveFailure: true,
      ambiguous: false,
    };
  }
}

export function getSmsProviderHealth(): {
  configured: boolean;
  timeoutMs: number;
  templateIdConfigured: boolean;
} {
  return {
    configured: isSmsProviderConfigured(),
    timeoutMs: getTimeoutMs(),
    templateIdConfigured: Boolean(process.env.SMS_IR_OTP_TEMPLATE_ID),
  };
}
