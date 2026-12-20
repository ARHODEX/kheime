import crypto from 'crypto';
import fs from 'fs';
import { pipeline } from 'stream/promises';

export const BACKUP_ENVELOPE_MAGIC = Buffer.from('KHMBK001', 'ascii'); // 8 bytes
export const BACKUP_ENVELOPE_VERSION = 1;
const KEY_FP_BYTES = 8;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEADER_BYTES =
  BACKUP_ENVELOPE_MAGIC.length + 1 + KEY_FP_BYTES + SALT_BYTES + IV_BYTES; // 45 bytes
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;

export type BackupKeyDescriptor = {
  key: Buffer;
  keyId: string;
  fingerprint: string;
  source: 'env_primary' | 'env_previous' | 'explicit';
  isRawKey: boolean;
};

export type BackupEncryptionStatus = {
  configured: boolean;
  keyId: string | null;
  fingerprint: string | null;
  previousKeysCount: number;
  algorithm: 'aes-256-gcm';
  kdf: 'scrypt';
};

/** Computes a short non-reversible hex fingerprint for key-matching diagnostics. */
export function computeKeyFingerprint(material: Buffer): string {
  return crypto.createHash('sha256').update(material).digest('hex').slice(0, 16);
}

/**
 * Parses a server-side secret string into raw key material.
 * Accepts 64-char hex (32 bytes), base64 decoding to 32 bytes, or an arbitrary passphrase.
 */
function parseKeySecret(secret: string): { raw: Buffer; isRawKey: boolean } {
  const trimmed = secret.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { raw: Buffer.from(trimmed, 'hex'), isRawKey: true };
  }
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(trimmed)) {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === 32) {
      return { raw: buf, isRawKey: true };
    }
  }
  return { raw: Buffer.from(trimmed, 'utf8'), isRawKey: false };
}

function deriveAesKey(raw: Buffer, isRawKey: boolean, salt: Buffer): Buffer {
  if (isRawKey) {
    // HKDF-like domain-separated derivation using SHA-256 HMAC so every archive gets a unique key per salt
    return crypto.createHmac('sha256', raw).update('khime-backup-v1').update(salt).digest();
  }
  return crypto.scryptSync(raw, salt, 32, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
}

function loadCandidateSecrets(explicitKey?: string): Array<{ secret: string; keyId: string; source: BackupKeyDescriptor['source'] }> {
  const candidates: Array<{ secret: string; keyId: string; source: BackupKeyDescriptor['source'] }> = [];
  if (explicitKey && explicitKey.trim()) {
    candidates.push({
      secret: explicitKey.trim(),
      keyId: 'explicit',
      source: 'explicit',
    });
  }
  const primary = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (primary) {
    candidates.push({
      secret: primary,
      keyId: String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'primary').trim().slice(0, 48) || 'primary',
      source: 'env_primary',
    });
  }
  const prevRaw = String(process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS || '').trim();
  if (prevRaw) {
    prevRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((secret, idx) => {
        candidates.push({
          secret,
          keyId: `previous-${idx + 1}`,
          source: 'env_previous',
        });
      });
  }
  return candidates;
}

export function getPrimaryBackupKey(explicitKey?: string): BackupKeyDescriptor | null {
  const list = loadCandidateSecrets(explicitKey);
  if (list.length === 0) return null;
  const chosen = list[0];
  const parsed = parseKeySecret(chosen.secret);
  return {
    key: parsed.raw,
    keyId: chosen.keyId,
    fingerprint: computeKeyFingerprint(parsed.raw),
    source: chosen.source,
    isRawKey: parsed.isRawKey,
  };
}

export function getBackupEncryptionStatus(): BackupEncryptionStatus {
  const primary = getPrimaryBackupKey();
  const prevRaw = String(process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS || '').trim();
  const previousKeysCount = prevRaw
    ? prevRaw.split(',').map((s) => s.trim()).filter(Boolean).length
    : 0;
  return {
    configured: Boolean(primary),
    keyId: primary?.keyId || null,
    fingerprint: primary?.fingerprint || null,
    previousKeysCount,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
  };
}

/** Streams a SHA-256 hex checksum of a file without loading it fully into RAM. */
export async function sha256File(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      sizeBytes += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), sizeBytes }));
  });
}

/** Reads the unencrypted envelope header metadata (does not decrypt payload). */
export function inspectEncryptedEnvelope(filePath: string): {
  isEncryptedEnvelope: boolean;
  version?: number;
  fingerprint?: string;
  salt?: Buffer;
  iv?: Buffer;
  totalBytes?: number;
} {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < HEADER_BYTES + AUTH_TAG_BYTES) {
      return { isEncryptedEnvelope: false };
    }
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(HEADER_BYTES);
    try {
      fs.readSync(fd, header, 0, HEADER_BYTES, 0);
    } finally {
      fs.closeSync(fd);
    }
    const magic = header.subarray(0, 8);
    if (!magic.equals(BACKUP_ENVELOPE_MAGIC)) {
      return { isEncryptedEnvelope: false };
    }
    const version = header.readUInt8(8);
    const fingerprint = header.subarray(9, 9 + KEY_FP_BYTES).toString('hex');
    const salt = Buffer.from(header.subarray(9 + KEY_FP_BYTES, 9 + KEY_FP_BYTES + SALT_BYTES));
    const iv = Buffer.from(header.subarray(9 + KEY_FP_BYTES + SALT_BYTES, HEADER_BYTES));
    return { isEncryptedEnvelope: true, version, fingerprint, salt, iv, totalBytes: stat.size };
  } catch {
    return { isEncryptedEnvelope: false };
  }
}

/** Checks if any configured primary/previous key matches an envelope's key fingerprint. */
export function isKeyAvailableForEnvelope(filePath: string, explicitKey?: string): {
  available: boolean;
  keyId: string | null;
  fingerprint: string | null;
} {
  const info = inspectEncryptedEnvelope(filePath);
  if (!info.isEncryptedEnvelope || !info.fingerprint) {
    return { available: false, keyId: null, fingerprint: null };
  }
  const candidates = loadCandidateSecrets(explicitKey);
  for (const c of candidates) {
    const parsed = parseKeySecret(c.secret);
    if (computeKeyFingerprint(parsed.raw) === info.fingerprint) {
      return { available: true, keyId: c.keyId, fingerprint: info.fingerprint };
    }
  }
  return { available: false, keyId: null, fingerprint: info.fingerprint };
}

/**
 * Encrypts a plaintext file into an authenticated AES-256-GCM KHMBK001 envelope file.
 * Uses a fresh random salt + 12-byte GCM nonce per archive and streams payload chunks.
 */
export async function encryptFileAesGcm(
  inputPath: string,
  outputPath: string,
  explicitKey?: string,
): Promise<{ keyId: string; keyFingerprint: string; encryptedSizeBytes: number; encryptedSha256: string }> {
  const desc = getPrimaryBackupKey(explicitKey);
  if (!desc) {
    throw new Error('BACKUP_ENCRYPTION_KEY تنظیم نشده است. برای رمزنگاری بکاپ، کلید رمزنگاری را در متغیرهای محیطی سرور تعریف کنید.');
  }

  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const aesKey = deriveAesKey(desc.key, desc.isRawKey, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);

  const header = Buffer.alloc(HEADER_BYTES);
  BACKUP_ENVELOPE_MAGIC.copy(header, 0);
  header.writeUInt8(BACKUP_ENVELOPE_VERSION, 8);
  Buffer.from(desc.fingerprint, 'hex').copy(header, 9);
  salt.copy(header, 9 + KEY_FP_BYTES);
  iv.copy(header, 9 + KEY_FP_BYTES + SALT_BYTES);
  cipher.setAAD(header);

  const tmpOut = `${outputPath}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  try {
    const outStream = fs.createWriteStream(tmpOut, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      outStream.write(header, (err) => (err ? reject(err) : resolve()));
    });
    await pipeline(fs.createReadStream(inputPath), cipher, outStream);
    const authTag = cipher.getAuthTag();
    fs.appendFileSync(tmpOut, authTag);
    fs.renameSync(tmpOut, outputPath);
    try {
      fs.chmodSync(outputPath, 0o600);
    } catch {
      /* ignore on filesystems without chmod */
    }
    const { sha256, sizeBytes } = await sha256File(outputPath);
    return {
      keyId: desc.keyId,
      keyFingerprint: desc.fingerprint,
      encryptedSizeBytes: sizeBytes,
      encryptedSha256: sha256,
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/**
 * Decrypts and authenticates an AES-256-GCM KHMBK001 envelope file.
 * Supports primary key, explicit recovery key, and rotated previous keys.
 * Deletes partial plaintext output immediately if authentication fails.
 */
export async function decryptFileAesGcm(
  inputPath: string,
  outputPath: string,
  explicitKey?: string,
): Promise<{ keyId: string; keyFingerprint: string }> {
  const info = inspectEncryptedEnvelope(inputPath);
  if (!info.isEncryptedEnvelope || !info.salt || !info.iv || !info.fingerprint || !info.totalBytes) {
    throw new Error('فرمت فایل بکاپ رمزنگاری‌شده نامعتبر است.');
  }
  if (info.version !== BACKUP_ENVELOPE_VERSION) {
    throw new Error(`نسخه قالب رمزنگاری پشتیبانی نمی‌شود (v${info.version}).`);
  }

  const candidates = loadCandidateSecrets(explicitKey);
  const matched = candidates.find((c) => {
    const parsed = parseKeySecret(c.secret);
    return computeKeyFingerprint(parsed.raw) === info.fingerprint;
  });
  if (!matched) {
    throw new Error('کلید رمزگشایی این بکاپ روی سرور موجود نیست (key_unavailable).');
  }

  const parsed = parseKeySecret(matched.secret);
  const aesKey = deriveAesKey(parsed.raw, parsed.isRawKey, info.salt);

  const fd = fs.openSync(inputPath, 'r');
  const header = Buffer.alloc(HEADER_BYTES);
  const authTag = Buffer.alloc(AUTH_TAG_BYTES);
  try {
    fs.readSync(fd, header, 0, HEADER_BYTES, 0);
    fs.readSync(fd, authTag, 0, AUTH_TAG_BYTES, info.totalBytes - AUTH_TAG_BYTES);
  } finally {
    fs.closeSync(fd);
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, info.iv);
  decipher.setAAD(header);
  decipher.setAuthTag(authTag);

  const cipherEnd = info.totalBytes - AUTH_TAG_BYTES - 1;
  const tmpOut = `${outputPath}.dec-${crypto.randomBytes(4).toString('hex')}`;
  try {
    if (cipherEnd < HEADER_BYTES) {
      // Empty plaintext payload case
      const out = Buffer.concat([decipher.update(Buffer.alloc(0)), decipher.final()]);
      fs.writeFileSync(tmpOut, out, { mode: 0o600 });
    } else {
      await pipeline(
        fs.createReadStream(inputPath, { start: HEADER_BYTES, end: cipherEnd }),
        decipher,
        fs.createWriteStream(tmpOut, { mode: 0o600 }),
      );
    }
    fs.renameSync(tmpOut, outputPath);
    return { keyId: matched.keyId, keyFingerprint: info.fingerprint };
  } catch (err) {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      /* ignore */
    }
    throw new Error('تأیید اصالت یا رمزگشایی فایل بکاپ ناموفق بود (integrity_failed).');
  }
}
