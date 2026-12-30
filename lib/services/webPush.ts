import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import * as webpushNs from 'web-push';

const webpush: typeof webpushNs = (
  (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs
);

type DocStore = {
  loadAppDocument<T = unknown>(id: string): Promise<T | null>;
  saveAppDocument(id: string, payload: unknown): Promise<void>;
};

export type PushSubscriptionRecord = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  username: string;
  updatedAt: number;
};

export type VapidPair = { publicKey: string; privateKey: string };

type PersistedVapidDoc = VapidPair & {
  subject?: string;
  fingerprint?: string;
  createdAt?: number;
  updatedAt?: number;
};

type VapidBackupDoc = {
  version: 1;
  publicKey: string;
  fingerprint: string;
  subject: string;
  source: 'env' | 'persisted_auto' | 'generated';
  backedUpAt: number;
  encrypted: boolean;
  envelope?: string;
};

export type VapidHealthSnapshot = {
  configured: boolean;
  source: 'env' | 'persisted_auto' | 'missing';
  keyValid: boolean;
  keyPairMatched: boolean;
  publicKeyFingerprint: string | null;
  subject: string;
  backupPresent: boolean;
  backupEncrypted: boolean;
  envConfigured: boolean;
  dbPersisted: boolean;
  warning?: string;
};

const SUBS_ID = 'push_subscriptions';
const VAPID_ID = 'web_push_vapid';
const VAPID_BACKUP_ID = 'web_push_vapid_backup';
const DEFAULT_VAPID_SUBJECT = 'mailto:push@khime.app';
const MAX_SUBS = 20000;

let chain: Promise<unknown> = Promise.resolve();
const storeVapidCache = new WeakMap<
  object,
  { envSig: string; pair: VapidPair; source: 'env' | 'persisted_auto'; fingerprint: string }
>();

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function normalizeVapidSubject(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return DEFAULT_VAPID_SUBJECT;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(clean)) return clean;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' && parsed.hostname) return parsed.toString();
  } catch {
    /* ignore */
  }
  return DEFAULT_VAPID_SUBJECT;
}

function decodeBase64UrlStrict(raw: string): Buffer | null {
  const clean = String(raw || '').trim();
  if (!clean || !/^[A-Za-z0-9_-]+$/.test(clean)) return null;
  try {
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    const b64 = padded.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(b64, 'base64');
  } catch {
    return null;
  }
}

export function computeVapidFingerprint(publicKey: string): string {
  const pubBuf = decodeBase64UrlStrict(publicKey);
  const material = pubBuf && pubBuf.length > 0 ? pubBuf : Buffer.from(publicKey, 'utf8');
  return crypto.createHash('sha256').update(material).digest('hex').slice(0, 16);
}

/**
 * Cryptographically verifies that VAPID publicKey (65B uncompressed P-256)
 * and privateKey (32B P-256 scalar) are well-formed and match each other.
 */
export function validateVapidKeyPair(
  publicKey: unknown,
  privateKey: unknown,
): { valid: boolean; reason?: string; fingerprint?: string } {
  if (typeof publicKey !== 'string' || typeof privateKey !== 'string') {
    return { valid: false, reason: 'VAPID keys must be strings' };
  }
  const pubClean = publicKey.trim();
  const privClean = privateKey.trim();
  const pubBuf = decodeBase64UrlStrict(pubClean);
  const privBuf = decodeBase64UrlStrict(privClean);

  if (!pubBuf || pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    return { valid: false, reason: 'Invalid VAPID public key (expected 65-byte uncompressed P-256 point)' };
  }
  if (!privBuf || privBuf.length !== 32 || !privBuf.some((b) => b !== 0)) {
    return { valid: false, reason: 'Invalid VAPID private key (expected 32-byte P-256 scalar)' };
  }
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(privBuf);
    const derivedPub = ecdh.getPublicKey();
    if (derivedPub.length !== pubBuf.length || !crypto.timingSafeEqual(derivedPub, pubBuf)) {
      return { valid: false, reason: 'VAPID publicKey and privateKey do not match' };
    }
    return {
      valid: true,
      fingerprint: crypto.createHash('sha256').update(pubBuf).digest('hex').slice(0, 16),
    };
  } catch {
    return { valid: false, reason: 'VAPID key pair failed P-256 curve validation' };
  }
}

function getVapidBackupCipherKey(): Buffer | null {
  const candidates = [
    process.env.BACKUP_ENCRYPTION_KEY,
    process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY,
    process.env.OTP_HMAC_SECRET,
    process.env.SESSION_SECRET,
  ];
  for (const raw of candidates) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    if (/^[0-9a-fA-F]{64}$/.test(clean)) return Buffer.from(clean, 'hex');
    if (clean.length >= 16) {
      return crypto.createHash('sha256').update(`khime-vapid-backup:${clean}`).digest();
    }
  }
  return null;
}

function encryptVapidBackupPayload(pair: VapidPair, subject: string): string | undefined {
  const key = getVapidBackupCipherKey();
  if (!key) return undefined;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('KHVP1', 'utf8'));
  const plaintext = JSON.stringify({ publicKey: pair.publicKey, privateKey: pair.privateKey, subject });
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `KHVP1:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
}

function decryptVapidBackupPayload(envelope: string): (VapidPair & { subject?: string }) | null {
  const key = getVapidBackupCipherKey();
  if (!key || !envelope.startsWith('KHVP1:')) return null;
  const parts = envelope.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const ct = Buffer.from(parts[3], 'hex');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from('KHVP1', 'utf8'));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as { publicKey?: string; privateKey?: string; subject?: string };
    if (validateVapidKeyPair(parsed.publicKey, parsed.privateKey).valid) {
      return {
        publicKey: parsed.publicKey!.trim(),
        privateKey: parsed.privateKey!.trim(),
        subject: parsed.subject,
      };
    }
  } catch {
    /* ignore corrupt or mismatched key envelope */
  }
  return null;
}

async function ensureVapidBackupSaved(
  store: DocStore,
  pair: VapidPair,
  fingerprint: string,
  subject: string,
  source: 'env' | 'persisted_auto' | 'generated',
): Promise<void> {
  try {
    const existing = await store.loadAppDocument<VapidBackupDoc>(VAPID_BACKUP_ID);
    const envelope = encryptVapidBackupPayload(pair, subject);
    const alreadyCurrent =
      existing &&
      existing.fingerprint === fingerprint &&
      Boolean(existing.encrypted) === Boolean(envelope);
    if (alreadyCurrent) return;

    const backupDoc: VapidBackupDoc = {
      version: 1,
      publicKey: pair.publicKey,
      fingerprint,
      subject,
      source,
      backedUpAt: Date.now(),
      encrypted: Boolean(envelope),
      ...(envelope ? { envelope } : {}),
    };
    await store.saveAppDocument(VAPID_BACKUP_ID, backupDoc);
  } catch {
    /* best-effort non-fatal backup sync */
  }
}

function isPrivateOrDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = nums;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/%.+$/, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return !isPrivateOrDisallowedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return false;
    // IPv4-mapped ::ffff:a.b.c.d or ::ffff:XXXX:YYYY
    const mappedDot = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedDot) return !isPrivateOrDisallowedIpv4(mappedDot[1]);
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return !isPrivateOrDisallowedIpv4(v4);
    }
    const firstHextet = parseInt(ip.split(':')[0] || '0', 16);
    if (!Number.isNaN(firstHextet)) {
      if ((firstHextet & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
      if ((firstHextet & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
      if ((firstHextet & 0xff00) === 0xff00) return false; // ff00::/8 multicast
      if (firstHextet === 0) return false; // ::/16 unspecified/compat
    }
    return true;
  }
  return false;
}

/**
 * Validates Web Push / UnifiedPush subscription endpoints against SSRF and unsafe schemes.
 * Enforces HTTPS, forbids credentials/internal ports, blocks localhost/internal TLDs,
 * and rejects private/loopback/link-local/metadata IP literals.
 */
export function validateSafePushEndpoint(
  rawUrl: unknown,
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (typeof rawUrl !== 'string') {
    return { ok: false, reason: 'نشانی اشتراک باید متنی باشد.' };
  }
  const value = rawUrl.trim();
  if (!value || value.length > 2000 || /[\u0000-\u001f\u007f\s]/.test(value)) {
    return { ok: false, reason: 'نشانی اشتراک نامعتبر است.' };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: 'ساختار نشانی اشتراک نامعتبر است.' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'فقط نشانی‌های HTTPS برای اشتراک اعلان مجاز است.' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'نشانی اشتراک نباید حاوی اطلاعات احراز هویت باشد.' };
  }
  if (url.port && url.port !== '443') {
    return { ok: false, reason: 'پورت نشانی اشتراک مجاز نیست.' };
  }

  const host = url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || host.length > 253) {
    return { ok: false, reason: 'دامنه نشانی اشتراک نامعتبر است.' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host.endsWith('.home') ||
    host.endsWith('.lan') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'instance-data'
  ) {
    return { ok: false, reason: 'ارسال اشتراک به نشانی داخلی یا رزروشده مجاز نیست.' };
  }

  // Block bare integer/hex IPv4 obfuscations like https://2130706433 or https://0x7f000001
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    return { ok: false, reason: 'نشانی عددی غیرمجاز در اشتراک اعلان.' };
  }

  if (net.isIP(host)) {
    if (!isPublicIpAddress(host)) {
      return { ok: false, reason: 'نشانی IP داخلی یا خصوصی برای اشتراک اعلان مجاز نیست.' };
    }
    return { ok: true, url };
  }

  // Require FQDN with at least one dot for non-IP hostnames
  if (!host.includes('.')) {
    return { ok: false, reason: 'نام میزبان بدون دامنه معتبر مجاز نیست.' };
  }

  return { ok: true, url };
}

/**
 * Runtime DNS resolution guard right before sending an outbound HTTPS push request,
 * preventing DNS-rebinding SSRF attacks against internal networks or cloud metadata.
 */
export async function verifyEndpointDnsIsPublic(
  endpointUrl: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const checked = validateSafePushEndpoint(endpointUrl);
  if (checked.ok === false) return { ok: false, reason: checked.reason };
  const host = checked.url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    return isPublicIpAddress(host)
      ? { ok: true }
      : { ok: false, reason: 'Non-public IP destination rejected' };
  }
  try {
    const records = await Promise.race([
      dns.lookup(host, { all: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500)),
    ]);
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: false, reason: 'DNS resolution returned no addresses' };
    }
    for (const rec of records) {
      if (!isPublicIpAddress(rec.address)) {
        return { ok: false, reason: 'Push endpoint resolved to private or internal IP address' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Push endpoint host resolution failed or timed out' };
  }
}

export function isPushEndpoint(value: string): boolean {
  return validateSafePushEndpoint(value).ok;
}

function keyOk(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 256;
}

export function parsePushSubscription(
  raw: unknown,
  username: string,
): PushSubscriptionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!isPushEndpoint(endpoint)) return null;
  if (!keyOk(body.keys?.p256dh) || !keyOk(body.keys?.auth)) return null;
  const name = username.trim();
  if (!name) return null;
  return {
    endpoint,
    keys: { p256dh: body.keys.p256dh, auth: body.keys.auth },
    username: name,
    updatedAt: Date.now(),
  };
}

async function readSubs(store: DocStore): Promise<PushSubscriptionRecord[]> {
  const saved = await store.loadAppDocument<PushSubscriptionRecord[]>(SUBS_ID);
  if (!Array.isArray(saved)) return [];
  return saved.filter((item) => item && isPushEndpoint(item.endpoint) && keyOk(item.keys?.p256dh) && keyOk(item.keys?.auth));
}

export async function ensureVapidKeys(store: DocStore): Promise<VapidPair> {
  const fromEnvPublic = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  const fromEnvPrivate = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const envSig = `${fromEnvPublic}|${fromEnvPrivate}`;
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  const cached = storeVapidCache.get(store as object);
  if (cached && cached.envSig === envSig) {
    return cached.pair;
  }

  return serial(async () => {
    const cachedInside = storeVapidCache.get(store as object);
    if (cachedInside && cachedInside.envSig === envSig) {
      return cachedInside.pair;
    }

    if (fromEnvPublic && fromEnvPrivate) {
      const check = validateVapidKeyPair(fromEnvPublic, fromEnvPrivate);
      if (check.valid && check.fingerprint) {
        const pair = { publicKey: fromEnvPublic, privateKey: fromEnvPrivate };
        await ensureVapidBackupSaved(store, pair, check.fingerprint, subject, 'env');
        storeVapidCache.set(store as object, {
          envSig,
          pair,
          source: 'env',
          fingerprint: check.fingerprint,
        });
        return pair;
      }
      console.error(`[push][vapid] Env VAPID key pair validation failed (${check.reason}); preserving persisted keys.`);
    }

    const saved = await store.loadAppDocument<PersistedVapidDoc>(VAPID_ID);
    if (saved?.publicKey && saved?.privateKey) {
      const check = validateVapidKeyPair(saved.publicKey, saved.privateKey);
      if (check.valid && check.fingerprint) {
        const pair = { publicKey: saved.publicKey.trim(), privateKey: saved.privateKey.trim() };
        await ensureVapidBackupSaved(store, pair, check.fingerprint, subject, 'persisted_auto');
        storeVapidCache.set(store as object, {
          envSig,
          pair,
          source: 'persisted_auto',
          fingerprint: check.fingerprint,
        });
        return pair;
      }
      console.error(`[push][vapid] Persisted web_push_vapid validation failed (${check.reason}); checking secure backup.`);
    }

    // Attempt recovery from encrypted backup before ever generating keys on an empty DB
    const backup = await store.loadAppDocument<VapidBackupDoc>(VAPID_BACKUP_ID);
    if (backup?.envelope) {
      const recovered = decryptVapidBackupPayload(backup.envelope);
      if (recovered) {
        const fp = computeVapidFingerprint(recovered.publicKey);
        const restoredDoc: PersistedVapidDoc = {
          publicKey: recovered.publicKey,
          privateKey: recovered.privateKey,
          subject: normalizeVapidSubject(recovered.subject || subject),
          fingerprint: fp,
          updatedAt: Date.now(),
        };
        // Only write back to web_push_vapid if web_push_vapid had no keys
        if (!saved?.publicKey || !saved?.privateKey) {
          await store.saveAppDocument(VAPID_ID, restoredDoc);
        }
        const pair = { publicKey: recovered.publicKey, privateKey: recovered.privateKey };
        storeVapidCache.set(store as object, {
          envSig,
          pair,
          source: 'persisted_auto',
          fingerprint: fp,
        });
        return pair;
      }
    }

    // If web_push_vapid already exists with a record (even non-standard in legacy DB), do NOT overwrite it silently.
    if (saved?.publicKey && saved?.privateKey) {
      const pair = { publicKey: saved.publicKey, privateKey: saved.privateKey };
      return pair;
    }

    // Brand-new initialization: generate once and persist + backup cleanly
    const generated = webpush.generateVAPIDKeys();
    const check = validateVapidKeyPair(generated.publicKey, generated.privateKey);
    const fp = check.fingerprint || computeVapidFingerprint(generated.publicKey);
    const doc: PersistedVapidDoc = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject,
      fingerprint: fp,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await store.saveAppDocument(VAPID_ID, doc);
    const pair = { publicKey: generated.publicKey, privateKey: generated.privateKey };
    await ensureVapidBackupSaved(store, pair, fp, subject, 'generated');
    storeVapidCache.set(store as object, {
      envSig,
      pair,
      source: 'persisted_auto',
      fingerprint: fp,
    });
    return pair;
  });
}

/**
 * Returns non-sensitive VAPID health and key-match status for admin monitoring.
 * Private keys are NEVER exposed by this function.
 */
export async function getVapidHealthSnapshot(store: DocStore): Promise<VapidHealthSnapshot> {
  const fromEnvPublic = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  const fromEnvPrivate = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const envPartial = Boolean(fromEnvPublic) !== Boolean(fromEnvPrivate);
  const envConfigured = Boolean(fromEnvPublic && fromEnvPrivate);
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  let dbDoc: PersistedVapidDoc | null = null;
  let backupDoc: VapidBackupDoc | null = null;
  try {
    dbDoc = await store.loadAppDocument<PersistedVapidDoc>(VAPID_ID);
    backupDoc = await store.loadAppDocument<VapidBackupDoc>(VAPID_BACKUP_ID);
  } catch {
    /* ignore */
  }
  const dbPersisted = Boolean(dbDoc?.publicKey && dbDoc?.privateKey);

  if (envConfigured) {
    const check = validateVapidKeyPair(fromEnvPublic, fromEnvPrivate);
    if (check.valid) {
      return {
        configured: true,
        source: 'env',
        keyValid: true,
        keyPairMatched: true,
        publicKeyFingerprint: check.fingerprint || null,
        subject,
        backupPresent: Boolean(backupDoc?.fingerprint),
        backupEncrypted: Boolean(backupDoc?.encrypted),
        envConfigured: true,
        dbPersisted,
        ...(dbPersisted && dbDoc?.publicKey?.trim() !== fromEnvPublic
          ? { warning: 'کلید VAPID در متغیر محیطی با کلید ذخیره‌شده در دیتابیس متفاوت است (اولویت با متغیر محیطی است).' }
          : {}),
      };
    }
    // Env malformed — inspect DB fallback
    if (dbPersisted) {
      const dbCheck = validateVapidKeyPair(dbDoc!.publicKey, dbDoc!.privateKey);
      return {
        configured: dbCheck.valid,
        source: 'persisted_auto',
        keyValid: dbCheck.valid,
        keyPairMatched: dbCheck.valid,
        publicKeyFingerprint: dbCheck.fingerprint || null,
        subject,
        backupPresent: Boolean(backupDoc?.fingerprint),
        backupEncrypted: Boolean(backupDoc?.encrypted),
        envConfigured: true,
        dbPersisted: true,
        warning: `کلید VAPID محیطی نامعتبر است (${check.reason}); کلید پایدار دیتابیس در حال استفاده است.`,
      };
    }
    return {
      configured: false,
      source: 'missing',
      keyValid: false,
      keyPairMatched: false,
      publicKeyFingerprint: null,
      subject,
      backupPresent: Boolean(backupDoc?.fingerprint),
      backupEncrypted: Boolean(backupDoc?.encrypted),
      envConfigured: true,
      dbPersisted: false,
      warning: `عدم تطابق یا خطا در جفت کلید VAPID: ${check.reason || 'نامعتبر'}`,
    };
  }

  if (dbPersisted) {
    const dbCheck = validateVapidKeyPair(dbDoc!.publicKey, dbDoc!.privateKey);
    return {
      configured: dbCheck.valid,
      source: 'persisted_auto',
      keyValid: dbCheck.valid,
      keyPairMatched: dbCheck.valid,
      publicKeyFingerprint: dbCheck.fingerprint || null,
      subject,
      backupPresent: Boolean(backupDoc?.fingerprint),
      backupEncrypted: Boolean(backupDoc?.encrypted),
      envConfigured: false,
      dbPersisted: true,
      ...(envPartial
        ? { warning: 'تنها یکی از متغیرهای VAPID تنظیم شده است؛ کلید ذخیره‌شده دیتابیس فعال است.' }
        : !dbCheck.valid
          ? { warning: `کلید VAPID ذخیره‌شده معتبر نیست: ${dbCheck.reason}` }
          : {}),
    };
  }

  return {
    configured: false,
    source: 'missing',
    keyValid: false,
    keyPairMatched: false,
    publicKeyFingerprint: null,
    subject,
    backupPresent: Boolean(backupDoc?.fingerprint),
    backupEncrypted: Boolean(backupDoc?.encrypted),
    envConfigured: false,
    dbPersisted: false,
    ...(envPartial ? { warning: 'تنها یکی از متغیرهای VAPID تنظیم شده است.' } : {}),
  };
}

export async function savePushSubscription(store: DocStore, record: PushSubscriptionRecord): Promise<void> {
  await serial(async () => {
    const current = await readSubs(store);
    const next = [record, ...current.filter((item) => item.endpoint !== record.endpoint)];
    await store.saveAppDocument(SUBS_ID, next.slice(0, MAX_SUBS));
  });
}

export async function removePushSubscription(store: DocStore, endpoint: string, username: string): Promise<void> {
  await serial(async () => {
    const current = await readSubs(store);
    const next = current.filter((item) => !(item.endpoint === endpoint && item.username === username));
    if (next.length !== current.length) await store.saveAppDocument(SUBS_ID, next);
  });
}

export async function broadcastPushDing(
  store: DocStore,
  note: { id: string; title: string; message: string },
): Promise<{ sent: number; failed: number; removed: number }> {
  const subs = await readSubs(store);
  if (!subs.length) return { sent: 0, failed: 0, removed: 0 };
  const vapid = await ensureVapidKeys(store);
  const check = validateVapidKeyPair(vapid.publicKey, vapid.privateKey);
  if (!check.valid) {
    console.error('[push] Cannot broadcast Web Push ding: invalid VAPID keys');
    return { sent: 0, failed: subs.length, removed: 0 };
  }
  webpush.setVapidDetails(
    normalizeVapidSubject(process.env.VAPID_SUBJECT),
    vapid.publicKey,
    vapid.privateKey,
  );
  const payload = JSON.stringify({
    id: String(note.id || Date.now()),
    title: String(note.title || 'خیمه').slice(0, 120),
    message: String(note.message || '').slice(0, 280),
  });
  const gone = new Set<string>();
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < subs.length; i += 25) {
    const batch = subs.slice(i, i + 25);
    await Promise.all(batch.map(async (sub) => {
      const dnsCheck = await verifyEndpointDnsIsPublic(sub.endpoint);
      if (dnsCheck.ok === false) {
        gone.add(sub.endpoint);
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          { TTL: 12 * 60 * 60, urgency: 'high', timeout: 10_000 },
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.add(sub.endpoint);
        else failed += 1;
      }
    }));
  }
  if (gone.size) {
    await serial(async () => {
      const current = await readSubs(store);
      await store.saveAppDocument(SUBS_ID, current.filter((item) => !gone.has(item.endpoint)));
    });
  }
  console.log(`[push] ding sent=${sent} failed=${failed} removed=${gone.size}`);
  return { sent, failed, removed: gone.size };
}
