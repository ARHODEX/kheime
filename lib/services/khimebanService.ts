import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
} from './geminiSettings';
import { collectServerTelemetrySnapshot } from './serverTelemetryService';

export const KHIMEBAN_STATE_DOC_ID = 'khimeban_state';

export type KhimebanRole =
  | 'overview'
  | 'devops'
  | 'content'
  | 'seo'
  | 'growth'
  | 'analytics'
  | 'crm'
  | 'security';

export type KhimebanSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type KhimebanRecStatus = 'open' | 'resolved' | 'dismissed';

export interface KhimebanRecommendation {
  id: string;
  role: KhimebanRole;
  severity: KhimebanSeverity;
  title: string;
  summary: string;
  evidence: string[];
  actionHint: string;
  confidence: number;
  status: KhimebanRecStatus;
  createdAt: number;
  updatedAt: number;
  source: 'ai' | 'local_rule';
}

export interface KhimebanChatMessage {
  id: string;
  sender: 'admin' | 'khimeban';
  channel: 'admin_panel' | 'telegram';
  role?: KhimebanRole;
  text: string;
  createdAt: number;
  degraded?: boolean;
  citations?: string[];
}

export interface KhimebanConfig {
  enabled: boolean;
  dailyCallLimit: number;
  timeoutMs: number;
  autoDigestHours: number;
  securityAdvisoryOnly: true;
}

export interface KhimebanUsage {
  dayKey: string;
  callsToday: number;
  totalCalls: number;
  lastCallAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
}

export interface KhimebanStateDoc {
  version: 1;
  updatedAt: number;
  lastAuditAt: number | null;
  lastAuditRole: KhimebanRole | null;
  config: KhimebanConfig;
  usage: KhimebanUsage;
  recommendations: KhimebanRecommendation[];
  chatHistory: KhimebanChatMessage[];
}

export interface KhimebanRagContext {
  generatedAt: number;
  catalog: {
    totalTracks: number;
    uniqueArtists: number;
    uniqueAlbums: number;
    missingTitleEn: number;
    missingCover: number;
    lyricsSynced: number;
    lyricsPlain: number;
    lyricsMissing: number;
    lyricsQueuePending: number;
  };
  bilingual: {
    pendingIssues: number;
    fakeEnFlagged: number;
    verifiedOkCount: number;
  };
  users: {
    total: number;
    newLast1h: number;
    newLast6h: number;
    newLast24h: number;
    newLast7d: number;
    newLast30d: number;
    totalPlaysTracked: number;
    topPlatforms: Array<{ platform: string; count: number }>;
    recentUsers: Array<{ username: string; displayName: string; platform: string; createdAt: number }>;
    topUsers: Array<{ username: string; displayName: string; plays: number }>;
  };
  system: {
    cpuPercent: number | null;
    ramPercent: number | null;
    ramUsedMb: number | null;
    ramTotalMb: number | null;
    diskPercent: number | null;
    diskUsedGb: number | null;
    diskTotalGb: number | null;
    uptimeSec: number;
    activeStreams: number;
    topMemoryItems: Array<{ label: string; value: string }>;
    topDiskItems: Array<{ label: string; value: string }>;
  };
  incidents: {
    recentCount: number;
    samples: Array<{ type: string; message: string; at: number }>;
  };
  security: {
    openUserReports: number;
    failedLoginsRecent: number;
    likelyBotSignals: number;
    status: 'clean' | 'watch' | 'alert';
    notes: string[];
  };
  seo: {
    configured: boolean;
    hasTitle: boolean;
    hasDescription: boolean;
    hasCanonical: boolean;
  };
  nav: {
    namayehVisible: boolean;
    homeSectionCount: number;
  };
}

export type KhimebanDeps = {
  store: MontiboxDataStore;
  getMusicIndex: () => any[];
  getRecentIncidents?: () => Array<{ type?: string; message?: string; timestamp?: number }>;
  getRecentActivityLogs?: () => Array<{ action?: string; details?: string; timestamp?: number }>;
  getActiveStreamsCount?: () => number;
};

const MAX_RECS = 80;
const MAX_CHAT = 60;
const AUDIT_CACHE_TTL_MS = 5 * 60 * 1000;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultState(): KhimebanStateDoc {
  return {
    version: 1,
    updatedAt: 0,
    lastAuditAt: null,
    lastAuditRole: null,
    config: {
      enabled: true,
      dailyCallLimit: 40,
      timeoutMs: 28_000,
      autoDigestHours: 6,
      securityAdvisoryOnly: true,
    },
    usage: {
      dayKey: todayKey(),
      callsToday: 0,
      totalCalls: 0,
      lastCallAt: null,
      lastError: null,
      consecutiveFailures: 0,
      circuitOpenUntil: null,
    },
    recommendations: [],
    chatHistory: [],
  };
}

function sanitizeText(raw: unknown, max = 600): string {
  return String(raw ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim()
    .slice(0, max);
}

function computeCircuitCooldownMs(failures: number): number {
  if (failures <= 2) return 0;
  if (failures === 3) return 2 * 60 * 1000;
  if (failures === 4) return 5 * 60 * 1000;
  if (failures === 5) return 15 * 60 * 1000;
  return 30 * 60 * 1000;
}

const VALID_ROLES = new Set<KhimebanRole>([
  'overview',
  'devops',
  'content',
  'seo',
  'growth',
  'analytics',
  'crm',
  'security',
]);

const VALID_SEVERITIES = new Set<KhimebanSeverity>(['info', 'low', 'medium', 'high', 'critical']);

const ROLE_LABELS_FA: Record<KhimebanRole, string> = {
  overview: 'همه‌جانبه',
  devops: 'DevOps و سرور',
  content: 'محتوا و کاتالوگ',
  seo: 'سئو و کشف‌پذیری',
  growth: 'رشد و مارکتینگ',
  analytics: 'تحلیل رفتار کاربر',
  crm: 'CRM و نگهداشت',
  security: 'دژبان امنیتی',
};

const KHIMEBAN_SYSTEM_INSTRUCTION = `You are "خیمه‌بان" (KhimeBan), the independent, read-only AI Operations Assistant for Khime (Persian Shia/Islamic audio streaming platform).
STRICT RULES:
1. Ground EVERY number, warning, and recommendation strictly in the provided Khime RAG JSON snapshot. NEVER invent users, plays, errors, revenue, or files.
2. Always respond in clear, concise, dignified, actionable Persian (standard ی/ک and ZWNJ).
3. Security ("دژبان") is STRICTLY READ-ONLY ADVISORY: distinguish real security risks from likely bots/noise/false positives, and never claim you modified code, blocked IPs, or deleted user data.
4. Prioritize low-token, high-impact recommendations with real evidence values from the snapshot.
5. Keep output crisp and structured according to the requested JSON schema.`;

export class KhimebanService {
  private readonly deps: KhimebanDeps;
  private readonly auditCache = new Map<string, { at: number; recs: KhimebanRecommendation[]; summary: string }>();
  private stateCache: KhimebanStateDoc | null = null;

  constructor(deps: KhimebanDeps) {
    this.deps = deps;
  }

  private async loadState(): Promise<KhimebanStateDoc> {
    if (this.stateCache) return this.stateCache;
    try {
      const raw = await this.deps.store.loadAppDocument<Partial<KhimebanStateDoc> | null>(KHIMEBAN_STATE_DOC_ID);
      const def = defaultState();
      if (!raw || typeof raw !== 'object') {
        this.stateCache = def;
        return def;
      }
      const u = raw.usage || def.usage;
      const dKey = todayKey();
      const usage: KhimebanUsage = {
        dayKey: dKey,
        callsToday: u.dayKey === dKey ? Math.max(0, Number(u.callsToday) || 0) : 0,
        totalCalls: Math.max(0, Number(u.totalCalls) || 0),
        lastCallAt: u.lastCallAt ? Number(u.lastCallAt) : null,
        lastError: u.lastError ? String(u.lastError).slice(0, 240) : null,
        consecutiveFailures: Math.max(0, Number(u.consecutiveFailures) || 0),
        circuitOpenUntil: u.circuitOpenUntil ? Number(u.circuitOpenUntil) : null,
      };
      const c = raw.config || def.config;
      const state: KhimebanStateDoc = {
        version: 1,
        updatedAt: Number(raw.updatedAt || 0),
        lastAuditAt: raw.lastAuditAt ? Number(raw.lastAuditAt) : null,
        lastAuditRole: raw.lastAuditRole && VALID_ROLES.has(raw.lastAuditRole) ? raw.lastAuditRole : null,
        config: {
          enabled: c.enabled !== false,
          dailyCallLimit: Math.max(5, Math.min(200, Math.round(Number(c.dailyCallLimit) || 40))),
          timeoutMs: Math.max(10_000, Math.min(60_000, Math.round(Number(c.timeoutMs) || 28_000))),
          autoDigestHours: Math.max(1, Math.min(48, Math.round(Number(c.autoDigestHours) || 6))),
          securityAdvisoryOnly: true,
        },
        usage,
        recommendations: Array.isArray(raw.recommendations) ? raw.recommendations.slice(0, MAX_RECS) : [],
        chatHistory: Array.isArray(raw.chatHistory) ? raw.chatHistory.slice(-MAX_CHAT) : [],
      };
      this.stateCache = state;
      return state;
    } catch {
      const def = defaultState();
      this.stateCache = def;
      return def;
    }
  }

  private async saveState(state: KhimebanStateDoc): Promise<void> {
    state.updatedAt = Date.now();
    if (state.recommendations.length > MAX_RECS) {
      state.recommendations = state.recommendations.slice(0, MAX_RECS);
    }
    if (state.chatHistory.length > MAX_CHAT) {
      state.chatHistory = state.chatHistory.slice(-MAX_CHAT);
    }
    this.stateCache = state;
    await this.deps.store.saveAppDocument(KHIMEBAN_STATE_DOC_ID, state).catch(() => undefined);
  }

  async buildRagContext(): Promise<KhimebanRagContext> {
    const now = Date.now();
    const musicIndex = this.deps.getMusicIndex() || [];

    const artistsSet = new Set<string>();
    const albumsSet = new Set<string>();
    let missingTitleEn = 0;
    let missingCover = 0;
    for (const t of musicIndex) {
      if (!t || typeof t !== 'object') continue;
      const art = String(t.artist || '').trim();
      if (art) artistsSet.add(art.toLowerCase());
      const alb = String(t.album || t.albumEn || '').trim();
      if (alb) albumsSet.add(`${art.toLowerCase()}::${alb.toLowerCase()}`);
      if (!String(t.titleEn || '').trim() && !/^[a-z0-9\s\-_.'()]+$/i.test(String(t.title || ''))) {
        missingTitleEn += 1;
      }
      if (!t.hasCover) missingCover += 1;
    }

    const [lyricsDoc, lyricsQueue, bilingualDoc, seoDoc, curationDoc, reportsDoc] = await Promise.all([
      this.deps.store.loadAppDocument<any>('lyrics').catch(() => null),
      this.deps.store.loadAppDocument<any>('lyrics_review_queue').catch(() => null),
      this.deps.store.loadAppDocument<any>('bilingual_ai_audit').catch(() => null),
      this.deps.store.loadAppDocument<any>('seo_settings').catch(() => null),
      this.deps.store.loadAppDocument<any>('home_explore_curation').catch(() => null),
      this.deps.store.loadAppDocument<any>('user_reports').catch(() => null),
    ]);

    const lyricsEntries = (lyricsDoc?.entries && typeof lyricsDoc.entries === 'object') ? lyricsDoc.entries : {};
    let lyricsSynced = 0;
    let lyricsPlain = 0;
    for (const val of Object.values(lyricsEntries) as Array<any>) {
      if (!val || typeof val !== 'object') continue;
      if (val.kind === 'synced' || (Array.isArray(val.syncedLines) && val.syncedLines.length > 0)) {
        lyricsSynced += 1;
      } else if (String(val.text || '').trim()) {
        lyricsPlain += 1;
      }
    }
    const lyricsMissing = Math.max(0, musicIndex.length - lyricsSynced - lyricsPlain);
    const lyricsQueuePending = Array.isArray(lyricsQueue?.items) ? lyricsQueue.items.length : 0;

    const bilingualItems = Array.isArray(bilingualDoc?.items) ? bilingualDoc.items : [];
    const pendingIssues = bilingualItems.filter((i: any) => i?.status === 'pending' && i?.verdict !== 'ok').length;
    const fakeEnFlagged = bilingualItems.filter((i: any) => i?.status !== 'rejected' && i?.isExistingEnFake).length;
    const verifiedOkCount = bilingualDoc?.verifiedHashes ? Object.keys(bilingualDoc.verifiedHashes).length : 0;

    // Real user stats
    const usernames = await this.deps.store.listUsernames().catch(() => [] as string[]);
    const h1 = now - 3600_000;
    const h6 = now - 6 * 3600_000;
    const h24 = now - 24 * 3600_000;
    const d7 = now - 7 * 86400_000;
    const d30 = now - 30 * 86400_000;
    let newLast1h = 0;
    let newLast6h = 0;
    let newLast24h = 0;
    let newLast7d = 0;
    let newLast30d = 0;
    let totalPlaysTracked = 0;
    const platformMap = new Map<string, number>();
    const recentUsers: Array<{ username: string; displayName: string; platform: string; createdAt: number }> = [];
    const topUsers: Array<{ username: string; displayName: string; plays: number }> = [];

    const maxInspect = Math.min(usernames.length, 400);
    for (let i = 0; i < maxInspect; i += 1) {
      const row = await this.deps.store.getUserRow(usernames[i]).catch(() => null);
      if (!row) continue;
      const prof = (row.profile || {}) as Record<string, unknown>;
      const createdAt = Number(prof.createdAt || prof.joinedAt || (row as any).createdAt || 0);
      const platform = String(prof.signupPlatform || prof.platform || 'وب').trim().slice(0, 32) || 'وب';
      platformMap.set(platform, (platformMap.get(platform) || 0) + 1);
      if (createdAt >= h1) newLast1h += 1;
      if (createdAt >= h6) newLast6h += 1;
      if (createdAt >= h24) newLast24h += 1;
      if (createdAt >= d7) newLast7d += 1;
      if (createdAt >= d30) newLast30d += 1;
      const displayName = String(prof.displayName || prof.stageName || row.username).trim().slice(0, 48);
      if (createdAt > 0) {
        recentUsers.push({ username: row.username, displayName, platform, createdAt });
      }
      const statsObj = (row as any).stats || {};
      const playHistoryCount = Array.isArray((row as any).playHistory) ? (row as any).playHistory.length : 0;
      const plays = Math.max(Number(statsObj.totalPlays || prof.totalPlays || 0), playHistoryCount);
      if (plays > 0) {
        totalPlaysTracked += plays;
        topUsers.push({ username: row.username, displayName, plays });
      }
    }
    recentUsers.sort((a, b) => b.createdAt - a.createdAt);
    topUsers.sort((a, b) => b.plays - a.plays);

    // Real server telemetry
    const telemetry = await collectServerTelemetrySnapshot().catch(() => null);
    const ram = (telemetry as any)?.memory || {};
    const disk = (telemetry as any)?.disk || {};
    const cpu = (telemetry as any)?.cpu || {};
    const topMemoryItems: Array<{ label: string; value: string }> = [];
    if (Array.isArray((telemetry as any)?.memoryBreakdown)) {
      for (const b of (telemetry as any).memoryBreakdown.slice(0, 4)) {
        topMemoryItems.push({
          label: String(b.label || b.name || 'نامشخص'),
          value: `${Math.round(Number(b.usedMb || b.mb || 0))} MB`,
        });
      }
    }
    const topDiskItems: Array<{ label: string; value: string }> = [];
    if (Array.isArray((telemetry as any)?.diskBreakdown)) {
      for (const b of (telemetry as any).diskBreakdown.slice(0, 4)) {
        topDiskItems.push({
          label: String(b.label || b.name || 'نامشخص'),
          value: `${Number(b.usedGb || b.gb || 0).toFixed(1)} GB`,
        });
      }
    }

    const rawIncidents = this.deps.getRecentIncidents?.() || [];
    const recentIncidents = rawIncidents.slice(0, 6).map((inc) => ({
      type: String(inc?.type || 'error').slice(0, 40),
      message: String(inc?.message || '').slice(0, 140),
      at: Number(inc?.timestamp || 0),
    }));

    const rawLogs = this.deps.getRecentActivityLogs?.() || [];
    const failedLoginsRecent = rawLogs.filter((l) => /fail|invalid|401|403|blocked|rate/i.test(`${l.action || ''} ${l.details || ''}`)).length;
    const reportsList = Array.isArray(reportsDoc?.items) ? reportsDoc.items : Array.isArray(reportsDoc) ? reportsDoc : [];
    const openUserReports = reportsList.filter((r: any) => !r?.status || r.status === 'open' || r.status === 'pending').length;
    const likelyBotSignals = rawLogs.filter((l) => /bot|crawler|scan|probe|wp-admin|\.env/i.test(`${l.action || ''} ${l.details || ''}`)).length;

    const secNotes: string[] = [];
    let secStatus: 'clean' | 'watch' | 'alert' = 'clean';
    if (failedLoginsRecent >= 15) {
      secStatus = 'alert';
      secNotes.push(`افزایش تلاش‌های ورود ناموفق یا محدودشده (${failedLoginsRecent} مورد اخیر)`);
    } else if (failedLoginsRecent >= 5) {
      secStatus = 'watch';
      secNotes.push(`${failedLoginsRecent} خطای احراز هویت اخیر ثبت شده — پایش توصیه می‌شود`);
    }
    if (likelyBotSignals > 0) {
      secNotes.push(`${likelyBotSignals} درخواست مشکوک به اسکن خودکار/ربات شناسایی شد (احتمالاً نویز عمومی اینترنت)`);
    }
    if (openUserReports > 0) {
      if (secStatus === 'clean') secStatus = 'watch';
      secNotes.push(`${openUserReports} گزارش باز کاربر منتظر بررسی ادمین`);
    }
    if (!secNotes.length) {
      secNotes.push('نشانه بحرانی امنیتی در داده‌های فعلی دیده نشد.');
    }

    return {
      generatedAt: now,
      catalog: {
        totalTracks: musicIndex.length,
        uniqueArtists: artistsSet.size,
        uniqueAlbums: albumsSet.size,
        missingTitleEn,
        missingCover,
        lyricsSynced,
        lyricsPlain,
        lyricsMissing,
        lyricsQueuePending,
      },
      bilingual: {
        pendingIssues,
        fakeEnFlagged,
        verifiedOkCount,
      },
      users: {
        total: usernames.length,
        newLast1h,
        newLast6h,
        newLast24h,
        newLast7d,
        newLast30d,
        totalPlaysTracked,
        topPlatforms: Array.from(platformMap.entries())
          .map(([platform, count]) => ({ platform, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5),
        recentUsers: recentUsers.slice(0, 8),
        topUsers: topUsers.slice(0, 6),
      },
      system: {
        cpuPercent: Number.isFinite(Number(cpu.usagePercent ?? (telemetry as any)?.cpuPercent))
          ? Math.round(Number(cpu.usagePercent ?? (telemetry as any)?.cpuPercent))
          : null,
        ramPercent: Number.isFinite(Number(ram.usedPercent ?? (telemetry as any)?.memoryPercent))
          ? Math.round(Number(ram.usedPercent ?? (telemetry as any)?.memoryPercent))
          : null,
        ramUsedMb: Number.isFinite(Number(ram.usedMb)) ? Math.round(Number(ram.usedMb)) : null,
        ramTotalMb: Number.isFinite(Number(ram.totalMb)) ? Math.round(Number(ram.totalMb)) : null,
        diskPercent: Number.isFinite(Number(disk.usedPercent ?? (telemetry as any)?.diskPercent))
          ? Math.round(Number(disk.usedPercent ?? (telemetry as any)?.diskPercent))
          : null,
        diskUsedGb: Number.isFinite(Number(disk.usedGb)) ? Number(Number(disk.usedGb).toFixed(1)) : null,
        diskTotalGb: Number.isFinite(Number(disk.totalGb)) ? Number(Number(disk.totalGb).toFixed(1)) : null,
        uptimeSec: Math.round(process.uptime()),
        activeStreams: this.deps.getActiveStreamsCount?.() ?? 0,
        topMemoryItems,
        topDiskItems,
      },
      incidents: {
        recentCount: rawIncidents.length,
        samples: recentIncidents,
      },
      security: {
        openUserReports,
        failedLoginsRecent,
        likelyBotSignals,
        status: secStatus,
        notes: secNotes,
      },
      seo: {
        configured: Boolean(seoDoc && typeof seoDoc === 'object'),
        hasTitle: Boolean(seoDoc?.siteTitle || seoDoc?.title),
        hasDescription: Boolean(seoDoc?.description || seoDoc?.metaDescription),
        hasCanonical: Boolean(seoDoc?.canonicalUrl || seoDoc?.siteUrl),
      },
      nav: {
        namayehVisible: curationDoc?.navVisibility?.namayeh === true,
        homeSectionCount: Array.isArray(curationDoc?.homeSections) ? curationDoc.homeSections.length : 8,
      },
    };
  }

  private buildLocalFallbackRecommendations(rag: KhimebanRagContext, role: KhimebanRole): KhimebanRecommendation[] {
    const now = Date.now();
    const out: KhimebanRecommendation[] = [];
    const push = (
      r: KhimebanRole,
      severity: KhimebanSeverity,
      title: string,
      summary: string,
      evidence: string[],
      actionHint: string,
    ) => {
      if (role !== 'overview' && role !== r) return;
      const id = 'local_' + crypto.createHash('sha1').update(`${r}:${title}`).digest('hex').slice(0, 12);
      out.push({
        id,
        role: r,
        severity,
        title,
        summary,
        evidence,
        actionHint,
        confidence: 95,
        status: 'open',
        createdAt: now,
        updatedAt: now,
        source: 'local_rule',
      });
    };

    if ((rag.system.ramPercent ?? 0) >= 85 || (rag.system.diskPercent ?? 0) >= 85) {
      push(
        'devops',
        'high',
        'فشار منابع سرور (RAM / دیسک)',
        'مصرف منابع سرور از آستانه ایمن عبور کرده است.',
        [
          `RAM: ${rag.system.ramPercent ?? '—'}%`,
          `Disk: ${rag.system.diskPercent ?? '—'}%`,
          `CPU: ${rag.system.cpuPercent ?? '—'}%`,
        ],
        'در تب نظارت سرور، مصرف نواها، بکاپ‌ها و فایل‌های موقت را بررسی کنید.',
      );
    }

    if (rag.catalog.lyricsQueuePending > 0) {
      push(
        'content',
        'medium',
        `${rag.catalog.lyricsQueuePending.toLocaleString('fa-IR')} لیریکس منتظر تأیید در صف`,
        'نتایج اسکن خودکار پیش از ذخیره نهایی منتظر بازبینی شما هستند.',
        [`صف تأیید: ${rag.catalog.lyricsQueuePending}`, `نواهای بدون متن: ${rag.catalog.lyricsMissing}`],
        'از بخش «شعر و متن ← صف تأیید لیریکس» موارد قوی را تأیید و نامطابق‌ها را حذف کنید.',
      );
    }

    if (rag.catalog.missingCover > 0 || rag.catalog.missingTitleEn > 0) {
      push(
        'content',
        'low',
        'تکمیل متادیتای انگلیسی و کاور نواها',
        'تکمیل عنوان انگلیسی باعث کشف دقیق‌تر لیریکس و بهبود سئوی دوزبانه می‌شود.',
        [`فاقد عنوان انگلیسی: ${rag.catalog.missingTitleEn}`, `فاقد کاور: ${rag.catalog.missingCover}`],
        'در بخش دوزبانه‌سازی و کتابخانه نواها، عنوان‌های ناقص را تکمیل کنید.',
      );
    }

    if (!rag.seo.hasDescription || !rag.seo.hasCanonical) {
      push(
        'seo',
        'medium',
        'نقص اطلاعات پایه سئو',
        'توضیحات متا یا آدرس canonical در تنظیمات سئو کامل نیست.',
        [`عنوان سئو: ${rag.seo.hasTitle ? 'دارد' : 'ناقص'}`, `توضیحات: ${rag.seo.hasDescription ? 'دارد' : 'ناقص'}`],
        'از تب «سئو و گوگل» توضیحات و دامنه اصلی سایت را تکمیل کنید.',
      );
    }

    if (rag.security.status !== 'clean') {
      push(
        'security',
        rag.security.status === 'alert' ? 'high' : 'medium',
        'پایش دژبان: رویدادهای نیازمند توجه',
        'رویدادهای امنیتی به‌صورت فقط-خواندنی بررسی شدند و هیچ تغییری خودکار اعمال نشده است.',
        rag.security.notes,
        'لاگ‌های فعالیت و گزارش‌های کاربران را بررسی کنید.',
      );
    }

    if (rag.bilingual.fakeEnFlagged > 0) {
      push(
        'growth',
        'low',
        `اصلاح ${rag.bilingual.fakeEnFlagged.toLocaleString('fa-IR')} عنوان انگلیسی نامطابق`,
        'اصلاح عنوان‌های انگلیسی اشتباه، کیفیت جستجو و اشتراک‌گذاری را بالا می‌برد.',
        [`EN فیک پرچم‌شده: ${rag.bilingual.fakeEnFlagged}`, `مسائل باز: ${rag.bilingual.pendingIssues}`],
        'در تب «هوش مصنوعی (Gemini) ← نتایج ممیزی» تغییرات را بررسی و اعمال کنید.',
      );
    }

    return out;
  }

  private checkCallAllowed(state: KhimebanStateDoc): { ok: true; apiKey: string } | { ok: false; reason: string } {
    if (!state.config.enabled) {
      return { ok: false, reason: 'خیمه‌بان در تنظیمات غیرفعال است.' };
    }
    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return { ok: false, reason: 'کلید GEMINI_API_KEY روی سرور تنظیم نشده است (حالت تحلیل محلی فعال است).' };
    }
    const now = Date.now();
    if (state.usage.circuitOpenUntil && state.usage.circuitOpenUntil > now) {
      const waitSec = Math.ceil((state.usage.circuitOpenUntil - now) / 1000);
      return {
        ok: false,
        reason: `مدارشکن حفاظتی خیمه‌بان فعال است (تلاش مجدد تا ${waitSec} ثانیه دیگر). سایت بدون اختلال کار می‌کند.`,
      };
    }
    if (state.usage.dayKey !== todayKey()) {
      state.usage.dayKey = todayKey();
      state.usage.callsToday = 0;
    }
    if (state.usage.callsToday >= state.config.dailyCallLimit) {
      return { ok: false, reason: `سقف روزانه درخواست‌های خیمه‌بان (${state.config.dailyCallLimit}) پر شده است.` };
    }
    return { ok: true, apiKey };
  }

  private async callGeminiJson<T>(
    state: KhimebanStateDoc,
    apiKey: string,
    inputObj: unknown,
    schema: Record<string, unknown>,
    tag: string,
  ): Promise<T> {
    const geminiCfg = await getEffectiveGeminiConfig().catch(() => null);
    const model = geminiCfg?.model || 'gemini-helium';
    const thinkingLevel = normalizeThinkingLevelForModel(model, 'low');
    const timeoutMs = Math.max(10_000, Math.min(60_000, state.config.timeoutMs || 28_000));

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: timeoutMs,
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const interactionPromise = ai.interactions.create({
        model,
        system_instruction: KHIMEBAN_SYSTEM_INSTRUCTION,
        input: JSON.stringify(inputObj),
        generation_config: { thinking_level: thinkingLevel },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout_${timeoutMs}ms`)), timeoutMs + 1500);
        if (typeof (timer as NodeJS.Timeout).unref === 'function') (timer as NodeJS.Timeout).unref();
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const durationMs = Date.now() - started;
      const rawText = String((interaction as { output_text?: string | null })?.output_text || '').trim();
      if (!rawText) throw new Error('empty_ai_output');

      let parsed: T;
      try {
        parsed = JSON.parse(rawText) as T;
      } catch {
        const m = rawText.match(/\{[\s\S]*\}/);
        if (!m) throw new Error('invalid_json_ai_output');
        parsed = JSON.parse(m[0]) as T;
      }

      state.usage.callsToday += 1;
      state.usage.totalCalls += 1;
      state.usage.lastCallAt = Date.now();
      state.usage.lastError = null;
      state.usage.consecutiveFailures = 0;
      state.usage.circuitOpenUntil = null;
      await this.saveState(state);

      recordGeminiTranslationUsage({
        model,
        thinkingLevel,
        sourceTitle: `[khimeban:${tag}]`,
        resultTitle: 'ok',
        status: 'ok',
        durationMs,
      });

      return parsed;
    } catch (err) {
      const durationMs = Date.now() - started;
      const msg = err instanceof Error ? err.message : String(err);
      state.usage.consecutiveFailures += 1;
      state.usage.lastError = msg.slice(0, 220);
      const cooldown = computeCircuitCooldownMs(state.usage.consecutiveFailures);
      if (cooldown > 0) {
        state.usage.circuitOpenUntil = Date.now() + cooldown;
      }
      await this.saveState(state);

      recordGeminiTranslationUsage({
        model,
        thinkingLevel,
        sourceTitle: `[khimeban:${tag}]`,
        status: /timeout|abort/i.test(msg) ? 'timeout' : 'error',
        durationMs,
        error: msg.slice(0, 200),
      });
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async getStatusPayload() {
    const [state, rag] = await Promise.all([this.loadState(), this.buildRagContext()]);
    const now = Date.now();
    const circuitOpen = Boolean(state.usage.circuitOpenUntil && state.usage.circuitOpenUntil > now);
    const keyConfigured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
    return {
      keyConfigured,
      circuitOpen,
      circuitRetryInSec: circuitOpen && state.usage.circuitOpenUntil ? Math.ceil((state.usage.circuitOpenUntil - now) / 1000) : 0,
      config: state.config,
      usage: state.usage,
      lastAuditAt: state.lastAuditAt,
      lastAuditRole: state.lastAuditRole,
      recommendations: state.recommendations,
      chatHistory: state.chatHistory.slice(-40),
      rag,
      roles: Object.entries(ROLE_LABELS_FA).map(([id, label]) => ({ id, label })),
    };
  }

  async updateConfig(patch: Partial<KhimebanConfig>): Promise<KhimebanConfig> {
    const state = await this.loadState();
    if (patch.enabled !== undefined) state.config.enabled = Boolean(patch.enabled);
    if (patch.dailyCallLimit !== undefined) {
      state.config.dailyCallLimit = Math.max(5, Math.min(200, Math.round(Number(patch.dailyCallLimit) || 40)));
    }
    if (patch.timeoutMs !== undefined) {
      state.config.timeoutMs = Math.max(10_000, Math.min(60_000, Math.round(Number(patch.timeoutMs) || 28_000)));
    }
    if (patch.autoDigestHours !== undefined) {
      state.config.autoDigestHours = Math.max(1, Math.min(48, Math.round(Number(patch.autoDigestHours) || 6)));
    }
    state.config.securityAdvisoryOnly = true;
    await this.saveState(state);
    return state.config;
  }

  async runAudit(rawRole: string = 'overview', forceFresh = false): Promise<{
    ok: boolean;
    degraded: boolean;
    message?: string;
    summary: string;
    role: KhimebanRole;
    recommendations: KhimebanRecommendation[];
  }> {
    const role: KhimebanRole = VALID_ROLES.has(rawRole as KhimebanRole) ? (rawRole as KhimebanRole) : 'overview';
    const state = await this.loadState();
    const cacheKey = role;
    const cached = this.auditCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() - cached.at < AUDIT_CACHE_TTL_MS) {
      return {
        ok: true,
        degraded: false,
        summary: cached.summary,
        role,
        recommendations: cached.recs,
        message: 'از کش کوتاه‌مدت ۵ دقیقه‌ای برای صرفه‌جویی در توکن بازیابی شد.',
      };
    }

    const rag = await this.buildRagContext();
    const localRecs = this.buildLocalFallbackRecommendations(rag, role);
    const guard = this.checkCallAllowed(state);

    if (!guard.ok) {
      this.mergeRecommendations(state, localRecs);
      state.lastAuditAt = Date.now();
      state.lastAuditRole = role;
      await this.saveState(state);
      return {
        ok: true,
        degraded: true,
        role,
        summary: `گزارش محلی خیمه‌بان (${ROLE_LABELS_FA[role]}) بدون مصرف توکن تولید شد: ${localRecs.length} پیشنهاد عملیاتی یافت شد.`,
        recommendations: state.recommendations.slice(0, 20),
        message: 'reason' in guard ? guard.reason : 'هوش مصنوعی در دسترس نیست.',
      };
    }

    try {
      const parsed = await this.callGeminiJson<{
        summary?: string;
        recommendations?: Array<{
          role?: string;
          severity?: string;
          title?: string;
          summary?: string;
          evidence?: string[];
          actionHint?: string;
          confidence?: number;
        }>;
      }>(
        state,
        guard.apiKey,
        {
          task: 'operational_audit',
          focusRole: role,
          focusRoleLabel: ROLE_LABELS_FA[role],
          ragSnapshot: rag,
          note: 'Generate up to 5 crisp, highest-impact recommendations grounded strictly in ragSnapshot.',
        },
        {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            recommendations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  role: { type: 'string', enum: Array.from(VALID_ROLES) },
                  severity: { type: 'string', enum: Array.from(VALID_SEVERITIES) },
                  title: { type: 'string' },
                  summary: { type: 'string' },
                  evidence: { type: 'array', items: { type: 'string' } },
                  actionHint: { type: 'string' },
                  confidence: { type: 'number' },
                },
                required: ['role', 'severity', 'title', 'summary', 'evidence', 'actionHint', 'confidence'],
              },
            },
          },
          required: ['summary', 'recommendations'],
        },
        `audit_${role}`,
      );

      const now = Date.now();
      const aiRecs: KhimebanRecommendation[] = (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
        .slice(0, 6)
        .map((r) => {
          const rRole: KhimebanRole = VALID_ROLES.has(r.role as KhimebanRole) ? (r.role as KhimebanRole) : role;
          const sev: KhimebanSeverity = VALID_SEVERITIES.has(r.severity as KhimebanSeverity)
            ? (r.severity as KhimebanSeverity)
            : 'info';
          const title = sanitizeText(r.title, 120) || 'پیشنهاد بهینه‌سازی';
          const id = 'ai_' + crypto.createHash('sha1').update(`${rRole}:${title}`).digest('hex').slice(0, 12);
          return {
            id,
            role: rRole,
            severity: sev,
            title,
            summary: sanitizeText(r.summary, 320),
            evidence: (Array.isArray(r.evidence) ? r.evidence : []).slice(0, 4).map((e) => sanitizeText(e, 140)),
            actionHint: sanitizeText(r.actionHint, 260),
            confidence: Math.max(0, Math.min(100, Math.round(Number(r.confidence) || 75))),
            status: 'open',
            createdAt: now,
            updatedAt: now,
            source: 'ai',
          };
        });

      const mergedIncoming = [...aiRecs, ...localRecs];
      this.mergeRecommendations(state, mergedIncoming);
      state.lastAuditAt = now;
      state.lastAuditRole = role;
      await this.saveState(state);

      const summary = sanitizeText(parsed.summary, 420) || `ممیزی ${ROLE_LABELS_FA[role]} با موفقیت انجام شد.`;
      this.auditCache.set(cacheKey, { at: now, recs: mergedIncoming, summary });

      return {
        ok: true,
        degraded: false,
        role,
        summary,
        recommendations: state.recommendations.slice(0, 25),
      };
    } catch {
      this.mergeRecommendations(state, localRecs);
      state.lastAuditAt = Date.now();
      state.lastAuditRole = role;
      await this.saveState(state);
      return {
        ok: true,
        degraded: true,
        role,
        summary: `ارتباط موقت با هوش مصنوعی برقرار نشد؛ تحلیل محلی خیمه‌بان (${localRecs.length} مورد) بدون اختلال ارائه شد.`,
        recommendations: state.recommendations.slice(0, 20),
        message: state.usage.lastError || 'خطای موقت در پاسخ هوش مصنوعی.',
      };
    }
  }

  private mergeRecommendations(state: KhimebanStateDoc, incoming: KhimebanRecommendation[]) {
    const byId = new Map<string, KhimebanRecommendation>();
    for (const old of state.recommendations) byId.set(old.id, old);
    for (const next of incoming) {
      const prev = byId.get(next.id);
      if (prev && (prev.status === 'dismissed' || prev.status === 'resolved')) {
        // Keep user's explicit dismiss/resolve decision
        continue;
      }
      byId.set(next.id, next);
    }
    state.recommendations = Array.from(byId.values())
      .sort((a, b) => {
        const order: Record<KhimebanSeverity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return (order[b.severity] - order[a.severity]) || (b.updatedAt - a.updatedAt);
      })
      .slice(0, MAX_RECS);
  }

  async updateRecommendationStatus(id: string, status: KhimebanRecStatus): Promise<KhimebanRecommendation | null> {
    const state = await this.loadState();
    const rec = state.recommendations.find((r) => r.id === id);
    if (!rec) return null;
    rec.status = status;
    rec.updatedAt = Date.now();
    await this.saveState(state);
    return rec;
  }

  async clearRecommendations(mode: 'resolved' | 'all' = 'resolved'): Promise<number> {
    const state = await this.loadState();
    const before = state.recommendations.length;
    state.recommendations = mode === 'all' ? [] : state.recommendations.filter((r) => r.status === 'open');
    await this.saveState(state);
    return before - state.recommendations.length;
  }

  async chat(params: {
    question: string;
    channel: 'admin_panel' | 'telegram';
    role?: KhimebanRole;
  }): Promise<{
    ok: boolean;
    degraded: boolean;
    reply: string;
    citations: string[];
    message?: KhimebanChatMessage;
  }> {
    const question = sanitizeText(params.question, 900);
    if (!question) {
      return { ok: false, degraded: false, reply: 'لطفاً سؤال خود را وارد کنید.', citations: [] };
    }
    const role: KhimebanRole = params.role && VALID_ROLES.has(params.role) ? params.role : 'overview';
    const state = await this.loadState();
    const rag = await this.buildRagContext();

    const adminMsg: KhimebanChatMessage = {
      id: 'm_' + crypto.randomUUID().slice(0, 10),
      sender: 'admin',
      channel: params.channel,
      role,
      text: question,
      createdAt: Date.now(),
    };
    state.chatHistory.push(adminMsg);

    const guard = this.checkCallAllowed(state);
    if (!guard.ok) {
      const guardReason = 'reason' in guard ? guard.reason : 'هوش مصنوعی در دسترس نیست.';
      const fallbackReply =
        `${guardReason}\n\nخلاصه لحظه‌ای داده‌های واقعی خیمه:\n` +
        `• نواها: ${rag.catalog.totalTracks.toLocaleString('fa-IR')} | مداحان: ${rag.catalog.uniqueArtists.toLocaleString('fa-IR')}\n` +
        `• کاربران: ${rag.users.total.toLocaleString('fa-IR')} (۲۴ ساعت اخیر: ${rag.users.newLast24h.toLocaleString('fa-IR')})\n` +
        `• سرور: CPU ${rag.system.cpuPercent ?? '—'}% | RAM ${rag.system.ramPercent ?? '—'}% | Disk ${rag.system.diskPercent ?? '—'}%\n` +
        `• صف تأیید لیریکس: ${rag.catalog.lyricsQueuePending.toLocaleString('fa-IR')} | امنیت: ${rag.security.status}`;
      const botMsg: KhimebanChatMessage = {
        id: 'm_' + crypto.randomUUID().slice(0, 10),
        sender: 'khimeban',
        channel: params.channel,
        role,
        text: fallbackReply,
        createdAt: Date.now(),
        degraded: true,
        citations: ['rag.catalog', 'rag.users', 'rag.system'],
      };
      state.chatHistory.push(botMsg);
      await this.saveState(state);
      return { ok: true, degraded: true, reply: fallbackReply, citations: botMsg.citations || [], message: botMsg };
    }

    try {
      const recentHistory = state.chatHistory.slice(-6).map((m) => ({
        from: m.sender,
        text: m.text.slice(0, 260),
      }));
      const parsed = await this.callGeminiJson<{
        reply?: string;
        citations?: string[];
      }>(
        state,
        guard.apiKey,
        {
          task: 'admin_chat',
          focusRole: role,
          question,
          recentHistory,
          ragSnapshot: rag,
        },
        {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            citations: { type: 'array', items: { type: 'string' } },
          },
          required: ['reply', 'citations'],
        },
        `chat_${params.channel}`,
      );

      const reply = sanitizeText(parsed.reply, 2000) || 'پاسخی از مدل دریافت نشد.';
      const citations = (Array.isArray(parsed.citations) ? parsed.citations : [])
        .slice(0, 6)
        .map((c) => sanitizeText(c, 60));

      const botMsg: KhimebanChatMessage = {
        id: 'm_' + crypto.randomUUID().slice(0, 10),
        sender: 'khimeban',
        channel: params.channel,
        role,
        text: reply,
        createdAt: Date.now(),
        degraded: false,
        citations,
      };
      state.chatHistory.push(botMsg);
      await this.saveState(state);
      return { ok: true, degraded: false, reply, citations, message: botMsg };
    } catch {
      const fallbackReply =
        'پاسخ هوش مصنوعی موقتاً در دسترس نیست (سرویس اصلی خیمه کاملاً پایدار است).\n' +
        `وضعیت فعلی سرور: CPU ${rag.system.cpuPercent ?? '—'}% · RAM ${rag.system.ramPercent ?? '—'}% · Disk ${rag.system.diskPercent ?? '—'}% · ` +
        `کاربران جدید ۲۴h: ${rag.users.newLast24h.toLocaleString('fa-IR')}`;
      const botMsg: KhimebanChatMessage = {
        id: 'm_' + crypto.randomUUID().slice(0, 10),
        sender: 'khimeban',
        channel: params.channel,
        role,
        text: fallbackReply,
        createdAt: Date.now(),
        degraded: true,
        citations: ['rag.system', 'rag.users'],
      };
      state.chatHistory.push(botMsg);
      await this.saveState(state);
      return { ok: true, degraded: true, reply: fallbackReply, citations: botMsg.citations || [], message: botMsg };
    }
  }

  async getQuickDigestText(): Promise<string> {
    const rag = await this.buildRagContext();
    const state = await this.loadState();
    const openRecs = state.recommendations.filter((r) => r.status === 'open').slice(0, 3);
    const lines = [
      '🧠 <b>خیمه‌بان — خلاصه لحظه‌ای (بدون مصرف توکن)</b>',
      '━━━━━━━━━━━━━━━━━━',
      `🎵 نواها: <b>${rag.catalog.totalTracks.toLocaleString('fa-IR')}</b> | مداحان: <b>${rag.catalog.uniqueArtists.toLocaleString('fa-IR')}</b>`,
      `📝 لیریکس: زمان‌دار <b>${rag.catalog.lyricsSynced}</b> · ساده <b>${rag.catalog.lyricsPlain}</b> · صف تأیید <b>${rag.catalog.lyricsQueuePending}</b>`,
      `🌐 دوزبانه: منتظر اصلاح <b>${rag.bilingual.pendingIssues}</b> · EN فیک <b>${rag.bilingual.fakeEnFlagged}</b>`,
      `👥 کاربران: <b>${rag.users.total.toLocaleString('fa-IR')}</b> | جدید ۲۴h: <b>${rag.users.newLast24h}</b> | ۷ روز: <b>${rag.users.newLast7d}</b>`,
      `🖥 سرور: CPU <b>${rag.system.cpuPercent ?? '—'}%</b> · RAM <b>${rag.system.ramPercent ?? '—'}%</b> · Disk <b>${rag.system.diskPercent ?? '—'}%</b>`,
      `🛡 دژبان امنیتی: <b>${rag.security.status === 'clean' ? 'آرام ✅' : rag.security.status === 'watch' ? 'تحت پایش ⚠️' : 'هشدار 🚨'}</b>`,
    ];
    if (openRecs.length) {
      lines.push('', '📌 <b>اولویت‌های باز خیمه‌بان:</b>');
      for (const r of openRecs) {
        lines.push(`• ${r.title}`);
      }
    }
    lines.push('', `🔋 سهمیه امروز: <b>${state.usage.callsToday}/${state.config.dailyCallLimit}</b>`);
    return lines.join('\n');
  }
}
