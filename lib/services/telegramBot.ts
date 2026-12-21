import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { parseFile } from 'music-metadata';
import si from 'systeminformation';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { BackupKind, BackupPlatformService } from './backupPlatform';
import {
  applyOverrideToTrack,
  bumpCatalogVersion,
  setTrackOverride,
  type TrackMetadataOverride,
} from './musicMetadataOverrides';
import { syncArtistsForSingleTrack } from './artistAutoSync';
import { buildTrackSeoSlug } from '../../src/shared/seoSlug';
import {
  decryptTelegramBotToken,
  encryptTelegramBotToken,
  isEncryptedTokenEnvelope,
  redactTelegramSecrets,
  resolveTelegramTokenKeyConfig,
} from './telegramTokenCrypto';
import { createSignedBackupDownloadUrl } from './backupDownloadLinks';
import { getIntegrationsConfig } from './platformIntegrations';

const execFileAsync = promisify(execFile);

export const TELEGRAM_BOT_DOC_ID = 'telegram_bot_config';
const ALLOWED_AUDIO_EXTS = ['.mp3', '.m4a', '.wav', '.flac', '.ogg', '.aac', '.wma'];
const TELEGRAM_MAX_DOCUMENT_BYTES = 48 * 1024 * 1024; // Safe ceiling under Telegram Bot API 50MB limit

export type TelegramBackupType = 'full' | 'database' | 'incremental' | 'media' | 'config';

export type TelegramTokenStorageState =
  | 'env'
  | 'encrypted'
  | 'legacy_plaintext'
  | 'key_unavailable'
  | 'none';

export type TelegramBotLogEntry = {
  id: string;
  at: number;
  level: 'info' | 'warn' | 'error';
  category: 'bot' | 'backup' | 'upload' | 'monitor' | 'auth';
  actor: string;
  message: string;
};

export type TelegramBotConfig = {
  version: 1;
  updatedAt: number;
  enabled: boolean;
  /** @deprecated Legacy plaintext field — read-only for migration, never persisted. */
  botToken?: string;
  botTokenEncrypted?: string;
  ownerIds: string[];
  adminIds: string[];
  channelId: string;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupType: TelegramBackupType;
  lastBackupAt: number | null;
  nextBackupAt: number | null;
  lastBackupStatus: 'idle' | 'success' | 'failed';
  lastBackupError: string | null;
  uploadEnabled: boolean;
  defaultUploadPlaylist: string;
  hashtagPlaylistMap: Record<string, string>;
  monitoringEnabled: boolean;
  monitorIntervalMinutes: number;
  cpuThresholdPercent: number;
  ramThresholdPercent: number;
  diskThresholdPercent: number;
  alertCooldownMinutes: number;
  periodicReportEnabled: boolean;
  periodicReportIntervalHours: number;
  lastPeriodicReportAt: number | null;
  activityLog: TelegramBotLogEntry[];
};

export type ServerMetricsSnapshot = {
  collectedAt: number;
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  cpuPercent: number;
  loadAvg: [number, number, number];
  ramTotalBytes: number;
  ramUsedBytes: number;
  ramPercent: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskPercent: number;
  networkRxBytesPerSec: number;
  networkTxBytesPerSec: number;
  processRssBytes: number;
  nodeVersion: string;
  services: {
    botPolling: boolean;
    backupScheduler: boolean;
    uploadSessions: number;
    processUptimeSeconds: number;
  };
};

export type TelegramUser = {
  id: number | string;
  username?: string;
  first_name?: string;
  last_name?: string;
};

export type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    from?: TelegramUser;
    chat: { id: number | string; type?: string; title?: string; username?: string };
    text?: string;
    caption?: string;
    audio?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
      title?: string;
      performer?: string;
      duration?: number;
    };
    document?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
  };
  callback_query?: {
    id: string;
    from: TelegramUser;
    message?: {
      message_id: number;
      chat: { id: number | string };
    };
    data?: string;
  };
};

export interface TelegramTransport {
  callJson<T = unknown>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
  ): Promise<T>;
  sendDocument(
    token: string,
    chatId: string | number,
    filePath: string,
    filename: string,
    caption?: string,
  ): Promise<unknown>;
  downloadFile(token: string, fileId: string, destPath: string): Promise<string>;
}

export type UploadStepKey = 'title' | 'artist' | 'genres' | 'playlist';

export type PendingUploadSession = {
  id: string;
  userId: string;
  chatId: string;
  actorLabel: string;
  tempFilePath: string;
  originalName: string;
  ext: string;
  hashtags: string[];
  extracted: {
    title: string;
    artist: string;
    album: string;
    genres: string[];
    playlist: string;
    hasCover: boolean;
  };
  missingSteps: UploadStepKey[];
  stepIndex: number;
  duplicateMatches?: Array<{ title: string; artist: string; path: string }>;
  awaitingConfirm?: boolean;
  createdAt: number;
};

export interface TelegramBotDeps {
  store: MontiboxDataStore;
  storageDir: string;
  backupPlatform: BackupPlatformService;
  getMusicIndex: () => Array<Record<string, unknown>>;
  indexSingleTrackFromFile: (fullPath: string, relativePath: string) => Promise<Record<string, unknown>>;
  onTrackIndexed?: (track: Record<string, unknown>, relativePath: string, fullPath: string) => Promise<void> | void;
  usersMusicsDirName?: string;
  transport?: TelegramTransport;
}

const DEFAULT_HASHTAG_MAP: Record<string, string> = {
  محرم: 'محرم و عاشورا',
  عاشورا: 'محرم و عاشورا',
  امام_حسین: 'مدح امام حسین',
  روضه: 'روضه',
  شور: 'شور',
  واحد: 'واحد',
  زمینه: 'زمینه',
  مناجات: 'مناجات و دعا',
  ولادت: 'مولودی و ولادت',
  مولودی: 'مولودی و ولادت',
};

export function createDefaultTelegramBotConfig(): TelegramBotConfig {
  return {
    version: 1,
    updatedAt: 0,
    enabled: false,
    botTokenEncrypted: '',
    ownerIds: [],
    adminIds: [],
    channelId: '',
    backupEnabled: false,
    backupIntervalHours: 24,
    backupType: 'database',
    lastBackupAt: null,
    nextBackupAt: null,
    lastBackupStatus: 'idle',
    lastBackupError: null,
    uploadEnabled: true,
    defaultUploadPlaylist: 'Users-Musics',
    hashtagPlaylistMap: { ...DEFAULT_HASHTAG_MAP },
    monitoringEnabled: true,
    monitorIntervalMinutes: 5,
    cpuThresholdPercent: 90,
    ramThresholdPercent: 90,
    diskThresholdPercent: 90,
    alertCooldownMinutes: 30,
    periodicReportEnabled: false,
    periodicReportIntervalHours: 24,
    lastPeriodicReportAt: null,
    activityLog: [],
  };
}

export function normalizeTelegramIdList(input: unknown): string[] {
  if (!Array.isArray(input) && typeof input !== 'string') return [];
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v || ''))
    : String(input || '').split(/[\s,،\n]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const clean = item.trim().replace(/^@+/, '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const PERSIAN_DIGIT_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

function toAsciiDigits(input: string): string {
  return String(input || '').replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGIT_MAP[ch] ?? ch);
}

/**
 * Normalizes user-provided Telegram channel/chat identifiers:
 * - converts Persian/Arabic digits to ASCII
 * - strips spaces and zero-width characters
 * - parses https://t.me/c/<id>(/<msg>)? -> -100<id>
 * - parses https://t.me/<username> -> @<username>
 */
export function normalizeTelegramChatId(raw: string): string {
  let clean = toAsciiDigits(String(raw || ''))
    .replace(/[\u200c\u200f\u200e\ufeff\s]+/g, '')
    .trim();
  if (!clean) return '';

  const privateLink = clean.match(/^(?:https?:\/\/)?(?:www\.)?t(?:elegram)?\.me\/c\/(\d+)(?:\/\d+)?/i);
  if (privateLink) return `-100${privateLink[1]}`;

  const publicLink = clean.match(/^(?:https?:\/\/)?(?:www\.)?t(?:elegram)?\.me\/([A-Za-z0-9_]{3,})(?:\/\d+)?/i);
  if (publicLink && publicLink[1].toLowerCase() !== 'c') return `@${publicLink[1]}`;

  if (clean.startsWith('@')) return clean;
  if (/^-100\d+$/.test(clean)) return clean;
  if (/^-\d+$/.test(clean)) return clean;
  if (/^\d+$/.test(clean)) return clean;
  return clean;
}

/**
 * Returns ordered candidate chat_ids to try for Telegram Bot API calls.
 * Handles private channel IDs entered without the mandatory `-100` prefix
 * (e.g. `1234567890` or `-1234567890` -> tries `-1001234567890` as well).
 */
export function buildTelegramChatIdCandidates(raw: string): string[] {
  const norm = normalizeTelegramChatId(raw);
  if (!norm) return [];
  const out: string[] = [];
  const push = (val: string) => {
    if (val && !out.includes(val)) out.push(val);
  };

  if (norm.startsWith('@')) {
    push(norm);
    return out;
  }
  if (/^-100\d+$/.test(norm)) {
    push(norm);
    return out;
  }
  if (/^-\d+$/.test(norm)) {
    const digits = norm.slice(1);
    push(norm);
    if (digits.length >= 6) push(`-100${digits}`);
    return out;
  }
  if (/^\d+$/.test(norm)) {
    // Large bare numeric IDs entered for private channels usually need -100 prefix.
    if (norm.length >= 8) {
      push(`-100${norm}`);
      push(`-${norm}`);
      push(norm);
    } else {
      push(norm);
      if (norm.length >= 6) push(`-100${norm}`);
    }
    return out;
  }
  push(norm);
  return out;
}

function isTelegramChatNotFoundError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return msg.includes('chat not found') || msg.includes('peer_id_invalid') || msg.includes('chat_id is empty');
}

function extractTelegramMigrateChatId(err: unknown): string | null {
  const msg = String(err instanceof Error ? err.message : err || '');
  const m = msg.match(/migrate_to_chat_id["']?\s*[:=]\s*(-?\d+)/i);
  if (m) return m[1];
  const upgraded = msg.match(/upgraded to a supergroup chat.*?(-100\d+)/i);
  if (upgraded) return upgraded[1];
  return null;
}

function formatTelegramChannelErrorFa(chatIdRaw: string, err: unknown): string {
  const base = err instanceof Error ? err.message : String(err || 'خطای ناشناخته');
  if (isTelegramChatNotFoundError(err)) {
    return (
      `کانال مقصد (${chatIdRaw}) توسط تلگرام پیدا نشد (chat not found).\n` +
      `نکات بررسی برای کانال خصوصی:\n` +
      `۱) شناسه عددی کانال‌های خصوصی در تلگرام باید با -100 شروع شود (مثلاً -1001234567890 یا لینک https://t.me/c/1234567890/1).\n` +
      `۲) مطمئن شوید همین ربات با همین توکن در آن کانال عضو و مدیر (Admin) است و حذف/مسدود نشده.\n` +
      `۳) اگر کانال تازه به سوپرگروه تبدیل شده، شناسه جدید -100 را وارد کنید.\n` +
      `جزئیات تلگرام: ${base}`
    );
  }
  return base;
}

export function maskBotToken(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return '';
  if (clean.length <= 12) return '••••••';
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

export function extractHashtags(text: string): string[] {
  const src = String(text || '');
  const matches = src.match(/#([\p{L}\p{N}_]+)/gu) || [];
  return [...new Set(matches.map((m) => m.slice(1).trim()).filter(Boolean))];
}

function normalizeMatchText(s: string): string {
  return toAsciiDigits(String(s || ''))
    .trim()
    .toLowerCase()
    .replace(/[\u200c\u200f\u200e\ufeff]/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[_\-–—/\\|،,؛;:.!?()[\]{}"'«»]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Persian religious/cultural synonym clusters so hashtags like
 * `#امام_حسین #محرم #عاشورا` or `#امام_علی #غدیر #حضرت_علی`
 * accurately score and match the closest EXISTING playlist.
 */
const PERSIAN_THEME_CLUSTERS: string[][] = [
  [
    'امام حسین', 'حسین', 'اباعبدالله', 'سیدالشهدا', 'ثارالله', 'محرم', 'عاشورا', 'تاسوعا',
    'کربلا', 'اربعین', 'نینوا', 'طف', 'شام غریبان', 'شب عاشورا', 'شب سوم', 'شب اول',
    'حضرت عباس', 'ابالفضل', 'ابوالفضل', 'عباس', 'علمدار', 'سقا', 'قمر بنی هاشم',
    'علی اکبر', 'علی اصغر', 'حضرت رقیه', 'رقیه', 'زینب', 'حضرت زینب', 'صفر', 'زیارت عاشورا',
    'حسینی', 'حسینیه', 'محرمی', 'عاشورایی', 'اربعینی', 'imam hossein', 'muharram', 'moharram',
    'ashura', 'karbala', 'arbaeen', 'hossein', 'hussain',
  ],
  [
    'امام علی', 'حضرت علی', 'علی', 'امیرالمومنین', 'حیدر', 'حیدر کرار', 'مرتضی', 'نجف',
    'غدیر', 'عید غدیر', 'غدیر خم', 'ایوان نجف', 'مولی', 'اسدالله', 'علوی', 'علویه',
    'شهادت امیرالمومنین', 'ضربت خوردن', 'شب قدر', 'لیالی قدر', '19 رمضان', '21 رمضان',
    'imam ali', 'ghadir', 'najaf', 'heydar',
  ],
  [
    'حضرت زهرا', 'فاطمه زهرا', 'فاطمه', 'زهرا', 'صدیقه طاهره', 'فاطمیه', 'مادری', 'مادر',
    'کوثر', 'فدک', 'ام ابیها', 'دهه فاطمیه', 'شهادت حضرت زهرا', 'بیت الاحزان', 'fatemiyeh',
    'zahra', 'fatima',
  ],
  [
    'امام حسن', 'حسن مجتبی', 'امام مجتبی', 'کریم اهل بیت', 'کریم', 'بقیع', 'مدینه',
    'سبط اکبر', 'imam hasan', 'hassan',
  ],
  [
    'امام رضا', 'حضرت رضا', 'علی بن موسی', 'مشهد', 'ثامن الحجج', 'شمس الشموس', 'ضامن آهو',
    'سلطان خراسان', 'امام رئوف', 'امام هشتم', 'دهه کرامت', 'حضرت معصومه', 'قم', 'شاهچراغ',
    'imam reza', 'mashhad', 'razavi',
  ],
  [
    'امام زمان', 'حضرت مهدی', 'مهدی', 'مهدویت', 'صاحب الزمان', 'ولی عصر', 'بقیه الله',
    'قائم', 'منتظر', 'انتظار', 'ظهور', 'فرج', 'غیبت', 'نیمه شعبان', 'جمکران', 'ندبه',
    'دعای فرج', 'دعای عهد', 'امام عصر', 'mahdi', 'imam zaman', 'shaban',
  ],
  [
    'پیامبر', 'رسول الله', 'حضرت محمد', 'محمد', 'نبوی', 'بعثت', 'مبعث', 'معراج', 'هفته وحدت',
    'رحلت پیامبر', '28 صفر', 'میلاد پیامبر', 'صلی الله',
  ],
  ['امام سجاد', 'زین العابدین', 'سجاد', 'صحیفه سجادیه'],
  ['امام باقر', 'باقر العلوم', 'باقر'],
  ['امام صادق', 'جعفر صادق', 'صادق', 'رئیس مذهب'],
  ['امام کاظم', 'موسی بن جعفر', 'کاظمین', 'باب الحوائج'],
  ['امام جواد', 'جوادالائمه', 'تقی'],
  ['امام هادی', 'هادی', 'سامرا'],
  ['امام حسن عسکری', 'عسکری', 'سامرا'],
  [
    'مناجات', 'دعا', 'توبه', 'استغفار', 'رمضان', 'ماه رمضان', 'سحر', 'افطار', 'قدر',
    'کمیل', 'دعای کمیل', 'توسل', 'دعای توسل', 'افتتاح', 'مجیر', 'جوشن', 'ابوحمزه',
    'شب زنده داری', 'monajat', 'dua', 'ramadan',
  ],
  [
    'مولودی', 'ولادت', 'جشن', 'شادی', 'سرود', 'عید', 'میلاد', 'شعبانیه', 'اعیاد',
    'مولودیه', 'فرح', 'mowlodi', 'molodi', 'milad',
  ],
  ['روضه', 'مقتل', 'گریه', 'سوگواری', 'تعزیه', 'روزه خوانی', 'rowzeh', 'rozeh', 'roze'],
  ['شور', 'هروله', 'شورش', 'shoor', 'shor'],
  ['واحد', 'vahed'],
  ['زمینه', 'zamineh', 'zamine'],
  ['سنگین', 'تک', 'دمام', 'سینه زنی', 'عزاداری', 'نوحه', 'مداحی', 'sangin', 'nohe', 'madahi'],
  ['مدافع حرم', 'شهدا', 'شهید', 'دفاع مقدس', 'انقلاب', 'مقاومت', 'فلسطین', 'قدس'],
];

function extractMatchTokens(s: string): string[] {
  const norm = normalizeMatchText(s);
  if (!norm) return [];
  const stopWords = new Set(['و', 'در', 'به', 'از', 'با', 'برای', 'یا', 'که', 'این', 'آن', 'ها', 'های', 'را', 'تا', 'بر', 'بی']);
  return norm.split(' ').filter((w) => w.length >= 2 && !stopWords.has(w));
}

function getClusterIndices(textNorm: string): Set<number> {
  const matched = new Set<number>();
  if (!textNorm) return matched;
  const padded = ` ${textNorm} `;
  for (let i = 0; i < PERSIAN_THEME_CLUSTERS.length; i += 1) {
    for (const term of PERSIAN_THEME_CLUSTERS[i]) {
      const tNorm = normalizeMatchText(term);
      if (!tNorm) continue;
      if (tNorm.includes(' ') ? textNorm.includes(tNorm) : padded.includes(` ${tNorm} `) || (tNorm.length >= 4 && textNorm.includes(tNorm))) {
        matched.add(i);
        break;
      }
    }
  }
  return matched;
}

export function matchHashtagsAndCaption(opts: {
  hashtags: string[];
  caption: string;
  availablePlaylists: string[];
  knownGenres: string[];
  hashtagMap: Record<string, string>;
}): { playlist: string; genres: string[]; matchedReason?: string; score?: number } {
  const existingPlaylists = opts.availablePlaylists.filter((p) => String(p || '').trim().length > 0);
  const tagsNorm = opts.hashtags.map(normalizeMatchText).filter(Boolean);
  const captionNorm = normalizeMatchText(opts.caption);
  const tagTextJoined = tagsNorm.join(' ');
  const combinedTextNorm = [tagTextJoined, captionNorm].filter(Boolean).join(' ');

  const tagTokens = new Set(extractMatchTokens(tagTextJoined));
  const captionTokens = new Set(extractMatchTokens(captionNorm));
  const tagClusters = new Set<number>();
  for (const t of tagsNorm) {
    for (const idx of getClusterIndices(t)) tagClusters.add(idx);
  }
  // Also scan combined tag phrase in case multi-word hashtags were split (e.g. #امام #حسین)
  for (const idx of getClusterIndices(tagTextJoined)) tagClusters.add(idx);
  const captionClusters = getClusterIndices(captionNorm);

  let bestPlaylist = '';
  let bestScore = 0;
  let bestReason = '';

  const findExisting = (target: string): string | null => {
    const tNorm = normalizeMatchText(target);
    if (!tNorm) return null;
    const exact = existingPlaylists.find((p) => normalizeMatchText(p) === tNorm);
    if (exact) return exact;
    const fuzzy = existingPlaylists.find((p) => {
      const pNorm = normalizeMatchText(p);
      return pNorm && (pNorm.includes(tNorm) || tNorm.includes(pNorm));
    });
    return fuzzy || null;
  };

  for (const pl of existingPlaylists) {
    const plNorm = normalizeMatchText(pl);
    if (!plNorm) continue;
    const plTokens = extractMatchTokens(pl);
    const plClusters = getClusterIndices(plNorm);
    let score = 0;
    const reasons: string[] = [];

    // 1) Explicit admin hashtagMap match — ONLY valid when target exists in existingPlaylists
    for (const rawTag of opts.hashtags) {
      const rawNorm = normalizeMatchText(rawTag);
      const mapped =
        opts.hashtagMap[rawTag] ||
        opts.hashtagMap[rawNorm] ||
        opts.hashtagMap[rawTag.replace(/\s+/g, '_')];
      if (mapped) {
        const mappedExisting = findExisting(mapped);
        if (mappedExisting && normalizeMatchText(mappedExisting) === plNorm) {
          score += 100;
          reasons.push(`نگاشت #${rawTag}`);
        }
      }
    }

    // 2) Exact or substring hashtag match against existing playlist name
    for (const t of tagsNorm) {
      if (t === plNorm) {
        score += 90;
        reasons.push(`تطبیق دقیق #${t}`);
      } else if (t.length >= 3 && (plNorm.includes(t) || t.includes(plNorm))) {
        score += 55;
        reasons.push(`تطبیق #${t}`);
      }
    }

    // 3) Full playlist name present in caption description
    if (plNorm.length >= 3 && captionNorm.includes(plNorm)) {
      score += 45;
      reasons.push('نام در توضیحات');
    }

    // 4) Token overlap between playlist name and hashtags/caption
    let matchedTagTok = 0;
    let matchedCapTok = 0;
    for (const tok of plTokens) {
      if (tagTokens.has(tok)) matchedTagTok += 1;
      else if (captionTokens.has(tok)) matchedCapTok += 1;
    }
    if (matchedTagTok > 0) {
      score += matchedTagTok * 30;
      reasons.push('کلمات هشتگ');
    }
    if (matchedCapTok > 0) {
      score += matchedCapTok * 14;
      reasons.push('کلمات توضیحات');
    }

    // 5) Semantic Persian religious theme cluster overlap (hashtags > caption)
    let tagClusterHits = 0;
    let capClusterHits = 0;
    for (const cIdx of plClusters) {
      if (tagClusters.has(cIdx)) tagClusterHits += 1;
      else if (captionClusters.has(cIdx)) capClusterHits += 1;
    }
    if (tagClusterHits > 0) {
      score += tagClusterHits * 42;
      reasons.push('موضوع هشتگ');
    }
    if (capClusterHits > 0) {
      score += capClusterHits * 20;
      reasons.push('موضوع توضیحات');
    }

    // Prefer more specific playlist names on ties when matched via tokens/clusters
    const bonusSpecificity = score > 0 ? Math.min(3, plTokens.length * 0.5) : 0;
    const totalScore = score + bonusSpecificity;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestPlaylist = pl;
      bestReason = [...new Set(reasons)].slice(0, 2).join(' + ');
    }
  }

  // Fallback: if nothing matched by keyword/cluster AND hashtags reference a genre/theme in caption,
  // still return '' so caller asks admin to choose from EXISTING playlists only (never create new).
  const matchedGenres: string[] = [];
  for (const g of opts.knownGenres) {
    const gNorm = normalizeMatchText(g);
    if (!gNorm) continue;
    if (
      tagsNorm.some((t) => t === gNorm || gNorm.includes(t) || t.includes(gNorm)) ||
      combinedTextNorm.includes(gNorm)
    ) {
      matchedGenres.push(g);
    }
  }

  if (matchedGenres.length === 0) {
    for (const rawTag of opts.hashtags) {
      const pretty = rawTag.replace(/_/g, ' ').trim();
      if (pretty && !matchedGenres.includes(pretty)) {
        matchedGenres.push(pretty);
      }
    }
  }

  return {
    playlist: bestPlaylist,
    genres: [...new Set(matchedGenres)],
    matchedReason: bestReason || undefined,
    score: bestScore || 0,
  };
}

function isBlankOrUnknown(val: string, kind: 'title' | 'artist', rawFileName?: string): boolean {
  const clean = String(val || '').trim();
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (kind === 'artist') {
    return (
      lower === 'unknown' ||
      lower === 'unknown artist' ||
      clean === 'نامشخص' ||
      clean === 'مداح ناشناس'
    );
  }
  const base = rawFileName ? path.basename(rawFileName, path.extname(rawFileName)).trim() : '';
  if (lower === 'unknown' || lower === 'track' || lower === 'audio') return true;
  if (base && (clean === base || clean === rawFileName)) {
    if (/^(audio|file|track|voice)?[-_\d\s]+$/i.test(base)) return true;
  }
  return false;
}

function sanitizeSafeSegment(name: string): string {
  return String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.\.+/g, '_')
    .slice(0, 80);
}

function formatBytesFa(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDurationFa(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d} روز و ${h} ساعت و ${m} دقیقه`;
}

export class FetchTelegramTransport implements TelegramTransport {
  async callJson<T = unknown>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : '{}',
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!res.ok || !json || json.ok !== true) {
      throw new Error(json?.description || `Telegram API error (${res.status}) on ${method}`);
    }
    return json.result as T;
  }

  async sendDocument(
    token: string,
    chatId: string | number,
    filePath: string,
    filename: string,
    caption?: string,
  ): Promise<unknown> {
    const buf = await fs.promises.readFile(filePath);
    const form = new FormData();
    form.set('chat_id', String(chatId));
    if (caption) form.set('caption', caption.slice(0, 1024));
    form.set('document', new Blob([buf], { type: 'application/octet-stream' }), filename);
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: string } | null;
    if (!res.ok || !json || json.ok !== true) {
      throw new Error(json?.description || `Telegram sendDocument failed (${res.status})`);
    }
    return json.result;
  }

  async downloadFile(token: string, fileId: string, destPath: string): Promise<string> {
    const fileMeta = await this.callJson<{ file_path?: string }>(token, 'getFile', { file_id: fileId });
    if (!fileMeta?.file_path) throw new Error('Telegram getFile returned empty file_path');
    const url = `https://api.telegram.org/file/bot${encodeURIComponent(token)}/${fileMeta.file_path}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed downloading Telegram file (${res.status})`);
    const ab = await res.arrayBuffer();
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    await fs.promises.writeFile(destPath, Buffer.from(ab));
    return destPath;
  }
}

export class TelegramBotService {
  private deps: TelegramBotDeps;
  private transport: TelegramTransport;
  private config: TelegramBotConfig = createDefaultTelegramBotConfig();
  private running = false;
  private polling = false;
  private pollAbort = false;
  private updateOffset = 0;
  private botUsername: string | null = null;
  private lastError: string | null = null;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private monitorTimer: NodeJS.Timeout | null = null;
  private backupInFlight = false;
  private lastAlertAt = new Map<'cpu' | 'ram' | 'disk', number>();
  private uploadSessions = new Map<string, PendingUploadSession>();
  private uploadTmpDir: string;
  private decryptedToken = '';
  private tokenStorageState: TelegramTokenStorageState = 'none';
  private tokenKeyId: string | null = null;
  private tokenNeedsReencrypt = false;

  constructor(deps: TelegramBotDeps) {
    this.deps = deps;
    this.transport = deps.transport || new FetchTelegramTransport();
    this.uploadTmpDir = path.join(os.tmpdir(), 'khime-telegram-uploads');
    fs.mkdirSync(this.uploadTmpDir, { recursive: true });
  }

  public getEffectiveToken(): string {
    return String(this.decryptedToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  }

  public getTokenStorageState(): TelegramTokenStorageState {
    if (this.decryptedToken) return this.tokenStorageState;
    if (this.tokenStorageState === 'key_unavailable') return 'key_unavailable';
    if (String(process.env.TELEGRAM_BOT_TOKEN || '').trim()) return 'env';
    return 'none';
  }

  private redact(input: unknown): string {
    return redactTelegramSecrets(input, this.getEffectiveToken());
  }

  public async loadConfig(): Promise<TelegramBotConfig> {
    const raw = await this.deps.store.loadAppDocument<Partial<TelegramBotConfig>>(TELEGRAM_BOT_DOC_ID);
    const base = createDefaultTelegramBotConfig();
    this.decryptedToken = '';
    this.tokenStorageState = 'none';
    this.tokenKeyId = null;
    this.tokenNeedsReencrypt = false;

    if (raw && raw.version === 1) {
      const enc = typeof raw.botTokenEncrypted === 'string' ? raw.botTokenEncrypted.trim() : '';
      const legacyPlain = typeof raw.botToken === 'string' ? raw.botToken.trim() : '';

      if (enc && isEncryptedTokenEnvelope(enc)) {
        try {
          const dec = decryptTelegramBotToken(enc);
          this.decryptedToken = dec.token;
          this.tokenKeyId = dec.keyId;
          this.tokenNeedsReencrypt = dec.needsReencrypt;
          this.tokenStorageState = 'encrypted';
        } catch (err) {
          this.tokenStorageState = 'key_unavailable';
          this.lastError = this.redact(err);
        }
      } else if (legacyPlain) {
        // Legacy plaintext migration path: keep usable in memory only until re-encrypted on save.
        this.decryptedToken = legacyPlain;
        this.tokenStorageState = 'legacy_plaintext';
        this.tokenNeedsReencrypt = true;
      }

      this.config = {
        ...base,
        ...raw,
        enabled: Boolean(raw.enabled),
        botToken: undefined,
        botTokenEncrypted: enc || '',
        ownerIds: normalizeTelegramIdList(raw.ownerIds),
        adminIds: normalizeTelegramIdList(raw.adminIds),
        channelId: normalizeTelegramChatId(String(raw.channelId || '')),
        backupEnabled: Boolean(raw.backupEnabled),
        backupIntervalHours: this.clampHours(raw.backupIntervalHours),
        backupType: this.normalizeBackupType(raw.backupType),
        lastBackupAt: raw.lastBackupAt ? Number(raw.lastBackupAt) : null,
        nextBackupAt: raw.nextBackupAt ? Number(raw.nextBackupAt) : null,
        lastBackupStatus:
          raw.lastBackupStatus === 'success' || raw.lastBackupStatus === 'failed'
            ? raw.lastBackupStatus
            : 'idle',
        lastBackupError: raw.lastBackupError ? this.redact(raw.lastBackupError) : null,
        uploadEnabled: raw.uploadEnabled !== false,
        defaultUploadPlaylist: String(raw.defaultUploadPlaylist || 'Users-Musics').trim() || 'Users-Musics',
        hashtagPlaylistMap:
          raw.hashtagPlaylistMap && typeof raw.hashtagPlaylistMap === 'object'
            ? { ...DEFAULT_HASHTAG_MAP, ...raw.hashtagPlaylistMap }
            : { ...DEFAULT_HASHTAG_MAP },
        monitoringEnabled: raw.monitoringEnabled !== false,
        monitorIntervalMinutes: Math.min(60, Math.max(1, Number(raw.monitorIntervalMinutes) || 5)),
        cpuThresholdPercent: Math.min(99, Math.max(20, Number(raw.cpuThresholdPercent) || 90)),
        ramThresholdPercent: Math.min(99, Math.max(20, Number(raw.ramThresholdPercent) || 90)),
        diskThresholdPercent: Math.min(99, Math.max(20, Number(raw.diskThresholdPercent) || 90)),
        alertCooldownMinutes: Math.min(1440, Math.max(5, Number(raw.alertCooldownMinutes) || 30)),
        periodicReportEnabled: Boolean(raw.periodicReportEnabled),
        periodicReportIntervalHours: this.clampHours(raw.periodicReportIntervalHours),
        lastPeriodicReportAt: raw.lastPeriodicReportAt ? Number(raw.lastPeriodicReportAt) : null,
        activityLog: Array.isArray(raw.activityLog)
          ? raw.activityLog.slice(0, 120).map((e) => ({
              ...e,
              message: this.redact(e.message),
            }))
          : [],
      };
    } else {
      this.config = base;
    }
    return this.config;
  }

  private async saveConfig(): Promise<void> {
    this.config.updatedAt = Date.now();
    this.config.activityLog = this.config.activityLog.slice(0, 120).map((e) => ({
      ...e,
      message: this.redact(e.message),
    }));
    // Never persist plaintext botToken to storage
    const { botToken: _dropPlain, ...persisted } = this.config;
    void _dropPlain;
    if (this.tokenNeedsReencrypt && this.decryptedToken && resolveTelegramTokenKeyConfig()) {
      const { envelope, keyId } = encryptTelegramBotToken(this.decryptedToken);
      persisted.botTokenEncrypted = envelope;
      this.config.botTokenEncrypted = envelope;
      this.tokenKeyId = keyId;
      this.tokenNeedsReencrypt = false;
      this.tokenStorageState = 'encrypted';
    }
    await this.deps.store.saveAppDocument(TELEGRAM_BOT_DOC_ID, persisted);
  }

  private clampHours(val: unknown): number {
    const n = Math.floor(Number(val) || 24);
    return Math.min(168, Math.max(1, n));
  }

  private normalizeBackupType(val: unknown): TelegramBackupType {
    if (
      val === 'full' ||
      val === 'database' ||
      val === 'incremental' ||
      val === 'media' ||
      val === 'config'
    ) {
      return val;
    }
    return 'database';
  }

  private appendLog(
    level: TelegramBotLogEntry['level'],
    category: TelegramBotLogEntry['category'],
    actor: string,
    message: string,
  ): void {
    const entry: TelegramBotLogEntry = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      at: Date.now(),
      level,
      category,
      actor,
      message: this.redact(message),
    };
    this.config.activityLog = [entry, ...this.config.activityLog].slice(0, 120);
  }

  public getPublicConfigPayload() {
    const token = this.getEffectiveToken();
    const storageState = this.getTokenStorageState();
    const keyConfigured = Boolean(resolveTelegramTokenKeyConfig());
    return {
      enabled: this.config.enabled,
      botTokenConfigured: Boolean(token),
      botTokenSource: this.decryptedToken
        ? 'admin'
        : String(process.env.TELEGRAM_BOT_TOKEN || '').trim()
          ? 'env'
          : 'none',
      tokenStorageState: storageState,
      tokenEncryptionKeyConfigured: keyConfigured,
      tokenKeyId: this.tokenKeyId,
      botTokenMasked: maskBotToken(token),
      ownerIds: this.config.ownerIds,
      adminIds: this.config.adminIds,
      channelId: this.config.channelId,
      backupEnabled: this.config.backupEnabled,
      backupIntervalHours: this.config.backupIntervalHours,
      backupType: this.config.backupType,
      lastBackupAt: this.config.lastBackupAt,
      nextBackupAt: this.config.nextBackupAt,
      lastBackupStatus: this.config.lastBackupStatus,
      lastBackupError: this.config.lastBackupError ? this.redact(this.config.lastBackupError) : null,
      uploadEnabled: this.config.uploadEnabled,
      defaultUploadPlaylist: this.config.defaultUploadPlaylist,
      hashtagPlaylistMap: this.config.hashtagPlaylistMap,
      monitoringEnabled: this.config.monitoringEnabled,
      monitorIntervalMinutes: this.config.monitorIntervalMinutes,
      cpuThresholdPercent: this.config.cpuThresholdPercent,
      ramThresholdPercent: this.config.ramThresholdPercent,
      diskThresholdPercent: this.config.diskThresholdPercent,
      alertCooldownMinutes: this.config.alertCooldownMinutes,
      periodicReportEnabled: this.config.periodicReportEnabled,
      periodicReportIntervalHours: this.config.periodicReportIntervalHours,
      lastPeriodicReportAt: this.config.lastPeriodicReportAt,
      activityLog: this.config.activityLog.map((e) => ({ ...e, message: this.redact(e.message) })),
      runtime: {
        running: this.running,
        polling: this.polling,
        botUsername: this.botUsername,
        lastError: this.lastError ? this.redact(this.lastError) : null,
        activeUploadSessions: this.uploadSessions.size,
      },
      playlists: this.listAvailablePlaylists(),
      genres: this.listKnownGenres(),
    };
  }

  public async updateConfig(
    patch: Record<string, unknown>,
    opts: { isOwner: boolean; actor: string },
  ): Promise<TelegramBotConfig> {
    await this.loadConfig();

    if (opts.isOwner) {
      if (typeof patch.botToken === 'string') {
        const nextTok = patch.botToken.trim();
        if (nextTok === '__CLEAR__') {
          this.config.botTokenEncrypted = '';
          this.config.botToken = undefined;
          this.decryptedToken = '';
          this.tokenKeyId = null;
          this.tokenNeedsReencrypt = false;
          this.tokenStorageState = 'none';
        } else if (nextTok && !nextTok.includes('••••')) {
          // Fail closed: refuses to persist plaintext if encryption key is not configured
          const { envelope, keyId } = encryptTelegramBotToken(nextTok);
          this.config.botTokenEncrypted = envelope;
          this.config.botToken = undefined;
          this.decryptedToken = nextTok;
          this.tokenKeyId = keyId;
          this.tokenNeedsReencrypt = false;
          this.tokenStorageState = 'encrypted';
        }
      }
      if (patch.ownerIds !== undefined) {
        this.config.ownerIds = normalizeTelegramIdList(patch.ownerIds);
      }
      if (patch.adminIds !== undefined) {
        this.config.adminIds = normalizeTelegramIdList(patch.adminIds);
      }
    }

    if (typeof patch.enabled === 'boolean') this.config.enabled = patch.enabled;
    if (typeof patch.channelId === 'string') {
      this.config.channelId = normalizeTelegramChatId(patch.channelId);
    }
    if (typeof patch.backupEnabled === 'boolean') this.config.backupEnabled = patch.backupEnabled;
    if (patch.backupIntervalHours !== undefined) {
      this.config.backupIntervalHours = this.clampHours(patch.backupIntervalHours);
    }
    if (patch.backupType !== undefined) {
      this.config.backupType = this.normalizeBackupType(patch.backupType);
    }
    if (typeof patch.uploadEnabled === 'boolean') this.config.uploadEnabled = patch.uploadEnabled;
    if (typeof patch.defaultUploadPlaylist === 'string' && patch.defaultUploadPlaylist.trim()) {
      this.config.defaultUploadPlaylist = sanitizeSafeSegment(patch.defaultUploadPlaylist);
    }
    if (patch.hashtagPlaylistMap && typeof patch.hashtagPlaylistMap === 'object') {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(patch.hashtagPlaylistMap as Record<string, unknown>)) {
        const kk = String(k || '').trim().replace(/^#+/, '');
        const vv = sanitizeSafeSegment(String(v || ''));
        if (kk && vv) cleaned[kk] = vv;
      }
      this.config.hashtagPlaylistMap = cleaned;
    }
    if (typeof patch.monitoringEnabled === 'boolean') {
      this.config.monitoringEnabled = patch.monitoringEnabled;
    }
    if (patch.monitorIntervalMinutes !== undefined) {
      this.config.monitorIntervalMinutes = Math.min(60, Math.max(1, Number(patch.monitorIntervalMinutes) || 5));
    }
    if (patch.cpuThresholdPercent !== undefined) {
      this.config.cpuThresholdPercent = Math.min(99, Math.max(20, Number(patch.cpuThresholdPercent) || 90));
    }
    if (patch.ramThresholdPercent !== undefined) {
      this.config.ramThresholdPercent = Math.min(99, Math.max(20, Number(patch.ramThresholdPercent) || 90));
    }
    if (patch.diskThresholdPercent !== undefined) {
      this.config.diskThresholdPercent = Math.min(99, Math.max(20, Number(patch.diskThresholdPercent) || 90));
    }
    if (patch.alertCooldownMinutes !== undefined) {
      this.config.alertCooldownMinutes = Math.min(1440, Math.max(5, Number(patch.alertCooldownMinutes) || 30));
    }
    if (typeof patch.periodicReportEnabled === 'boolean') {
      this.config.periodicReportEnabled = patch.periodicReportEnabled;
    }
    if (patch.periodicReportIntervalHours !== undefined) {
      this.config.periodicReportIntervalHours = this.clampHours(patch.periodicReportIntervalHours);
    }

    if (this.config.backupEnabled) {
      const baseMs = this.config.lastBackupAt || Date.now();
      this.config.nextBackupAt = baseMs + this.config.backupIntervalHours * 3600_000;
    } else {
      this.config.nextBackupAt = null;
    }

    this.appendLog('info', 'bot', opts.actor, 'تنظیمات ربات تلگرام بروزرسانی شد.');
    await this.saveConfig();
    await this.reconcileRuntime();
    return this.config;
  }

  public getUserRole(from?: TelegramUser | null): 'owner' | 'admin' | null {
    if (!from) return null;
    const idStr = String(from.id || '').trim().toLowerCase();
    const uname = String(from.username || '').trim().replace(/^@+/, '').toLowerCase();
    const owners = new Set(this.config.ownerIds.map((x) => x.toLowerCase()));
    const admins = new Set(this.config.adminIds.map((x) => x.toLowerCase()));
    if ((idStr && owners.has(idStr)) || (uname && owners.has(uname))) return 'owner';
    if ((idStr && admins.has(idStr)) || (uname && admins.has(uname))) return 'admin';
    return null;
  }

  public listAvailablePlaylists(): string[] {
    const out = new Set<string>();
    const playlistsDir = path.join(this.deps.storageDir, 'Playlists');
    try {
      if (fs.existsSync(playlistsDir)) {
        for (const entry of fs.readdirSync(playlistsDir, { withFileTypes: true })) {
          if (entry.isDirectory()) out.add(entry.name);
        }
      }
    } catch {
      /* ignore */
    }
    return [...out].sort((a, b) => a.localeCompare(b, 'fa'));
  }

  public listKnownGenres(): string[] {
    const set = new Set<string>(['روضه', 'شور', 'واحد', 'زمینه', 'مناجات', 'مولودی']);
    for (const track of this.deps.getMusicIndex()) {
      const gs = Array.isArray(track.genres) ? track.genres : [];
      for (const g of gs) {
        const clean = String(g || '').trim();
        if (clean) set.add(clean);
      }
    }
    return [...set].slice(0, 40);
  }

  public async start(): Promise<void> {
    await this.loadConfig();
    if (!this.schedulerTimer) {
      this.schedulerTimer = setInterval(() => {
        void this.checkScheduledBackup();
      }, 60_000);
      this.schedulerTimer.unref?.();
    }
    if (!this.monitorTimer) {
      this.monitorTimer = setInterval(() => {
        void this.checkResourceThresholds();
      }, 60_000);
      this.monitorTimer.unref?.();
    }
    await this.reconcileRuntime();
  }

  public async stop(): Promise<void> {
    this.pollAbort = true;
    this.running = false;
    this.polling = false;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }

  public async restartPolling(): Promise<void> {
    this.pollAbort = true;
    this.running = false;
    this.polling = false;
    await new Promise((r) => setTimeout(r, 150));
    await this.reconcileRuntime();
  }

  private async reconcileRuntime(): Promise<void> {
    const token = this.getEffectiveToken();
    if (!this.config.enabled || !token) {
      this.pollAbort = true;
      this.running = false;
      this.polling = false;
      return;
    }
    if (this.running) return;
    this.pollAbort = false;
    this.running = true;
    void this.pollLoop();
  }

  private async pollLoop(): Promise<void> {
    this.polling = true;
    let backoffMs = 1500;
    try {
      const tok = this.getEffectiveToken();
      if (tok) {
        const me = await this.transport.callJson<{ username?: string }>(tok, 'getMe');
        this.botUsername = me?.username || null;
        this.lastError = null;
      }
    } catch (err) {
      this.lastError = this.redact(err);
    }

    while (!this.pollAbort && this.config.enabled) {
      const token = this.getEffectiveToken();
      if (!token) break;
      try {
        const updates = await this.transport.callJson<TelegramUpdate[]>(token, 'getUpdates', {
          offset: this.updateOffset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        });
        backoffMs = 1500;
        this.lastError = null;
        if (Array.isArray(updates)) {
          for (const upd of updates) {
            if (typeof upd.update_id === 'number' && upd.update_id >= this.updateOffset) {
              this.updateOffset = upd.update_id + 1;
            }
            await this.handleUpdate(upd);
          }
        }
      } catch (err) {
        this.lastError = this.redact(err);
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(30_000, backoffMs * 2);
      }
    }
    this.polling = false;
    this.running = false;
  }

  private async callWithChatFallback<T>(
    token: string,
    method: string,
    rawChatId: string,
    makeBody: (chatId: string) => Record<string, unknown>,
  ): Promise<{ result: T; resolvedChatId: string }> {
    const candidates = buildTelegramChatIdCandidates(rawChatId);
    if (candidates.length === 0) {
      throw new Error('آیدی یا یوزرنیم کانال مقصد تنظیم نشده است.');
    }
    const queue = [...candidates];
    const tried = new Set<string>();
    let lastErr: unknown;

    while (queue.length > 0) {
      const candidate = queue.shift()!;
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      try {
        const result = await this.transport.callJson<T>(token, method, makeBody(candidate));
        if (
          candidate !== rawChatId &&
          normalizeTelegramChatId(rawChatId) === normalizeTelegramChatId(this.config.channelId) &&
          this.config.channelId !== candidate
        ) {
          this.config.channelId = candidate;
          this.appendLog(
            'info',
            'bot',
            'system',
            `شناسه کانال مقصد به صورت خودکار به ${candidate} اصلاح شد.`,
          );
          await this.saveConfig().catch(() => {});
        }
        return { result, resolvedChatId: candidate };
      } catch (err) {
        lastErr = err;
        const migrated = extractTelegramMigrateChatId(err);
        if (migrated && !tried.has(migrated)) {
          queue.unshift(migrated);
          continue;
        }
        if (isTelegramChatNotFoundError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw new Error(formatTelegramChannelErrorFa(rawChatId, lastErr));
  }

  private async sendDocumentWithChatFallback(
    token: string,
    rawChatId: string,
    filePath: string,
    filename: string,
    caption?: string,
  ): Promise<{ resolvedChatId: string }> {
    const candidates = buildTelegramChatIdCandidates(rawChatId);
    if (candidates.length === 0) {
      throw new Error('آیدی یا یوزرنیم کانال مقصد تنظیم نشده است.');
    }
    const queue = [...candidates];
    const tried = new Set<string>();
    let lastErr: unknown;

    while (queue.length > 0) {
      const candidate = queue.shift()!;
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      try {
        await this.transport.sendDocument(token, candidate, filePath, filename, caption);
        if (
          candidate !== rawChatId &&
          normalizeTelegramChatId(rawChatId) === normalizeTelegramChatId(this.config.channelId) &&
          this.config.channelId !== candidate
        ) {
          this.config.channelId = candidate;
          this.appendLog(
            'info',
            'bot',
            'system',
            `شناسه کانال مقصد به صورت خودکار به ${candidate} اصلاح شد.`,
          );
          await this.saveConfig().catch(() => {});
        }
        return { resolvedChatId: candidate };
      } catch (err) {
        lastErr = err;
        const migrated = extractTelegramMigrateChatId(err);
        if (migrated && !tried.has(migrated)) {
          queue.unshift(migrated);
          continue;
        }
        if (isTelegramChatNotFoundError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw new Error(formatTelegramChannelErrorFa(rawChatId, lastErr));
  }

  public async testConnection(opts?: { sendTestToChannel?: boolean }): Promise<{
    ok: boolean;
    bot?: { username?: string; firstName?: string; id?: number };
    channelTested?: boolean;
    resolvedChannelId?: string;
    channelTitle?: string;
    channelType?: string;
    error?: string;
  }> {
    const token = this.getEffectiveToken();
    if (!token) return { ok: false, error: 'توکن ربات تنظیم نشده است.' };
    try {
      const me = await this.transport.callJson<{ id?: number; username?: string; first_name?: string }>(
        token,
        'getMe',
      );
      this.botUsername = me?.username || null;
      this.lastError = null;
      let channelTested = false;
      let resolvedChannelId: string | undefined;
      let channelTitle: string | undefined;
      let channelType: string | undefined;

      if (opts?.sendTestToChannel && this.config.channelId) {
        let targetId = this.config.channelId;
        try {
          const info = await this.callWithChatFallback<{ id?: number | string; title?: string; type?: string }>(
            token,
            'getChat',
            this.config.channelId,
            (cid) => ({ chat_id: cid }),
          );
          targetId = info.resolvedChatId;
          resolvedChannelId = info.resolvedChatId;
          channelTitle = info.result?.title;
          channelType = info.result?.type;
        } catch (chatErr) {
          // Only abort immediately on chat-not-found; otherwise still try sendMessage in case transport lacks getChat
          if (isTelegramChatNotFoundError(chatErr)) throw chatErr;
        }

        const sent = await this.callWithChatFallback(token, 'sendMessage', targetId, (cid) => ({
          chat_id: cid,
          text: `✅ اتصال ربات خیمه (@${me?.username || 'khime_bot'}) به این کانال با موفقیت برقرار شد.`,
        }));
        resolvedChannelId = sent.resolvedChatId;
        channelTested = true;
      }
      return {
        ok: true,
        bot: { id: me?.id, username: me?.username, firstName: me?.first_name },
        channelTested,
        resolvedChannelId,
        channelTitle,
        channelType,
      };
    } catch (err) {
      const msg = this.redact(err);
      this.lastError = msg;
      return { ok: false, error: msg };
    }
  }

  public async getServerMetricsSnapshot(): Promise<ServerMetricsSnapshot> {
    const [load, mem, fsList, netList] = await Promise.all([
      si.currentLoad().catch(() => ({ currentLoad: 0 })),
      si.mem().catch(() => ({ total: os.totalmem(), active: os.totalmem() - os.freemem(), used: 0 })),
      si.fsSize().catch(() => []),
      si.networkStats().catch(() => []),
    ]);
    const targetFs =
      fsList.find((f) => this.deps.storageDir.startsWith(f.mount)) ||
      fsList[0] || { size: 0, used: 0, use: 0 };
    const ramTotal = Number(mem.total) || os.totalmem();
    const ramUsed = Number((mem as { active?: number }).active || mem.used || 0);
    const ramPercent = ramTotal > 0 ? Math.min(100, Math.round((ramUsed / ramTotal) * 1000) / 10) : 0;
    const diskTotal = Number(targetFs.size || 0);
    const diskUsed = Number(targetFs.used || 0);
    const diskPercent =
      Number(targetFs.use) || (diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 1000) / 10 : 0);
    let rxSec = 0;
    let txSec = 0;
    if (Array.isArray(netList)) {
      for (const n of netList) {
        if (n.iface && /^lo\d*$/i.test(n.iface)) continue;
        rxSec += Math.max(0, Number(n.rx_sec) || 0);
        txSec += Math.max(0, Number(n.tx_sec) || 0);
      }
    }
    const rawLoad = os.loadavg();
    const loadAvg: [number, number, number] = [
      Math.round((rawLoad[0] || 0) * 100) / 100,
      Math.round((rawLoad[1] || 0) * 100) / 100,
      Math.round((rawLoad[2] || 0) * 100) / 100,
    ];
    return {
      collectedAt: Date.now(),
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      uptimeSeconds: Math.floor(os.uptime()),
      cpuPercent: Math.min(100, Math.round((Number(load.currentLoad) || 0) * 10) / 10),
      loadAvg,
      ramTotalBytes: ramTotal,
      ramUsedBytes: ramUsed,
      ramPercent,
      diskTotalBytes: diskTotal,
      diskUsedBytes: diskUsed,
      diskPercent,
      networkRxBytesPerSec: Math.round(rxSec),
      networkTxBytesPerSec: Math.round(txSec),
      processRssBytes: process.memoryUsage().rss,
      nodeVersion: process.version,
      services: {
        botPolling: this.polling,
        backupScheduler: Boolean(this.schedulerTimer && this.config.backupEnabled),
        uploadSessions: this.uploadSessions.size,
        processUptimeSeconds: Math.floor(process.uptime()),
      },
    };
  }

  public async checkPeriodicReport(now = Date.now()): Promise<boolean> {
    if (!this.config.enabled || !this.config.periodicReportEnabled) return false;
    const token = this.getEffectiveToken();
    if (!token) return false;
    const targets = [...new Set([this.config.channelId, ...this.config.ownerIds].filter(Boolean))];
    if (targets.length === 0) return false;
    const intervalMs = this.clampHours(this.config.periodicReportIntervalHours) * 3600_000;
    const last = this.config.lastPeriodicReportAt || 0;
    if (last > 0 && now - last < intervalMs) return false;
    const m = await this.getServerMetricsSnapshot();
    const text = [
      `📊 *گزارش دوره‌ای سلامت سرور خیمه* (${m.hostname})`,
      `• CPU: ${m.cpuPercent}% | Load: ${m.loadAvg.join(' / ')}`,
      `• RAM: ${m.ramPercent}% (${formatBytesFa(m.ramUsedBytes)} / ${formatBytesFa(m.ramTotalBytes)})`,
      `• دیسک: ${m.diskPercent}% (${formatBytesFa(m.diskUsedBytes)} / ${formatBytesFa(m.diskTotalBytes)})`,
      `• شبکه: ↓ ${formatBytesFa(m.networkRxBytesPerSec)}/s | ↑ ${formatBytesFa(m.networkTxBytesPerSec)}/s`,
      `• سرویس‌ها: پولینگ=${m.services.botPolling ? 'فعال' : 'متوقف'} | بکاپ=${m.services.backupScheduler ? 'فعال' : 'خاموش'} | آپلودهای باز=${m.services.uploadSessions}`,
      `• آپتایم: ${formatDurationFa(m.uptimeSeconds)}`,
    ].join('\n');
    let sent = false;
    for (const chatId of targets) {
      const norm = normalizeTelegramChatId(chatId);
      if (!/^-?\d+$/.test(norm) && !norm.startsWith('@')) continue;
      await this.callWithChatFallback(token, 'sendMessage', norm, (cid) => ({
        chat_id: cid,
        text,
        parse_mode: 'Markdown',
      }))
        .then(() => {
          sent = true;
        })
        .catch(() => {});
    }
    if (sent) {
      this.config.lastPeriodicReportAt = now;
      this.appendLog('info', 'monitor', 'system', 'گزارش دوره‌ای سلامت سرور ارسال شد.');
      await this.saveConfig();
    }
    return sent;
  }

  private async checkResourceThresholds(): Promise<void> {
    if (!this.config.enabled || !this.config.monitoringEnabled) return;
    const token = this.getEffectiveToken();
    if (!token) return;
    const targets = [...new Set([this.config.channelId, ...this.config.ownerIds].filter(Boolean))];
    if (targets.length === 0) return;

    try {
      const m = await this.getServerMetricsSnapshot();
      const now = Date.now();
      const cooldownMs = this.config.alertCooldownMinutes * 60_000;
      const alerts: string[] = [];

      if (m.cpuPercent >= this.config.cpuThresholdPercent) {
        const last = this.lastAlertAt.get('cpu') || 0;
        if (now - last >= cooldownMs) {
          this.lastAlertAt.set('cpu', now);
          alerts.push(`🔥 مصرف پردازنده (CPU): ${m.cpuPercent}% (آستانه ${this.config.cpuThresholdPercent}%)`);
        }
      }
      if (m.ramPercent >= this.config.ramThresholdPercent) {
        const last = this.lastAlertAt.get('ram') || 0;
        if (now - last >= cooldownMs) {
          this.lastAlertAt.set('ram', now);
          alerts.push(
            `🧠 مصرف رم (RAM): ${m.ramPercent}% (${formatBytesFa(m.ramUsedBytes)} از ${formatBytesFa(m.ramTotalBytes)})`,
          );
        }
      }
      if (m.diskPercent >= this.config.diskThresholdPercent) {
        const last = this.lastAlertAt.get('disk') || 0;
        if (now - last >= cooldownMs) {
          this.lastAlertAt.set('disk', now);
          alerts.push(
            `💾 فضای دیسک: ${m.diskPercent}% (${formatBytesFa(m.diskUsedBytes)} از ${formatBytesFa(m.diskTotalBytes)})`,
          );
        }
      }

      if (alerts.length > 0) {
        const text = `⚠️ هشدار منابع سرور (${m.hostname})\n\n${alerts.join('\n')}\n⏱ آپتایم: ${formatDurationFa(m.uptimeSeconds)}`;
        for (const chatId of targets) {
          const norm = normalizeTelegramChatId(chatId);
          if (!/^-?\d+$/.test(norm) && !norm.startsWith('@')) continue;
          await this.callWithChatFallback(token, 'sendMessage', norm, (cid) => ({
            chat_id: cid,
            text,
          })).catch(() => {});
        }
        this.appendLog('warn', 'monitor', 'system', alerts.join(' | '));
        await this.saveConfig();
      }
      await this.checkPeriodicReport(now);
    } catch {
      /* ignore monitor error */
    }
  }

  private async checkScheduledBackup(): Promise<void> {
    if (!this.config.enabled || !this.config.backupEnabled || !this.config.channelId) return;
    if (!this.getEffectiveToken() || this.backupInFlight) return;
    const now = Date.now();
    const intervalMs = this.clampHours(this.config.backupIntervalHours) * 3600_000;
    const due = this.config.nextBackupAt || (this.config.lastBackupAt ? this.config.lastBackupAt + intervalMs : now);
    if (now < due) return;
    try {
      await this.runBackupToChannel({
        actor: 'scheduler',
        reason: 'telegram_scheduled',
        kind: this.config.backupType,
      });
    } catch {
      /* logged inside runBackupToChannel */
    }
  }

  private findReusableBackupOnDisk(
    kind: BackupKind,
    maxAgeMs: number,
  ): { id: string; path: string; filename: string; sizeBytes: number; createdAt: number } | null {
    const now = Date.now();
    const healthyStatuses = new Set(['verified', 'encrypted', 'created']);
    const list = this.deps.backupPlatform
      .listBackups()
      .filter(
        (b) =>
          b.kind === kind &&
          !b.expiredAt &&
          healthyStatuses.has(b.status) &&
          now - Number(b.createdAt || 0) <= maxAgeMs,
      )
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

    for (const candidate of list) {
      const resolved = this.deps.backupPlatform.resolveDownloadPath(candidate.id);
      if (resolved && fs.existsSync(resolved.path)) {
        const st = fs.statSync(resolved.path);
        if (st.size > 0) {
          return {
            id: candidate.id,
            path: resolved.path,
            filename: resolved.filename,
            sizeBytes: st.size,
            createdAt: Number(candidate.createdAt || 0),
          };
        }
      }
    }
    return null;
  }

  public async runBackupToChannel(opts?: {
    kind?: TelegramBackupType;
    actor?: string;
    reason?: string;
    channelId?: string;
    forceFresh?: boolean;
  }): Promise<{
    ok: boolean;
    filename?: string;
    sizeBytes?: number;
    reusedExisting?: boolean;
    downloadUrl?: string;
    note?: string;
    error?: string;
  }> {
    const token = this.getEffectiveToken();
    const channelId = normalizeTelegramChatId(String(opts?.channelId || this.config.channelId || ''));
    const requestedType = this.normalizeBackupType(opts?.kind || this.config.backupType);
    const kind: BackupKind = requestedType === 'incremental' ? 'media_incremental' : requestedType;
    const actor = opts?.actor || 'admin';

    if (!token) return { ok: false, error: 'توکن ربات تلگرام تنظیم نشده است.' };
    if (!channelId) return { ok: false, error: 'آیدی یا یوزرنیم کانال مقصد تنظیم نشده است.' };
    if (this.backupInFlight) return { ok: false, error: 'یک عملیات بکاپ دیگر در حال انجام است.' };

    this.backupInFlight = true;
    let fallbackTempDir: string | null = null;
    try {
      let backupId: string | null = null;
      let fileToSendPath = '';
      let sendFilename = '';
      let note = '';
      let reusedExisting = false;

      // 1) Reuse a recent healthy backup already stored on disk to avoid bloating server storage.
      const reuseWindowMs = Math.min(Math.max(1, this.config.backupIntervalHours * 0.5), 6) * 3600_000;
      const existing = !opts?.forceFresh ? this.findReusableBackupOnDisk(kind, reuseWindowMs) : null;
      if (existing) {
        backupId = existing.id;
        fileToSendPath = existing.path;
        sendFilename = existing.filename;
        reusedExisting = true;
        note = `استفاده مجدد از بکاپ سالم موجود روی سرور (${formatBytesFa(existing.sizeBytes)}) بدون اشغال فضای تکراری.`;
      } else {
        try {
          const record = await this.deps.backupPlatform.createBackup({
            kind,
            reason: opts?.reason || 'telegram_manual',
            actor,
          });
          const resolved = this.deps.backupPlatform.resolveDownloadPath(record.id);
          if (resolved && fs.existsSync(resolved.path)) {
            backupId = record.id;
            fileToSendPath = resolved.path;
            sendFilename = resolved.filename;
            note = `بکاپ رمزنگاری‌شده جدید (${kind})`;
          }
        } catch (bkErr) {
          fallbackTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-tg-bk-'));
          const snapDir = path.join(fallbackTempDir, 'snapshot');
          fs.mkdirSync(snapDir, { recursive: true });
          const dbData = {
            generatedAt: Date.now(),
            kind,
            appConfig: (this.deps.store as any).appConfig || null,
            telegramBotConfig: this.getPublicConfigPayload(),
            trackCount: this.deps.getMusicIndex().length,
          };
          fs.writeFileSync(
            path.join(snapDir, 'database-snapshot.json'),
            JSON.stringify(dbData, null, 2),
            { mode: 0o600 },
          );
          const archiveName = `khime-tg-${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.tar.gz`;
          const archivePath = path.join(fallbackTempDir, archiveName);
          await execFileAsync('tar', ['-czf', archivePath, '-C', snapDir, '.']);
          fileToSendPath = archivePath;
          sendFilename = archiveName;
          note = `بکاپ اسنپ‌شات دیتابیس (${bkErr instanceof Error ? bkErr.message.slice(0, 60) : 'fallback'})`;
        }
      }

      if (!fileToSendPath || !fs.existsSync(fileToSendPath)) {
        throw new Error('فایل بکاپ جهت ارسال ساخته نشد.');
      }

      const originalStat = fs.statSync(fileToSendPath);
      const originalBackupId = backupId;
      const originalFilename = sendFilename;

      // Resolve public base URL for signed download links (used whenever archive > 50MB).
      const integrations = await getIntegrationsConfig(this.deps.store).catch(() => null);
      const baseUrlOverride = integrations?.publicBackupBaseUrl || integrations?.siteUrl || '';

      // 2) Oversized archive (>50MB Telegram Bot API ceiling): always deliver an expiring signed download link to the channel!
      if (originalStat.size > TELEGRAM_MAX_DOCUMENT_BYTES) {
        let signedInfo: ReturnType<typeof createSignedBackupDownloadUrl> | null = null;
        if (originalBackupId) {
          signedInfo = createSignedBackupDownloadUrl(originalBackupId, baseUrlOverride, 24);
        }

        // If full/media backup exceeds limit, try also attaching a compact database backup (reusing existing on disk first).
        let dbSentFilename = '';
        let dbSentSize = 0;
        if (kind !== 'database') {
          let dbCandidate = this.findReusableBackupOnDisk('database', reuseWindowMs);
          if (!dbCandidate) {
            try {
              const dbRecord = await this.deps.backupPlatform.createBackup({
                kind: 'database',
                reason: `${opts?.reason || 'telegram'}_size_fallback`,
                actor,
              });
              const resolvedDb = this.deps.backupPlatform.resolveDownloadPath(dbRecord.id);
              if (resolvedDb && fs.existsSync(resolvedDb.path)) {
                const st = fs.statSync(resolvedDb.path);
                dbCandidate = {
                  id: dbRecord.id,
                  path: resolvedDb.path,
                  filename: resolvedDb.filename,
                  sizeBytes: st.size,
                  createdAt: Date.now(),
                };
              }
            } catch {
              /* fall back to link-only message */
            }
          }
          if (dbCandidate && dbCandidate.sizeBytes <= TELEGRAM_MAX_DOCUMENT_BYTES) {
            const dbCaption = [
              `🛡 نسخه فشرده دیتابیس خیمه`,
              `📏 حجم: ${formatBytesFa(dbCandidate.sizeBytes)}`,
              `👤 اجرا: ${actor}`,
              `🕒 ${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
              `ℹ️ بکاپ اصلی «${kind}» بالای سقف ۵۰MB بود؛ لینک دانلود امن آن در پیام بعدی ارسال شد.`,
            ].join('\n');
            await this.sendDocumentWithChatFallback(
              token,
              channelId,
              dbCandidate.path,
              dbCandidate.filename,
              dbCaption,
            ).catch(() => {});
            dbSentFilename = dbCandidate.filename;
            dbSentSize = dbCandidate.sizeBytes;
          }
        }

        const expiryText = signedInfo
          ? new Date(signedInfo.expiresAtMs).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })
          : '';
        const linkLines = [
          `📦 بکاپ خیمه آماده دانلود است`,
          `🗂 نوع: ${kind}${reusedExisting ? ' (بکاپ سالم موجود روی سرور)' : ''}`,
          `📄 فایل: ${originalFilename}`,
          `📏 حجم: ${formatBytesFa(originalStat.size)} (بیش از سقف ۵۰MB آپلود مستقیم تلگرام)`,
          dbSentFilename
            ? `📎 نسخه دیتابیس (${formatBytesFa(dbSentSize)}) به‌صورت مستقیم ارسال شد.`
            : '',
          signedInfo
            ? `🔗 لینک دانلود امن و دارای انقضا:\n${signedInfo.url}\n⏳ اعتبار لینک تا: ${expiryText}`
            : `ℹ️ برای دریافت لینک مستقیم از پنل مدیریت بخش بکاپ اقدام کنید.`,
          signedInfo && !signedInfo.hasAbsoluteBase
            ? `⚠️ برای ساخت لینک کامل با دامنه، «نشانی سایت» را در منوی «پیکربندی و کلیدهای API» تنظیم کنید.`
            : '',
          `🕒 ${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
        ]
          .filter(Boolean)
          .join('\n');

        const { resolvedChatId } = await this.callWithChatFallback(token, 'sendMessage', channelId, (cid) => ({
          chat_id: cid,
          text: linkLines,
          disable_web_page_preview: true,
        })).then(() => ({ resolvedChatId: channelId }));

        this.config.lastBackupAt = Date.now();
        this.config.nextBackupAt = this.config.backupEnabled
          ? this.config.lastBackupAt + this.config.backupIntervalHours * 3600_000
          : null;
        this.config.lastBackupStatus = 'success';
        this.config.lastBackupError = null;
        this.appendLog(
          'info',
          'backup',
          actor,
          `بکاپ ${originalFilename} (${formatBytesFa(originalStat.size)}) بالای ۵۰MB بود؛ لینک دانلود امضاشده به کانال ${resolvedChatId} ارسال شد.`,
        );
        await this.saveConfig();
        return {
          ok: true,
          filename: originalFilename,
          sizeBytes: originalStat.size,
          reusedExisting,
          downloadUrl: signedInfo?.url,
          note: dbSentFilename
            ? `لینک دانلود امن بکاپ «${kind}» و فایل دیتابیس به کانال ارسال شد.`
            : `لینک دانلود امن (دارای انقضای ۲۴ ساعته) به کانال تلگرام ارسال شد.`,
        };
      }

      // 3) Archive fits <= 50MB: upload directly to the Telegram channel.
      const caption = [
        `🛡 بکاپ خودکار خیمه`,
        `📦 نوع: ${kind}${reusedExisting ? ' (موجود روی سرور)' : ''}`,
        `📏 حجم: ${formatBytesFa(originalStat.size)}`,
        `👤 اجرا: ${actor}`,
        `🕒 ${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
        note ? `ℹ️ ${note}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const { resolvedChatId } = await this.sendDocumentWithChatFallback(
        token,
        channelId,
        fileToSendPath,
        originalFilename,
        caption,
      );

      this.config.lastBackupAt = Date.now();
      this.config.nextBackupAt = this.config.backupEnabled
        ? this.config.lastBackupAt + this.config.backupIntervalHours * 3600_000
        : null;
      this.config.lastBackupStatus = 'success';
      this.config.lastBackupError = null;
      this.appendLog(
        'info',
        'backup',
        actor,
        `بکاپ ${originalFilename} (${formatBytesFa(originalStat.size)})${reusedExisting ? ' [استفاده مجدد از دیسک]' : ''} به کانال ${resolvedChatId} ارسال شد.`,
      );
      await this.saveConfig();

      return { ok: true, filename: originalFilename, sizeBytes: originalStat.size, reusedExisting, note };
    } catch (err) {
      const msg = this.redact(err);
      this.config.lastBackupStatus = 'failed';
      this.config.lastBackupError = msg;
      this.appendLog('error', 'backup', actor, `خطای ارسال بکاپ: ${msg}`);
      await this.saveConfig();
      return { ok: false, error: msg };
    } finally {
      this.backupInFlight = false;
      if (fallbackTempDir) {
        try {
          fs.rmSync(fallbackTempDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  }

  public async handleUpdate(upd: TelegramUpdate): Promise<void> {
    const token = this.getEffectiveToken();
    if (!token) return;

    if (upd.callback_query) {
      await this.handleCallbackQuery(token, upd.callback_query);
      return;
    }

    const msg = upd.message;
    if (!msg || !msg.chat) return;
    const chatId = String(msg.chat.id);
    const from = msg.from;
    const role = this.getUserRole(from);
    const actorLabel = from?.username ? `@${from.username}` : String(from?.id || 'unknown');

    if (!role) {
      this.appendLog('warn', 'auth', actorLabel, `درخواست غیرمجاز در چت ${chatId}`);
      await this.saveConfig().catch(() => {});
      if (msg.chat.type === 'private') {
        await this.transport
          .callJson(token, 'sendMessage', {
            chat_id: chatId,
            text: `⛔ دسترسی غیرمجاز. شناسه عددی شما برای معرفی به پنل مدیریت:\n\`${from?.id || ''}\``,
            parse_mode: 'Markdown',
          })
          .catch(() => {});
      }
      return;
    }

    const text = String(msg.text || '').trim();
    const sessionKey = `${chatId}:${String(from?.id || '')}`;

    if (text.startsWith('/')) {
      const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();
      if (cmd === '/cancel') {
        const prev = this.uploadSessions.get(sessionKey);
        if (prev) {
          this.cleanupUploadSession(sessionKey);
          await this.sendText(token, chatId, '❌ فرآیند آپلود لغو شد و فایل موقت پاک گردید.');
        } else {
          await this.sendText(token, chatId, 'عملیات فعالی برای لغو وجود ندارد.');
        }
        return;
      }
      if (cmd === '/skip') {
        const active = this.uploadSessions.get(sessionKey);
        if (active) {
          await this.advanceUploadStep(token, active, sessionKey, null);
          return;
        }
        await this.sendText(token, chatId, 'در حال حاضر سؤالی در جریان نیست.');
        return;
      }
      if (cmd === '/start' || cmd === '/help') {
        await this.sendHelp(token, chatId, role);
        return;
      }
      if (cmd === '/status') {
        await this.sendServerStatus(token, chatId);
        return;
      }
      if (cmd === '/cpu') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(token, chatId, `🔥 مصرف پردازنده (CPU): *${m.cpuPercent}%*\nمیزبان: ${m.hostname}`);
        return;
      }
      if (cmd === '/ram') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(
          token,
          chatId,
          `🧠 مصرف حافظه (RAM): *${m.ramPercent}%*\nاستفاده‌شده: ${formatBytesFa(m.ramUsedBytes)} از ${formatBytesFa(m.ramTotalBytes)}\nفرآیند Node: ${formatBytesFa(m.processRssBytes)}`,
        );
        return;
      }
      if (cmd === '/disk') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(
          token,
          chatId,
          `💾 فضای دیسک: *${m.diskPercent}%*\nاشغال‌شده: ${formatBytesFa(m.diskUsedBytes)} از ${formatBytesFa(m.diskTotalBytes)}`,
        );
        return;
      }
      if (cmd === '/playlists') {
        const pls = this.listAvailablePlaylists();
        await this.sendText(
          token,
          chatId,
          `📂 پلی‌لیست‌های موجود:\n${pls.map((p) => `• ${p}`).join('\n')}`,
        );
        return;
      }
      if (cmd === '/backup') {
        await this.sendText(token, chatId, `⏳ در حال تهیه و ارسال بکاپ (${this.config.backupType}) به کانال...`);
        const res = await this.runBackupToChannel({ actor: actorLabel, reason: 'telegram_cmd' });
        await this.sendText(
          token,
          chatId,
          res.ok
            ? `✅ بکاپ ${res.filename || ''} با موفقیت انجام شد.\n${res.note || ''}`
            : `❌ خطا در بکاپ: ${res.error}`,
        );
        return;
      }
      if (cmd === '/settings') {
        await this.sendSettingsMenu(token, chatId, role);
        return;
      }
    }

    const audio = msg.audio;
    const doc = msg.document;
    const isAudioDoc =
      doc &&
      (String(doc.mime_type || '').startsWith('audio/') ||
        ALLOWED_AUDIO_EXTS.includes(path.extname(String(doc.file_name || '')).toLowerCase()));

    if (audio || isAudioDoc) {
      if (!this.config.uploadEnabled) {
        await this.sendText(token, chatId, '⛔ آپلودر موزیک از طریق ربات در تنظیمات غیرفعال است.');
        return;
      }
      await this.startMusicUploadFlow(token, msg, sessionKey, actorLabel);
      return;
    }

    const pending = this.uploadSessions.get(sessionKey);
    if (pending && text) {
      await this.advanceUploadStep(token, pending, sessionKey, text);
    }
  }

  private async handleCallbackQuery(
    token: string,
    cb: NonNullable<TelegramUpdate['callback_query']>,
  ): Promise<void> {
    const role = this.getUserRole(cb.from);
    if (!role) {
      await this.transport
        .callJson(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: 'دسترسی غیرمجاز',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    const chatId = String(cb.message?.chat?.id || '');
    const data = String(cb.data || '');
    const sessionKey = `${chatId}:${String(cb.from.id)}`;
    await this.transport.callJson(token, 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});

    if (data === 'up:cancel') {
      this.cleanupUploadSession(sessionKey);
      if (chatId) await this.sendText(token, chatId, '❌ آپلود لغو شد.');
      return;
    }
    if (data === 'up:confirm') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending || !pending.awaitingConfirm) return;
      this.uploadSessions.delete(sessionKey);
      await this.finalizeUploadSession(token, pending);
      return;
    }
    if (data === 'up:skip') {
      const pending = this.uploadSessions.get(sessionKey);
      if (pending && !pending.awaitingConfirm) {
        await this.advanceUploadStep(token, pending, sessionKey, null);
      }
      return;
    }
    if (data.startsWith('up:val:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (pending && !pending.awaitingConfirm) {
        await this.advanceUploadStep(token, pending, sessionKey, data.slice('up:val:'.length));
      }
      return;
    }

    if (data === 'cfg:toggle_bk') {
      await this.updateConfig({ backupEnabled: !this.config.backupEnabled }, { isOwner: role === 'owner', actor: `@${cb.from.username || cb.from.id}` });
      await this.sendSettingsMenu(token, chatId, role, cb.message?.message_id);
      return;
    }
    if (data.startsWith('cfg:hr:')) {
      const hours = Number(data.slice('cfg:hr:'.length));
      await this.updateConfig({ backupIntervalHours: hours, backupEnabled: true }, { isOwner: role === 'owner', actor: `@${cb.from.username || cb.from.id}` });
      await this.sendSettingsMenu(token, chatId, role, cb.message?.message_id);
      return;
    }
    if (data.startsWith('cfg:type:')) {
      const backupType = data.slice('cfg:type:'.length);
      await this.updateConfig({ backupType }, { isOwner: role === 'owner', actor: `@${cb.from.username || cb.from.id}` });
      await this.sendSettingsMenu(token, chatId, role, cb.message?.message_id);
      return;
    }
    if (data === 'cfg:run_bk') {
      const res = await this.runBackupToChannel({ actor: `@${cb.from.username || cb.from.id}`, reason: 'telegram_btn' });
      await this.sendText(
        token,
        chatId,
        res.ok ? `✅ بکاپ با موفقیت به کانال ارسال شد.` : `❌ خطا در بکاپ: ${res.error}`,
      );
      return;
    }
    if (data === 'cfg:toggle_up') {
      await this.updateConfig({ uploadEnabled: !this.config.uploadEnabled }, { isOwner: role === 'owner', actor: `@${cb.from.username || cb.from.id}` });
      await this.sendSettingsMenu(token, chatId, role, cb.message?.message_id);
      return;
    }
    if (data === 'cfg:toggle_mon') {
      await this.updateConfig({ monitoringEnabled: !this.config.monitoringEnabled }, { isOwner: role === 'owner', actor: `@${cb.from.username || cb.from.id}` });
      await this.sendSettingsMenu(token, chatId, role, cb.message?.message_id);
      return;
    }
  }

  private async startMusicUploadFlow(
    token: string,
    msg: NonNullable<TelegramUpdate['message']>,
    sessionKey: string,
    actorLabel: string,
  ): Promise<void> {
    const chatId = String(msg.chat.id);
    const media = msg.audio || msg.document!;
    const originalName =
      (msg.audio?.file_name || msg.document?.file_name || `track_${Date.now()}.mp3`).trim();
    const ext = ALLOWED_AUDIO_EXTS.includes(path.extname(originalName).toLowerCase())
      ? path.extname(originalName).toLowerCase()
      : '.mp3';

    this.cleanupUploadSession(sessionKey);

    const sessionId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const tempFilePath = path.join(this.uploadTmpDir, `${sessionId}${ext}`);

    await this.sendText(token, chatId, '📥 فایل دریافت شد؛ در حال استخراج مشخصات و تگ‌های صوتی...');
    try {
      await this.transport.downloadFile(token, media.file_id, tempFilePath);
    } catch (err) {
      await this.sendText(
        token,
        chatId,
        `❌ خطا در دریافت فایل از تلگرام: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    let id3Title = String(msg.audio?.title || '').trim();
    let id3Artist = String(msg.audio?.performer || '').trim();
    let id3Album = '';
    let id3Genres: string[] = [];
    let hasCover = false;

    try {
      const parsed = await parseFile(tempFilePath);
      if (parsed.common.title) id3Title = String(parsed.common.title).trim();
      if (parsed.common.artist) id3Artist = String(parsed.common.artist).trim();
      if (parsed.common.album) id3Album = String(parsed.common.album).trim();
      if (Array.isArray(parsed.common.genre) && parsed.common.genre.length > 0) {
        id3Genres = parsed.common.genre.map((g) => String(g || '').trim()).filter(Boolean);
      }
      hasCover = Boolean(parsed.common.picture?.[0]);
    } catch {
      /* parseFile best effort */
    }

    const caption = String(msg.caption || '').trim();
    const hashtags = extractHashtags(caption);
    const availablePlaylists = this.listAvailablePlaylists();
    const knownGenres = this.listKnownGenres();
    const matched = matchHashtagsAndCaption({
      hashtags,
      caption,
      availablePlaylists,
      knownGenres,
      hashtagMap: this.config.hashtagPlaylistMap,
    });

    const combinedGenres = [...new Set([...id3Genres, ...matched.genres])];
    const missingSteps: UploadStepKey[] = [];
    if (isBlankOrUnknown(id3Title, 'title', originalName)) missingSteps.push('title');
    if (isBlankOrUnknown(id3Artist, 'artist', originalName)) missingSteps.push('artist');
    if (combinedGenres.length === 0) missingSteps.push('genres');
    if (!matched.playlist) missingSteps.push('playlist');

    // Rule 1: Album metadata is ALWAYS cleared for Telegram bot uploads.
    void id3Album;

    const session: PendingUploadSession = {
      id: sessionId,
      userId: String(msg.from?.id || ''),
      chatId,
      actorLabel,
      tempFilePath,
      originalName,
      ext,
      hashtags,
      extracted: {
        title: id3Title || path.basename(originalName, ext),
        artist: isBlankOrUnknown(id3Artist, 'artist') ? 'Unknown Artist' : id3Artist,
        album: '',
        genres: combinedGenres,
        playlist: matched.playlist || '',
        hasCover,
      },
      missingSteps,
      stepIndex: 0,
      createdAt: Date.now(),
    };

    if (missingSteps.length === 0) {
      await this.sendUploadPreviewConfirmation(token, session, sessionKey);
      return;
    }

    this.uploadSessions.set(sessionKey, session);
    await this.promptCurrentUploadStep(token, session);
  }

  private detectDuplicateTracks(
    title: string,
    artist: string,
    originalName: string,
  ): Array<{ title: string; artist: string; path: string }> {
    const tNorm = normalizeMatchText(title);
    const aNorm = normalizeMatchText(artist);
    const fNorm = normalizeMatchText(path.basename(originalName, path.extname(originalName)));
    const matches: Array<{ title: string; artist: string; path: string }> = [];
    for (const item of this.deps.getMusicIndex()) {
      const itTitle = String(item.title || item.name || '');
      const itArtist = String(item.artist || '');
      const itPath = String(item.path || '');
      if (!itPath) continue;
      const itTNorm = normalizeMatchText(itTitle);
      const itANorm = normalizeMatchText(itArtist);
      const itFNorm = normalizeMatchText(path.basename(itPath, path.extname(itPath)));
      const exactTitleArtist = tNorm && aNorm && itTNorm === tNorm && itANorm === aNorm;
      const exactFilename = fNorm && fNorm.length >= 5 && itFNorm === fNorm;
      if (exactTitleArtist || exactFilename) {
        matches.push({ title: itTitle || itPath, artist: itArtist || 'نامشخص', path: itPath });
        if (matches.length >= 3) break;
      }
    }
    return matches;
  }

  private async sendUploadPreviewConfirmation(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    session.awaitingConfirm = true;
    session.duplicateMatches = this.detectDuplicateTracks(
      session.extracted.title,
      session.extracted.artist,
      session.originalName,
    );
    this.uploadSessions.set(sessionKey, session);

    const lines = [
      `🔎 *پیش‌نمایش و تأیید نهایی انتشار*`,
      `🎵 عنوان: ${session.extracted.title}`,
      `🎙 مداح: ${session.extracted.artist}`,
      `💿 آلبوم: حذف‌شده (خالی)`,
      `📂 پلی‌لیست موجود: ${session.extracted.playlist}`,
      session.extracted.genres.length ? `🏷 سبک: ${session.extracted.genres.join('، ')}` : '',
      `🖼 کاور داخل فایل: ${session.extracted.hasCover ? 'دارد' : 'ندارد'}`,
    ].filter(Boolean);

    if (session.duplicateMatches.length > 0) {
      lines.push('');
      lines.push(`⚠️ *هشدار احتمال اثر تکراری:*`);
      for (const m of session.duplicateMatches) {
        lines.push(`• ${m.title} — ${m.artist} (\`${m.path}\`)`);
      }
    }

    lines.push('');
    lines.push('آیا مایل به انتشار این اثر در خیمه هستید؟');

    await this.transport
      .callJson(token, 'sendMessage', {
        chat_id: session.chatId,
        text: lines.join('\n'),
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ تأیید و انتشار', callback_data: 'up:confirm' },
              { text: '❌ لغو', callback_data: 'up:cancel' },
            ],
          ],
        },
      })
      .catch(() => {});
  }

  private async promptCurrentUploadStep(
    token: string,
    session: PendingUploadSession,
  ): Promise<void> {
    const step = session.missingSteps[session.stepIndex];
    if (!step) return;

    const keyboardRows: Array<Array<{ text: string; callback_data: string }>> = [];
    let promptText = '';

    if (step === 'title') {
      promptText = `🎵 *نام اثر / عنوان* مشخص نیست (فایل: ${session.originalName}).\nلطفاً عنوان را تایپ و ارسال کنید، یا برای استفاده از نام پیش‌فرض روی رد کردن بزنید:`;
    } else if (step === 'artist') {
      promptText = `🎙 *نام مداح / خواننده* مشخص نیست.\nلطفاً نام مداح را تایپ کنید (مثلاً: حاج محمود کریمی) یا رد کنید:`;
    } else if (step === 'genres') {
      promptText = `🏷 *سبک یا مناسبت* اثر را انتخاب یا تایپ کنید (با ویرگول می‌توانید چند مورد بنویسید):`;
      const suggestions = this.listKnownGenres().slice(0, 6);
      for (let i = 0; i < suggestions.length; i += 3) {
        keyboardRows.push(
          suggestions.slice(i, i + 3).map((g) => ({
            text: g,
            callback_data: `up:val:${g.slice(0, 48)}`,
          })),
        );
      }
    } else if (step === 'playlist') {
      const pls = this.listAvailablePlaylists();
      if (pls.length === 0) {
        promptText = `⚠️ در حال حاضر هیچ پلی‌لیست موجودی در سرور پیدا نشد. ربات اجازه ساخت پلی‌لیست جدید را ندارد.`;
      } else {
        promptText =
          `📂 *پلی‌لیست مقصد* از هشتگ‌ها و توضیحات تشخیص داده نشد.\n` +
          `لطفاً فقط یکی از *پلی‌لیست‌های موجود* زیر را انتخاب کنید (ربات پلی‌لیست جدید نمی‌سازد):`;
        for (let i = 0; i < Math.min(pls.length, 10); i += 2) {
          keyboardRows.push(
            pls.slice(i, i + 2).map((p) => ({
              text: `📁 ${p}`,
              callback_data: `up:val:${p.slice(0, 48)}`,
            })),
          );
        }
      }
    }

    keyboardRows.push([
      { text: '⏭ رد کردن (/skip)', callback_data: 'up:skip' },
      { text: '❌ لغو (/cancel)', callback_data: 'up:cancel' },
    ]);

    await this.transport
      .callJson(token, 'sendMessage', {
        chat_id: session.chatId,
        text: promptText,
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: keyboardRows },
      })
      .catch(() => {});
  }

  private async advanceUploadStep(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
    value: string | null,
  ): Promise<void> {
    const step = session.missingSteps[session.stepIndex];
    if (value !== null && value.trim()) {
      const clean = value.trim();
      if (step === 'title') session.extracted.title = clean;
      else if (step === 'artist') session.extracted.artist = clean;
      else if (step === 'genres') {
        session.extracted.genres = clean
          .split(/[،,]/)
          .map((g) => g.trim())
          .filter(Boolean);
      } else if (step === 'playlist') {
        const available = this.listAvailablePlaylists();
        const exact = available.find((p) => normalizeMatchText(p) === normalizeMatchText(clean));
        const thematic = exact
          ? exact
          : matchHashtagsAndCaption({
              hashtags: extractHashtags(clean).length ? extractHashtags(clean) : [clean],
              caption: clean,
              availablePlaylists: available,
              knownGenres: [],
              hashtagMap: this.config.hashtagPlaylistMap,
            }).playlist;
        if (!thematic) {
          await this.sendText(
            token,
            session.chatId,
            `⚠️ پلی‌لیست «${clean}» وجود ندارد. ربات فقط از پلی‌لیست‌های موجود استفاده می‌کند و پلی‌لیست جدید نمی‌سازد.`,
          );
          await this.promptCurrentUploadStep(token, session);
          return;
        }
        session.extracted.playlist = thematic;
      }
    }

    if (step === 'playlist' && !session.extracted.playlist) {
      const available = this.listAvailablePlaylists();
      const defMatch = available.find(
        (p) => normalizeMatchText(p) === normalizeMatchText(this.config.defaultUploadPlaylist || ''),
      );
      if (defMatch) {
        session.extracted.playlist = defMatch;
      } else {
        await this.sendText(
          token,
          session.chatId,
          `⚠️ انتخاب یک پلی‌لیست موجود الزامی است (رد کردن مجاز نیست مگر اینکه پلی‌لیست پیش‌فرض روی سرور موجود باشد).`,
        );
        await this.promptCurrentUploadStep(token, session);
        return;
      }
    }

    if (session.awaitingConfirm) return;
    session.stepIndex += 1;
    if (session.stepIndex < session.missingSteps.length) {
      await this.promptCurrentUploadStep(token, session);
      return;
    }

    await this.sendUploadPreviewConfirmation(token, session, sessionKey);
  }

  private async finalizeUploadSession(
    token: string,
    session: PendingUploadSession,
  ): Promise<void> {
    try {
      const availablePlaylists = this.listAvailablePlaylists();
      const requestedPl = String(session.extracted.playlist || '').trim();
      const resolvedPlaylist =
        availablePlaylists.find((p) => normalizeMatchText(p) === normalizeMatchText(requestedPl)) ||
        availablePlaylists.find(
          (p) => normalizeMatchText(p) === normalizeMatchText(this.config.defaultUploadPlaylist || ''),
        ) ||
        '';

      if (!resolvedPlaylist) {
        throw new Error(
          `پلی‌لیست مقصد «${requestedPl || 'نامشخص'}» در سرور وجود ندارد و ربات مجاز به ساخت پلی‌لیست جدید نیست.`,
        );
      }

      const relDir = `Playlists/${resolvedPlaylist}`;
      const destDir = path.join(this.deps.storageDir, relDir);
      if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
        throw new Error(`پوشه پلی‌لیست «${resolvedPlaylist}» یافت نشد. ساخت پلی‌لیست جدید غیرفعال است.`);
      }

      const cleanBase = sanitizeSafeSegment(session.extracted.title || path.basename(session.originalName, session.ext)) || 'track';
      const finalFileName = `${Date.now().toString(36)}_${cleanBase}${session.ext}`;
      const destPath = path.join(destDir, finalFileName);
      fs.copyFileSync(session.tempFilePath, destPath);
      try {
        if (fs.existsSync(session.tempFilePath)) fs.unlinkSync(session.tempFilePath);
      } catch {
        /* ignore */
      }

      const relativePath = `${relDir}/${finalFileName}`.replace(/\\/g, '/');
      let track = await this.deps.indexSingleTrackFromFile(destPath, relativePath);

      // Rule 1: ALWAYS clear album metadata permanently for Telegram bot uploads.
      const metaPatch: TrackMetadataOverride = {
        title: session.extracted.title,
        artist: session.extracted.artist,
        artists: [session.extracted.artist],
        album: '',
        category: resolvedPlaylist,
      };
      if (session.extracted.genres.length > 0) metaPatch.genres = session.extracted.genres;

      await setTrackOverride(this.deps.store, relativePath, metaPatch);
      track = applyOverrideToTrack(track, metaPatch);
      track.album = '';
      await syncArtistsForSingleTrack(this.deps.store, track);

      if (this.deps.onTrackIndexed) {
        await this.deps.onTrackIndexed(track, relativePath, destPath);
      }
      await bumpCatalogVersion(this.deps.store);

      const playlistDirName = resolvedPlaylist;

      this.appendLog(
        'info',
        'upload',
        session.actorLabel,
        `آپلود ترک «${session.extracted.title}» (${session.extracted.artist}) در ${playlistDirName}`,
      );
      await this.saveConfig();

      const appBase = String(process.env.APP_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
      const canonicalSlug =
        (typeof track.slug === 'string' && track.slug.trim()) ||
        buildTrackSeoSlug({
          path: relativePath,
          title: session.extracted.title,
          artist: session.extracted.artist,
        });
      const shareUrl = appBase
        ? `\n🔗 لینک: ${appBase}/track/${encodeURIComponent(canonicalSlug)}`
        : '';

      await this.sendText(
        token,
        session.chatId,
        [
          `✅ ترک با موفقیت منتشر شد!`,
          `🎵 عنوان: ${session.extracted.title}`,
          `🎙 مداح: ${session.extracted.artist}`,
          `📂 پلی‌لیست: ${playlistDirName}`,
          session.extracted.genres.length ? `🏷 سبک: ${session.extracted.genres.join('، ')}` : '',
          `🗂 مسیر: \`${relativePath}\``,
        ]
          .filter(Boolean)
          .join('\n') + shareUrl,
      );
    } catch (err) {
      const msg = this.redact(err);
      this.appendLog('error', 'upload', session.actorLabel, `خطای ثبت ترک: ${msg}`);
      await this.saveConfig().catch(() => {});
      await this.sendText(token, session.chatId, `❌ خطا در ذخیره نهایی فایل: ${msg}`);
    }
  }

  private cleanupUploadSession(sessionKey: string): void {
    const prev = this.uploadSessions.get(sessionKey);
    if (!prev) return;
    this.uploadSessions.delete(sessionKey);
    try {
      if (fs.existsSync(prev.tempFilePath)) fs.unlinkSync(prev.tempFilePath);
    } catch {
      /* ignore */
    }
  }

  private async sendText(token: string, chatId: string, text: string): Promise<void> {
    await this.transport
      .callJson(token, 'sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
      })
      .catch(() => {});
  }

  private async sendHelp(token: string, chatId: string, role: 'owner' | 'admin'): Promise<void> {
    const text = [
      `🤖 *ربات مدیریت و دستیار خیمه* (${role === 'owner' ? 'مالک' : 'ادمین'})`,
      ``,
      `📌 *دستورات پایش و سرور:*`,
      `/status — وضعیت کامل CPU، RAM، دیسک و آپتایم`,
      `/cpu — مصرف لحظه‌ای پردازنده`,
      `/ram — مصرف لحظه‌ای حافظه`,
      `/disk — فضای دیسک ذخیره‌سازی`,
      ``,
      `📦 *دستورات بکاپ و تنظیمات:*`,
      `/backup — تهیه و ارسال فوری بکاپ به کانال`,
      `/settings — تنظیم زمان‌بندی بکاپ، نوع و وضعیت ربات`,
      `/playlists — لیست پلی‌لیست‌های فعال برای دسته‌بندی`,
      ``,
      `🎵 *آپلودر هوشمند موزیک:*`,
      `هر فایل صوتی را با کپشن و هشتگ (مثل \`#محرم #شور\`) ارسال کنید؛ تگ‌های صوتی خوانده می‌شوند و برای موارد ناقص سؤال پرسیده می‌شود. در هر مرحله با /skip از سؤال عبور کنید یا با /cancel لغو کنید.`,
    ].join('\n');
    await this.sendText(token, chatId, text);
  }

  private async sendServerStatus(token: string, chatId: string): Promise<void> {
    const m = await this.getServerMetricsSnapshot();
    const lines = [
      `🖥 *گزارش لحظه‌ای سرور* (${m.hostname})`,
      `• سیستم‌عامل: ${m.platform} (Node ${m.nodeVersion})`,
      `• CPU: *${m.cpuPercent}%*`,
      `• RAM: *${m.ramPercent}%* (${formatBytesFa(m.ramUsedBytes)} / ${formatBytesFa(m.ramTotalBytes)})`,
      `• دیسک: *${m.diskPercent}%* (${formatBytesFa(m.diskUsedBytes)} / ${formatBytesFa(m.diskTotalBytes)})`,
      `• مصرف فرآیند برنامه: ${formatBytesFa(m.processRssBytes)}`,
      `• آپتایم: ${formatDurationFa(m.uptimeSeconds)}`,
      `• وضعیت بکاپ خودکار: ${this.config.backupEnabled ? `هر ${this.config.backupIntervalHours} ساعت (${this.config.backupType})` : 'خاموش'}`,
    ];
    await this.sendText(token, chatId, lines.join('\n'));
  }

  private async sendSettingsMenu(
    token: string,
    chatId: string,
    role: 'owner' | 'admin',
    editMessageId?: number,
  ): Promise<void> {
    const text = [
      `⚙️ *تنظیمات ربات خیمه* (${role === 'owner' ? 'مالک' : 'ادمین'})`,
      `• کانال بکاپ: ${this.config.channelId || 'تنظیم‌نشده'}`,
      `• بکاپ خودکار: ${this.config.backupEnabled ? '✅ روشن' : '⏸ خاموش'} (هر ${this.config.backupIntervalHours} ساعت)`,
      `• نوع بکاپ: \`${this.config.backupType}\``,
      `• آپلودر موزیک: ${this.config.uploadEnabled ? '✅ فعال' : '⛔ غیرفعال'}`,
      `• مانیتورینگ سرور: ${this.config.monitoringEnabled ? '✅ فعال' : '⏸ خاموش'} (آستانه CPU ${this.config.cpuThresholdPercent}% / RAM ${this.config.ramThresholdPercent}%)`,
    ].join('\n');

    const reply_markup = {
      inline_keyboard: [
        [
          {
            text: this.config.backupEnabled ? '⏸ توقف بکاپ خودکار' : '▶️ فعال‌سازی بکاپ خودکار',
            callback_data: 'cfg:toggle_bk',
          },
          { text: '🚀 ارسال بکاپ الان', callback_data: 'cfg:run_bk' },
        ],
        [
          { text: 'هر ۱ ساعت', callback_data: 'cfg:hr:1' },
          { text: 'هر ۲ ساعت', callback_data: 'cfg:hr:2' },
          { text: 'هر ۶ ساعت', callback_data: 'cfg:hr:6' },
          { text: 'هر ۲۴ ساعت', callback_data: 'cfg:hr:24' },
        ],
        [
          { text: 'نوع: دیتابیس', callback_data: 'cfg:type:database' },
          { text: 'نوع: افزایشی', callback_data: 'cfg:type:incremental' },
          { text: 'نوع: کامل', callback_data: 'cfg:type:full' },
        ],
        [
          { text: 'نوع: رسانه', callback_data: 'cfg:type:media' },
          { text: 'نوع: تنظیمات', callback_data: 'cfg:type:config' },
        ],
        [
          {
            text: this.config.uploadEnabled ? '🎵 آپلودر: روشن' : '🎵 آپلودر: خاموش',
            callback_data: 'cfg:toggle_up',
          },
          {
            text: this.config.monitoringEnabled ? '📡 مانیتور: روشن' : '📡 مانیتور: خاموش',
            callback_data: 'cfg:toggle_mon',
          },
        ],
      ],
    };

    if (editMessageId) {
      await this.transport
        .callJson(token, 'editMessageText', {
          chat_id: chatId,
          message_id: editMessageId,
          text,
          parse_mode: 'Markdown',
          reply_markup,
        })
        .catch(() => {});
    } else {
      await this.transport
        .callJson(token, 'sendMessage', {
          chat_id: chatId,
          text,
          parse_mode: 'Markdown',
          reply_markup,
        })
        .catch(() => {});
    }
  }
}
