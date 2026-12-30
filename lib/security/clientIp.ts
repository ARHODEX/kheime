/**
 * Centralized, trusted-proxy-aware client IP extraction & validation for:
 *   Client -> ParsPack CDN -> Nginx -> Node.js
 *
 * Security & availability guarantees:
 * - `req.socket.remoteAddress` is treated as the direct TCP peer (Nginx/CDN), NOT blindly as the end user.
 * - Forwarded headers (X-Forwarded-For / X-Real-IP / ParsPack header) are ONLY trusted when the direct peer
 *   is in TRUSTED_PROXY_IPS (default: loopback 127.0.0.1, ::1).
 * - Official ParsPack CDN CIDRs (sourced from https://parspack.com/cdnips.txt into PARSPACK_TRUSTED_CIDRS env)
 *   are walked and skipped right-to-left together with internal proxies — NO unverified guessed CIDRs hardcoded.
 * - If a request arrives through an unconfirmed CDN edge IP (`clientIpVerified: false`), IP-based hard blocking
 *   is softened so legitimate users sharing a CDN edge IP are NEVER mass-blocked, while per-phone, per-session,
 *   and global budget limits remain strictly enforced.
 */

import crypto from 'crypto';
import net from 'net';
import type { Request } from 'express';

export type ClientIpSource =
  | 'socket'
  | 'parspack-header'
  | 'cf-connecting-ip'
  | 'x-real-ip'
  | 'x-forwarded-for'
  | 'cdn_edge_unverified'
  | 'unknown';

export interface ResolvedClientIp {
  ip: string;
  peerIp: string;
  source: ClientIpSource;
  trustedProxy: boolean;
  cdnHopDetected: boolean;
  /** True only when `ip` is reliably attributable to the real client (not a shared CDN edge or unverified hop). */
  clientIpVerified: boolean;
  spoofDetected: boolean;
  chain: string[];
}

function normalizeIp(raw: string | undefined | null): string {
  if (!raw) return '';
  let s = String(raw).trim();
  if (!s) return '';
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    if (end > 0) s = s.slice(1, end);
  } else if (net.isIPv4(s.split(':')[0] || '') && s.includes(':') && s.split(':').length === 2) {
    s = s.split(':')[0]!;
  }
  if (s.toLowerCase().startsWith('::ffff:')) {
    const v4 = s.slice(7);
    if (net.isIPv4(v4)) return v4;
  }
  return net.isIP(s) ? s.toLowerCase() : '';
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] || 0) << 24) >>> 0) +
    (((parts[1] || 0) << 16) >>> 0) +
    (((parts[2] || 0) << 8) >>> 0) +
    ((parts[3] || 0) >>> 0);
}

export function matchesIpOrCidr(ip: string, entry: string): boolean {
  const normIp = normalizeIp(ip);
  if (!normIp) return false;
  const trimmed = entry.trim().toLowerCase();
  if (!trimmed) return false;
  if (!trimmed.includes('/')) {
    return normIp === normalizeIp(trimmed);
  }
  const [rawNet, rawBits] = trimmed.split('/');
  const network = normalizeIp(rawNet);
  const bits = Number(rawBits);
  if (!network || !Number.isInteger(bits)) return false;

  if (net.isIPv4(normIp) && net.isIPv4(network)) {
    if (bits < 0 || bits > 32) return false;
    if (bits === 0) return true;
    const mask = (~((1 << (32 - bits)) - 1)) >>> 0;
    return (ipv4ToInt(normIp) & mask) === (ipv4ToInt(network) & mask);
  }
  if (net.isIPv6(normIp) && net.isIPv6(network)) {
    if (bits === 128) return normIp === network;
    // Expand IPv6 for accurate prefix matching
    const expand = (addr: string): bigint | null => {
      try {
        const [left, right] = addr.split('::');
        const lParts = left ? left.split(':').filter(Boolean) : [];
        const rParts = right !== undefined ? (right ? right.split(':').filter(Boolean) : []) : null;
        let full: string[];
        if (rParts === null) {
          full = lParts;
        } else {
          const fill = 8 - lParts.length - rParts.length;
          if (fill < 0) return null;
          full = [...lParts, ...Array(fill).fill('0'), ...rParts];
        }
        if (full.length !== 8) return null;
        return full.reduce((acc, part) => (acc << 16n) + BigInt(parseInt(part, 16)), 0n);
      } catch {
        return null;
      }
    };
    if (bits < 0 || bits > 128) return false;
    const a = expand(normIp);
    const b = expand(network);
    if (a === null || b === null) return false;
    if (bits === 0) return true;
    const shift = BigInt(128 - bits);
    return (a >> shift) === (b >> shift);
  }
  return false;
}

function parseList(envVal: string | undefined): string[] {
  if (!envVal) return [];
  return envVal
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const DEFAULT_TRUSTED_PROXIES = ['127.0.0.1', '::1'];
const PRIVATE_PROXY_CIDRS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

export function getTrustedProxyList(): string[] {
  const configured = parseList(process.env.TRUSTED_PROXY_IPS || process.env.TRUSTED_PROXY_CIDRS);
  const base = configured.length > 0 ? configured : [...DEFAULT_TRUSTED_PROXIES];
  if (process.env.TRUST_PRIVATE_PROXIES === 'true') {
    for (const cidr of PRIVATE_PROXY_CIDRS) {
      if (!base.includes(cidr)) base.push(cidr);
    }
  }
  return base;
}

/**
 * Official ParsPack CDN IP ranges from https://parspack.com/cdnips.txt
 * Must be supplied via PARSPACK_TRUSTED_CIDRS env var (no unverified hardcoded ranges).
 */
export function getParsPackTrustedCidrs(): string[] {
  return parseList(process.env.PARSPACK_TRUSTED_CIDRS);
}

export function isTrustedProxyIp(ip: string, trustedList?: string[]): boolean {
  const list = trustedList || getTrustedProxyList();
  return list.some((entry) => matchesIpOrCidr(ip, entry));
}

export function isParsPackCdnIp(ip: string, cdnList?: string[]): boolean {
  const list = cdnList || getParsPackTrustedCidrs();
  if (list.length === 0) return false;
  return list.some((entry) => matchesIpOrCidr(ip, entry));
}

function headerToString(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val.join(', ');
  return typeof val === 'string' ? val : '';
}

export interface ResolveClientIpOptions {
  trustedProxies?: string[];
  parspackCidrs?: string[];
  parspackClientIpHeader?: string;
  trustCfHeader?: boolean;
  cdnBehindProxy?: boolean;
}

/**
 * Resolve the authentic client IP along the ParsPack CDN -> Nginx -> Node.js chain.
 */
export function resolveClientIp(
  req: Pick<Request, 'headers' | 'socket' | 'ip'>,
  opts?: ResolveClientIpOptions,
): ResolvedClientIp {
  const trustedList = opts?.trustedProxies || getTrustedProxyList();
  const parspackCidrs = opts?.parspackCidrs || getParsPackTrustedCidrs();
  const allTrustedHops = [...trustedList, ...parspackCidrs];
  const cdnBehindProxy = opts?.cdnBehindProxy ?? process.env.CDN_BEHIND_PROXY === 'true';

  const peerIp = normalizeIp(req.socket?.remoteAddress) || '';
  const xffRaw = headerToString(req.headers?.['x-forwarded-for']);
  const xRealRaw = headerToString(req.headers?.['x-real-ip']);
  const cfRaw = headerToString(req.headers?.['cf-connecting-ip']);
  const ppHeaderName = (opts?.parspackClientIpHeader ?? process.env.PARSPACK_CLIENT_IP_HEADER ?? '').trim().toLowerCase();
  const ppRaw = ppHeaderName ? headerToString(req.headers?.[ppHeaderName]) : '';
  const hasForwardedHeaders = Boolean(xffRaw.trim() || xRealRaw.trim() || cfRaw.trim() || ppRaw.trim());

  const isPeerInternalProxy = peerIp ? isTrustedProxyIp(peerIp, trustedList) : false;
  const isPeerParsPack = peerIp ? isParsPackCdnIp(peerIp, parspackCidrs) : false;
  const trustedProxy = isPeerInternalProxy || isPeerParsPack;

  // 1) Direct connection from untrusted peer: ignore ALL forwarded headers!
  if (!trustedProxy) {
    return {
      ip: peerIp || 'unknown',
      peerIp: peerIp || 'unknown',
      source: peerIp ? 'socket' : 'unknown',
      trustedProxy: false,
      cdnHopDetected: false,
      clientIpVerified: Boolean(peerIp),
      spoofDetected: hasForwardedHeaders,
      chain: peerIp ? [peerIp] : [],
    };
  }

  const rawChain = xffRaw
    .split(',')
    .map((part) => normalizeIp(part))
    .filter(Boolean);

  const cdnHopDetected = isPeerParsPack || rawChain.some((hop) => isParsPackCdnIp(hop, parspackCidrs));

  // 2) Dedicated ParsPack header (only honored when peer is trusted Nginx or verified ParsPack edge)
  if (ppRaw.trim()) {
    const ppIp = normalizeIp(ppRaw);
    if (ppIp && !isParsPackCdnIp(ppIp, parspackCidrs) && !isTrustedProxyIp(ppIp, trustedList)) {
      return {
        ip: ppIp,
        peerIp,
        source: 'parspack-header',
        trustedProxy: true,
        cdnHopDetected: true,
        clientIpVerified: parspackCidrs.length > 0 || isPeerInternalProxy,
        spoofDetected: false,
        chain: [...rawChain, peerIp],
      };
    }
  }

  // 3) Optional explicit CF-Connecting-IP (only when TRUST_CF_CONNECTING_IP=true AND peer is trusted)
  const trustCf = opts?.trustCfHeader ?? process.env.TRUST_CF_CONNECTING_IP === 'true';
  if (trustCf && cfRaw.trim()) {
    const cfIp = normalizeIp(cfRaw);
    if (cfIp && !isTrustedProxyIp(cfIp, trustedList)) {
      return {
        ip: cfIp,
        peerIp,
        source: 'cf-connecting-ip',
        trustedProxy: true,
        cdnHopDetected,
        clientIpVerified: true,
        spoofDetected: false,
        chain: [...rawChain, peerIp],
      };
    }
  }

  // 4) Walk X-Forwarded-For RIGHT-TO-LEFT, skipping ONLY verified internal proxies & ParsPack CIDRs
  if (rawChain.length > 0) {
    let selected = '';
    for (let i = rawChain.length - 1; i >= 0; i--) {
      const hop = rawChain[i]!;
      const isHopTrusted = allTrustedHops.some((entry) => matchesIpOrCidr(hop, entry));
      if (!isHopTrusted) {
        selected = hop;
        break;
      }
    }

    // If all hops in XFF are CDN/proxy edges, the real client IP was NOT forwarded -> shared CDN edge!
    if (!selected) {
      return {
        ip: rawChain[0] || peerIp || 'unknown',
        peerIp,
        source: 'cdn_edge_unverified',
        trustedProxy: true,
        cdnHopDetected: true,
        clientIpVerified: false,
        spoofDetected: false,
        chain: [...rawChain, peerIp],
      };
    }

    // Detect if client prepended a spoofed IP to the left of the first untrusted hop
    const leftmost = rawChain[0]!;
    const spoofDetected =
      rawChain.length > 1 &&
      leftmost !== selected &&
      !allTrustedHops.some((entry) => matchesIpOrCidr(leftmost, entry));

    // When CDN_BEHIND_PROXY=true and official ParsPack CIDRs haven't been loaded yet,
    // treat the extracted hop as unverified so real users sharing a CDN edge aren't mass-blocked.
    const clientIpVerified = !(cdnBehindProxy && parspackCidrs.length === 0);

    return {
      ip: selected,
      peerIp,
      source: clientIpVerified ? 'x-forwarded-for' : 'cdn_edge_unverified',
      trustedProxy: true,
      cdnHopDetected,
      clientIpVerified,
      spoofDetected,
      chain: [...rawChain, peerIp],
    };
  }

  // 5) Fallback to X-Real-IP from trusted proxy
  if (xRealRaw.trim()) {
    const realIp = normalizeIp(xRealRaw);
    if (realIp) {
      const realIsEdge = isParsPackCdnIp(realIp, parspackCidrs) || isTrustedProxyIp(realIp, trustedList);
      if (realIsEdge) {
        return {
          ip: realIp,
          peerIp,
          source: 'cdn_edge_unverified',
          trustedProxy: true,
          cdnHopDetected: isParsPackCdnIp(realIp, parspackCidrs),
          clientIpVerified: false,
          spoofDetected: false,
          chain: [realIp, peerIp],
        };
      }
      const clientIpVerified = !(cdnBehindProxy && parspackCidrs.length === 0);
      return {
        ip: realIp,
        peerIp,
        source: clientIpVerified ? 'x-real-ip' : 'cdn_edge_unverified',
        trustedProxy: true,
        cdnHopDetected,
        clientIpVerified,
        spoofDetected: false,
        chain: [realIp, peerIp],
      };
    }
  }

  // 6) Direct connection from trusted proxy with NO forwarded headers
  return {
    ip: peerIp || 'unknown',
    peerIp: peerIp || 'unknown',
    source: isPeerParsPack ? 'cdn_edge_unverified' : peerIp ? 'socket' : 'unknown',
    trustedProxy: true,
    cdnHopDetected: isPeerParsPack,
    clientIpVerified: !isPeerParsPack,
    spoofDetected: false,
    chain: peerIp ? [peerIp] : [],
  };
}

/**
 * Shared keyGenerator for ALL express-rate-limit instances across the codebase.
 * Prevents spoofed X-Forwarded-For bypass AND avoids mass-blocking users on unverified CDN edges.
 */
export function trustedRateLimitKeyGenerator(req: Request): string {
  const info = resolveClientIp(req);
  if (info.clientIpVerified && info.ip !== 'unknown') {
    return info.ip;
  }
  const sid = (req as { sessionID?: string }).sessionID || '';
  const ua = String(req.headers['user-agent'] || '').slice(0, 120);
  const digest = crypto.createHash('sha256').update(`${info.ip}:${sid}:${ua}`).digest('hex').slice(0, 16);
  return `edge:${digest}`;
}

export function isIpBlocked(ip: string, overrideList?: string[]): boolean {
  const list = overrideList ?? parseList(process.env.OTP_IP_BLOCKLIST);
  if (list.length === 0 || !ip || ip === 'unknown') return false;
  return list.some((entry) => matchesIpOrCidr(ip, entry));
}

export function isIpAllowlisted(ip: string, overrideList?: string[]): boolean {
  const list = overrideList ?? parseList(process.env.OTP_IP_ALLOWLIST);
  if (list.length === 0 || !ip || ip === 'unknown') return false;
  return list.some((entry) => matchesIpOrCidr(ip, entry));
}

export function maskIpForDisplay(ip: string): string {
  const norm = normalizeIp(ip);
  if (!norm) return 'unknown';
  if (net.isIPv4(norm)) {
    const parts = norm.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.***`;
  }
  const segs = norm.split(':').filter(Boolean);
  return `${segs.slice(0, 3).join(':')}:****`;
}
