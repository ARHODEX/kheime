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
  for (const envUrl of [
    process.env.APP_URL,
    process.env.PUBLIC_URL,
    process.env.PUBLIC_APP_URL,
    process.env.SITE_URL,
  ]) {
    const trimmedUrl = String(envUrl || '').trim();
    if (trimmedUrl) {
      const h = parseHostname(trimmedUrl);
      if (h) set.add(h);
    }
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

function normalizeRequestHostname(req: Request): string | null {
  const rawHost = String(req.hostname || req.headers.host || '').trim().toLowerCase();
  if (!rawHost) return null;
  if (rawHost.startsWith('[')) {
    const end = rawHost.indexOf(']');
    return end > 0 ? rawHost.slice(0, end + 1) : rawHost;
  }
  return rawHost.split(':')[0] || null;
}

function isTrustedHostname(candidate: string | null, trustedHosts: Set<string>, reqHostname: string | null): boolean {
  if (!candidate) return false;
  if (trustedHosts.has(candidate)) return true;
  if (reqHostname && candidate === reqHostname) return true;
  return false;
}

/**
 * Centralized CSRF defense for mutating /api/admin/* requests.
 * - Rejects cross-site Sec-Fetch-Site headers.
 * - Validates Origin (or Referer fallback) against the explicit trusted host allowlist
 *   or an exact same-origin match with the server's request hostname (never trusts arbitrary X-Forwarded-Host).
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

    const reqHostname = normalizeRequestHostname(req);

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
      const originRaw = originHeader.trim();
      if (originRaw === 'null') {
        res.status(403).json({ error: 'csrf_origin_denied' });
        return;
      }
      const originHost = parseHostname(originRaw);
      if (!isTrustedHostname(originHost, trustedHosts, reqHostname)) {
        res.status(403).json({ error: 'csrf_origin_denied' });
        return;
      }
      next();
      return;
    }

    const refererHeader = req.headers.referer;
    if (typeof refererHeader === 'string' && refererHeader.trim().length > 0) {
      const refererHost = parseHostname(refererHeader.trim());
      if (!isTrustedHostname(refererHost, trustedHosts, reqHostname)) {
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
