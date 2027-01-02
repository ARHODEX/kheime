import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const execFileAsync = promisify(execFile);

const DOC_ID = 'vpn_proxy_config_v1';
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_PROFILES = 40;
const XRAY_LOCAL_SOCKS_PORT = 10808;
const XRAY_LOCAL_HTTP_PORT = 10809;

export type VpnProtocol = 'vless' | 'vmess' | 'trojan' | 'ss' | 'xray-json';

export type VpnPingResult = {
  ok: boolean;
  testedAt: number;
  host: string;
  port: number;
  resolvedIp?: string;
  probes: number;
  succeeded: number;
  lossPct: number;
  minMs?: number;
  avgMs?: number;
  maxMs?: number;
  jitterMs?: number;
  error?: string;
};

export type VpnProfileInternal = {
  id: string;
  name: string;
  protocol: VpnProtocol;
  host: string;
  port: number;
  network: string;
  security: string;
  sni?: string;
  alpn?: string;
  path?: string;
  flow?: string;
  method?: string;
  secret: string;
  rawType: 'uri' | 'json';
  createdAt: number;
  createdBy: string;
  lastPing?: VpnPingResult;
  outboundJson?: Record<string, unknown>;
};

export type VpnProfilePublic = Omit<VpnProfileInternal, 'secret' | 'outboundJson'> & {
  secretMasked: string;
  hasCustomOutbound: boolean;
};

export type VpnRoutingSettings = {
  routeAiApis: boolean;
  routeMessagingBots: boolean;
  routeExternalFetches: boolean;
  customProxyUrl?: string;
};

type VpnStoreDoc = {
  version: 1;
  updatedAt: number;
  profiles: VpnProfileInternal[];
  activeProfileId: string | null;
  routing: VpnRoutingSettings;
};

export type VpnRuntimeStatus = {
  xrayInstalled: boolean;
  xrayPath: string | null;
  xrayVersion: string | null;
  xrayRunning: boolean;
  localSocksUrl: string | null;
  localHttpUrl: string | null;
  activeProfileId: string | null;
  activeProxyEffectiveUrl: string | null;
  scopeNotice: string;
  lastError: string | null;
};

let xrayChild: ChildProcess | null = null;
let xrayLastError: string | null = null;
let cachedXrayProbe: { checkedAt: number; installed: boolean; path: string | null; version: string | null } | null = null;
let cachedDoc: VpnStoreDoc | null = null;

function cleanText(raw: unknown, maxLen = 120): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function hasDangerousShellChars(s: string): boolean {
  return /[`$;|<>\\\r\n]|\$\(/.test(s);
}

function maskSecret(secret: string): string {
  const s = String(secret || '');
  if (!s) return '—';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••${s.slice(-3)}`;
}

function isPrivateOrDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrDisallowedIpv6(ipRaw: string): boolean {
  const ip = ipRaw.toLowerCase().trim();
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrDisallowedIpv4(ip.slice(7));
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true;
  if (ip.startsWith('ff')) return true;
  return false;
}

export function isDisallowedHostSyntax(hostRaw: string): string | null {
  const host = cleanText(hostRaw, 253).replace(/^\[|\]$/g, '');
  if (!host) return 'آدرس سرور خالی است.';
  if (hasDangerousShellChars(host) || /\s/.test(host)) {
    return 'آدرس سرور شامل کاراکترهای غیرمجاز است.';
  }
  const low = host.toLowerCase();
  if (
    low === 'localhost' ||
    low.endsWith('.localhost') ||
    low.endsWith('.local') ||
    low.endsWith('.internal') ||
    low === 'metadata.google.internal' ||
    low === '169.254.169.254'
  ) {
    return 'آدرس‌های داخلی، محلی یا متادیتای ابری مجاز نیستند.';
  }
  const ipVer = net.isIP(host);
  if (ipVer === 4 && isPrivateOrDisallowedIpv4(host)) {
    return 'رنج IP خصوصی یا loopback مجاز نیست.';
  }
  if (ipVer === 6 && isPrivateOrDisallowedIpv6(host)) {
    return 'آدرس IPv6 خصوصی یا loopback مجاز نیست.';
  }
  if (ipVer === 0 && !/^[a-zA-Z0-9.-]+$/.test(host)) {
    return 'فرمت دامنه نامعتبر است.';
  }
  return null;
}

async function resolveAndValidatePublicHost(hostRaw: string): Promise<{ ip: string; family: 4 | 6 }> {
  const host = hostRaw.replace(/^\[|\]$/g, '');
  const syntaxErr = isDisallowedHostSyntax(host);
  if (syntaxErr) throw new Error(syntaxErr);

  const ipVer = net.isIP(host);
  if (ipVer === 4 || ipVer === 6) {
    return { ip: host, family: ipVer };
  }

  const resolved = await dns.lookup(host, { verbatim: true });
  if (resolved.family === 4 && isPrivateOrDisallowedIpv4(resolved.address)) {
    throw new Error('دامنه به یک IP داخلی یا مسدودشده اشاره می‌کند.');
  }
  if (resolved.family === 6 && isPrivateOrDisallowedIpv6(resolved.address)) {
    throw new Error('دامنه به یک IPv6 داخلی یا مسدودشده اشاره می‌کند.');
  }
  return { ip: resolved.address, family: resolved.family === 6 ? 6 : 4 };
}

function validatePort(portRaw: unknown): number {
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('پورت باید عددی بین ۱ تا ۶۵۵۳۵ باشد.');
  }
  return port;
}

function sanitizeCustomProxyUrl(raw: unknown): string | undefined {
  const s = cleanText(raw, 220);
  if (!s) return undefined;
  if (hasDangerousShellChars(s)) throw new Error('نشانی پراکسی شامل کاراکتر غیرمجاز است.');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error('نشانی پراکسی باید یک URL معتبر (مثل http:// یا socks5://) باشد.');
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol)) {
    throw new Error('فقط پروتکل‌های http، https و socks5 برای پراکسی مجاز هستند.');
  }
  if (!u.port) {
    throw new Error('پورت پراکسی باید مشخص باشد.');
  }
  validatePort(Number(u.port));
  return u.toString();
}

export function parseAndValidateVpnConfig(
  rawInput: string,
  customName?: string,
  actor = 'owner',
): VpnProfileInternal {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) throw new Error('متن کانفیگ یا لینک VPN خالی است.');
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_INPUT_BYTES) {
    throw new Error('حجم کانفیگ از حد مجاز (۶۴ کیلوبایت) بیشتر است.');
  }

  const now = Date.now();
  const id = `vpn_${crypto.randomBytes(6).toString('hex')}`;

  // JSON outbound configuration
  if (trimmed.startsWith('{')) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new Error('ساختار JSON معتبر نیست.');
    }
    const outbound =
      Array.isArray(parsed.outbounds) && parsed.outbounds[0] && typeof parsed.outbounds[0] === 'object'
        ? (parsed.outbounds[0] as Record<string, unknown>)
        : parsed;
    const proto = cleanText(outbound.protocol, 24).toLowerCase();
    if (!['vless', 'vmess', 'trojan', 'shadowsocks'].includes(proto)) {
      throw new Error('پروتکل خروجی JSON باید یکی از vless، vmess، trojan یا shadowsocks باشد.');
    }
    const settings = (outbound.settings || {}) as Record<string, unknown>;
    let host = '';
    let port = 0;
    let secret = '';

    if (proto === 'vless' || proto === 'vmess') {
      const vnext = Array.isArray(settings.vnext) ? (settings.vnext[0] as Record<string, unknown> | undefined) : undefined;
      host = cleanText(vnext?.address, 253);
      port = validatePort(vnext?.port);
      const users = Array.isArray(vnext?.users) ? (vnext?.users[0] as Record<string, unknown> | undefined) : undefined;
      secret = cleanText(users?.id, 128);
    } else {
      const servers = Array.isArray(settings.servers) ? (settings.servers[0] as Record<string, unknown> | undefined) : undefined;
      host = cleanText(servers?.address, 253);
      port = validatePort(servers?.port);
      secret = cleanText(servers?.password, 160);
    }

    const hostErr = isDisallowedHostSyntax(host);
    if (hostErr) throw new Error(hostErr);
    if (!secret) throw new Error('شناسه یا رمز عبور در کانفیگ JSON یافت نشد.');

    const stream = (outbound.streamSettings || {}) as Record<string, unknown>;
    const remark = cleanText(customName || parsed.remarks || outbound.tag || `${proto.toUpperCase()} ${host}`, 80);

    return {
      id,
      name: hasDangerousShellChars(remark) ? `${proto.toUpperCase()} ${host}` : remark,
      protocol: 'xray-json',
      host,
      port,
      network: cleanText(stream.network || 'tcp', 24),
      security: cleanText(stream.security || 'none', 24),
      secret,
      rawType: 'json',
      createdAt: now,
      createdBy: actor,
      outboundJson: outbound,
    };
  }

  // URI scheme links
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('vless://') || lower.startsWith('trojan://')) {
    const proto: VpnProtocol = lower.startsWith('vless://') ? 'vless' : 'trojan';
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error(`فرمت لینک ${proto}:// نامعتبر است.`);
    }
    const host = cleanText(url.hostname, 253);
    const hostErr = isDisallowedHostSyntax(host);
    if (hostErr) throw new Error(hostErr);
    const port = validatePort(url.port || (proto === 'trojan' ? 443 : 0));
    const secret = cleanText(decodeURIComponent(url.username || ''), 160);
    if (!secret || hasDangerousShellChars(secret)) {
      throw new Error(`شناسه/رمز عبور لینک ${proto} نامعتبر است.`);
    }
    const params = url.searchParams;
    const rawRemark = url.hash ? decodeURIComponent(url.hash.slice(1)) : '';
    const name = cleanText(customName || rawRemark || `${proto.toUpperCase()} • ${host}`, 80);
    const sni = cleanText(params.get('sni') || params.get('peer') || '', 160);
    if (sni && hasDangerousShellChars(sni)) throw new Error('مقدار SNI نامعتبر است.');

    return {
      id,
      name: hasDangerousShellChars(name) ? `${proto.toUpperCase()} • ${host}` : name,
      protocol: proto,
      host,
      port,
      network: cleanText(params.get('type') || params.get('net') || 'tcp', 24),
      security: cleanText(params.get('security') || (proto === 'trojan' ? 'tls' : 'none'), 24),
      ...(sni ? { sni } : {}),
      ...(params.get('alpn') ? { alpn: cleanText(params.get('alpn'), 80) } : {}),
      ...(params.get('path') ? { path: cleanText(params.get('path'), 160) } : {}),
      ...(params.get('flow') ? { flow: cleanText(params.get('flow'), 60) } : {}),
      secret,
      rawType: 'uri',
      createdAt: now,
      createdBy: actor,
    };
  }

  if (lower.startsWith('vmess://')) {
    const b64 = trimmed.slice('vmess://'.length).split('#')[0].trim();
    if (!/^[A-Za-z0-9+/=_-]+$/.test(b64)) {
      throw new Error('بخش base64 لینک vmess:// نامعتبر است.');
    }
    let decoded: Record<string, unknown>;
    try {
      const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
      const jsonStr = Buffer.from(normalized, 'base64').toString('utf8');
      decoded = JSON.parse(jsonStr) as Record<string, unknown>;
    } catch {
      throw new Error('رمزگشایی JSON داخل لینک vmess:// ناموفق بود.');
    }
    const host = cleanText(decoded.add, 253);
    const hostErr = isDisallowedHostSyntax(host);
    if (hostErr) throw new Error(hostErr);
    const port = validatePort(decoded.port);
    const secret = cleanText(decoded.id, 128);
    if (!secret || hasDangerousShellChars(secret)) {
      throw new Error('شناسه UUID داخل لینک vmess:// نامعتبر است.');
    }
    const name = cleanText(customName || decoded.ps || `VMess • ${host}`, 80);
    const sni = cleanText(decoded.sni || decoded.host || '', 160);
    if (sni && hasDangerousShellChars(sni)) throw new Error('مقدار SNI در VMess نامعتبر است.');

    return {
      id,
      name: hasDangerousShellChars(name) ? `VMess • ${host}` : name,
      protocol: 'vmess',
      host,
      port,
      network: cleanText(decoded.net || 'tcp', 24),
      security: cleanText(decoded.tls || 'none', 24),
      ...(sni ? { sni } : {}),
      ...(decoded.path ? { path: cleanText(decoded.path, 160) } : {}),
      secret,
      rawType: 'uri',
      createdAt: now,
      createdBy: actor,
    };
  }

  if (lower.startsWith('ss://')) {
    const body = trimmed.slice('ss://'.length);
    const hashIdx = body.indexOf('#');
    const rawRemark = hashIdx >= 0 ? decodeURIComponent(body.slice(hashIdx + 1)) : '';
    const mainPart = (hashIdx >= 0 ? body.slice(0, hashIdx) : body).split('?')[0].trim();

    let method = '';
    let secret = '';
    let host = '';
    let port = 0;

    if (mainPart.includes('@')) {
      const [userInfo, hostPort] = mainPart.split('@');
      let decodedInfo = '';
      try {
        decodedInfo = Buffer.from(userInfo.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      } catch {
        decodedInfo = decodeURIComponent(userInfo);
      }
      const sep = decodedInfo.indexOf(':');
      if (sep <= 0) throw new Error('اطلاعات رمزنگاری لینک ss:// نامعتبر است.');
      method = cleanText(decodedInfo.slice(0, sep), 40);
      secret = cleanText(decodedInfo.slice(sep + 1), 160);
      const hpMatch = hostPort.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
      if (!hpMatch) throw new Error('آدرس و پورت لینک ss:// نامعتبر است.');
      host = cleanText(hpMatch[1], 253);
      port = validatePort(hpMatch[2]);
    } else {
      let decodedAll = '';
      try {
        decodedAll = Buffer.from(mainPart.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      } catch {
        throw new Error('رمزگشایی لینک ss:// ناموفق بود.');
      }
      const m = decodedAll.match(/^([^:]+):(.+)@([^:]+):(\d+)$/);
      if (!m) throw new Error('ساختار لینک ss:// پشتیبانی نمی‌شود.');
      method = cleanText(m[1], 40);
      secret = cleanText(m[2], 160);
      host = cleanText(m[3], 253);
      port = validatePort(m[4]);
    }

    const hostErr = isDisallowedHostSyntax(host);
    if (hostErr) throw new Error(hostErr);
    const name = cleanText(customName || rawRemark || `SS • ${host}`, 80);

    return {
      id,
      name: hasDangerousShellChars(name) ? `SS • ${host}` : name,
      protocol: 'ss',
      host,
      port,
      network: 'tcp',
      security: 'none',
      method,
      secret,
      rawType: 'uri',
      createdAt: now,
      createdBy: actor,
    };
  }

  throw new Error('فقط لینک‌های vless://، vmess://، trojan://، ss:// یا کانفیگ JSON استاندارد Xray پذیرفته می‌شوند.');
}

export function maskProfileForClient(p: VpnProfileInternal): VpnProfilePublic {
  const { secret, outboundJson, ...rest } = p;
  return {
    ...rest,
    secretMasked: maskSecret(secret),
    hasCustomOutbound: Boolean(outboundJson),
  };
}

function buildXrayClientConfig(profile: VpnProfileInternal): Record<string, unknown> {
  let outbound: Record<string, unknown>;
  if (profile.outboundJson) {
    outbound = profile.outboundJson;
  } else if (profile.protocol === 'vless') {
    outbound = {
      tag: 'proxy',
      protocol: 'vless',
      settings: {
        vnext: [
          {
            address: profile.host,
            port: profile.port,
            users: [
              {
                id: profile.secret,
                encryption: 'none',
                ...(profile.flow ? { flow: profile.flow } : {}),
              },
            ],
          },
        ],
      },
      streamSettings: {
        network: profile.network || 'tcp',
        security: profile.security || 'none',
        ...(profile.security === 'tls' && profile.sni ? { tlsSettings: { serverName: profile.sni } } : {}),
        ...(profile.network === 'ws' ? { wsSettings: { path: profile.path || '/' } } : {}),
      },
    };
  } else if (profile.protocol === 'vmess') {
    outbound = {
      tag: 'proxy',
      protocol: 'vmess',
      settings: {
        vnext: [
          {
            address: profile.host,
            port: profile.port,
            users: [{ id: profile.secret, alterId: 0, security: 'auto' }],
          },
        ],
      },
      streamSettings: {
        network: profile.network || 'tcp',
        security: profile.security || 'none',
        ...(profile.security === 'tls' && profile.sni ? { tlsSettings: { serverName: profile.sni } } : {}),
        ...(profile.network === 'ws' ? { wsSettings: { path: profile.path || '/' } } : {}),
      },
    };
  } else if (profile.protocol === 'trojan') {
    outbound = {
      tag: 'proxy',
      protocol: 'trojan',
      settings: {
        servers: [{ address: profile.host, port: profile.port, password: profile.secret }],
      },
      streamSettings: {
        network: profile.network || 'tcp',
        security: profile.security || 'tls',
        ...(profile.sni ? { tlsSettings: { serverName: profile.sni } } : {}),
      },
    };
  } else {
    outbound = {
      tag: 'proxy',
      protocol: 'shadowsocks',
      settings: {
        servers: [
          {
            address: profile.host,
            port: profile.port,
            method: profile.method || 'aes-256-gcm',
            password: profile.secret,
          },
        ],
      },
    };
  }

  return {
    log: { loglevel: 'warning' },
    inbounds: [
      {
        tag: 'socks-in',
        listen: '127.0.0.1',
        port: XRAY_LOCAL_SOCKS_PORT,
        protocol: 'socks',
        settings: { auth: 'noauth', udp: false },
      },
      {
        tag: 'http-in',
        listen: '127.0.0.1',
        port: XRAY_LOCAL_HTTP_PORT,
        protocol: 'http',
      },
    ],
    outbounds: [outbound, { tag: 'direct', protocol: 'freedom' }],
  };
}

/**
 * Multi-probe real TCP handshake ping (never fakes latency).
 */
export async function pingVpnEndpoint(host: string, port: number, probes = 3): Promise<VpnPingResult> {
  const testedAt = Date.now();
  let resolved: { ip: string; family: 4 | 6 };
  try {
    resolved = await resolveAndValidatePublicHost(host);
  } catch (err) {
    return {
      ok: false,
      testedAt,
      host,
      port,
      probes,
      succeeded: 0,
      lossPct: 100,
      error: err instanceof Error ? err.message : 'اعتبارسنجی میزبان ناموفق بود.',
    };
  }

  const samples: number[] = [];
  let lastErr = '';

  for (let i = 0; i < probes; i++) {
    const t0 = Date.now();
    try {
      await new Promise<void>((res, rej) => {
        const sock = new net.Socket();
        let done = false;
        const finish = (err?: Error) => {
          if (done) return;
          done = true;
          sock.destroy();
          if (err) rej(err);
          else res();
        };
        sock.setTimeout(2500);
        sock.once('connect', () => finish());
        sock.once('timeout', () => finish(new Error('timeout')));
        sock.once('error', (e) => finish(e));
        sock.connect({ host: resolved.ip, port, family: resolved.family });
      });
      samples.push(Math.max(1, Date.now() - t0));
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'connect_failed';
    }
  }

  const succeeded = samples.length;
  const lossPct = Math.round(((probes - succeeded) / probes) * 100);
  if (succeeded === 0) {
    return {
      ok: false,
      testedAt,
      host,
      port,
      resolvedIp: resolved.ip,
      probes,
      succeeded: 0,
      lossPct: 100,
      error: lastErr === 'timeout' ? 'زمان اتصال TCP به پایان رسید (احتمالاً سرور فیلتر یا خاموش است).' : `خطای اتصال TCP: ${lastErr}`,
    };
  }

  const minMs = Math.min(...samples);
  const maxMs = Math.max(...samples);
  const avgMs = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
  const jitterMs = samples.length >= 2 ? Math.round(samples.slice(1).reduce((acc, v, i) => acc + Math.abs(v - samples[i]), 0) / (samples.length - 1)) : 0;

  return {
    ok: true,
    testedAt,
    host,
    port,
    resolvedIp: resolved.ip,
    probes,
    succeeded,
    lossPct,
    minMs,
    avgMs,
    maxMs,
    jitterMs,
  };
}

export async function detectXrayBinary(): Promise<{ installed: boolean; path: string | null; version: string | null }> {
  if (cachedXrayProbe && Date.now() - cachedXrayProbe.checkedAt < 60_000) {
    return {
      installed: cachedXrayProbe.installed,
      path: cachedXrayProbe.path,
      version: cachedXrayProbe.version,
    };
  }

  const candidates = ['/usr/local/bin/xray', '/usr/bin/xray', '/opt/xray/xray'];
  let foundPath: string | null = null;
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      foundPath = p;
      break;
    }
  }
  if (!foundPath) {
    try {
      const { stdout } = await execFileAsync('which', ['xray'], { timeout: 2000, shell: false });
      const line = String(stdout || '').trim().split('\n')[0];
      if (line && fs.existsSync(line)) foundPath = line;
    } catch {
      foundPath = null;
    }
  }

  let version: string | null = null;
  if (foundPath) {
    try {
      const { stdout } = await execFileAsync(foundPath, ['version'], { timeout: 2000, shell: false });
      version = String(stdout || '').trim().split('\n')[0]?.slice(0, 80) || null;
    } catch {
      version = null;
    }
  }

  cachedXrayProbe = {
    checkedAt: Date.now(),
    installed: Boolean(foundPath),
    path: foundPath,
    version,
  };
  return { installed: Boolean(foundPath), path: foundPath, version };
}

export async function loadVpnDoc(store: MontiboxDataStore): Promise<VpnStoreDoc> {
  if (cachedDoc) return cachedDoc;
  const raw = await store.loadAppDocument<Partial<VpnStoreDoc> | null>(DOC_ID);
  if (raw && typeof raw === 'object' && Array.isArray(raw.profiles)) {
    cachedDoc = {
      version: 1,
      updatedAt: Number(raw.updatedAt || Date.now()),
      profiles: raw.profiles,
      activeProfileId: raw.activeProfileId || null,
      routing: {
        routeAiApis: Boolean(raw.routing?.routeAiApis),
        routeMessagingBots: Boolean(raw.routing?.routeMessagingBots),
        routeExternalFetches: Boolean(raw.routing?.routeExternalFetches),
        ...(raw.routing?.customProxyUrl ? { customProxyUrl: raw.routing.customProxyUrl } : {}),
      },
    };
  } else {
    cachedDoc = {
      version: 1,
      updatedAt: Date.now(),
      profiles: [],
      activeProfileId: null,
      routing: {
        routeAiApis: true,
        routeMessagingBots: true,
        routeExternalFetches: false,
      },
    };
  }
  return cachedDoc;
}

async function saveVpnDoc(store: MontiboxDataStore, doc: VpnStoreDoc): Promise<void> {
  doc.updatedAt = Date.now();
  cachedDoc = doc;
  await store.saveAppDocument(DOC_ID, doc);
}

export async function addVpnProfile(
  store: MontiboxDataStore,
  rawInput: string,
  customName: string | undefined,
  actor: string,
): Promise<VpnProfilePublic> {
  const doc = await loadVpnDoc(store);
  if (doc.profiles.length >= MAX_PROFILES) {
    throw new Error(`حداکثر ${MAX_PROFILES} پروفایل VPN قابل ذخیره است.`);
  }
  const profile = parseAndValidateVpnConfig(rawInput, customName, actor);
  doc.profiles.unshift(profile);
  await saveVpnDoc(store, doc);
  return maskProfileForClient(profile);
}

export async function removeVpnProfile(store: MontiboxDataStore, id: string): Promise<boolean> {
  const doc = await loadVpnDoc(store);
  const idx = doc.profiles.findIndex((p) => p.id === id);
  if (idx < 0) return false;
  if (doc.activeProfileId === id) {
    await disconnectVpn(store);
  }
  doc.profiles.splice(idx, 1);
  await saveVpnDoc(store, doc);
  return true;
}

export async function pingAndSaveVpnProfile(store: MontiboxDataStore, id: string): Promise<VpnPingResult> {
  const doc = await loadVpnDoc(store);
  const profile = doc.profiles.find((p) => p.id === id);
  if (!profile) throw new Error('پروفایل VPN یافت نشد.');
  const result = await pingVpnEndpoint(profile.host, profile.port, 3);
  profile.lastPing = result;
  await saveVpnDoc(store, doc);
  return result;
}

export async function connectVpnProfile(
  store: MontiboxDataStore,
  profileId: string,
  dataDir: string,
): Promise<VpnRuntimeStatus> {
  const doc = await loadVpnDoc(store);
  const profile = doc.profiles.find((p) => p.id === profileId);
  if (!profile) throw new Error('پروفایل VPN یافت نشد.');

  const xray = await detectXrayBinary();
  if (!xray.installed || !xray.path) {
    xrayLastError = 'هسته Xray روی این سرور نصب نیست. در محیط فعلی تست پینگ واقعی TCP و اعتبارسنجی کانفیگ فعال است؛ برای تانل کامل روی VPS کافیست باینری xray نصب شود یا یک پراکسی محلی HTTP/SOCKS5 معرفی کنید.';
    throw new Error(xrayLastError);
  }

  // Confine generated config strictly inside <dataDir>/vpn/
  const baseDir = path.resolve(dataDir, 'vpn');
  const targetFile = path.resolve(baseDir, 'xray-active.json');
  if (!targetFile.startsWith(baseDir + path.sep)) {
    throw new Error('مسیر فایل تنظیمات Xray نامعتبر است.');
  }

  await fsp.mkdir(baseDir, { recursive: true });
  const cfg = buildXrayClientConfig(profile);
  await fsp.writeFile(targetFile, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });

  stopXrayProcess();

  xrayLastError = null;
  const child = spawn(xray.path, ['run', '-c', targetFile], {
    shell: false,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  xrayChild = child;

  let stderrTail = '';
  child.stderr?.on('data', (chunk) => {
    const line = String(chunk || '').trim();
    if (line) {
      stderrTail = `${stderrTail ? `${stderrTail}\n` : ''}${line}`.slice(-400);
      xrayLastError = line.slice(0, 200);
    }
  });

  const startupFailure = await new Promise<string | null>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      child.off('error', onEarlyError);
      child.off('exit', onEarlyExit);
    };
    const finish = (reason: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(reason);
    };
    const onEarlyError = (spawnErr: unknown) => {
      if (xrayChild === child) xrayChild = null;
      cachedXrayProbe = null;
      const msg = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
      xrayLastError = `خطا در اجرای هسته Xray: ${msg}`;
      finish(xrayLastError);
    };
    const onEarlyExit = (code: number | null) => {
      if (xrayChild === child) xrayChild = null;
      const detail = stderrTail ? ` (${stderrTail.split('\n')[0]})` : '';
      const msg =
        code && code !== 0
          ? `فرایند Xray با کد ${code} متوقف شد${detail}.`
          : `فرایند Xray بلافاصله بسته شد${detail}.`;
      xrayLastError = msg;
      finish(msg);
    };

    timer = setTimeout(() => finish(null), 300);
    child.once('error', onEarlyError);
    child.once('exit', onEarlyExit);
  });

  if (startupFailure) {
    throw new Error(startupFailure);
  }

  child.once('exit', (code) => {
    if (xrayChild === child) {
      xrayChild = null;
      if (code && code !== 0) {
        xrayLastError = `فرایند Xray با کد ${code} متوقف شد.`;
      }
    }
  });

  doc.activeProfileId = profile.id;
  await saveVpnDoc(store, doc);
  return getVpnRuntimeStatus(store);
}

export function stopXrayProcess(): void {
  if (xrayChild) {
    try {
      xrayChild.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    xrayChild = null;
  }
}

export async function disconnectVpn(store: MontiboxDataStore): Promise<VpnRuntimeStatus> {
  stopXrayProcess();
  const doc = await loadVpnDoc(store);
  doc.activeProfileId = null;
  xrayLastError = null;
  await saveVpnDoc(store, doc);
  return getVpnRuntimeStatus(store);
}

export async function updateVpnRoutingSettings(
  store: MontiboxDataStore,
  patch: Partial<VpnRoutingSettings>,
): Promise<VpnRoutingSettings> {
  const doc = await loadVpnDoc(store);
  const nextCustom =
    patch.customProxyUrl !== undefined ? sanitizeCustomProxyUrl(patch.customProxyUrl) : doc.routing.customProxyUrl;
  doc.routing = {
    routeAiApis: typeof patch.routeAiApis === 'boolean' ? patch.routeAiApis : doc.routing.routeAiApis,
    routeMessagingBots:
      typeof patch.routeMessagingBots === 'boolean' ? patch.routeMessagingBots : doc.routing.routeMessagingBots,
    routeExternalFetches:
      typeof patch.routeExternalFetches === 'boolean' ? patch.routeExternalFetches : doc.routing.routeExternalFetches,
    ...(nextCustom ? { customProxyUrl: nextCustom } : {}),
  };
  await saveVpnDoc(store, doc);
  return doc.routing;
}

export function getActiveOutboundProxyUrlSync(): string | null {
  if (xrayChild) return `http://127.0.0.1:${XRAY_LOCAL_HTTP_PORT}`;
  if (cachedDoc?.routing?.customProxyUrl) return cachedDoc.routing.customProxyUrl;
  return null;
}

export async function getVpnRuntimeStatus(store: MontiboxDataStore): Promise<VpnRuntimeStatus> {
  const doc = await loadVpnDoc(store);
  const xray = await detectXrayBinary();
  const running = Boolean(xrayChild && !xrayChild.killed);
  const activeProxyEffectiveUrl = running
    ? `http://127.0.0.1:${XRAY_LOCAL_HTTP_PORT}`
    : doc.routing.customProxyUrl || null;

  return {
    xrayInstalled: xray.installed,
    xrayPath: xray.path,
    xrayVersion: xray.version,
    xrayRunning: running,
    localSocksUrl: running ? `socks5://127.0.0.1:${XRAY_LOCAL_SOCKS_PORT}` : null,
    localHttpUrl: running ? `http://127.0.0.1:${XRAY_LOCAL_HTTP_PORT}` : null,
    activeProfileId: running ? doc.activeProfileId : null,
    activeProxyEffectiveUrl,
    scopeNotice:
      'این پراکسی صرفاً ترافیک خروجی سرور (مثل APIهای هوش مصنوعی، ربات‌ها و درخواست‌های خارجی) را عبور می‌دهد؛ ترافیک ورودی کاربران همچنان از طریق سرور میزبان/CDN دریافت می‌شود.',
    lastError: xrayLastError,
  };
}
