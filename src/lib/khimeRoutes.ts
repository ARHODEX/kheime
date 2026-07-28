/** Music app routes at site root (legacy prefix was /khime). */

export const KHIME_HOME = '/';

export function khimePath(subpath: string): string {
  if (!subpath || subpath === '/') return KHIME_HOME;
  return subpath.startsWith('/') ? subpath : `/${subpath}`;
}

export function isKhimeHomePath(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  return p === '/' || p === '';
}

/** Map old /khime/... bookmarks to root paths. */
export function fromLegacyKhimePath(pathname: string): string {
  if (!pathname.startsWith('/khime')) return pathname;
  const rest = pathname.slice('/khime'.length) || '/';
  return rest.startsWith('/') ? rest : `/${rest}`;
}
