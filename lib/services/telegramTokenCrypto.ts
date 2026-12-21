import crypto from 'crypto';

const ENVELOPE_PREFIX = 'KHTG1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

export type TelegramTokenKeyConfig = {
  activeKeyId: string;
  activeKey: Buffer;
  keysById: Map<string, Buffer>;
};

export function parseSymmetricKeyMaterial(raw: string | undefined): Buffer | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, 'hex');
  }
  try {
    const b64 = Buffer.from(clean, 'base64');
    if (b64.length === KEY_BYTES) return b64;
  } catch {
    /* ignore */
  }
  const utf = Buffer.from(clean, 'utf8');
  if (utf.length >= KEY_BYTES) {
    return crypto.createHash('sha256').update(utf).digest();
  }
  return null;
}

export function resolveTelegramTokenKeyConfig(env: NodeJS.ProcessEnv = process.env): TelegramTokenKeyConfig | null {
  const rawActive = env.TELEGRAM_TOKEN_ENCRYPTION_KEY || env.BACKUP_ENCRYPTION_KEY;
  const activeKey = parseSymmetricKeyMaterial(rawActive);
  if (!activeKey) return null;

  const activeKeyId = String(
    env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID || env.BACKUP_ENCRYPTION_KEY_ID || 'default',
  )
    .trim()
    .replace(/[:\s]/g, '_') || 'default';

  const keysById = new Map<string, Buffer>();
  keysById.set(activeKeyId, activeKey);

  const prevRaw = String(
    env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS || env.BACKUP_ENCRYPTION_PREVIOUS_KEYS || '',
  ).trim();
  if (prevRaw) {
    for (const part of prevRaw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const sep = trimmed.indexOf(':');
      if (sep > 0) {
        const kid = trimmed.slice(0, sep).trim().replace(/[:\s]/g, '_');
        const kbuf = parseSymmetricKeyMaterial(trimmed.slice(sep + 1));
        if (kid && kbuf && !keysById.has(kid)) {
          keysById.set(kid, kbuf);
        }
      } else {
        const kbuf = parseSymmetricKeyMaterial(trimmed);
        if (kbuf) {
          const fallbackId = `prev_${keysById.size}`;
          if (!keysById.has(fallbackId)) keysById.set(fallbackId, kbuf);
        }
      }
    }
  }

  return { activeKeyId, activeKey, keysById };
}

export function isEncryptedTokenEnvelope(value: string | undefined | null): boolean {
  const s = String(value || '').trim();
  return s.startsWith(`${ENVELOPE_PREFIX}:`);
}

export function encryptTelegramBotToken(
  plainToken: string,
  env: NodeJS.ProcessEnv = process.env,
): { envelope: string; keyId: string } {
  const clean = String(plainToken || '').trim();
  if (!clean) {
    throw new Error('توکن ربات تلگرام خالی است.');
  }
  const cfg = resolveTelegramTokenKeyConfig(env);
  if (!cfg) {
    throw new Error(
      'کلید رمزنگاری توکن تلگرام تنظیم نشده است. مقدار TELEGRAM_TOKEN_ENCRYPTION_KEY (یا BACKUP_ENCRYPTION_KEY) را با حداقل ۳۲ بایت تنظیم کنید.',
    );
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', cfg.activeKey, iv);
  cipher.setAAD(Buffer.from(`${ENVELOPE_PREFIX}:${cfg.activeKeyId}`, 'utf8'));
  const ct = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = `${ENVELOPE_PREFIX}:${cfg.activeKeyId}:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
  return { envelope, keyId: cfg.activeKeyId };
}

export function decryptTelegramBotToken(
  envelope: string,
  env: NodeJS.ProcessEnv = process.env,
): { token: string; keyId: string; needsReencrypt: boolean } {
  const raw = String(envelope || '').trim();
  if (!isEncryptedTokenEnvelope(raw)) {
    throw new Error('فرمت رمزنگاری توکن نامعتبر است.');
  }
  const parts = raw.split(':');
  if (parts.length !== 5) {
    throw new Error('پاکت رمزنگاری توکن آسیب‌دیده است.');
  }
  const [, keyId, ivHex, tagHex, ctHex] = parts;
  const cfg = resolveTelegramTokenKeyConfig(env);
  if (!cfg) {
    throw new Error('کلید رمزگشایی توکن تلگرام در تنظیمات سرور موجود نیست.');
  }
  const key = cfg.keysById.get(keyId);
  if (!key) {
    throw new Error(`کلید رمزگشایی «${keyId}» یافت نشد.`);
  }
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ct = Buffer.from(ctHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`${ENVELOPE_PREFIX}:${keyId}`, 'utf8'));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  return {
    token: plain,
    keyId,
    needsReencrypt: keyId !== cfg.activeKeyId,
  };
}

const TELEGRAM_TOKEN_RE = /\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g;

export function redactTelegramSecrets(input: unknown, extraToken?: string | null): string {
  let out = input instanceof Error ? input.message : String(input ?? '');
  if (extraToken && extraToken.trim().length >= 8) {
    out = out.split(extraToken.trim()).join('[REDACTED_BOT_TOKEN]');
  }
  out = out.replace(TELEGRAM_TOKEN_RE, '[REDACTED_BOT_TOKEN]');
  return out;
}
