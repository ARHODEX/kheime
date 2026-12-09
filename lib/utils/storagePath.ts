import path from 'path';

/**
 * Resolves a catalog-relative path and refuses anything that escapes [storageDir].
 * The returned path is for server use only and must not be sent to the client.
 */
export function resolveInsideStorage(storageDir: string, requested: unknown): string | null {
  if (typeof requested !== 'string') return null;
  const value = requested.trim();
  if (!value || value.length > 1024 || value.includes('\0')) return null;
  const root = path.resolve(storageDir);
  const absolute = path.resolve(root, value);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (absolute !== root && !absolute.startsWith(prefix)) return null;
  return absolute;
}

/** Catalog id stored on the account library. Not a filesystem path from the client. */
export function isOfflineTrackId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > 512) return false;
  if (text.includes('\0') || text.includes('\\') || text.includes('://')) return false;
  if (text.startsWith('/') || text.split('/').includes('..')) return false;
  return true;
}
