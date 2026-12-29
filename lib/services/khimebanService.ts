import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
} from './geminiSettings';
import { collectServerTelemetrySnapshot } from './serverTelemetryService';
import {
  CALENDAR_SCHEDULE_DOC_ID,
  buildActionId,
  buildActionReportMarkdown,
  buildContentCalendar,
  buildFullOverviewMarkdown,
  describeScheduleRule,
  getTehranDateParts,
  isScheduleRuleActive,
  loadArtistSupportStaging,
  saveArtistSupportStaging,
  type ArtistSupportStagingDoc,
  type CalendarScheduleDoc,
  type CalendarScheduleRule,
  type KhimebanActionDiffLine,
  type KhimebanActionProposal,
  type KhimebanAnomaly,
  type KhimebanContentCalendarItem,
  type KhimebanWeeklyReport,
} from './khimebanEvolution';
import {
  DEFAULT_SEO_SETTINGS,
  SEO_SETTINGS_DOC_ID,
  invalidateSeoSettingsCache,
  loadSeoSettings,
} from './seoService';
import {
  MEDIA_CACHE_POLICY_DOC_ID,
  applyRuntimeMediaCachePolicy,
  getRuntimeMediaCachePolicy,
  normalizeMediaCachePolicy,
  type MediaCachePolicy,
} from '../utils/cdnImageCache';
import { loadHomeExploreCuration, saveHomeExploreCuration } from './homeExploreCuration';
import {
  buildCustomDailyPlaylist,
  loadSuggestionsConfig,
  pickMosaic,
  projectTrack,
  todayKey as suggestionsTodayKey,
  type CustomDailyPlaylistConfig,
} from './suggestionsHelper';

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

export type KhimebanRecExecKind =
  | 'seo_auto_configure'
  | 'catalog_fix_missing_meta'
  | 'lyrics_clear_mismatches'
  | 'bilingual_apply_safe'
  | 'home_layout_optimize'
  | 'media_cache_optimize';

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
  topic?: string;
  canAutoExecute?: boolean;
  execKind?: KhimebanRecExecKind | null;
  executionNote?: string | null;
  executedAt?: number | null;
  executedBy?: string | null;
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
  actions: KhimebanActionProposal[];
  lastWeeklyReport: KhimebanWeeklyReport | null;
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
    previous7dSignups: number;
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
  onHighSensitivityProposal?: (proposal: KhimebanActionProposal) => Promise<boolean | void> | void;
  applyBilingualSafeItems?: (items: Array<{ id: string; titleEn: string }>) => Promise<number>;
  fixMissingTrackMetadata?: (helpers: {
    suggestTitleEn: (titleFa: string, artist: string) => Promise<string>;
  }) => Promise<{
    fixedTitleEn: Array<{ path: string; title: string; titleEn: string }>;
    fixedCovers: Array<{ path: string; title: string; sourceCover: string }>;
    stillMissingCover: Array<{ path: string; title: string; artist: string }>;
  }>;
  getPublicSiteUrl?: () => string;
};

const MAX_RECS = 80;
const MAX_CHAT = 60;
const MAX_ACTIONS = 60;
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
    actions: [],
    lastWeeklyReport: null,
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
        actions: Array.isArray(raw.actions) ? raw.actions.slice(0, MAX_ACTIONS) : [],
        lastWeeklyReport: raw.lastWeeklyReport && typeof raw.lastWeeklyReport === 'object' ? raw.lastWeeklyReport : null,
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
    if (state.actions.length > MAX_ACTIONS) {
      state.actions = state.actions.slice(0, MAX_ACTIONS);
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

    const [lyricsDoc, lyricsQueue, bilingualDoc, effectiveSeo, curationDoc, reportsDoc] = await Promise.all([
      this.deps.store.loadAppDocument<any>('lyrics').catch(() => null),
      this.deps.store.loadAppDocument<any>('lyrics_review_queue').catch(() => null),
      this.deps.store.loadAppDocument<any>('bilingual_ai_audit').catch(() => null),
      loadSeoSettings(this.deps.store).catch(() => DEFAULT_SEO_SETTINGS),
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
    const d14 = now - 14 * 86400_000;
    const d30 = now - 30 * 86400_000;
    let newLast1h = 0;
    let newLast6h = 0;
    let newLast24h = 0;
    let newLast7d = 0;
    let previous7dSignups = 0;
    let newLast30d = 0;
    let totalPlaysTracked = 0;
    const platformMap = new Map<string, number>();
    const recentUsers: Array<{ username: string; displayName: string; platform: string; createdAt: number }> = [];
    const topUsers: Array<{ username: string; displayName: string; plays: number }> = [];

    // Inspect ALL users in parallel batches so platform counts and growth stats are 100% accurate
    const USER_BATCH_SIZE = 50;
    for (let offset = 0; offset < usernames.length; offset += USER_BATCH_SIZE) {
      const slice = usernames.slice(offset, offset + USER_BATCH_SIZE);
      const rows = await Promise.all(
        slice.map((u) => this.deps.store.getUserRow(u).catch(() => null)),
      );
      for (const row of rows) {
        if (!row) continue;
        const prof = (row.profile || {}) as Record<string, unknown>;
        const createdAt = Number(prof.createdAt || prof.joinedAt || (row as any).createdAt || 0);
        const platform = String(prof.signupPlatform || prof.platform || 'وب').trim().slice(0, 32) || 'وب';
        platformMap.set(platform, (platformMap.get(platform) || 0) + 1);
        if (createdAt >= h1) newLast1h += 1;
        if (createdAt >= h6) newLast6h += 1;
        if (createdAt >= h24) newLast24h += 1;
        if (createdAt >= d7) newLast7d += 1;
        else if (createdAt >= d14 && createdAt < d7) previous7dSignups += 1;
        if (createdAt >= d30) newLast30d += 1;
        const displayName = String(prof.displayName || prof.stageName || row.username).trim().slice(0, 48);
        if (createdAt > 0) {
          recentUsers.push({ username: row.username, displayName, platform, createdAt });
        }
        const statsObj = (row as any).stats || {};
        let historyPlays = 0;
        const listeningHistory = (row as any).listeningHistory;
        if (Array.isArray(listeningHistory)) {
          for (const entry of listeningHistory) {
            historyPlays += Number(entry?.playCount) || 1;
          }
        }
        const playHistoryCount = Array.isArray((row as any).playHistory) ? (row as any).playHistory.length : 0;
        const plays = Math.max(
          historyPlays,
          Number(statsObj.totalPlays || prof.totalPlays || 0),
          playHistoryCount,
        );
        if (plays > 0) {
          totalPlaysTracked += plays;
          topUsers.push({ username: row.username, displayName, plays });
        }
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
        previous7dSignups,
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
        configured: Boolean(
          String(effectiveSeo.defaultTitle || '').trim() &&
          String(effectiveSeo.defaultDescription || '').trim(),
        ),
        hasTitle: Boolean(String(effectiveSeo.defaultTitle || '').trim()),
        hasDescription: Boolean(String(effectiveSeo.defaultDescription || '').trim()),
        hasCanonical: Boolean(String(effectiveSeo.siteUrl || '').trim()),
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
        `تکمیل عنوان انگلیسی (${rag.catalog.missingTitleEn.toLocaleString('fa-IR')} مورد) و کاور (${rag.catalog.missingCover.toLocaleString('fa-IR')} مورد) باعث کشف دقیق‌تر لیریکس و ظاهر کامل‌تر کاتالوگ می‌شود.`,
        [`فاقد عنوان انگلیسی: ${rag.catalog.missingTitleEn}`, `فاقد کاور: ${rag.catalog.missingCover}`],
        'با کلیک روی «اجرا توسط خیمه‌بان»، عنوان انگلیسی ساخته و کاور جایگزین از همان مداح/آلبوم اعمال می‌شود.',
      );
    }

    if (!rag.seo.hasTitle || !rag.seo.hasDescription || !rag.seo.hasCanonical) {
      const missingParts: string[] = [];
      if (!rag.seo.hasTitle) missingParts.push('عنوان سئو');
      if (!rag.seo.hasDescription) missingParts.push('توضیحات متا');
      if (!rag.seo.hasCanonical) missingParts.push('آدرس دامنه اصلی (canonical)');
      push(
        'seo',
        'medium',
        missingParts.length === 1 && !rag.seo.hasCanonical
          ? 'تکمیل آدرس دامنه اصلی (canonical) در سئو'
          : 'نقص اطلاعات پایه سئو',
        `موارد ناقص فعلی: ${missingParts.join('، ')}.`,
        [
          `عنوان سئو: ${rag.seo.hasTitle ? 'تنظیم‌شده' : 'ناقص'}`,
          `توضیحات متا: ${rag.seo.hasDescription ? 'تنظیم‌شده' : 'ناقص'}`,
          `canonical: ${rag.seo.hasCanonical ? 'تنظیم‌شده' : 'خالی'}`,
        ],
        'خیمه‌بان می‌تواند با یک کلیک این موارد و ایندکس متن نواها در Sitemap را تکمیل کند.',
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

    const lyricsCovered = rag.catalog.lyricsSynced + rag.catalog.lyricsPlain;
    const lyricsPct = rag.catalog.totalTracks > 0 ? Math.round((lyricsCovered / rag.catalog.totalTracks) * 100) : 0;
    if (rag.catalog.totalTracks > 0 && lyricsPct < 65) {
      push(
        'content',
        lyricsPct < 30 ? 'high' : 'medium',
        `پوشش متن نواها ${lyricsPct.toLocaleString('fa-IR')}٪ است`,
        `از ${rag.catalog.totalTracks.toLocaleString('fa-IR')} نوا، ${rag.catalog.lyricsMissing.toLocaleString('fa-IR')} نوا هنوز متن ندارند که روی ماندگاری کاربر و سئو اثر مستقیم می‌گذارد.`,
        [
          `متن زمان‌دار: ${rag.catalog.lyricsSynced.toLocaleString('fa-IR')}`,
          `متن ساده: ${rag.catalog.lyricsPlain.toLocaleString('fa-IR')}`,
          `فاقد متن: ${rag.catalog.lyricsMissing.toLocaleString('fa-IR')}`,
        ],
        'از بخش «شعر و متن ← دریافت گروهی لیریکس» نواهای محبوب فاقد متن را اسکن کنید.',
      );
    }

    if (rag.users.previous7dSignups >= 3 && rag.users.newLast7d < rag.users.previous7dSignups) {
      const dropPct = Math.round(((rag.users.previous7dSignups - rag.users.newLast7d) / rag.users.previous7dSignups) * 100);
      push(
        'growth',
        dropPct >= 40 ? 'high' : 'medium',
        `افت ${dropPct.toLocaleString('fa-IR')}٪ ثبت‌نام در مقایسه با هفته قبل`,
        'ثبت‌نام ۷ روز اخیر نسبت به هفته قبل کمتر شده است؛ بررسی محتوای تازه صفحه اول و منبع ترافیک توصیه می‌شود.',
        [
          `۷ روز اخیر: ${rag.users.newLast7d.toLocaleString('fa-IR')} کاربر`,
          `هفته قبل: ${rag.users.previous7dSignups.toLocaleString('fa-IR')} کاربر`,
          `منبع اصلی: ${rag.users.topPlatforms[0]?.platform || 'وب'}`,
        ],
        'گلچین مناسبتی هفته و اشتراک‌گذاری لینک‌های کوتاه را فعال‌تر کنید.',
      );
    }

    if (rag.users.total > 0 && rag.users.totalPlaysTracked === 0) {
      push(
        'analytics',
        'low',
        'تکمیل پایش آمار پخش کاربران',
        'هنوز آمار پخش معناداری در پروفایل کاربران ثبت نشده یا کاربران جدید هنوز به مرحله شنیدن مداوم نرسیده‌اند.',
        [`کل کاربران: ${rag.users.total.toLocaleString('fa-IR')}`, `ثبت‌نام ۲۴ ساعت اخیر: ${rag.users.newLast24h.toLocaleString('fa-IR')}`],
        'پخش اولیه در صفحه خانه و پیشنهادهای روزانه را بررسی کنید تا کاربران تازه سریع‌تر به اولین پخش برسند.',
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
    const [state, rag, cachePolicy, supportStaging] = await Promise.all([
      this.loadState(),
      this.buildRagContext(),
      this.getMediaCachePolicy(),
      this.getArtistSupportStaging(),
    ]);
    let weeklyReport = state.lastWeeklyReport;
    if (!weeklyReport || Date.now() - weeklyReport.generatedAt > 6 * 3600_000) {
      weeklyReport = await this.buildWeeklyReport(rag);
    }
    const now = Date.now();
    const circuitOpen = Boolean(state.usage.circuitOpenUntil && state.usage.circuitOpenUntil > now);
    const keyConfigured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
    const pendingActionsCount = state.actions.filter((a) => a.status === 'pending').length;
    const executedActionsCount = state.actions.filter((a) => a.status === 'approved_executed').length;
    const aiActionsCount = state.actions.filter((a) => a.source === 'ai').length;
    const aiEngineStatus: 'ready' | 'missing_key' | 'circuit_open' | 'disabled' = !state.config.enabled
      ? 'disabled'
      : !keyConfigured
        ? 'missing_key'
        : circuitOpen
          ? 'circuit_open'
          : 'ready';
    const aiEngineMessage =
      aiEngineStatus === 'ready'
        ? 'هوش مصنوعی Gemini آماده بررسی، استدلال و ارائه پیشنهادهای قابل‌توضیح است.'
        : aiEngineStatus === 'missing_key'
          ? 'کلید GEMINI_API_KEY روی سرور تنظیم نشده است — فعلاً بررسی قاعده‌محور داخلی فعال است.'
          : aiEngineStatus === 'disabled'
            ? 'خیمه‌بان در تنظیمات غیرفعال است.'
            : `مدارشکن حفاظتی فعال است (تلاش مجدد تا ${Math.ceil(((state.usage.circuitOpenUntil || now) - now) / 1000)} ثانیه دیگر).`;
    const cleanedChanged = this.pruneAndDedupeRecommendations(state, rag);
    if (cleanedChanged) {
      await this.saveState(state);
    }
    const annotatedRecs = state.recommendations.map((r) => this.annotateRecommendation(r));
    return {
      keyConfigured,
      aiEngineStatus,
      aiEngineMessage,
      circuitOpen,
      circuitRetryInSec: circuitOpen && state.usage.circuitOpenUntil ? Math.ceil((state.usage.circuitOpenUntil - now) / 1000) : 0,
      config: state.config,
      usage: state.usage,
      lastAuditAt: state.lastAuditAt,
      lastAuditRole: state.lastAuditRole,
      recommendations: annotatedRecs,
      actions: state.actions,
      pendingActionsCount,
      executedActionsCount,
      aiActionsCount,
      weeklyReport,
      mediaCachePolicy: cachePolicy,
      artistSupportStaging: supportStaging,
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
      await this.generateActionProposals(role).catch(() => []);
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
          alreadyCoveredTopics: localRecs.map((l) => l.title),
          note:
            'Generate up to 4 crisp, NON-DUPLICATE, highest-impact recommendations grounded strictly in ragSnapshot. ' +
            'CRITICAL RULES: (1) confidence MUST be an integer between 60 and 99 (NEVER a decimal like 0.9 or 1). ' +
            '(2) Do NOT repeat topics already listed in alreadyCoveredTopics (especially missingTitleEn/missingCover, SEO base setup, lyrics coverage, play tracking). ' +
            '(3) Do NOT claim seo.configured is false when ragSnapshot.seo.hasTitle and ragSnapshot.seo.hasDescription are true.',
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
          return this.annotateRecommendation({
            id,
            role: rRole,
            severity: sev,
            title,
            summary: sanitizeText(r.summary, 320),
            evidence: (Array.isArray(r.evidence) ? r.evidence : []).slice(0, 4).map((e) => sanitizeText(e, 140)),
            actionHint: sanitizeText(r.actionHint, 260),
            confidence: this.normalizeConfidence(r.confidence),
            status: 'open',
            createdAt: now,
            updatedAt: now,
            source: 'ai',
          });
        });

      const mergedIncoming = [...localRecs.map((l) => this.annotateRecommendation(l)), ...aiRecs];
      this.mergeRecommendations(state, mergedIncoming);
      this.pruneAndDedupeRecommendations(state, rag);
      state.lastAuditAt = now;
      state.lastAuditRole = role;
      await this.saveState(state);
      await this.generateActionProposals(role).catch(() => []);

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
      await this.generateActionProposals(role).catch(() => []);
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

  private normalizeConfidence(raw: unknown): number {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return 80;
    if (num <= 1) return Math.max(50, Math.min(99, Math.round(num * 100)));
    return Math.max(10, Math.min(99, Math.round(num)));
  }

  private classifyRecTopic(rec: Pick<KhimebanRecommendation, 'role' | 'title' | 'summary' | 'evidence'>): string | null {
    const blob = `${rec.title || ''} ${rec.summary || ''} ${(rec.evidence || []).join(' ')}`.toLowerCase();
    if (/missingtitleen|missingcover|عنوان انگلیسی.*کاور|کاور.*عنوان انگلیسی|فاقد عنوان انگلیسی|فاقد کاور|متادیتای ناقص کاتالوگ|نقص‌های متادیتای|متادیتای کاتالوگ|ابرداده کاتالوگ|اطلاعات مفقود کاتالوگ/.test(blob)) {
      return 'missing_meta';
    }
    if (/seo\.configured|hastitle|hasdescription|hascanonical|پیکربندی.*سئو|نقص اطلاعات پایه سئو|تنظیمات سئو|آدرس دامنه اصلی \(canonical\)/.test(blob)) {
      return 'seo_base';
    }
    if (/صف تأیید لیریکس|lyricsqueuepending|mismatch/.test(blob)) {
      return 'lyrics_queue';
    }
    if (/فیک|fakeenflagged|عنوان انگلیسی نامطابق/.test(blob)) {
      return 'bilingual_fake_en';
    }
    if (/پایش آمار پخش|totalplaystracked/.test(blob)) {
      return 'play_tracking';
    }
    if (/روند جذب کاربر|topplatforms:\s*وب|بستر وب/.test(blob)) {
      return 'web_growth';
    }
    if (/پوشش متن نواها|ارتقای پوشش/.test(blob)) {
      return 'lyrics_gap';
    }
    if (/چیدمان|صفحه خانه|promo_slides/.test(blob)) {
      return 'home_layout';
    }
    if (/تفکیک کش|cdn-cache-control/.test(blob)) {
      return 'media_cache';
    }
    return null;
  }

  private execKindForTopic(topic: string | null): KhimebanRecExecKind | null {
    switch (topic) {
      case 'seo_base':
        return 'seo_auto_configure';
      case 'missing_meta':
        return 'catalog_fix_missing_meta';
      case 'lyrics_queue':
        return 'lyrics_clear_mismatches';
      case 'bilingual_fake_en':
        return 'bilingual_apply_safe';
      case 'home_layout':
        return 'home_layout_optimize';
      case 'media_cache':
        return 'media_cache_optimize';
      default:
        return null;
    }
  }

  private annotateRecommendation(rec: KhimebanRecommendation): KhimebanRecommendation {
    const topic = rec.topic || this.classifyRecTopic(rec) || undefined;
    const execKind = this.execKindForTopic(topic || null);
    const canAutoExecute = Boolean(
      execKind && (execKind !== 'bilingual_apply_safe' || this.deps.applyBilingualSafeItems),
    );
    const confidence = rec.source === 'ai' && rec.confidence <= 1 ? 85 : rec.confidence;
    return {
      ...rec,
      confidence,
      topic,
      execKind,
      canAutoExecute,
    };
  }

  private pruneAndDedupeRecommendations(state: KhimebanStateDoc, rag: KhimebanRagContext): boolean {
    const beforeStr = JSON.stringify(state.recommendations);
    const order: Record<KhimebanSeverity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };

    const kept: KhimebanRecommendation[] = [];
    const seenOpenTopics = new Set<string>();
    const seenOpenTitles = new Set<string>();

    // Sort open first, local_rule (real metrics) preferred over duplicate AI wording, then severity & recency
    const sorted = state.recommendations
      .map((r) => this.annotateRecommendation(r))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        if (a.source !== b.source) return a.source === 'local_rule' ? -1 : 1;
        return (order[b.severity] - order[a.severity]) || (b.updatedAt - a.updatedAt);
      });

    for (const r of sorted) {
      if (r.status === 'open') {
        const blob = `${r.title} ${r.summary} ${(r.evidence || []).join(' ')}`;
        // Drop stale false-positive SEO alerts when title+description ARE configured (and canonical isn't falsely described)
        if (
          r.topic === 'seo_base' &&
          rag.seo.hasTitle &&
          rag.seo.hasDescription &&
          (/seo\.configured:\s*false|hastitle:\s*false|hasdescription:\s*false|عنوان سئو:\s*ناقص|توضیحات:\s*ناقص/i.test(blob) || rag.seo.hasCanonical)
        ) {
          continue;
        }
        // Drop stale missing_meta alert once fixed
        if (r.topic === 'missing_meta' && rag.catalog.missingTitleEn === 0 && rag.catalog.missingCover === 0) {
          continue;
        }
        // Drop stale play_tracking alert when real listeningHistory plays exist
        if (r.topic === 'play_tracking' && rag.users.totalPlaysTracked > 0) {
          continue;
        }
        // Dedupe open items by canonical topic so user never sees 6 copies of missingTitleEn:1
        if (r.topic) {
          if (seenOpenTopics.has(r.topic)) continue;
          seenOpenTopics.add(r.topic);
        }
        const normTitle = r.title.toLowerCase().replace(/[\s‌،,.!؟?\-—_:()]+/g, '');
        if (seenOpenTitles.has(normTitle)) continue;
        seenOpenTitles.add(normTitle);
      }
      kept.push(r);
    }

    state.recommendations = kept
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return (order[b.severity] - order[a.severity]) || (b.updatedAt - a.updatedAt);
      })
      .slice(0, MAX_RECS);

    return JSON.stringify(state.recommendations) !== beforeStr;
  }

  private transliteratePersianToEnglish(input: string): string {
    const map: Record<string, string> = {
      'ا': 'a', 'آ': 'a', 'أ': 'a', 'إ': 'e', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's',
      'ج': 'j', 'چ': 'ch', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z',
      'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a',
      'غ': 'gh', 'ف': 'f', 'ق': 'gh', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm',
      'ن': 'n', 'و': 'o', 'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'y', 'ء': '',
      '‌': ' ',
    };
    const raw = String(input || '')
      .split('')
      .map((ch) => (map[ch] !== undefined ? map[ch] : ch))
      .join('')
      .replace(/[^\x20-\x7E]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!raw) return 'Khime Track';
    return raw.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 90);
  }

  public async suggestTrackTitleEn(titleFa: string, artist: string): Promise<string> {
    return this.suggestTitleEnWithAiOrFallback(titleFa, artist);
  }

  private async suggestTitleEnWithAiOrFallback(titleFa: string, artist: string): Promise<string> {
    const fallback = this.transliteratePersianToEnglish(titleFa);
    const state = await this.loadState();
    const guard = this.checkCallAllowed(state);
    if (!guard.ok) return fallback;
    try {
      const parsed = await this.callGeminiJson<{ titleEn?: string }>(
        state,
        guard.apiKey,
        {
          task: 'transliterate_persian_track_title',
          titleFa,
          artist,
          note: 'Return a natural, clean English transliteration (Finglish, Title Case, no Persian letters, no extra punctuation) of this Persian Shia religious track title.',
        },
        {
          type: 'object',
          properties: { titleEn: { type: 'string' } },
          required: ['titleEn'],
        },
        'title_en_fix',
      );
      const out = String(parsed.titleEn || '').replace(/[^\x20-\x7E]+/g, '').trim();
      return out.length >= 2 ? out.slice(0, 100) : fallback;
    } catch {
      return fallback;
    }
  }

  async executeRecommendation(
    id: string,
    actor: string,
  ): Promise<{ ok: boolean; recommendation?: KhimebanRecommendation; message: string; skipped?: boolean }> {
    const state = await this.loadState();
    const idx = state.recommendations.findIndex((r) => r.id === id);
    if (idx === -1) return { ok: false, message: 'پیشنهاد یافت نشد.' };
    const rec = this.annotateRecommendation(state.recommendations[idx]);
    state.recommendations[idx] = rec;

    if (rec.status !== 'open') {
      return { ok: true, skipped: true, recommendation: rec, message: 'این مورد قبلاً تعیین‌تکلیف شده است.' };
    }
    if (!rec.canAutoExecute || !rec.execKind) {
      return { ok: false, skipped: true, recommendation: rec, message: 'این مورد صرفاً تحلیلی/مشورتی است و تغییر خودکار ندارد.' };
    }

    const now = Date.now();
    let resultNote = '';
    try {
      if (rec.execKind === 'seo_auto_configure') {
        const current = await loadSeoSettings(this.deps.store);
        const rawUrl = String(this.deps.getPublicSiteUrl?.() || process.env.APP_URL || '').trim().replace(/\/+$/, '');
        const nextDoc = {
          ...current,
          defaultTitle: String(current.defaultTitle || '').trim() || DEFAULT_SEO_SETTINGS.defaultTitle,
          defaultDescription: String(current.defaultDescription || '').trim() || DEFAULT_SEO_SETTINGS.defaultDescription,
          defaultKeywords: String(current.defaultKeywords || '').trim() || DEFAULT_SEO_SETTINGS.defaultKeywords,
          siteUrl: String(current.siteUrl || '').trim() || rawUrl,
          indexLyricsInSitemap: true,
          indexTracksInSitemap: true,
          indexArtistsInSitemap: true,
          updatedAt: now,
        };
        await this.deps.store.saveAppDocument(SEO_SETTINGS_DOC_ID, nextDoc);
        invalidateSeoSettingsCache();
        resultNote = `تنظیمات سئو ذخیره شد (عنوان: فعال، توضیحات: فعال، سایت‌مپ متن/نوا/مداح: فعال${nextDoc.siteUrl ? `، canonical: ${nextDoc.siteUrl}` : ''}).`;
      } else if (rec.execKind === 'catalog_fix_missing_meta') {
        if (!this.deps.fixMissingTrackMetadata) {
          throw new Error('ابزار اصلاح خودکار متادیتای کاتالوگ متصل نیست.');
        }
        const fixRes = await this.deps.fixMissingTrackMetadata({
          suggestTitleEn: (t, a) => this.suggestTitleEnWithAiOrFallback(t, a),
        });
        const parts: string[] = [];
        if (fixRes.fixedTitleEn.length > 0) {
          const sample = fixRes.fixedTitleEn.map((x) => `«${x.title}» ← «${x.titleEn}»`).join('، ');
          parts.push(`عنوان انگلیسی برای ${fixRes.fixedTitleEn.length.toLocaleString('fa-IR')} نوا ثبت شد (${sample})`);
        }
        if (fixRes.fixedCovers.length > 0) {
          const sample = fixRes.fixedCovers.map((x) => `«${x.title}»`).join('، ');
          parts.push(`کاور جایگزین از همان مداح/آلبوم برای ${fixRes.fixedCovers.length.toLocaleString('fa-IR')} نوا اعمال شد (${sample})`);
        }
        if (fixRes.stillMissingCover.length > 0) {
          const sample = fixRes.stillMissingCover.map((x) => `«${x.title}» (${x.artist || 'نامشخص'})`).join('، ');
          parts.push(`برای ${fixRes.stillMissingCover.length.toLocaleString('fa-IR')} نوا کاور مرجعی پیدا نشد — نیاز به آپلود دستی تصویر: ${sample}`);
        }
        resultNote = parts.length > 0 ? parts.join(' | ') : 'همه نواها دارای عنوان انگلیسی و کاور هستند.';
      } else if (rec.execKind === 'lyrics_clear_mismatches') {
        const qDoc = (await this.deps.store.loadAppDocument<any>('lyrics_review_queue').catch(() => null)) || { version: 1, items: [] };
        const items: any[] = Array.isArray(qDoc.items) ? qDoc.items : [];
        const beforeLen = items.length;
        qDoc.items = items.filter((it) => it?.matchLevel !== 'mismatch');
        qDoc.updatedAt = now;
        await this.deps.store.saveAppDocument('lyrics_review_queue', qDoc);
        resultNote = `${(beforeLen - qDoc.items.length).toLocaleString('fa-IR')} مورد نامطابق (mismatch) از صف تأیید لیریکس پاک شد.`;
      } else if (rec.execKind === 'bilingual_apply_safe') {
        if (!this.deps.applyBilingualSafeItems) {
          throw new Error('ابزار اعمال خودکار دوزبانه متصل نیست.');
        }
        const bDoc = await this.deps.store.loadAppDocument<any>('bilingual_ai_audit').catch(() => null);
        const bItems: any[] = Array.isArray(bDoc?.items) ? bDoc.items : [];
        const safeItems = bItems
          .filter((it) => it?.status === 'pending' && !it?.isExistingEnFake && Number(it?.confidence || 0) >= 90 && String(it?.suggestedEn || '').trim() && it?.kind === 'track')
          .map((it) => ({ id: String(it.id), titleEn: String(it.suggestedEn).trim() }));
        const applied = await this.deps.applyBilingualSafeItems(safeItems);
        resultNote = `${applied.toLocaleString('fa-IR')} عنوان انگلیسی مطمئن روی کاتالوگ اعمال شد.`;
      } else if (rec.execKind === 'home_layout_optimize') {
        const curation = await loadHomeExploreCuration(this.deps.store);
        const nextSections = [...curation.homeSections];
        const promoIdx = nextSections.findIndex((s) => s.kind === 'promo_slides');
        if (promoIdx > 0) {
          const [promo] = nextSections.splice(promoIdx, 1);
          nextSections.unshift(promo);
        }
        const updatedSections = nextSections.map((s) =>
          s.kind === 'artist_albums' ? { ...s, visible: true } : s,
        );
        await saveHomeExploreCuration(this.deps.store, {
          ...curation,
          homeSections: updatedSections,
          updatedAt: now,
        });
        resultNote = 'چیدمان صفحه خانه بهینه شد (اسلایدر ویژه در صدر و بخش آلبوم‌ها فعال).';
      } else if (rec.execKind === 'media_cache_optimize') {
        const current = await this.getMediaCachePolicy();
        const updated = await this.updateMediaCachePolicy({
          ...current,
          splitEnabled: true,
          sendCdnHeaders: true,
          imageEdgeMaxAgeSec: Math.max(86400, current.imageEdgeMaxAgeSec),
          thumbnailEdgeMaxAgeSec: Math.max(604800, current.thumbnailEdgeMaxAgeSec),
          streamCacheMode: 'private_no_store',
        });
        resultNote = `تفکیک کش تصویر و استریم صوت فعال شد (Edge: ${updated.imageEdgeMaxAgeSec}s).`;
      }

      rec.status = 'resolved';
      rec.executionNote = resultNote;
      rec.executedAt = now;
      rec.executedBy = actor || 'khimeban_agent';
      rec.updatedAt = now;
      state.recommendations[idx] = rec;

      const ragAfter = await this.buildRagContext();
      this.pruneAndDedupeRecommendations(state, ragAfter);
      await this.saveState(state);

      return { ok: true, recommendation: rec, message: resultNote };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, recommendation: rec, message: `اجرای خودکار ناموفق بود: ${msg}` };
    }
  }

  async executeAllPendingRecommendations(actor: string): Promise<{
    ok: boolean;
    executedCount: number;
    failedCount: number;
    results: Array<{ id: string; title: string; ok: boolean; message: string }>;
    message: string;
  }> {
    const state = await this.loadState();
    const rag = await this.buildRagContext();
    this.pruneAndDedupeRecommendations(state, rag);
    await this.saveState(state);

    const targets = state.recommendations
      .map((r) => this.annotateRecommendation(r))
      .filter((r) => r.status === 'open' && r.canAutoExecute);

    if (targets.length === 0) {
      return {
        ok: true,
        executedCount: 0,
        failedCount: 0,
        results: [],
        message: 'همه موارد قابل‌اجرای خودکار قبلاً انجام شده‌اند.',
      };
    }

    let executedCount = 0;
    let failedCount = 0;
    const results: Array<{ id: string; title: string; ok: boolean; message: string }> = [];
    for (const target of targets) {
      const res = await this.executeRecommendation(target.id, actor);
      if (res.ok && !res.skipped) executedCount += 1;
      else if (!res.ok) failedCount += 1;
      results.push({ id: target.id, title: target.title, ok: res.ok, message: res.message });
    }

    return {
      ok: failedCount === 0,
      executedCount,
      failedCount,
      results,
      message: `خیمه‌بان ${executedCount.toLocaleString('fa-IR')} مورد را به‌صورت خودکار انجام داد${failedCount > 0 ? ` (${failedCount.toLocaleString('fa-IR')} مورد نیازمند بررسی)` : ''}.`,
    };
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
    const pendingActions = state.actions.filter((a) => a.status === 'pending').length;
    if (pendingActions > 0) {
      lines.push(`⚡ اقدام‌های خودکار منتظر تأیید: <b>${pendingActions.toLocaleString('fa-IR')}</b>`);
    }
    lines.push('', `🔋 سهمیه امروز: <b>${state.usage.callsToday}/${state.config.dailyCallLimit}</b>`);
    return lines.join('\n');
  }

  // ─── Anomaly Detection, Weekly Report & Content Calendar ──────────────────

  detectAnomalies(rag: KhimebanRagContext): KhimebanAnomaly[] {
    const anomalies: KhimebanAnomaly[] = [];
    const { current, prev } = { current: rag.users.newLast7d, prev: rag.users.previous7dSignups };
    if (prev >= 3) {
      const deltaPct = Math.round(((current - prev) / prev) * 100);
      if (deltaPct <= -40) {
        anomalies.push({
          id: 'anom_signup_drop',
          category: 'traffic',
          severity: deltaPct <= -65 ? 'high' : 'medium',
          title: 'افت محسوس ثبت‌نام هفتگی',
          detail: `ثبت‌نام‌ها نسبت به ۷ روز قبل ${Math.abs(deltaPct)}% کاهش داشته است.`,
          metric: `${current} در برابر ${prev} (${deltaPct}%)`,
        });
      } else if (deltaPct >= 80) {
        anomalies.push({
          id: 'anom_signup_spike',
          category: 'traffic',
          severity: 'info',
          title: 'جهش قابل‌توجه رشد کاربران',
          detail: `ثبت‌نام‌های هفته جاری ${deltaPct}% بیشتر از هفته قبل است — پایداری کش و استریم را پایش کنید.`,
          metric: `${current} در برابر ${prev} (+${deltaPct}%)`,
        });
      }
    }

    if ((rag.system.cpuPercent ?? 0) >= 85 || (rag.system.ramPercent ?? 0) >= 85 || (rag.system.diskPercent ?? 0) >= 85) {
      const maxRes = Math.max(rag.system.cpuPercent ?? 0, rag.system.ramPercent ?? 0, rag.system.diskPercent ?? 0);
      anomalies.push({
        id: 'anom_server_pressure',
        category: 'server',
        severity: maxRes >= 92 ? 'critical' : 'high',
        title: 'فشار منابع سرور بالای آستانه ایمن',
        detail: 'مصرف CPU، RAM یا دیسک به محدوده هشدار رسیده است.',
        metric: `CPU ${rag.system.cpuPercent ?? '—'}% · RAM ${rag.system.ramPercent ?? '—'}% · Disk ${rag.system.diskPercent ?? '—'}%`,
      });
    }

    if (rag.security.failedLoginsRecent >= 10) {
      anomalies.push({
        id: 'anom_failed_logins',
        category: 'security',
        severity: rag.security.failedLoginsRecent >= 20 ? 'critical' : 'high',
        title: 'افزایش خطاهای ورود / محدودیت نرخ',
        detail: 'تلاش‌های ناموفق ورود یا محدودشده در لاگ‌های اخیر افزایش یافته‌اند (فقط-خواندنی).',
        metric: `${rag.security.failedLoginsRecent} مورد`,
      });
    }

    if (rag.bilingual.fakeEnFlagged > 0) {
      anomalies.push({
        id: 'anom_fake_en',
        category: 'metadata',
        severity: 'low',
        title: 'عنوان انگلیسی نامطابق یا فیک شناسایی‌شده',
        detail: 'اصلاح این موارد دقت جستجو، لیریکس‌یابی و سئوی دوزبانه را بالا می‌برد.',
        metric: `${rag.bilingual.fakeEnFlagged} مورد`,
      });
    }

    if (rag.catalog.totalTracks > 0 && rag.catalog.missingCover / rag.catalog.totalTracks >= 0.2) {
      const pct = Math.round((rag.catalog.missingCover / rag.catalog.totalTracks) * 100);
      anomalies.push({
        id: 'anom_missing_covers',
        category: 'metadata',
        severity: 'medium',
        title: 'نرخ بالای نواهای فاقد کاور',
        detail: 'کاور مناسب باعث بهبود تجربه بصری و اشتراک‌گذاری شبکه‌های اجتماعی می‌شود.',
        metric: `${rag.catalog.missingCover} نوا (${pct}%)`,
      });
    }

    if (rag.catalog.lyricsQueuePending >= 20) {
      anomalies.push({
        id: 'anom_lyrics_queue',
        category: 'metadata',
        severity: 'low',
        title: 'انباشت صف تأیید لیریکس',
        detail: 'نتایج اسکن خودکار در صف بررسی منتظر تأیید یا پاک‌سازی نامطابق‌ها هستند.',
        metric: `${rag.catalog.lyricsQueuePending} مورد`,
      });
    }

    return anomalies;
  }

  async buildWeeklyReport(providedRag?: KhimebanRagContext): Promise<KhimebanWeeklyReport> {
    const rag = providedRag || (await this.buildRagContext());
    const state = await this.loadState();
    const now = Date.now();
    const cur = rag.users.newLast7d;
    const prev = rag.users.previous7dSignups;
    const signupDeltaPercent = prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null;
    const lyricsCovered = rag.catalog.lyricsSynced + rag.catalog.lyricsPlain;
    const lyricsCoveragePercent = rag.catalog.totalTracks > 0
      ? Math.round((lyricsCovered / rag.catalog.totalTracks) * 100)
      : 0;
    const anomalies = this.detectAnomalies(rag);
    const contentCalendar = await this.getMergedCalendarItems(now);

    const highlights: string[] = [
      `ثبت‌نام ۷ روز اخیر: ${cur.toLocaleString('fa-IR')} کاربر${signupDeltaPercent == null ? '' : ` (${signupDeltaPercent > 0 ? '+' : ''}${signupDeltaPercent}% نسبت به هفته قبل)`}`,
      `پوشش متن (لیریکس): ${lyricsCoveragePercent}% (${rag.catalog.lyricsSynced.toLocaleString('fa-IR')} زمان‌دار و ${rag.catalog.lyricsPlain.toLocaleString('fa-IR')} ساده)`,
      `منبع اصلی ثبت‌نام‌ها: ${rag.users.topPlatforms[0]?.platform || 'وب'}`,
    ];

    const periodLabel = '۷ روز اخیر در مقایسه با ۷ روز قبل از آن';
    const [cachePolicy, supportStaging] = await Promise.all([
      this.getMediaCachePolicy(),
      this.getArtistSupportStaging(),
    ]);

    const draft: KhimebanWeeklyReport = {
      generatedAt: now,
      periodLabel,
      current7dSignups: cur,
      previous7dSignups: prev,
      signupDeltaPercent,
      newLast24h: rag.users.newLast24h,
      totalUsers: rag.users.total,
      totalPlaysTracked: rag.users.totalPlaysTracked,
      totalTracks: rag.catalog.totalTracks,
      uniqueArtists: rag.catalog.uniqueArtists,
      lyricsCoveragePercent,
      bilingualPendingIssues: rag.bilingual.pendingIssues,
      topPlatforms: rag.users.topPlatforms,
      highlights,
      anomalies,
      contentCalendar,
      markdown: '',
    };

    draft.markdown = buildFullOverviewMarkdown({
      weekly: draft,
      actions: state.actions,
      cachePolicy,
      supportStaging,
    });

    state.lastWeeklyReport = draft;
    await this.saveState(state);
    return draft;
  }

  // ─── Autonomous Action Proposals (AI-Analyzed Before / After + Explainable) ──

  async generateActionProposals(focusRole: KhimebanRole = 'overview'): Promise<KhimebanActionProposal[]> {
    const res = await this.generateActionProposalsDetailed(focusRole, { useAi: true });
    return res.actions;
  }

  async generateActionProposalsDetailed(
    focusRole: KhimebanRole = 'overview',
    options: { useAi?: boolean } = {},
  ): Promise<{
    actions: KhimebanActionProposal[];
    aiUsed: boolean;
    degraded: boolean;
    message: string;
    addedOrUpdated: number;
  }> {
    const useAi = options.useAi !== false;
    const state = await this.loadState();
    const [rag, seo, cachePolicy, lyricsQueue, bilingualDoc, curation] = await Promise.all([
      this.buildRagContext(),
      loadSeoSettings(this.deps.store),
      this.getMediaCachePolicy(),
      this.deps.store.loadAppDocument<any>('lyrics_review_queue').catch(() => null),
      this.deps.store.loadAppDocument<any>('bilingual_ai_audit').catch(() => null),
      loadHomeExploreCuration(this.deps.store).catch(() => null),
    ]);

    const now = Date.now();
    const existingById = new Map<string, KhimebanActionProposal>();
    for (const a of state.actions) {
      // Prune stale false-positive pending SEO advisories when SEO is genuinely configured
      if (
        a.status === 'pending' &&
        a.kind === 'advisory_manual' &&
        rag.seo.hasTitle &&
        rag.seo.hasDescription
      ) {
        const blob = `${a.title} ${a.summary} ${JSON.stringify(a.beforeState || {})} ${JSON.stringify(a.evidence || [])}`;
        if (/seo\.configured:\s*false|hasTitle:\s*false|hasDescription:\s*false|تنظیمات پایه سئو.*خالی/i.test(blob)) {
          continue;
        }
      }
      existingById.set(a.id, a);
    }

    const candidates: KhimebanActionProposal[] = [];
    const newlyHighSensitive: KhimebanActionProposal[] = [];

    const pushCandidate = (p: Omit<KhimebanActionProposal, 'createdAt' | 'updatedAt' | 'status' | 'reportMarkdown'>) => {
      if (focusRole !== 'overview' && p.role !== focusRole && p.sensitivity !== 'critical') return;
      const prev = existingById.get(p.id);
      if (prev && prev.status !== 'pending') return; // Never overwrite user's decided actions
      const action: KhimebanActionProposal = {
        ...p,
        status: 'pending',
        createdAt: prev?.createdAt || now,
        updatedAt: now,
        telegramNotifiedAt: prev?.telegramNotifiedAt || null,
        reportMarkdown: prev?.reportMarkdown || null,
        source: p.source || 'local_rule',
      };
      candidates.push(action);
      if (!prev && (action.sensitivity === 'high' || action.sensitivity === 'critical')) {
        newlyHighSensitive.push(action);
      }
    };

    // 1. SEO Settings safe patch
    const seoBefore: Record<string, unknown> = {};
    const seoAfter: Record<string, unknown> = {};
    const seoDiff: KhimebanActionDiffLine[] = [];
    if (!String(seo.defaultTitle || '').trim()) {
      seoBefore.defaultTitle = '(خالی)';
      seoAfter.defaultTitle = DEFAULT_SEO_SETTINGS.defaultTitle;
      seoDiff.push({ field: 'عنوان پیش‌فرض سئو', before: '(خالی)', after: DEFAULT_SEO_SETTINGS.defaultTitle });
    }
    if (!String(seo.defaultDescription || '').trim()) {
      seoBefore.defaultDescription = '(خالی)';
      seoAfter.defaultDescription = DEFAULT_SEO_SETTINGS.defaultDescription;
      seoDiff.push({ field: 'توضیحات متا', before: '(خالی)', after: DEFAULT_SEO_SETTINGS.defaultDescription });
    }
    if (!String(seo.defaultKeywords || '').trim()) {
      seoBefore.defaultKeywords = '(خالی)';
      seoAfter.defaultKeywords = DEFAULT_SEO_SETTINGS.defaultKeywords;
      seoDiff.push({ field: 'کلمات کلیدی', before: '(خالی)', after: DEFAULT_SEO_SETTINGS.defaultKeywords });
    }
    if (!seo.indexLyricsInSitemap) {
      seoBefore.indexLyricsInSitemap = false;
      seoAfter.indexLyricsInSitemap = true;
      seoDiff.push({ field: 'ایندکس متن نواها در Sitemap', before: 'غیرفعال', after: 'فعال' });
    }
    if (seoDiff.length > 0) {
      pushCandidate({
        id: buildActionId('seo_settings_patch', seoDiff.map((d) => d.field).join('|')),
        role: 'seo',
        kind: 'seo_settings_patch',
        sensitivity: 'low',
        title: 'تکمیل خودکار تنظیمات پایه سئو',
        summary: 'خیمه‌بان می‌تواند فیلدهای خالی سئو و ایندکس متن نواها در سایت‌مپ را با مقادیر استاندارد خیمه تکمیل کند.',
        rationale: 'بدون عنوان/توضیحات متا و ایندکس متن نواها، موتورهای جستجو بخش بزرگی از محتوای مذهبی و اشعار خیمه را به‌درستی نمایش نمی‌دهند.',
        expectedImpact: 'افزایش نرخ کلیک (CTR) در نتایج جستجو و ایندکس شدن صفحات شعر و نوا در گوگل.',
        riskNote: 'ریسک بسیار پایین؛ مقادیر قبلی در گزارش Markdown ذخیره می‌شوند و هر زمان قابل بازگردانی هستند.',
        evidence: [
          `عنوان سئو: ${rag.seo.hasTitle ? 'تنظیم‌شده' : 'خالی'}`,
          `توضیحات متا: ${rag.seo.hasDescription ? 'تنظیم‌شده' : 'خالی'}`,
          `تعداد نواهای دارای متن: ${(rag.catalog.lyricsSynced + rag.catalog.lyricsPlain).toLocaleString('fa-IR')}`,
        ],
        source: 'local_rule',
        canAutoExecute: true,
        beforeState: seoBefore,
        afterState: seoAfter,
        diffLines: seoDiff,
      });
    }

    // 2. Media Cache Split optimization (ParsPack image edge vs origin audio stream)
    const cacheNeedsFix = !cachePolicy.splitEnabled || !cachePolicy.sendCdnHeaders || cachePolicy.imageEdgeMaxAgeSec < 86400;
    if (cacheNeedsFix) {
      const before = {
        splitEnabled: cachePolicy.splitEnabled,
        sendCdnHeaders: cachePolicy.sendCdnHeaders,
        imageEdgeMaxAgeSec: cachePolicy.imageEdgeMaxAgeSec,
        thumbnailEdgeMaxAgeSec: cachePolicy.thumbnailEdgeMaxAgeSec,
        streamCacheMode: cachePolicy.streamCacheMode,
      };
      const after = {
        splitEnabled: true,
        sendCdnHeaders: true,
        imageEdgeMaxAgeSec: Math.max(86400, cachePolicy.imageEdgeMaxAgeSec),
        thumbnailEdgeMaxAgeSec: Math.max(604800, cachePolicy.thumbnailEdgeMaxAgeSec),
        streamCacheMode: 'private_no_store' as const,
      };
      pushCandidate({
        id: buildActionId('media_cache_policy_patch', `${before.splitEnabled}_${before.sendCdnHeaders}_${before.imageEdgeMaxAgeSec}`),
        role: 'devops',
        kind: 'media_cache_policy_patch',
        sensitivity: 'high',
        title: 'بهینه‌سازی تفکیک کش تصویر و استریم صوت',
        summary: 'کاورها و تصاویر روی لبه CDN (پارس‌پک) کش می‌شوند و استریم صوت /api/stream به‌صورت Range-safe مستقیم از مبدأ سرو می‌شود.',
        rationale: 'جداسازی کش کاورها از استریم صوت باعث می‌شود ترافیک تصاویر روی CDN بماند و استریم Range دچار اختلال یا پر شدن کش موقت نشود.',
        expectedImpact: 'کاهش بار سرور مبدأ در بارگذاری کاورها و ثبات بیشتر هنگام پخش و جلو/عقب بردن نواها.',
        riskNote: 'تغییر فقط هدرهای کش را تنظیم می‌کند و روی فایل‌های صوتی یا دیتابیس اثری ندارد.',
        evidence: [
          `وضعیت تفکیک فعلی: ${before.splitEnabled ? 'فعال' : 'غیرفعال'}`,
          `TTL فعلی تصاویر در لبه CDN: ${before.imageEdgeMaxAgeSec}s`,
          `حالت فعلی استریم: ${before.streamCacheMode}`,
        ],
        source: 'local_rule',
        canAutoExecute: true,
        beforeState: before,
        afterState: after,
        diffLines: [
          { field: 'تفکیک کش تصویر/استریم', before: String(before.splitEnabled), after: 'true' },
          { field: 'هدرهای CDN-Cache-Control', before: String(before.sendCdnHeaders), after: 'true' },
          { field: 'TTL لبه تصاویر (ثانیه)', before: String(before.imageEdgeMaxAgeSec), after: String(after.imageEdgeMaxAgeSec) },
          { field: 'حالت استریم صوت', before: before.streamCacheMode, after: 'private_no_store' },
        ],
      });
    }

    // 3. Clear mismatch items from lyrics review queue
    const qItems: any[] = Array.isArray(lyricsQueue?.items) ? lyricsQueue.items : [];
    const mismatchCount = qItems.filter((it) => it?.matchLevel === 'mismatch').length;
    if (mismatchCount > 0) {
      pushCandidate({
        id: buildActionId('lyrics_clear_mismatches', String(mismatchCount)),
        role: 'content',
        kind: 'lyrics_clear_mismatches',
        sensitivity: 'medium',
        title: `پاک‌سازی ${mismatchCount.toLocaleString('fa-IR')} مورد نامطابق از صف تأیید لیریکس`,
        summary: 'موارد با سطح تطبیق mismatch (مداح یا عنوان ناهمخوان) از صف بررسی حذف می‌شوند تا فقط نتایج معتبر باقی بمانند.',
        rationale: 'نگه‌داشتن نتایج نامطابق در صف باعث اتلاف وقت ادمین و خطر انتشار اشتباه شعر یک نوا روی نوای دیگر می‌شود.',
        expectedImpact: 'صف بررسی تمیزتر، تأیید سریع‌تر متن‌های صحیح و جلوگیری از خطای محتوایی.',
        riskNote: 'تنها اقلام با برچسب mismatch از صف موقت حذف می‌شوند و متن‌های ذخیره‌شده اصلی دست‌نخورده می‌مانند.',
        evidence: [
          `موارد mismatch: ${mismatchCount.toLocaleString('fa-IR')}`,
          `کل صف بررسی: ${qItems.length.toLocaleString('fa-IR')}`,
        ],
        source: 'local_rule',
        canAutoExecute: true,
        beforeState: { queueTotal: qItems.length, mismatchCount },
        afterState: { queueTotal: qItems.length - mismatchCount, mismatchCount: 0 },
        diffLines: [
          { field: 'موارد mismatch در صف', before: `${mismatchCount} مورد`, after: '۰ مورد' },
          { field: 'کل اقلام باقی‌مانده در صف', before: `${qItems.length} مورد`, after: `${qItems.length - mismatchCount} مورد` },
        ],
      });
    }

    // 4. Apply high-confidence safe bilingual EN suggestions
    const bItems: any[] = Array.isArray(bilingualDoc?.items) ? bilingualDoc.items : [];
    const safeBilingual = bItems.filter(
      (it) =>
        it?.status === 'pending' &&
        !it?.isExistingEnFake &&
        Number(it?.confidence || 0) >= 90 &&
        String(it?.suggestedEn || '').trim() &&
        it?.kind === 'track',
    );
    if (safeBilingual.length > 0 && this.deps.applyBilingualSafeItems) {
      const sample = safeBilingual.slice(0, 3).map((i) => i.suggestedEn).join('، ');
      pushCandidate({
        id: buildActionId('bilingual_apply_verified_safe', String(safeBilingual.length)),
        role: 'content',
        kind: 'bilingual_apply_verified_safe',
        sensitivity: 'medium',
        title: `اعمال ${safeBilingual.length.toLocaleString('fa-IR')} عنوان انگلیسی با اطمینان بالا (≥۹۰٪)`,
        summary: `پیشنهادهای غیرفیک و مطمئن ممیزی دوزبانه به‌صورت خودکار روی کاتالوگ اعمال می‌شوند (نمونه: ${sample}).`,
        rationale: 'تکمیل عنوان انگلیسی معتبر به جستجوی دوزبانه، یافتن دقیق‌تر لیریکس و بهبود سئو کمک مستقیم می‌کند.',
        expectedImpact: `تکمیل سریع‌تر ${safeBilingual.length.toLocaleString('fa-IR')} نوا بدون نیاز به بررسی دستی موردبه‌مورد.`,
        riskNote: 'فقط موارد با اطمینان ≥۹۰٪ و غیرفیک انتخاب می‌شوند؛ عنوان فارسی نواها تغییر نمی‌کند.',
        evidence: [
          `موارد مطمئن منتظر: ${safeBilingual.length.toLocaleString('fa-IR')}`,
          `نمونه: ${sample}`,
        ],
        source: 'local_rule',
        canAutoExecute: true,
        beforeState: { pendingSafeCount: safeBilingual.length },
        afterState: { pendingSafeCount: 0, appliedCount: safeBilingual.length },
        diffLines: [
          { field: 'پیشنهادهای مطمئن منتظر', before: `${safeBilingual.length} نوا`, after: 'اعمال‌شده روی کاتالوگ' },
        ],
      });
    }

    // 5. Home layout optimization (ensure artist_albums visible & promo_slides first)
    if (curation && Array.isArray(curation.homeSections)) {
      const sections = curation.homeSections;
      const artistAlbums = sections.find((s) => s.kind === 'artist_albums');
      const promoIdx = sections.findIndex((s) => s.kind === 'promo_slides');
      if ((artistAlbums && !artistAlbums.visible) || promoIdx > 0) {
        const beforeSummary = `promo_slides@${promoIdx}, artist_albums=${artistAlbums?.visible ? 'on' : 'off'}`;
        pushCandidate({
          id: buildActionId('home_layout_optimize', beforeSummary),
          role: 'growth',
          kind: 'home_layout_optimize',
          sensitivity: 'medium',
          title: 'بهینه‌سازی چیدمان بخش‌های صفحه خانه',
          summary: 'اسلایدر ویژه در صدر صفحه خانه قرار می‌گیرد و بخش آلبوم‌های مداحان فعال می‌شود تا کشف آلبوم‌ها افزایش یابد.',
          rationale: 'قرار گرفتن اسلایدر ویژه در ابتدای صفحه اول و دیده‌شدن آلبوم‌های مداحان، نرخ کشف و زمان شنیدن در هر بازدید را افزایش می‌دهد.',
          expectedImpact: 'افزایش بازدید آلبوم‌های کامل و بهبود دسترسی کاربران جدید به گلچین‌های منتخب.',
          riskNote: 'فقط ترتیب نمایش بخش‌ها تغییر می‌کند و هیچ محتوایی حذف نمی‌شود.',
          evidence: [
            `جایگاه فعلی اسلایدر ویژه: ردیف ${promoIdx + 1}`,
            `نمایش آلبوم‌های مداحان: ${artistAlbums?.visible ? 'فعال' : 'مخفی'}`,
          ],
          source: 'local_rule',
          canAutoExecute: true,
          beforeState: { promoIndex: promoIdx, artistAlbumsVisible: Boolean(artistAlbums?.visible) },
          afterState: { promoIndex: 0, artistAlbumsVisible: true },
          diffLines: [
            { field: 'جایگاه اسلایدر ویژه', before: `ردیف ${promoIdx + 1}`, after: 'ردیف ۱' },
            { field: 'نمایش آلبوم‌های مداحان', before: artistAlbums?.visible ? 'فعال' : 'مخفی', after: 'فعال' },
          ],
        });
      }
    }

    // 6. Advisory-only Security / High Server Load alert (NEVER mutates security/code)
    if (rag.security.status === 'alert') {
      pushCandidate({
        id: buildActionId('advisory_manual', `sec_${rag.security.failedLoginsRecent}_${rag.security.openUserReports}`),
        role: 'security',
        kind: 'advisory_manual',
        sensitivity: 'critical',
        title: 'هشدار امنیتی دژبان (نیازمند بررسی انسانی)',
        summary: 'دژبان امنیتی فقط-خواندنی است و هیچ تغییری خودکار اعمال نمی‌کند. لطفاً لاگ ورودها و گزارش‌های باز را بررسی کنید.',
        rationale: 'افزایش خطاهای احراز هویت یا گزارش‌های باز ممکن است نشانه تلاش نامتعارف یا خطای تجربه کاربری در ورود باشد.',
        expectedImpact: 'پیشگیری از سوءاستفاده احتمالی و رفع سریع‌تر مشکلات ورود کاربران واقعی.',
        riskNote: 'این مورد فقط مشورتی است؛ هیچ IP مسدود یا حسابی تغییر داده نمی‌شود.',
        evidence: rag.security.notes,
        source: 'local_rule',
        canAutoExecute: false,
        beforeState: { status: rag.security.status, failedLoginsRecent: rag.security.failedLoginsRecent, openUserReports: rag.security.openUserReports },
        afterState: { recommendedAction: 'بررسی دستی لاگ فعالیت و محدودیت نرخ' },
        diffLines: [
          { field: 'وضعیت دژبان', before: 'هشدار (alert)', after: 'بررسی و تأیید ادمین' },
          { field: 'خطاهای ورود اخیر', before: String(rag.security.failedLoginsRecent), after: 'پایش در پنل سرور' },
        ],
      });
    }

    if ((rag.system.diskPercent ?? 0) >= 88 || (rag.system.ramPercent ?? 0) >= 88) {
      pushCandidate({
        id: buildActionId('advisory_manual', `srv_${rag.system.ramPercent}_${rag.system.diskPercent}`),
        role: 'devops',
        kind: 'advisory_manual',
        sensitivity: 'high',
        title: 'مصرف بحرانی منابع سرور (پاک‌سازی دستی توصیه می‌شود)',
        summary: 'برای جلوگیری از کندی استریم، فایل‌های موقت، بکاپ‌های قدیمی یا سرویس‌های پرمصرف را بررسی کنید.',
        rationale: 'نزدیک شدن مصرف RAM یا دیسک به سقف ظرفیت، خطر خطای آپلود و وقفه در پخش هم‌زمان نواها را بالا می‌برد.',
        expectedImpact: 'بازگشت حاشیه ایمن سرور و پایداری پخش در ساعات اوج مصرف.',
        riskNote: 'فقط مشورتی است و هیچ فایلی بدون تأیید شما حذف نمی‌شود.',
        evidence: [
          `RAM: ${rag.system.ramPercent ?? '—'}%`,
          `Disk: ${rag.system.diskPercent ?? '—'}%`,
          `CPU: ${rag.system.cpuPercent ?? '—'}%`,
        ],
        source: 'local_rule',
        canAutoExecute: false,
        beforeState: { ramPercent: rag.system.ramPercent, diskPercent: rag.system.diskPercent },
        afterState: { target: 'RAM و Disk زیر ۸۰٪' },
        diffLines: [
          { field: 'مصرف RAM', before: `${rag.system.ramPercent ?? '—'}%`, after: '< 80%' },
          { field: 'مصرف Disk', before: `${rag.system.diskPercent ?? '—'}%`, after: '< 80%' },
        ],
      });
    }

    // 7. Always evaluate baseline real-data opportunities when key operational gaps exist
    const lyricsCovered = rag.catalog.lyricsSynced + rag.catalog.lyricsPlain;
    const lyricsPct = rag.catalog.totalTracks > 0 ? Math.round((lyricsCovered / rag.catalog.totalTracks) * 100) : 0;
    if (rag.catalog.totalTracks > 0 && rag.catalog.lyricsMissing > 0 && lyricsPct < 80) {
      pushCandidate({
        id: buildActionId('advisory_manual', `lyrics_gap_${Math.floor(lyricsPct / 10)}`),
        role: 'content',
        kind: 'advisory_manual',
        sensitivity: lyricsPct < 40 ? 'high' : 'medium',
        title: `ارتقای پوشش متن (لیریکس) از ${lyricsPct.toLocaleString('fa-IR')}٪ به بالای ۸۰٪`,
        summary: `در حال حاضر ${rag.catalog.lyricsMissing.toLocaleString('fa-IR')} نوا فاقد متن هستند؛ اولویت‌دهی به نواهای پربازدید، ماندگاری شنونده و سئو را به‌طور محسوسی تقویت می‌کند.`,
        rationale: 'وجود متن هم‌زمان یا ساده در حین پخش باعث افزایش زمان حضور کاربر در اپلیکیشن و ایجاد صفحات قابل ایندکس در گوگل می‌شود.',
        expectedImpact: `کاهش تدریجی نواهای بدون متن و رشد نرخ تعامل با پلیر تمام‌صفحه.`,
        riskNote: 'پیشنهاد اجرایی بدون ریسک؛ از طریق بخش «شعر و متن ← دریافت گروهی لیریکس» قابل اجرا است.',
        evidence: [
          `نواهای کل: ${rag.catalog.totalTracks.toLocaleString('fa-IR')}`,
          `زمان‌دار: ${rag.catalog.lyricsSynced.toLocaleString('fa-IR')} | ساده: ${rag.catalog.lyricsPlain.toLocaleString('fa-IR')}`,
          `فاقد متن: ${rag.catalog.lyricsMissing.toLocaleString('fa-IR')}`,
        ],
        source: 'local_rule',
        canAutoExecute: false,
        beforeState: { lyricsCoveragePercent: lyricsPct, lyricsMissing: rag.catalog.lyricsMissing },
        afterState: { targetCoveragePercent: Math.min(95, Math.max(80, lyricsPct + 25)) },
        diffLines: [
          { field: 'پوشش متن نواها', before: `${lyricsPct}%`, after: `${Math.min(95, Math.max(80, lyricsPct + 25))}%` },
          { field: 'نواهای فاقد متن', before: `${rag.catalog.lyricsMissing.toLocaleString('fa-IR')} نوا`, after: 'اسکن اولویت‌دار در صف تأیید' },
        ],
      });
    }

    if (rag.catalog.missingTitleEn > 0 || rag.catalog.missingCover > 0) {
      pushCandidate({
        id: buildActionId('advisory_manual', `meta_gap_${Math.floor((rag.catalog.missingTitleEn + rag.catalog.missingCover) / 10)}`),
        role: 'content',
        kind: 'advisory_manual',
        sensitivity: 'low',
        title: 'تکمیل عنوان انگلیسی و کاورهای ناقص کاتالوگ',
        summary: `${rag.catalog.missingTitleEn.toLocaleString('fa-IR')} نوا بدون عنوان انگلیسی و ${rag.catalog.missingCover.toLocaleString('fa-IR')} نوا بدون کاور هستند.`,
        rationale: 'کاور و عنوان دوزبانه دقیق ظاهر صفحه خانه و مینی‌پلیر موبایل را حرفه‌ای‌تر می‌کند و دقت جستجو و کشف لیریکس را بالا می‌برد.',
        expectedImpact: 'بهبود کیفیت بصری کاتالوگ، نرخ اشتراک‌گذاری لینک‌ها و سئوی دوزبانه.',
        riskNote: 'این اقدام به صورت پیشنهادی ثبت شده و تغییری بدون بررسی شما در کتابخانه ایجاد نمی‌کند.',
        evidence: [
          `فاقد عنوان انگلیسی: ${rag.catalog.missingTitleEn.toLocaleString('fa-IR')}`,
          `فاقد کاور: ${rag.catalog.missingCover.toLocaleString('fa-IR')}`,
        ],
        source: 'local_rule',
        canAutoExecute: false,
        beforeState: { missingTitleEn: rag.catalog.missingTitleEn, missingCover: rag.catalog.missingCover },
        afterState: { missingTitleEn: 0, missingCover: 0 },
        diffLines: [
          { field: 'نواهای فاقد عنوان انگلیسی', before: `${rag.catalog.missingTitleEn.toLocaleString('fa-IR')} نوا`, after: '۰ (تکمیل دوزبانه)' },
          { field: 'نواهای فاقد کاور', before: `${rag.catalog.missingCover.toLocaleString('fa-IR')} نوا`, after: '۰ (کاور اختصاصی/مداح)' },
        ],
      });
    }

    // 8. Real Gemini AI Analysis: Enrich existing proposals + Generate new explainable AI proposals
    let aiUsed = false;
    let degraded = false;
    let message = '';

    if (useAi) {
      const guard = this.checkCallAllowed(state);
      if (!guard.ok) {
        degraded = true;
        message = 'reason' in guard ? guard.reason : 'هوش مصنوعی در دسترس نیست.';
      } else {
        try {
          const parsed = await this.callGeminiJson<{
            executiveSummary?: string;
            enrichments?: Array<{
              id?: string;
              rationale?: string;
              expectedImpact?: string;
              riskNote?: string;
              evidence?: string[];
            }>;
            seoOptimization?: {
              shouldPropose?: boolean;
              title?: string;
              summary?: string;
              rationale?: string;
              expectedImpact?: string;
              riskNote?: string;
              evidence?: string[];
              proposedDefaultTitle?: string;
              proposedDefaultDescription?: string;
              proposedDefaultKeywords?: string;
            };
            proposals?: Array<{
              role?: string;
              sensitivity?: string;
              title?: string;
              summary?: string;
              rationale?: string;
              expectedImpact?: string;
              riskNote?: string;
              evidence?: string[];
              diffLines?: Array<{ field?: string; before?: string; after?: string }>;
            }>;
          }>(
            state,
            guard.apiKey,
            {
              task: 'explainable_improvement_proposals',
              focusRole,
              focusRoleLabel: ROLE_LABELS_FA[focusRole],
              ragSnapshot: rag,
              currentSeo: {
                defaultTitle: seo.defaultTitle || '',
                defaultDescription: seo.defaultDescription || '',
                defaultKeywords: seo.defaultKeywords || '',
                indexLyricsInSitemap: Boolean(seo.indexLyricsInSitemap),
              },
              currentCachePolicy: {
                splitEnabled: cachePolicy.splitEnabled,
                imageEdgeMaxAgeSec: cachePolicy.imageEdgeMaxAgeSec,
                thumbnailEdgeMaxAgeSec: cachePolicy.thumbnailEdgeMaxAgeSec,
                streamCacheMode: cachePolicy.streamCacheMode,
              },
              existingCandidates: candidates.map((c) => ({
                id: c.id,
                title: c.title,
                summary: c.summary,
                diffLines: c.diffLines,
              })),
              instructions:
                'Examine the real Khime snapshot carefully. (1) For each existingCandidate, write sharper Persian rationale (WHY change it), expectedImpact, riskNote, and exact evidence. ' +
                '(2) Optionally propose ONE concrete SEO rewrite in seoOptimization (with shouldPropose=true only if you can genuinely improve title/description/keywords grounded in the real catalog). NOTE: Do NOT claim seo.configured=false when currentSeo has non-empty values. ' +
                '(3) Produce 2 to 4 concrete, NON-DUPLICATE, explainable operational/product/content/growth/devops improvement proposals in proposals[]. NEVER repeat topics already covered in existingCandidates (e.g. missingTitleEn, missingCover, SEO setup, lyrics gap, media cache split). Each proposal MUST have real before/after diffLines, clear Persian rationale, expectedImpact, riskNote, and evidence strictly grounded in ragSnapshot. NEVER invent fake metrics.',
            },
            {
              type: 'object',
              properties: {
                executiveSummary: { type: 'string' },
                enrichments: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      rationale: { type: 'string' },
                      expectedImpact: { type: 'string' },
                      riskNote: { type: 'string' },
                      evidence: { type: 'array', items: { type: 'string' } },
                    },
                    required: ['id', 'rationale', 'expectedImpact', 'riskNote', 'evidence'],
                  },
                },
                seoOptimization: {
                  type: 'object',
                  properties: {
                    shouldPropose: { type: 'boolean' },
                    title: { type: 'string' },
                    summary: { type: 'string' },
                    rationale: { type: 'string' },
                    expectedImpact: { type: 'string' },
                    riskNote: { type: 'string' },
                    evidence: { type: 'array', items: { type: 'string' } },
                    proposedDefaultTitle: { type: 'string' },
                    proposedDefaultDescription: { type: 'string' },
                    proposedDefaultKeywords: { type: 'string' },
                  },
                  required: ['shouldPropose'],
                },
                proposals: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      role: { type: 'string', enum: Array.from(VALID_ROLES) },
                      sensitivity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                      title: { type: 'string' },
                      summary: { type: 'string' },
                      rationale: { type: 'string' },
                      expectedImpact: { type: 'string' },
                      riskNote: { type: 'string' },
                      evidence: { type: 'array', items: { type: 'string' } },
                      diffLines: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            field: { type: 'string' },
                            before: { type: 'string' },
                            after: { type: 'string' },
                          },
                          required: ['field', 'before', 'after'],
                        },
                      },
                    },
                    required: ['role', 'sensitivity', 'title', 'summary', 'rationale', 'expectedImpact', 'riskNote', 'evidence', 'diffLines'],
                  },
                },
              },
              required: ['executiveSummary', 'enrichments', 'proposals'],
            },
            `actions_${focusRole}`,
          );

          aiUsed = true;
          message = sanitizeText(parsed.executiveSummary, 320) || 'تحلیل هوشمند و پیشنهادهای قابل‌توضیح توسط Gemini AI تولید شد.';

          // Apply AI explainability enrichments to deterministic candidates
          const enrichMap = new Map<string, NonNullable<typeof parsed.enrichments>[number]>();
          for (const en of Array.isArray(parsed.enrichments) ? parsed.enrichments : []) {
            if (en?.id) enrichMap.set(String(en.id), en);
          }
          for (const cand of candidates) {
            const en = enrichMap.get(cand.id);
            if (!en) continue;
            if (en.rationale) cand.rationale = sanitizeText(en.rationale, 500);
            if (en.expectedImpact) cand.expectedImpact = sanitizeText(en.expectedImpact, 320);
            if (en.riskNote) cand.riskNote = sanitizeText(en.riskNote, 260);
            if (Array.isArray(en.evidence) && en.evidence.length > 0) {
              cand.evidence = en.evidence.slice(0, 4).map((x) => sanitizeText(x, 160));
            }
            cand.source = 'ai';
          }

          // Optional concrete AI-proposed SEO rewrite (auto-executable after owner approval!)
          const seoOpt = parsed.seoOptimization;
          if (seoOpt?.shouldPropose) {
            const nextTitle = sanitizeText(seoOpt.proposedDefaultTitle, 110);
            const nextDesc = sanitizeText(seoOpt.proposedDefaultDescription, 220);
            const nextKw = sanitizeText(seoOpt.proposedDefaultKeywords, 280);
            const curTitle = String(seo.defaultTitle || '').trim();
            const curDesc = String(seo.defaultDescription || '').trim();
            const curKw = String(seo.defaultKeywords || '').trim();

            const optBefore: Record<string, unknown> = {};
            const optAfter: Record<string, unknown> = {};
            const optDiff: KhimebanActionDiffLine[] = [];
            if (nextTitle && nextTitle !== curTitle) {
              optBefore.defaultTitle = curTitle;
              optAfter.defaultTitle = nextTitle;
              optDiff.push({ field: 'عنوان پیش‌فرض سئو', before: curTitle || '(خالی)', after: nextTitle });
            }
            if (nextDesc && nextDesc !== curDesc) {
              optBefore.defaultDescription = curDesc;
              optAfter.defaultDescription = nextDesc;
              optDiff.push({ field: 'توضیحات متا', before: curDesc || '(خالی)', after: nextDesc });
            }
            if (nextKw && nextKw !== curKw) {
              optBefore.defaultKeywords = curKw;
              optAfter.defaultKeywords = nextKw;
              optDiff.push({ field: 'کلمات کلیدی سئو', before: curKw || '(خالی)', after: nextKw });
            }
            if (optDiff.length > 0 && seoDiff.length === 0) {
              pushCandidate({
                id: buildActionId('seo_settings_patch', `ai_${nextTitle}_${nextDesc}`.slice(0, 80)),
                role: 'seo',
                kind: 'seo_settings_patch',
                sensitivity: 'low',
                title: sanitizeText(seoOpt.title, 120) || 'بهینه‌سازی هوشمند متادیتای سئو بر اساس کاتالوگ واقعی',
                summary: sanitizeText(seoOpt.summary, 300) || 'پیشنهاد بازنویسی عنوان، توضیحات متا و کلمات کلیدی توسط هوش مصنوعی برای جذب جستجوهای هدفمندتر.',
                rationale: sanitizeText(seoOpt.rationale, 500),
                expectedImpact: sanitizeText(seoOpt.expectedImpact, 320),
                riskNote: sanitizeText(seoOpt.riskNote, 260) || 'قابل بازگردانی از طریق Rollback JSON داخل گزارش Markdown.',
                evidence: (Array.isArray(seoOpt.evidence) ? seoOpt.evidence : []).slice(0, 4).map((x) => sanitizeText(x, 160)),
                source: 'ai',
                canAutoExecute: true,
                beforeState: optBefore,
                afterState: optAfter,
                diffLines: optDiff,
              });
            }
          }

          // Brand-new AI explainable advisory proposals (deduplicated against existing candidates)
          const normalizeKey = (s: string) =>
            String(s || '')
              .toLowerCase()
              .replace(/[\s‌،,.!؟?\-—_:()]+/g, '')
              .trim();
          const hasMetaGapCandidate = candidates.some((c) => /missingTitleEn|missingCover|عنوان انگلیسی|کاورهای ناقص/i.test(`${c.title} ${c.summary}`));
          const hasLyricsGapCandidate = candidates.some((c) => /lyrics_gap|پوشش متن|لیریکس/i.test(`${c.id} ${c.title}`));
          const hasSeoCandidate = candidates.some((c) => c.kind === 'seo_settings_patch');
          const seenKeys = new Set<string>(candidates.map((c) => normalizeKey(c.title)));

          const aiProposals = Array.isArray(parsed.proposals) ? parsed.proposals.slice(0, 5) : [];
          for (const pr of aiProposals) {
            const title = sanitizeText(pr.title, 120);
            if (!title) continue;
            const normTitle = normalizeKey(title);
            const summary = sanitizeText(pr.summary, 320) || 'پیشنهاد بهبود تولیدشده توسط هوش مصنوعی بر اساس آمار زنده خیمه.';
            const combinedText = `${title} ${summary} ${JSON.stringify(pr.evidence || [])}`;

            // Skip duplicates & false-positive SEO-unconfigured advisories
            if (seenKeys.has(normTitle)) continue;
            if (hasMetaGapCandidate && /missingTitleEn|missingCover|عنوان انگلیسی.*کاور|کاور.*عنوان انگلیسی/i.test(combinedText)) continue;
            if (hasLyricsGapCandidate && /پوشش متن|ارتقای پوشش لیریکس/i.test(title)) continue;
            if (hasSeoCandidate && pr.role === 'seo' && /تنظیمات.*سئو|توضیحات متا|عنوان پیش‌فرض/i.test(title)) continue;
            if (rag.seo.hasTitle && rag.seo.hasDescription && /seo\.configured:\s*false|hasTitle:\s*false|hasDescription:\s*false/i.test(combinedText)) continue;

            const prRole: KhimebanRole = VALID_ROLES.has(pr.role as KhimebanRole) ? (pr.role as KhimebanRole) : focusRole;
            const prSens: KhimebanActionProposal['sensitivity'] =
              pr.sensitivity === 'critical' || pr.sensitivity === 'high' || pr.sensitivity === 'medium' || pr.sensitivity === 'low'
                ? pr.sensitivity
                : 'medium';
            const diffLines: KhimebanActionDiffLine[] = (Array.isArray(pr.diffLines) ? pr.diffLines : [])
              .slice(0, 4)
              .map((d) => ({
                field: sanitizeText(d.field, 70) || 'مورد',
                before: sanitizeText(d.before, 160) || 'وضعیت فعلی',
                after: sanitizeText(d.after, 160) || 'وضعیت پیشنهادی',
              }));
            seenKeys.add(normTitle);
            pushCandidate({
              id: buildActionId('advisory_manual', `ai_${prRole}_${title}`),
              role: prRole,
              kind: 'advisory_manual',
              sensitivity: prSens,
              title,
              summary,
              rationale: sanitizeText(pr.rationale, 500),
              expectedImpact: sanitizeText(pr.expectedImpact, 320),
              riskNote: sanitizeText(pr.riskNote, 260) || 'این پیشنهاد مشورتی است و پیش از اعمال دستی شما هیچ تغییری ایجاد نمی‌کند.',
              evidence: (Array.isArray(pr.evidence) ? pr.evidence : []).slice(0, 4).map((x) => sanitizeText(x, 160)),
              source: 'ai',
              canAutoExecute: false,
              beforeState: { summary: diffLines.map((d) => `${d.field}: ${d.before}`) },
              afterState: { summary: diffLines.map((d) => `${d.field}: ${d.after}`) },
              diffLines: diffLines.length
                ? diffLines
                : [{ field: 'وضعیت', before: 'وضعیت فعلی در آمار زنده', after: title }],
            });
          }
        } catch (err) {
          degraded = true;
          message = err instanceof Error ? `خطا در پاسخ هوش مصنوعی (${err.message.slice(0, 120)}) — فعلاً بررسی قاعده‌محور داخلی ثبت شد.` : 'پاسخ هوش مصنوعی موقتاً در دسترس نیست.';
        }
      }
    }

    if (!message) {
      message = candidates.length > 0
        ? `${candidates.length.toLocaleString('fa-IR')} پیشنهاد با بررسی قبل و بعد و دلیل توضیح‌پذیر شناسایی شد.`
        : 'در بررسی فعلی مورد بحرانی یا نقصی یافت نشد.';
    }

    // Merge cleanly keeping decided history
    for (const c of candidates) {
      existingById.set(c.id, c);
    }
    state.actions = Array.from(existingById.values())
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        const srcBoost = (x: KhimebanActionProposal) => (x.source === 'ai' ? 1 : 0);
        const sevOrder = { critical: 4, high: 3, medium: 2, low: 1 };
        return (
          (sevOrder[b.sensitivity] - sevOrder[a.sensitivity]) ||
          (srcBoost(b) - srcBoost(a)) ||
          (b.updatedAt - a.updatedAt)
        );
      })
      .slice(0, MAX_ACTIONS);

    // Notify Telegram for newly created high/critical proposals
    if (this.deps.onHighSensitivityProposal && newlyHighSensitive.length > 0) {
      for (const prop of newlyHighSensitive.slice(0, 3)) {
        try {
          const sent = await this.deps.onHighSensitivityProposal(prop);
          if (sent !== false) {
            const stored = state.actions.find((a) => a.id === prop.id);
            if (stored) stored.telegramNotifiedAt = Date.now();
          }
        } catch {
          // Never break audit if Telegram notification fails
        }
      }
    }

    await this.saveState(state);
    return {
      actions: state.actions,
      aiUsed,
      degraded,
      message,
      addedOrUpdated: candidates.length,
    };
  }

  async runFullAiReview(focusRole: KhimebanRole = 'overview') {
    const audit = await this.runAudit(focusRole, true);
    const weekly = await this.buildWeeklyReport();
    const status = await this.getStatusPayload();
    return {
      ok: true,
      audit,
      weekly,
      status,
    };
  }

  async decideAction(
    id: string,
    decision: 'approve' | 'manual' | 'reject',
    actor: string,
  ): Promise<{ ok: boolean; action?: KhimebanActionProposal; message: string }> {
    const state = await this.loadState();
    const action = state.actions.find((a) => a.id === id);
    if (!action) {
      return { ok: false, message: 'اقدام موردنظر یافت نشد.' };
    }
    if (action.status !== 'pending') {
      return { ok: false, action, message: 'این اقدام قبلاً تعیین‌تکلیف شده است.' };
    }

    const now = Date.now();
    action.updatedAt = now;
    action.executedAt = now;
    action.executedBy = actor || 'admin';

    if (decision === 'reject') {
      action.status = 'rejected';
      action.executionResult = 'این تغییر توسط ادمین رد شد و هیچ تغییری روی دیتابیس اعمال نگردید.';
      action.reportMarkdown = buildActionReportMarkdown(action);
      await this.saveState(state);
      return { ok: true, action, message: 'اقدام رد شد و گزارش مارک‌داون آماده است.' };
    }

    if (decision === 'manual' || !action.canAutoExecute) {
      action.status = 'manual_owner';
      action.executionResult = !action.canAutoExecute
        ? 'این مورد صرفاً مشورتی/امنیتی است و تغییر خودکاری ندارد؛ جهت انجام دستی به مدیر ارجاع داده شد.'
        : 'مدیر ترجیح داد این مورد را خودش دستی انجام دهد؛ تغییر خودکاری اعمال نشد.';
      action.reportMarkdown = buildActionReportMarkdown(action);
      await this.saveState(state);
      return { ok: true, action, message: 'به‌عنوان انجام دستی توسط مدیر ثبت شد.' };
    }

    // Execute allowlisted safe mutations only
    try {
      let resultText = '';
      if (action.kind === 'seo_settings_patch') {
        const current = await loadSeoSettings(this.deps.store);
        const nextDoc = {
          ...current,
          ...action.afterState,
          updatedAt: now,
        };
        await this.deps.store.saveAppDocument(SEO_SETTINGS_DOC_ID, nextDoc);
        invalidateSeoSettingsCache();
        resultText = 'تنظیمات سئو با موفقیت در دیتابیس ذخیره شد و کش سئو پاک‌سازی گردید.';
      } else if (action.kind === 'media_cache_policy_patch') {
        const updated = await this.updateMediaCachePolicy(action.afterState as Partial<MediaCachePolicy>);
        resultText = `سیاست تفکیک کش تصویر و استریم اعمال شد (imageEdge=${updated.imageEdgeMaxAgeSec}s, stream=${updated.streamCacheMode}).`;
      } else if (action.kind === 'lyrics_clear_mismatches') {
        const qDoc = (await this.deps.store.loadAppDocument<any>('lyrics_review_queue').catch(() => null)) || { version: 1, items: [] };
        const items: any[] = Array.isArray(qDoc.items) ? qDoc.items : [];
        const beforeLen = items.length;
        qDoc.items = items.filter((it) => it?.matchLevel !== 'mismatch');
        qDoc.updatedAt = now;
        await this.deps.store.saveAppDocument('lyrics_review_queue', qDoc);
        const removed = beforeLen - qDoc.items.length;
        resultText = `${removed.toLocaleString('fa-IR')} مورد نامطابق (mismatch) از صف تأیید لیریکس حذف شد.`;
      } else if (action.kind === 'bilingual_apply_verified_safe') {
        if (!this.deps.applyBilingualSafeItems) {
          throw new Error('هندلر اعمال خودکار دوزبانه متصل نیست.');
        }
        const bDoc = await this.deps.store.loadAppDocument<any>('bilingual_ai_audit').catch(() => null);
        const bItems: any[] = Array.isArray(bDoc?.items) ? bDoc.items : [];
        const safeItems = bItems
          .filter((it) => it?.status === 'pending' && !it?.isExistingEnFake && Number(it?.confidence || 0) >= 90 && String(it?.suggestedEn || '').trim() && it?.kind === 'track')
          .map((it) => ({ id: String(it.id), titleEn: String(it.suggestedEn).trim() }));
        const appliedCount = await this.deps.applyBilingualSafeItems(safeItems);
        resultText = `${appliedCount.toLocaleString('fa-IR')} عنوان انگلیسی مطمئن روی کاتالوگ اعمال شد.`;
      } else if (action.kind === 'home_layout_optimize') {
        const curation = await loadHomeExploreCuration(this.deps.store);
        const nextSections = [...curation.homeSections];
        const promoIdx = nextSections.findIndex((s) => s.kind === 'promo_slides');
        if (promoIdx > 0) {
          const [promo] = nextSections.splice(promoIdx, 1);
          nextSections.unshift(promo);
        }
        const updatedSections = nextSections.map((s) =>
          s.kind === 'artist_albums' ? { ...s, visible: true } : s,
        );
        await saveHomeExploreCuration(this.deps.store, {
          ...curation,
          homeSections: updatedSections,
          updatedAt: now,
        });
        resultText = 'چیدمان بخش‌های صفحه خانه بهینه‌سازی شد (اسلایدر ویژه در صدر و آلبوم‌های مداحان فعال).';
      } else {
        throw new Error(`نوع اقدام پشتیبانی نمی‌شود: ${action.kind}`);
      }

      action.status = 'approved_executed';
      action.executionResult = resultText;
      action.reportMarkdown = buildActionReportMarkdown(action);
      await this.saveState(state);
      return { ok: true, action, message: resultText };
    } catch (err) {
      action.status = 'failed';
      action.executionResult = `خطا در اجرا: ${err instanceof Error ? err.message : String(err)}`;
      action.reportMarkdown = buildActionReportMarkdown(action);
      await this.saveState(state);
      return { ok: false, action, message: action.executionResult };
    }
  }

  async getActionById(id: string): Promise<KhimebanActionProposal | null> {
    const state = await this.loadState();
    return state.actions.find((a) => a.id === id) || null;
  }

  async getActionReportMarkdown(id: string): Promise<string | null> {
    const action = await this.getActionById(id);
    if (!action) return null;
    return action.reportMarkdown || buildActionReportMarkdown(action);
  }

  async getFullMarkdownReport(): Promise<string> {
    const [state, weekly, cachePolicy, supportStaging] = await Promise.all([
      this.loadState(),
      this.buildWeeklyReport(),
      this.getMediaCachePolicy(),
      this.getArtistSupportStaging(),
    ]);
    return buildFullOverviewMarkdown({
      weekly,
      actions: state.actions,
      cachePolicy,
      supportStaging,
    });
  }

  // ─── Media Cache Split Policy (Images vs Audio Stream) ────────────────────

  async getMediaCachePolicy(): Promise<MediaCachePolicy> {
    const saved = await this.deps.store.loadAppDocument<Partial<MediaCachePolicy> | null>(MEDIA_CACHE_POLICY_DOC_ID).catch(() => null);
    if (saved) {
      return applyRuntimeMediaCachePolicy(saved);
    }
    return getRuntimeMediaCachePolicy();
  }

  async updateMediaCachePolicy(patch: Partial<MediaCachePolicy>): Promise<MediaCachePolicy> {
    const current = await this.getMediaCachePolicy();
    const next = normalizeMediaCachePolicy({
      ...current,
      ...patch,
      updatedAt: Date.now(),
    });
    await this.deps.store.saveAppDocument(MEDIA_CACHE_POLICY_DOC_ID, next);
    return applyRuntimeMediaCachePolicy(next);
  }

  // ─── Artist Support Staging (STRICTLY NON-PRODUCTION) ─────────────────────

  async getArtistSupportStaging(): Promise<ArtistSupportStagingDoc> {
    return loadArtistSupportStaging(this.deps.store);
  }

  async updateArtistSupportStaging(patch: Partial<ArtistSupportStagingDoc>): Promise<ArtistSupportStagingDoc> {
    return saveArtistSupportStaging(this.deps.store, patch);
  }

  // ─── Approve & Execute All Safe Pending Actions ───────────────────────────

  async approveAllSafeActions(actor: string): Promise<{
    ok: boolean;
    executedCount: number;
    failedCount: number;
    results: Array<{ id: string; title: string; ok: boolean; message: string }>;
    message: string;
  }> {
    const state = await this.loadState();
    const targets = state.actions.filter((a) => a.status === 'pending' && a.canAutoExecute);
    if (targets.length === 0) {
      return {
        ok: true,
        executedCount: 0,
        failedCount: 0,
        results: [],
        message: 'هیچ اقدام قابل‌اجرای ایمن منتظر تأیید وجود ندارد.',
      };
    }

    let executedCount = 0;
    let failedCount = 0;
    const results: Array<{ id: string; title: string; ok: boolean; message: string }> = [];
    for (const target of targets) {
      const res = await this.decideAction(target.id, 'approve', actor);
      if (res.ok) executedCount += 1;
      else failedCount += 1;
      results.push({ id: target.id, title: target.title, ok: res.ok, message: res.message });
    }

    return {
      ok: failedCount === 0,
      executedCount,
      failedCount,
      results,
      message: `${executedCount.toLocaleString('fa-IR')} تغییر ایمن به‌صورت خودکار اعمال شد${failedCount > 0 ? ` (${failedCount.toLocaleString('fa-IR')} مورد ناموفق)` : ''}.`,
    };
  }

  // ─── Dynamic Calendar-Driven Home Playlists ───────────────────────────────

  private async loadCalendarScheduleDoc(): Promise<CalendarScheduleDoc> {
    const raw = await this.deps.store
      .loadAppDocument<Partial<CalendarScheduleDoc> | null>(CALENDAR_SCHEDULE_DOC_ID)
      .catch(() => null);
    if (!raw || typeof raw !== 'object') {
      return { version: 1, updatedAt: 0, bindings: {}, customItems: [] };
    }
    return {
      version: 1,
      updatedAt: Number(raw.updatedAt || 0),
      bindings: raw.bindings && typeof raw.bindings === 'object' ? { ...raw.bindings } : {},
      customItems: Array.isArray(raw.customItems) ? raw.customItems.filter((x) => x && x.id) : [],
    };
  }

  private async saveCalendarScheduleDoc(doc: CalendarScheduleDoc): Promise<CalendarScheduleDoc> {
    doc.version = 1;
    doc.updatedAt = Date.now();
    await this.deps.store.saveAppDocument(CALENDAR_SCHEDULE_DOC_ID, doc);
    return doc;
  }

  private normalizeScheduleRule(raw: Partial<CalendarScheduleRule> | undefined): CalendarScheduleRule | undefined {
    if (!raw || !raw.type) return undefined;
    const validTypes = new Set<CalendarScheduleRule['type']>([
      'thursday_night',
      'weekend',
      'even_mornings',
      'islamic_month',
      'date_range',
      'always',
    ]);
    if (!validTypes.has(raw.type)) return undefined;
    return {
      type: raw.type,
      islamicMonth: raw.islamicMonth != null && Number.isFinite(Number(raw.islamicMonth))
        ? Math.max(1, Math.min(12, Math.floor(Number(raw.islamicMonth))))
        : null,
      startDateIso: raw.startDateIso ? String(raw.startDateIso).trim().slice(0, 10) : null,
      endDateIso: raw.endDateIso ? String(raw.endDateIso).trim().slice(0, 10) : null,
      startHour: raw.startHour != null && Number.isFinite(Number(raw.startHour))
        ? Math.max(0, Math.min(23, Math.floor(Number(raw.startHour))))
        : null,
      endHour: raw.endHour != null && Number.isFinite(Number(raw.endHour))
        ? Math.max(0, Math.min(23, Math.floor(Number(raw.endHour))))
        : null,
    };
  }

  async listAvailablePlaylists(): Promise<Array<{
    id: string;
    name: string;
    genres: string[];
    trackCount: number;
    coverPath: string | null;
    visible: boolean;
  }>> {
    const cfg = await loadSuggestionsConfig(this.deps.store);
    const musicIndex = this.deps.getMusicIndex() || [];
    const byPath = new Map<string, any>();
    for (const t of musicIndex) {
      if (t?.path) byPath.set(String(t.path), t);
    }

    return cfg.customDailyPlaylists.map((pl) => {
      let trackCount = Array.isArray(pl.paths) ? pl.paths.length : 0;
      if (pl.id === 'latest-new-uploads') {
        trackCount = Math.min(50, musicIndex.length);
      } else if (pl.id.startsWith('Playlists/') || pl.id.startsWith('Albums/')) {
        const prefix = pl.id + '/';
        trackCount = musicIndex.filter((t) => t?.path && (t.path === pl.id || String(t.path).startsWith(prefix))).length;
      } else if (trackCount === 0 && Array.isArray(pl.genres) && pl.genres.length > 0) {
        const gSet = new Set(pl.genres);
        trackCount = musicIndex.filter((t) => Array.isArray(t?.genres) && t.genres.some((g: string) => gSet.has(g))).length;
      }
      const coverPath = pl.coverPath || (pl.paths?.[0] && byPath.get(pl.paths[0])?.hasCover ? pl.paths[0] : null) || null;
      return {
        id: pl.id,
        name: pl.name,
        genres: Array.isArray(pl.genres) ? pl.genres : [],
        trackCount,
        coverPath,
        visible: pl.visible !== false,
      };
    });
  }

  async getMergedCalendarItems(now = Date.now()): Promise<Array<KhimebanContentCalendarItem & {
    isActiveNow: boolean;
    scheduleLabel: string;
  }>> {
    const [doc, playlists] = await Promise.all([
      this.loadCalendarScheduleDoc(),
      this.listAvailablePlaylists(),
    ]);
    const playlistNameMap = new Map(playlists.map((p) => [p.id, p.name]));
    const baseItems = [...buildContentCalendar(now), ...doc.customItems];

    return baseItems.map((item) => {
      const bind = doc.bindings[item.id] || {};
      const scheduleRule = this.normalizeScheduleRule(bind.scheduleRule) || item.scheduleRule || { type: 'always' };
      const linkedPlaylistId = bind.linkedPlaylistId !== undefined ? bind.linkedPlaylistId : (item.linkedPlaylistId ?? null);
      const linkedPlaylistName = linkedPlaylistId
        ? (playlistNameMap.get(linkedPlaylistId) || bind.linkedPlaylistName || item.linkedPlaylistName || linkedPlaylistId)
        : null;
      const autoFeatureEnabled = bind.autoFeatureEnabled !== undefined
        ? Boolean(bind.autoFeatureEnabled)
        : Boolean(item.autoFeatureEnabled);
      const priority = bind.priority !== undefined && Number.isFinite(Number(bind.priority))
        ? Number(bind.priority)
        : Number(item.priority ?? 50);

      const merged: KhimebanContentCalendarItem = {
        ...item,
        title: bind.title ? String(bind.title).trim() : item.title,
        window: bind.window ? String(bind.window).trim() : item.window,
        suggestedPlaylistTitle: bind.suggestedPlaylistTitle
          ? String(bind.suggestedPlaylistTitle).trim()
          : (item.suggestedPlaylistTitle || item.title),
        scheduleRule,
        linkedPlaylistId,
        linkedPlaylistName,
        autoFeatureEnabled,
        priority,
      };

      return {
        ...merged,
        scheduleLabel: describeScheduleRule(scheduleRule),
        isActiveNow: Boolean(autoFeatureEnabled && linkedPlaylistId && isScheduleRuleActive(scheduleRule, now)),
      };
    }).sort((a, b) => (Number(b.priority || 0) - Number(a.priority || 0)));
  }

  async getCalendarScheduleView(now = Date.now()) {
    const [items, playlists] = await Promise.all([
      this.getMergedCalendarItems(now),
      this.listAvailablePlaylists(),
    ]);
    const tehran = getTehranDateParts(now);
    const activeNow = items.filter((it) => it.isActiveNow);
    return {
      ok: true,
      tehran,
      items,
      playlists,
      activeNow,
    };
  }

  async saveCalendarItemBinding(
    id: string,
    patch: {
      linkedPlaylistId?: string | null;
      linkedPlaylistName?: string | null;
      autoFeatureEnabled?: boolean;
      scheduleRule?: Partial<CalendarScheduleRule>;
      priority?: number;
      title?: string;
      window?: string;
      suggestedPlaylistTitle?: string;
    },
  ) {
    const doc = await this.loadCalendarScheduleDoc();
    const prev = doc.bindings[id] || {};
    const nextRule = patch.scheduleRule
      ? this.normalizeScheduleRule(patch.scheduleRule)
      : prev.scheduleRule;

    doc.bindings[id] = {
      ...prev,
      ...(patch.linkedPlaylistId !== undefined ? { linkedPlaylistId: patch.linkedPlaylistId || null } : {}),
      ...(patch.linkedPlaylistName !== undefined ? { linkedPlaylistName: patch.linkedPlaylistName || null } : {}),
      ...(patch.autoFeatureEnabled !== undefined ? { autoFeatureEnabled: Boolean(patch.autoFeatureEnabled) } : {}),
      ...(nextRule ? { scheduleRule: nextRule } : {}),
      ...(patch.priority !== undefined && Number.isFinite(Number(patch.priority))
        ? { priority: Math.max(1, Math.min(200, Math.round(Number(patch.priority)))) }
        : {}),
      ...(patch.title !== undefined && String(patch.title).trim()
        ? { title: sanitizeText(patch.title, 120) }
        : {}),
      ...(patch.window !== undefined && String(patch.window).trim()
        ? { window: sanitizeText(patch.window, 120) }
        : {}),
      ...(patch.suggestedPlaylistTitle !== undefined && String(patch.suggestedPlaylistTitle).trim()
        ? { suggestedPlaylistTitle: sanitizeText(patch.suggestedPlaylistTitle, 120) }
        : {}),
    };

    await this.saveCalendarScheduleDoc(doc);
    return this.getCalendarScheduleView();
  }

  async addCustomCalendarItem(input: {
    title: string;
    theme?: string;
    window?: string;
    suggestedPlaylistTitle?: string;
    suggestedPlaylistDesc?: string;
    suggestedGenres?: string[];
    scheduleRule?: Partial<CalendarScheduleRule>;
    linkedPlaylistId?: string | null;
    autoFeatureEnabled?: boolean;
    priority?: number;
  }) {
    const title = sanitizeText(input.title, 120);
    if (!title) {
      throw new Error('عنوان مناسبت الزامی است.');
    }
    const doc = await this.loadCalendarScheduleDoc();
    const id = 'cal_custom_' + crypto.randomUUID().slice(0, 8);
    const rule = this.normalizeScheduleRule(input.scheduleRule) || { type: 'date_range' };
    const genres = Array.isArray(input.suggestedGenres)
      ? input.suggestedGenres.map((g) => sanitizeText(g, 40)).filter(Boolean).slice(0, 6)
      : [];

    const item: KhimebanContentCalendarItem = {
      id,
      title,
      window: sanitizeText(input.window || describeScheduleRule(rule), 120),
      theme: sanitizeText(input.theme || `محتوای ویژه مناسبت ${title}`, 220),
      suggestedGenres: genres.length ? genres : ['مناجات و دعا', 'روضه'],
      recommendedAction: 'پلی‌لیست مرتبط را انتخاب کنید یا با یک کلیک به‌صورت هوشمند بسازید.',
      suggestedPlaylistTitle: sanitizeText(input.suggestedPlaylistTitle || `گلچین ویژه ${title}`, 120),
      suggestedPlaylistDesc: sanitizeText(input.suggestedPlaylistDesc || `مجموعه منتخب ویژه ${title}`, 240),
      scheduleRule: rule,
      linkedPlaylistId: input.linkedPlaylistId || null,
      autoFeatureEnabled: input.autoFeatureEnabled !== false,
      priority: Math.max(1, Math.min(200, Math.round(Number(input.priority) || 95))),
      isCustom: true,
    };

    doc.customItems.push(item);
    doc.bindings[id] = {
      linkedPlaylistId: item.linkedPlaylistId,
      autoFeatureEnabled: item.autoFeatureEnabled,
      scheduleRule: rule,
      priority: item.priority,
    };
    await this.saveCalendarScheduleDoc(doc);
    return { item, view: await this.getCalendarScheduleView() };
  }

  async deleteCustomCalendarItem(id: string) {
    const doc = await this.loadCalendarScheduleDoc();
    const before = doc.customItems.length;
    doc.customItems = doc.customItems.filter((it) => it.id !== id);
    delete doc.bindings[id];
    await this.saveCalendarScheduleDoc(doc);
    return { removed: before - doc.customItems.length, view: await this.getCalendarScheduleView() };
  }

  async createSuggestedPlaylistForCalendar(calendarItemId: string) {
    const items = await this.getMergedCalendarItems();
    const target = items.find((it) => it.id === calendarItemId);
    if (!target) {
      throw new Error('مناسبت موردنظر یافت نشد.');
    }

    const musicIndex = this.deps.getMusicIndex() || [];
    const wantedGenres = (target.suggestedGenres || []).map((g) => g.toLowerCase().trim()).filter(Boolean);
    const keywordTokens = `${target.title} ${target.theme} ${target.suggestedPlaylistTitle || ''}`
      .toLowerCase()
      .split(/[\s—\-،,()\/]+/)
      .filter((tok) => tok.length >= 3 && !['ویژه', 'ماه', 'گلچین', 'پلی', 'لیست', 'برای', 'نوای', 'نواهای', 'مجموعه'].includes(tok));

    const scored = musicIndex
      .filter((t) => t && t.path)
      .map((t) => {
        let score = 0;
        const genres: string[] = Array.isArray(t.genres) ? t.genres.map((g: any) => String(g).toLowerCase()) : [];
        for (const wg of wantedGenres) {
          if (genres.some((g) => g.includes(wg) || wg.includes(g))) score += 4;
        }
        const textBlob = `${t.title || ''} ${t.album || ''} ${t.artist || ''} ${genres.join(' ')}`.toLowerCase();
        for (const kw of keywordTokens) {
          if (textBlob.includes(kw)) score += 2;
        }
        if (t.hasCover) score += 1;
        const recency = t.created_date ? Date.parse(String(t.created_date)) : Number(t.createdAt || t.modified || 0);
        return { track: t, score, recency: Number.isFinite(recency) ? recency : 0 };
      })
      .sort((a, b) => (b.score - a.score) || (b.recency - a.recency));

    const matched = scored.filter((x) => x.score > 1).slice(0, 20);
    const chosen = (matched.length >= 6 ? matched : scored.slice(0, 20)).map((x) => x.track);
    if (chosen.length === 0) {
      throw new Error('هیچ نوایی در کاتالوگ برای ساخت پلی‌لیست یافت نشد.');
    }

    const coverTrack = chosen.find((t) => t.hasCover) || chosen[0];
    const playlistName = sanitizeText(target.suggestedPlaylistTitle || target.title, 100);
    const playlistId = `khimeban-${calendarItemId.replace(/[^a-z0-9_-]/gi, '').toLowerCase()}-${Date.now().toString(36).slice(-4)}`;

    const rawCfg = (await this.deps.store.loadAppDocument<any>('suggestions_config').catch(() => null)) || {};
    const existingList: CustomDailyPlaylistConfig[] = Array.isArray(rawCfg.customDailyPlaylists)
      ? rawCfg.customDailyPlaylists.slice()
      : [];

    const newPlaylist: CustomDailyPlaylistConfig = {
      id: playlistId,
      name: playlistName,
      genres: (target.suggestedGenres || []).slice(0, 4),
      paths: chosen.map((t) => String(t.path)),
      trackCount: chosen.length,
      showOnHome: false,
      visible: true,
      sortMode: 'manual',
      coverPath: coverTrack?.hasCover ? String(coverTrack.path) : null,
    };

    rawCfg.customDailyPlaylists = [newPlaylist, ...existingList];
    rawCfg.cacheBustNonce = (Number(rawCfg.cacheBustNonce) || 0) + 1;
    await this.deps.store.saveAppDocument('suggestions_config', rawCfg);

    const view = await this.saveCalendarItemBinding(calendarItemId, {
      linkedPlaylistId: playlistId,
      linkedPlaylistName: playlistName,
      autoFeatureEnabled: true,
    });

    return {
      ok: true,
      playlist: newPlaylist,
      trackCount: chosen.length,
      view,
    };
  }

  async resolveActiveCalendarPlaylists(now = Date.now()) {
    const [items, cfg] = await Promise.all([
      this.getMergedCalendarItems(now),
      loadSuggestionsConfig(this.deps.store),
    ]);
    const tehran = getTehranDateParts(now);
    const activeItems = items.filter((it) => it.isActiveNow && it.linkedPlaylistId);
    if (activeItems.length === 0) {
      return {
        active: [],
        tehranLabel: `${tehran.persianMonthLabel}${tehran.islamicMonthName ? ` · ماه ${tehran.islamicMonthName}` : ''}`,
        checkedAt: now,
      };
    }

    const dayKey = suggestionsTodayKey();
    const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
    const period = Math.floor(now / refreshMs);
    const musicIndex = this.deps.getMusicIndex() || [];
    const byPath = new Map<string, any>();
    for (const t of musicIndex) {
      if (t?.path) byPath.set(String(t.path), t);
    }

    const active: Array<{
      calendarId: string;
      title: string;
      theme: string;
      window: string;
      scheduleLabel: string;
      playlist: {
        id: string;
        curatorId: string;
        kind: 'daily';
        name: string;
        description: string;
        coverPath: string | null;
        coverMosaic: string[];
        trackCount: number;
        tracks: any[];
      };
    }> = [];

    for (const item of activeItems) {
      const plCfg = cfg.customDailyPlaylists.find((p) => p.id === item.linkedPlaylistId);
      if (!plCfg) continue;
      let built = buildCustomDailyPlaylist(plCfg, dayKey, period, cfg, this.deps.getMusicIndex, '');
      if (!built && Array.isArray(plCfg.paths) && plCfg.paths.length > 0) {
        const resolvedTracks = plCfg.paths.map((p) => byPath.get(p)).filter(Boolean).map(projectTrack);
        if (resolvedTracks.length > 0) {
          const coverTrack = resolvedTracks.find((t: any) => t.hasCover) || resolvedTracks[0];
          const mosaic = pickMosaic(resolvedTracks.map((t: any) => byPath.get(t.path)).filter(Boolean), 4);
          built = {
            id: plCfg.id,
            curatorId: plCfg.id,
            kind: 'daily',
            name: plCfg.name,
            description: item.suggestedPlaylistDesc || item.theme,
            coverPath: plCfg.coverPath || (coverTrack?.hasCover ? coverTrack.path : null),
            coverMosaic: mosaic,
            trackCount: resolvedTracks.length,
            tracks: resolvedTracks,
          };
        }
      }
      if (!built || !Array.isArray(built.tracks) || built.tracks.length === 0) continue;
      active.push({
        calendarId: item.id,
        title: item.title,
        theme: item.theme,
        window: item.window,
        scheduleLabel: item.scheduleLabel,
        playlist: {
          id: String(built.id || plCfg.id),
          curatorId: String(built.curatorId || plCfg.id),
          kind: 'daily',
          name: String(built.name || plCfg.name),
          description: String(built.description || item.suggestedPlaylistDesc || item.theme),
          coverPath: built.coverPath || null,
          coverMosaic: Array.isArray(built.coverMosaic) ? built.coverMosaic : [],
          trackCount: built.tracks.length,
          tracks: built.tracks,
        },
      });
    }

    return {
      active,
      tehranLabel: `${tehran.persianMonthLabel}${tehran.islamicMonthName ? ` · ماه ${tehran.islamicMonthName}` : ''}`,
      checkedAt: now,
    };
  }
}
