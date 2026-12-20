import type { Request, Response, NextFunction } from 'express';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function parseHostname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function buildTrustedHostSet(allowedHosts: string[]): Set<string> {
  const set = new Set<string>();
  for (const entry of allowedHosts) {
    const trimmed = String(entry || '').trim().toLowerCase();
    if (!trimmed) continue;
    if (trimmed.includes('://')) {
      const h = parseHostname(trimmed);
      if (h) set.add(h);
    } else {
      // Strip optional port suffix (ignoring IPv6 bracket handling for simplicity)
      const hostOnly = trimmed.startsWith('[') ? trimmed : trimmed.split(':')[0];
      if (hostOnly) set.add(hostOnly);
    }
  }
  const appUrl = String(process.env.APP_URL || '').trim();
  if (appUrl) {
    const h = parseHostname(appUrl);
    if (h) set.add(h);
  }
  return set;
}

function hasAllowedCustomHeader(req: Request): boolean {
  const khimeClient = String(req.headers['x-khime-client'] || '').trim();
  if (khimeClient.length > 0) return true;
  const requestedWith = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
  return requestedWith === 'xmlhttprequest';
}

export interface AdminCsrfOptions {
  allowedHosts: string[];
}

/**
 * Centralized CSRF defense for mutating /api/admin/* requests.
 * - Rejects cross-site Sec-Fetch-Site headers.
 * - Validates Origin (or Referer fallback) strictly against an explicit trusted host allowlist
 *   (never trusts arbitrary X-Forwarded-Host headers).
 * - When both Origin and Referer are absent, requires a custom anti-CSRF header
 *   (X-Khime-Client or X-Requested-With: XMLHttpRequest).
 */
export function createAdminCsrfMiddleware(options: AdminCsrfOptions) {
  const trustedHosts = buildTrustedHostSet(options.allowedHosts);

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (secFetchSite === 'cross-site') {
      res.status(403).json({ error: 'csrf_cross_site_denied' });
      return;
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
      const originRaw = originHeader.trim();
      if (originRaw === 'null') {
        res.status(403).json({ error: 'csrf_origin_denied' });
        return;
      }
      const originHost = parseHostname(originRaw);
      if (!originHost || !trustedHosts.has(originHost)) {
        res.status(403).json({ error: 'csrf_origin_denied' });
        return;
      }
      next();
      return;
    }

    const refererHeader = req.headers.referer;
    if (typeof refererHeader === 'string' && refererHeader.trim().length > 0) {
      const refererHost = parseHostname(refererHeader.trim());
      if (!refererHost || !trustedHosts.has(refererHost)) {
        res.status(403).json({ error: 'csrf_referer_denied' });
        return;
      }
      next();
      return;
    }

    if (!hasAllowedCustomHeader(req)) {
      res.status(403).json({ error: 'csrf_header_required' });
      return;
    }

    next();
  };
}
