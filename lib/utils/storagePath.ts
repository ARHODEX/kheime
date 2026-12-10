import fs from 'fs';
import path from 'path';

const MAX_CONTAINED_PATH = 8192;

function insidePrefix(root: string, candidate: string): boolean {
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return candidate === root || candidate.startsWith(prefix);
}

function existingReal(target: string): string | null {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
}

/**
 * Lexical containment, then realpath so a symlink inside storage cannot point outside.
 * When the storage root does not exist yet, the lexical path is returned.
 */
function containedPath(storageDir: string, value: string): string | null {
  const root = path.resolve(storageDir);
  const absolute = path.resolve(root, value);
  if (!insidePrefix(root, absolute)) return null;

  const rootReal = existingReal(root);
  if (!rootReal) return absolute;

  const missing: string[] = [];
  let cursor = absolute;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) return null;
    missing.push(path.basename(cursor));
    cursor = parent;
  }

  const realBase = existingReal(cursor);
  if (!realBase || !insidePrefix(rootReal, realBase)) return null;
  const resolved = path.resolve(realBase, ...missing.reverse());
  if (!insidePrefix(rootReal, resolved)) return null;
  return resolved;
}

/**
 * Resolves a catalog-relative path and refuses anything that escapes [storageDir].
 * The returned path is for server use only and must not be sent to the client.
 */
export function resolveInsideStorage(storageDir: string, requested: unknown): string | null {
  if (typeof requested !== 'string') return null;
  const value = requested.trim();
  if (!value || value.length > 1024 || value.includes('\0')) return null;
  return containedPath(storageDir, value);
}

/** Same containment as resolveInsideStorage, with room for long catalog filenames. */
export function containInsideStorage(storageDir: string, requested: unknown): string | null {
  if (typeof requested !== 'string') return null;
  const value = requested.trim();
  if (!value || value.length > MAX_CONTAINED_PATH || value.includes('\0')) return null;
  return containedPath(storageDir, value);
}

/** Empty or missing dir means the storage root. Anything else must stay inside. */
export function resolveStorageDirectory(storageDir: string, requested: unknown): string | null {
  if (requested == null || (typeof requested === 'string' && !requested.trim())) {
    const root = path.resolve(storageDir);
    return existingReal(root) ?? root;
  }
  if (typeof requested !== 'string') return null;
  return containInsideStorage(storageDir, requested);
}

/** Last path segment only. Rejects empty names and `.` / `..`. */
export function safeEntryName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const base = path.basename(name.replace(/\\/g, '/'));
  if (!base || base === '.' || base === '..' || base.includes('\0')) return null;
  return base;
}

/** A file or folder named [name] inside [dir], both confined to storage. */
export function resolveStorageChild(storageDir: string, dir: unknown, name: unknown): string | null {
  const base = safeEntryName(name);
  if (!base) return null;
  const dirText = typeof dir === 'string' ? dir.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  return containInsideStorage(storageDir, dirText ? `${dirText}/${base}` : base);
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
