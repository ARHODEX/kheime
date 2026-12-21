import crypto from 'crypto';

const SAFE_BACKUP_ID_RE = /^[A-Za-z0-9._-]+$/;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return (
    String(process.env.BACKUP_LINK_SECRET || '').trim() ||
    String(process.env.SESSION_SECRET || '').trim() ||
    EPHEMERAL_FALLBACK_SECRET
  );
}

function computeSignature(backupId: string, expUnixSec: number): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(`khime-bk-dl:${backupId}:${expUnixSec}`)
    .digest('hex');
}

export function resolvePublicBaseUrl(override?: string | null): string {
  const candidates = [
    String(override || '').trim(),
    String(process.env.PUBLIC_BACKUP_BASE_URL || '').trim(),
    String(process.env.PUBLIC_URL || '').trim(),
    String(process.env.APP_URL || '').trim(),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.toString().replace(/\/+$/, '');
      }
    } catch {
      /* try next */
    }
  }
  return '';
}

export function createSignedBackupDownloadToken(
  backupId: string,
  ttlHours = 24,
): { exp: number; sig: string; expiresAtMs: number } {
  const id = String(backupId || '').trim();
  if (!SAFE_BACKUP_ID_RE.test(id)) {
    throw new Error('شناسه بکاپ برای تولید لینک دانلود نامعتبر است.');
  }
  const safeHours = Math.max(1, Math.min(168, Number(ttlHours) || 24));
  const expiresAtMs = Date.now() + safeHours * 3600_000;
  const exp = Math.floor(expiresAtMs / 1000);
  const sig = computeSignature(id, exp);
  return { exp, sig, expiresAtMs };
}

export function createSignedBackupDownloadUrl(
  backupId: string,
  baseUrl?: string | null,
  ttlHours = 24,
): { url: string; relativePath: string; expiresAtMs: number; hasAbsoluteBase: boolean } {
  const id = String(backupId || '').trim();
  const { exp, sig, expiresAtMs } = createSignedBackupDownloadToken(id, ttlHours);
  const relativePath = `/api/backup-platform/signed/${encodeURIComponent(id)}?exp=${exp}&sig=${sig}`;
  const cleanBase = resolvePublicBaseUrl(baseUrl);
  return {
    url: cleanBase ? `${cleanBase}${relativePath}` : relativePath,
    relativePath,
    expiresAtMs,
    hasAbsoluteBase: Boolean(cleanBase),
  };
}

export function verifySignedBackupToken(
  backupId: string,
  expRaw: unknown,
  sigRaw: unknown,
): { ok: boolean; reason?: 'invalid_id' | 'invalid_params' | 'expired' | 'invalid_signature' } {
  const id = String(backupId || '').trim();
  if (!SAFE_BACKUP_ID_RE.test(id)) return { ok: false, reason: 'invalid_id' };

  const exp = Number(expRaw);
  const sig = String(sigRaw || '').trim();
  if (!Number.isFinite(exp) || exp <= 0 || !/^[0-9a-f]{64}$/i.test(sig)) {
    return { ok: false, reason: 'invalid_params' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (exp < nowSec) return { ok: false, reason: 'expired' };

  const expected = computeSignature(id, exp);
  const a = Buffer.from(sig.toLowerCase(), 'hex');
  const b = Buffer.from(expected.toLowerCase(), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'invalid_signature' };
  }
  return { ok: true };
}
