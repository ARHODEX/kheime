import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  decryptTelegramBotToken,
  encryptTelegramBotToken,
  isEncryptedTokenEnvelope,
  resolveTelegramTokenKeyConfig,
} from './telegramTokenCrypto';
import {
  type EitaaRuntimeConfigOverrides,
  redactEitaaSecrets,
  sendEitaaUserMessage,
  setEitaaRuntimeConfigProvider,
} from '../utils/eitaaAuth';
import { SIGNUP_SOURCE_EITAA } from './otpUserRegistration';

const DOC_ID = 'eitaa_bot_config_v1';
const EITAA_INDEX_DOC_ID = 'eitaa_index';
const MAX_ACTIVITY_LOG = 40;
const DEFAULT_MAX_AUTH_AGE_SEC = 86_400;

export type EitaaBotLogEntry = {
  id: string;
  at: number;
  level: 'info' | 'warn' | 'error';
  category: string;
  actor: string;
  message: string;
};

type EitaaBotPersistedDoc = {
  version: 1;
  updatedAt: number;
  enabled: boolean;
  /** AES-256-GCM envelope via telegramTokenCrypto (never plaintext when key is set) */
  botTokenEncrypted?: string | null;
  appUsername: string;
  supportId: string;
  channelId: string;
  miniAppUrl: string;
  authMaxAgeSeconds: number;
  autoRegistrationEnabled: boolean;
  writeAccessPromptEnabled: boolean;
  welcomeMessageEnabled: boolean;
  welcomeMessageText: string;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  activityLog: EitaaBotLogEntry[];
};

export type EitaaBotPublicConfig = {
  enabled: boolean;
  botTokenConfigured: boolean;
  botTokenSource: 'admin' | 'env' | 'none';
  botTokenMasked: string;
  tokenStorageState: 'encrypted' | 'env' | 'key_unavailable' | 'none';
  tokenEncryptionKeyConfigured: boolean;
  appUsername: string;
  appUsernameSource: 'admin' | 'env' | 'none';
  supportId: string;
  supportIdSource: 'admin' | 'env' | 'none';
  channelId: string;
  channelIdSource: 'admin' | 'env' | 'none';
  miniAppUrl: string;
  authMaxAgeSeconds: number;
  autoRegistrationEnabled: boolean;
  writeAccessPromptEnabled: boolean;
  welcomeMessageEnabled: boolean;
  welcomeMessageText: string;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  activityLog: EitaaBotLogEntry[];
  updatedAt: number;
};

export type EitaaBotStats = {
  totalEitaaUsers: number;
  autoRegisteredLast7Days: number;
  writeAccessOptInCount: number;
  transitionalUsersCount: number;
  suspendedEitaaCount: number;
};

function sanitizeHandle(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:web\.)?eitaa\.com\//i, '')
    .replace(/^@+/, '')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 64);
}

function sanitizeChannelId(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:web\.)?eitaa\.com\//i, '')
    .replace(/^@+/, '')
    .replace(/[\u0000-\u001f\u007f\s]/g, '')
    .slice(0, 80);
  return s;
}

function sanitizeMiniAppUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return 'https://web.khime.app/eitaa';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return 'https://web.khime.app/eitaa';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return 'https://web.khime.app/eitaa';
  }
}

function maskToken(token: string): string {
  const clean = token.trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function defaultDoc(): EitaaBotPersistedDoc {
  return {
    version: 1,
    updatedAt: 0,
    enabled: true,
    botTokenEncrypted: null,
    appUsername: '',
    supportId: '',
    channelId: '',
    miniAppUrl: 'https://web.khime.app/eitaa',
    authMaxAgeSeconds: DEFAULT_MAX_AUTH_AGE_SEC,
    autoRegistrationEnabled: true,
    writeAccessPromptEnabled: true,
    welcomeMessageEnabled: false,
    welcomeMessageText: 'خوش آمدید به خیمه! حساب شما از طریق ایتا با موفقیت فعال شد.',
    lastTestAt: null,
    lastTestOk: null,
    lastTestError: null,
    activityLog: [],
  };
}

export class EitaaBotConfigService {
  private readonly store: MontiboxDataStore;
  private doc: EitaaBotPersistedDoc = defaultDoc();
  private cachedDecryptedToken: string | null = null;
  private tokenStorageState: 'encrypted' | 'env' | 'key_unavailable' | 'none' = 'none';
  private loaded = false;

  constructor(store: MontiboxDataStore) {
    this.store = store;
  }

  /** Connects this service to lib/utils/eitaaAuth so live edits apply without restart. */
  bindRuntimeProvider(): void {
    setEitaaRuntimeConfigProvider(() => this.getRuntimeOverrides());
  }

  getRuntimeOverrides(): EitaaRuntimeConfigOverrides {
    const token = this.getEffectiveToken();
    return {
      enabled: this.doc.enabled,
      botToken: token || undefined,
      appUsername: this.doc.appUsername || undefined,
      supportId: this.doc.supportId || undefined,
      channelId: this.doc.channelId || undefined,
      authMaxAgeSeconds: this.doc.authMaxAgeSeconds || DEFAULT_MAX_AUTH_AGE_SEC,
      autoRegistrationEnabled: this.doc.autoRegistrationEnabled,
      writeAccessPromptEnabled: this.doc.writeAccessPromptEnabled,
      miniAppUrl: this.doc.miniAppUrl || undefined,
    };
  }

  private refreshDecryptedToken(): void {
    const envToken = String(process.env.EITAA_BOT_TOKEN || '').trim();
    const encrypted = String(this.doc.botTokenEncrypted || '').trim();

    if (encrypted) {
      if (!isEncryptedTokenEnvelope(encrypted)) {
        this.cachedDecryptedToken = null;
        this.tokenStorageState = 'key_unavailable';
        return;
      }
      try {
        const res = decryptTelegramBotToken(encrypted);
        this.cachedDecryptedToken = res.token;
        this.tokenStorageState = 'encrypted';
        return;
      } catch {
        this.cachedDecryptedToken = null;
        this.tokenStorageState = 'key_unavailable';
        return;
      }
    }

    if (envToken) {
      this.cachedDecryptedToken = null;
      this.tokenStorageState = 'env';
      return;
    }

    this.cachedDecryptedToken = null;
    this.tokenStorageState = 'none';
  }

  getEffectiveToken(): string {
    if (this.cachedDecryptedToken) return this.cachedDecryptedToken;
    return String(process.env.EITAA_BOT_TOKEN || '').trim();
  }

  getEffectiveAppUsername(): string {
    return this.doc.appUsername || String(process.env.EITAA_APP_USERNAME || '').trim().replace(/^@+/, '');
  }

  getEffectiveSupportId(): string {
    return this.doc.supportId || String(process.env.EITAA_SUPPORT_ID || '').trim().replace(/^@+/, '');
  }

  getEffectiveChannelId(): string {
    return this.doc.channelId || String(process.env.EITAA_CHANNEL_ID || '').trim().replace(/^@+/, '');
  }

  async loadConfig(): Promise<EitaaBotPersistedDoc> {
    const raw = await this.store.loadAppDocument<Partial<EitaaBotPersistedDoc> | null>(DOC_ID).catch(() => null);
    const base = defaultDoc();
    if (raw && typeof raw === 'object') {
      this.doc = {
        ...base,
        ...raw,
        version: 1,
        enabled: raw.enabled !== false,
        botTokenEncrypted: typeof raw.botTokenEncrypted === 'string' && raw.botTokenEncrypted.trim()
          ? raw.botTokenEncrypted.trim()
          : null,
        appUsername: sanitizeHandle(raw.appUsername),
        supportId: sanitizeHandle(raw.supportId),
        channelId: sanitizeChannelId(raw.channelId),
        miniAppUrl: sanitizeMiniAppUrl(raw.miniAppUrl),
        authMaxAgeSeconds: Number.isFinite(Number(raw.authMaxAgeSeconds))
          ? Math.max(60, Math.min(7 * 24 * 60 * 60, Math.floor(Number(raw.authMaxAgeSeconds))))
          : DEFAULT_MAX_AUTH_AGE_SEC,
        autoRegistrationEnabled: raw.autoRegistrationEnabled !== false,
        writeAccessPromptEnabled: raw.writeAccessPromptEnabled !== false,
        welcomeMessageEnabled: raw.welcomeMessageEnabled === true,
        welcomeMessageText: String(raw.welcomeMessageText || base.welcomeMessageText).trim().slice(0, 1000),
        lastTestAt: typeof raw.lastTestAt === 'number' ? raw.lastTestAt : null,
        lastTestOk: typeof raw.lastTestOk === 'boolean' ? raw.lastTestOk : null,
        lastTestError: typeof raw.lastTestError === 'string' ? raw.lastTestError : null,
        activityLog: Array.isArray(raw.activityLog) ? raw.activityLog.slice(0, MAX_ACTIVITY_LOG) : [],
      };
    } else {
      this.doc = base;
    }
    this.refreshDecryptedToken();
    this.loaded = true;
    return this.doc;
  }

  private async persist(): Promise<void> {
    this.doc.updatedAt = Date.now();
    await this.store.saveAppDocument(DOC_ID, this.doc);
  }

  private pushLog(
    level: 'info' | 'warn' | 'error',
    category: string,
    actor: string,
    message: string,
  ): void {
    const safeMsg = redactEitaaSecrets(message, this.getEffectiveToken()).slice(0, 320);
    const entry: EitaaBotLogEntry = {
      id: crypto.randomUUID(),
      at: Date.now(),
      level,
      category,
      actor: String(actor || 'admin').slice(0, 64),
      message: safeMsg,
    };
    this.doc.activityLog = [entry, ...(this.doc.activityLog || [])].slice(0, MAX_ACTIVITY_LOG);
  }

  getPublicConfigPayload(): EitaaBotPublicConfig {
    const envToken = String(process.env.EITAA_BOT_TOKEN || '').trim();
    const effectiveToken = this.getEffectiveToken();
    const botTokenSource: 'admin' | 'env' | 'none' = this.cachedDecryptedToken
      ? 'admin'
      : envToken
        ? 'env'
        : 'none';

    const envAppUsername = String(process.env.EITAA_APP_USERNAME || '').trim().replace(/^@+/, '');
    const envSupportId = String(process.env.EITAA_SUPPORT_ID || '').trim().replace(/^@+/, '');
    const envChannelId = String(process.env.EITAA_CHANNEL_ID || '').trim().replace(/^@+/, '');

    return {
      enabled: this.doc.enabled,
      botTokenConfigured: Boolean(effectiveToken),
      botTokenSource,
      botTokenMasked: effectiveToken ? maskToken(effectiveToken) : '',
      tokenStorageState: this.tokenStorageState,
      tokenEncryptionKeyConfigured: Boolean(resolveTelegramTokenKeyConfig()),
      appUsername: this.doc.appUsername || envAppUsername,
      appUsernameSource: this.doc.appUsername ? 'admin' : envAppUsername ? 'env' : 'none',
      supportId: this.doc.supportId || envSupportId,
      supportIdSource: this.doc.supportId ? 'admin' : envSupportId ? 'env' : 'none',
      channelId: this.doc.channelId || envChannelId,
      channelIdSource: this.doc.channelId ? 'admin' : envChannelId ? 'env' : 'none',
      miniAppUrl: this.doc.miniAppUrl || 'https://web.khime.app/eitaa',
      authMaxAgeSeconds: this.doc.authMaxAgeSeconds || DEFAULT_MAX_AUTH_AGE_SEC,
      autoRegistrationEnabled: this.doc.autoRegistrationEnabled,
      writeAccessPromptEnabled: this.doc.writeAccessPromptEnabled,
      welcomeMessageEnabled: this.doc.welcomeMessageEnabled,
      welcomeMessageText: this.doc.welcomeMessageText,
      lastTestAt: this.doc.lastTestAt,
      lastTestOk: this.doc.lastTestOk,
      lastTestError: this.doc.lastTestError ? redactEitaaSecrets(this.doc.lastTestError, effectiveToken) : null,
      activityLog: (this.doc.activityLog || []).slice(0, MAX_ACTIVITY_LOG),
      updatedAt: this.doc.updatedAt,
    };
  }

  async updateConfig(
    input: Record<string, unknown>,
    ctx: { isOwner: boolean; actor: string },
  ): Promise<void> {
    if (!this.loaded) {
      await this.loadConfig();
    }

    const changes: string[] = [];

    if (typeof input.enabled === 'boolean' && input.enabled !== this.doc.enabled) {
      this.doc.enabled = input.enabled;
      changes.push(input.enabled ? 'فعال‌سازی ربات/برنامک' : 'غیرفعال‌سازی ربات/برنامک');
    }

    if (ctx.isOwner) {
      if (input.clearBotToken === true) {
        this.doc.botTokenEncrypted = null;
        this.cachedDecryptedToken = null;
        changes.push('حذف توکن پنل (بازگشت به متغیر محیطی)');
      } else if (typeof input.botToken === 'string' && input.botToken.trim()) {
        const cleanToken = input.botToken.trim();
        if (cleanToken.length < 10 || cleanToken.length > 300 || /\s/.test(cleanToken)) {
          throw new Error('فرمت توکن ایتا نامعتبر است.');
        }
        const keyCfg = resolveTelegramTokenKeyConfig();
        if (!keyCfg) {
          throw new Error(
            'برای ذخیره امن EITAA_BOT_TOKEN در پنل، متغیر TELEGRAM_TOKEN_ENCRYPTION_KEY (یا BACKUP_ENCRYPTION_KEY) با حداقل ۳۲ بایت باید روی سرور تنظیم شود.',
          );
        }
        const { envelope } = encryptTelegramBotToken(cleanToken);
        this.doc.botTokenEncrypted = envelope;
        changes.push('به‌روزرسانی رمزنگاری‌شده EITAA_BOT_TOKEN');
      }

      if (input.authMaxAgeSeconds !== undefined) {
        const age = Number(input.authMaxAgeSeconds);
        if (!Number.isFinite(age) || age < 60 || age > 7 * 24 * 60 * 60) {
          throw new Error('مدت اعتبار نشست initData باید بین ۶۰ تا ۶۰۴۸۰۰ ثانیه باشد.');
        }
        this.doc.authMaxAgeSeconds = Math.floor(age);
        changes.push(`اعتبار نشست: ${this.doc.authMaxAgeSeconds}s`);
      }
    }

    if (typeof input.appUsername === 'string') {
      this.doc.appUsername = sanitizeHandle(input.appUsername);
      changes.push('EITAA_APP_USERNAME');
    }

    if (typeof input.supportId === 'string') {
      this.doc.supportId = sanitizeHandle(input.supportId);
      changes.push('EITAA_SUPPORT_ID');
    }

    if (typeof input.channelId === 'string') {
      this.doc.channelId = sanitizeChannelId(input.channelId);
      changes.push('شناسه کانال');
    }

    if (typeof input.miniAppUrl === 'string') {
      this.doc.miniAppUrl = sanitizeMiniAppUrl(input.miniAppUrl);
      changes.push('آدرس برنامک');
    }

    if (typeof input.autoRegistrationEnabled === 'boolean') {
      this.doc.autoRegistrationEnabled = input.autoRegistrationEnabled;
      changes.push(`ثبت‌نام خودکار: ${input.autoRegistrationEnabled ? 'روشن' : 'خاموش'}`);
    }

    if (typeof input.writeAccessPromptEnabled === 'boolean') {
      this.doc.writeAccessPromptEnabled = input.writeAccessPromptEnabled;
      changes.push(`مجوز ارسال پیام: ${input.writeAccessPromptEnabled ? 'روشن' : 'خاموش'}`);
    }

    if (typeof input.welcomeMessageEnabled === 'boolean') {
      this.doc.welcomeMessageEnabled = input.welcomeMessageEnabled;
      changes.push(`پیام خوش‌آمد: ${input.welcomeMessageEnabled ? 'روشن' : 'خاموش'}`);
    }

    if (typeof input.welcomeMessageText === 'string') {
      this.doc.welcomeMessageText = input.welcomeMessageText.trim().slice(0, 1000);
    }

    this.refreshDecryptedToken();
    this.pushLog(
      'info',
      'config',
      ctx.actor,
      changes.length ? `ذخیره تنظیمات (${changes.join('، ')})` : 'ذخیره تنظیمات ربات ایتا',
    );
    await this.persist();
  }

  async testConnection(opts: {
    sendTestToChannel?: boolean;
    actor: string;
    overrideToken?: string;
    overrideChannelId?: string;
  }): Promise<{
    ok: boolean;
    message?: string;
    error?: string;
  }> {
    if (!this.loaded) await this.loadConfig().catch(() => undefined);
    const token = String(opts.overrideToken || '').trim() || this.getEffectiveToken();
    if (!token) {
      const err = 'توکن EITAA_BOT_TOKEN هنوز تنظیم نشده است.';
      this.doc.lastTestAt = Date.now();
      this.doc.lastTestOk = false;
      this.doc.lastTestError = err;
      this.pushLog('warn', 'test', opts.actor, err);
      await this.persist().catch(() => undefined);
      return { ok: false, error: err };
    }

    const channelId = sanitizeChannelId(opts.overrideChannelId) || this.getEffectiveChannelId();
    if (opts.sendTestToChannel) {
      if (!channelId) {
        return { ok: false, error: 'ابتدا شناسه یا آیدی کانال ایتا را وارد و ذخیره کنید.' };
      }
      const res = await sendEitaaUserMessage({
        chatId: channelId,
        text: `✅ پیام تست اتصال ربات خیمه در ایتا\nزمان (UTC): ${new Date().toISOString()}`,
        botToken: token,
      });
      this.doc.lastTestAt = Date.now();
      this.doc.lastTestOk = res.ok;
      this.doc.lastTestError = res.ok ? null : redactEitaaSecrets(res.error || 'send_failed', token);
      this.pushLog(
        res.ok ? 'info' : 'error',
        'test',
        opts.actor,
        res.ok ? `ارسال پیام تست به کانال ${channelId} موفق بود.` : `خطا در ارسال پیام تست: ${this.doc.lastTestError}`,
      );
      await this.persist().catch(() => undefined);
      return res.ok
        ? { ok: true, message: 'پیام تست با موفقیت به کانال ایتا ارسال شد.' }
        : { ok: false, error: this.doc.lastTestError || 'ارسال پیام تست ناموفق بود.' };
    }

    const tryGetMe = async (url: string, init: RequestInit) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(url, { ...init, signal: controller.signal });
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          result?: { first_name?: string; username?: string };
          description?: string;
        } | null;
        return { response, payload, networkError: null as string | null };
      } catch (err) {
        return {
          response: null,
          payload: null,
          networkError: redactEitaaSecrets(err, token),
        };
      } finally {
        clearTimeout(timeout);
      }
    };

    // Official EitaaYar API format is /api/{TOKEN}/getMe; fall back to /api/app/getMe for Mini-App tokens.
    let attempt = await tryGetMe(`https://eitaayar.ir/api/${encodeURIComponent(token)}/getMe`, {
      method: 'GET',
    });
    if (!attempt.networkError && !(attempt.response?.ok && attempt.payload?.ok !== false)) {
      attempt = await tryGetMe('https://eitaayar.ir/api/app/getMe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    }

    if (attempt.networkError) {
      this.doc.lastTestAt = Date.now();
      this.doc.lastTestOk = false;
      this.doc.lastTestError = attempt.networkError;
      this.pushLog('error', 'test', opts.actor, `خطای شبکه در تست اتصال: ${attempt.networkError}`);
      await this.persist().catch(() => undefined);
      return { ok: false, error: `خطای شبکه در ارتباط با ایتایار: ${attempt.networkError}` };
    }

    const ok = Boolean(attempt.response?.ok && attempt.payload?.ok !== false);
    this.doc.lastTestAt = Date.now();
    this.doc.lastTestOk = ok;
    if (ok) {
      this.doc.lastTestError = null;
      const botLabel = attempt.payload?.result?.username
        ? `@${attempt.payload.result.username}`
        : attempt.payload?.result?.first_name || 'ربات ایتا';
      this.pushLog('info', 'test', opts.actor, `اتصال به ${botLabel} تأیید شد.`);
      await this.persist().catch(() => undefined);
      return { ok: true, message: `اتصال به ${botLabel} برقرار است.` };
    }

    const rawDesc = attempt.payload?.description || `http_${attempt.response?.status || 0}`;
    const errMsg = redactEitaaSecrets(rawDesc, token);
    this.doc.lastTestError = errMsg;
    this.pushLog('error', 'test', opts.actor, `تست اتصال ناموفق: ${errMsg}`);
    await this.persist().catch(() => undefined);
    return {
      ok: false,
      error: `اتصال تأیید نشد (${errMsg}). اگر توکن شما مربوط به برنامک ایتاست، از دکمه «ذخیره تنظیمات» استفاده کرده یا توکن ایتایار را وارد کنید.`,
    };
  }

  async sendWelcomeIfEligible(params: { chatId: number; allowsWriteToPm?: boolean }): Promise<void> {
    if (!this.loaded) await this.loadConfig().catch(() => undefined);
    if (!this.doc.enabled || !this.doc.welcomeMessageEnabled || !params.allowsWriteToPm) return;
    const text = this.doc.welcomeMessageText.trim();
    const token = this.getEffectiveToken();
    if (!text || !token) return;
    await sendEitaaUserMessage({ chatId: params.chatId, text, botToken: token }).catch(() => undefined);
  }

  async sendMessageToTarget(params: {
    chatId: string;
    text: string;
    actor: string;
  }): Promise<{ ok: boolean; error?: string }> {
    if (!this.loaded) await this.loadConfig();
    const token = this.getEffectiveToken();
    if (!token) return { ok: false, error: 'توکن EITAA_BOT_TOKEN تنظیم نشده است.' };
    const cleanTarget = sanitizeChannelId(params.chatId);
    const cleanText = String(params.text || '').trim().slice(0, 4096);
    if (!cleanTarget || !cleanText) {
      return { ok: false, error: 'مقصد و متن پیام الزامی است.' };
    }
    const res = await sendEitaaUserMessage({ chatId: cleanTarget, text: cleanText, botToken: token });
    const safeErr = res.ok ? undefined : redactEitaaSecrets(res.error || 'send_failed', token);
    this.pushLog(
      res.ok ? 'info' : 'error',
      'message',
      params.actor,
      res.ok ? `ارسال پیام به ${cleanTarget} انجام شد.` : `ارسال پیام به ${cleanTarget} ناموفق: ${safeErr}`,
    );
    await this.persist();
    return { ok: res.ok, error: safeErr };
  }

  /**
   * Sends a broadcast strictly to Eitaa users who explicitly granted write access (Clause 10 compliant).
   */
  async broadcastToOptedInUsers(params: {
    text: string;
    actor: string;
    maxRecipients?: number;
  }): Promise<{ ok: boolean; attempted: number; sent: number; failed: number; error?: string }> {
    if (!this.loaded) await this.loadConfig();
    const token = this.getEffectiveToken();
    if (!token) return { ok: false, attempted: 0, sent: 0, failed: 0, error: 'توکن EITAA_BOT_TOKEN تنظیم نشده است.' };
    const cleanText = String(params.text || '').trim().slice(0, 4096);
    if (!cleanText) {
      return { ok: false, attempted: 0, sent: 0, failed: 0, error: 'متن پیام نمی‌تواند خالی باشد.' };
    }

    const idxDoc = await this.store
      .loadAppDocument<{ byEitaaId?: Record<string, string> } | null>(EITAA_INDEX_DOC_ID)
      .catch(() => null);
    const entries = Object.entries(idxDoc?.byEitaaId || {}) as Array<[string, string]>;
    const cap = Math.max(1, Math.min(500, Number(params.maxRecipients || 200)));

    let attempted = 0;
    let sent = 0;
    let failed = 0;

    for (const [eitaaId, username] of entries) {
      if (attempted >= cap) break;
      if (!username) continue;
      const row = await this.store.getUserRow(String(username)).catch(() => null);
      if (!row) continue;
      const profile = (row.profile || {}) as Record<string, unknown>;
      if (profile.isSuspended === true) continue;
      const eitaaObj = profile.eitaa && typeof profile.eitaa === 'object'
        ? (profile.eitaa as Record<string, unknown>)
        : null;
      if (eitaaObj?.writeAccess !== true) continue;

      attempted += 1;
      const res = await sendEitaaUserMessage({ chatId: eitaaId, text: cleanText, botToken: token });
      if (res.ok) sent += 1;
      else failed += 1;
    }

    this.pushLog(
      failed > 0 && sent === 0 ? 'error' : 'info',
      'broadcast',
      params.actor,
      `ارسال همگانی به کاربران دارای مجوز: ${sent} موفق، ${failed} ناموفق (از ${attempted})`,
    );
    await this.persist();
    return { ok: true, attempted, sent, failed };
  }

  async getStats(): Promise<EitaaBotStats> {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const idxDoc = await this.store
      .loadAppDocument<{ byEitaaId?: Record<string, string> } | null>(EITAA_INDEX_DOC_ID)
      .catch(() => null);
    const mappedUsernames = Array.from(
      new Set((Object.values(idxDoc?.byEitaaId || {}) as string[]).filter(Boolean)),
    );

    let totalEitaaUsers = 0;
    let autoRegisteredLast7Days = 0;
    let writeAccessOptInCount = 0;
    let transitionalUsersCount = 0;
    let suspendedEitaaCount = 0;

    for (const username of mappedUsernames) {
      const row = await this.store.getUserRow(String(username)).catch(() => null);
      if (!row) continue;
      const profile = (row.profile || {}) as Record<string, unknown>;
      if (typeof profile.mergedInto === 'string' && profile.mergedInto.trim()) continue;
      const eitaaObj = profile.eitaa && typeof profile.eitaa === 'object'
        ? (profile.eitaa as Record<string, unknown>)
        : null;

      totalEitaaUsers += 1;
      if (eitaaObj?.writeAccess === true) writeAccessOptInCount += 1;
      if (profile.isSuspended === true) suspendedEitaaCount += 1;
      if (profile.transitionalFromEitaa === true) {
        transitionalUsersCount += 1;
      }
      const createdAt = Number(profile.createdAt || 0);
      if (
        profile.signupSource === SIGNUP_SOURCE_EITAA &&
        createdAt > 0 &&
        createdAt >= sevenDaysAgo
      ) {
        autoRegisteredLast7Days += 1;
      }
    }

    return {
      totalEitaaUsers,
      autoRegisteredLast7Days,
      writeAccessOptInCount,
      transitionalUsersCount,
      suspendedEitaaCount,
    };
  }
}
