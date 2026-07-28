import type { Request, Response, NextFunction } from 'express';

/**
 * Rewrite /api/foo/ → /api/foo internally (no HTTP redirect).
 * POST bodies are preserved; avoids proxy 307 loops on trailing slashes.
 */
export function normalizeApiPathMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const path = req.path || '';
  if (path.startsWith('/api/') && path.length > '/api/'.length && path.endsWith('/')) {
    const trimmed = path.replace(/\/+$/, '') || '/';
    const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    req.url = trimmed + q;
  }
  next();
}

/** Client-side URL builder — no trailing slash on API paths. */
export function apiUrl(path: string, base = ''): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  const normalized = p.replace(/\/+$/, '') || '/';
  const b = (base || '').replace(/\/+$/, '');
  return b ? `${b}${normalized}` : normalized;
}
