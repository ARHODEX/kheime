import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { parseFile } from 'music-metadata';
import { collectServerTelemetrySnapshot } from './serverTelemetryService';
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
import { ensureTrackShareCode } from './universalShare';
import { invalidateSsrMetaCache, loadSeoSettings, resolveSiteOrigin } from './seoService';
import { invalidateSitemapCache } from '../routes/registerSitemapRoutes';
import {
  decryptTelegramBotToken,
  encryptTelegramBotToken,
  isEncryptedTokenEnvelope,
  redactTelegramSecrets,
  resolveTelegramTokenKeyConfig,
} from './telegramTokenCrypto';
import { createSignedBackupDownloadUrl } from './backupDownloadLinks';
import { getIntegrationsConfig } from './platformIntegrations';
import { loadSuggestionsConfig } from './suggestionsHelper';
import { canEmbedMetadataInFile, embedTrackCoverInFile } from '../media/embedTrackMetadata';
import {
  ensureOptimizedTrackSidecarFromAudio,
  writeOptimizedTrackSidecar,
} from '../utils/imageOptimizer';
import {
  findCanonicalArtistSuggestions,
  findStrictDuplicateTracks,
} from './telegramTrackDedup';
import {
  SARALLAH_MEDIA_PAGE_URL,
  SARALLAH_REFERER,
  downloadAllowlistedMedia,
  isAllowedScannerUrl,
  scanExternalSite,
  type ScannedSiteAudioItem,
} from './externalSiteScanner';
import {
  compareByTrackOrder,
  containsPersianScript,
  evaluateSmartTranslationEligibility,
  extractRichAudioMetadata,
  extractBilingualTitles,
  parseTrackPosition,
  resolveCanonicalArtistCrossScript,
  sameArtistAlbumGroup,
  smartTranslateEnglishTitleToPersian,
  sortGroupSlotsInPlace,
  splitBilingualAlbum,
  type RichAudioMetadata,
} from './smartAudioMetadata';
import { mutateLyricsDoc } from './lyricsStore';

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
  defaultLanguage: 'fa' | 'en';
  userLanguages: Record<string, 'fa' | 'en'>;
  watchedChannels: string[];
  channelWatchEnabled: boolean;
  channelWatchIntervalMinutes: number;
  channelWatchLastPostIds: Record<string, number>;
  activityLog: TelegramBotLogEntry[];
};

export type PlaylistOption = {
  id: string;
  name: string;
  kind: 'folder' | 'curated';
  folderName?: string;
  curatedId?: string;
};

export type PendingChannelAlert = {
  id: string;
  channelUsername: string;
  postId: number;
  postUrl: string;
  title: string;
  performer: string;
  caption: string;
  filename: string;
  fileId?: string;
  audioUrl?: string;
  mimeType?: string;
  fileSize?: number;
  createdAt: number;
  notifiedMessages: Array<{ chatId: string; messageId?: number }>;
};

export type ParsedChannelAudioPost = {
  channelUsername: string;
  postId: number;
  postUrl: string;
  title: string;
  performer: string;
  caption: string;
  filename: string;
  audioUrl?: string;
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
    photo?: Array<{
      file_id: string;
      width?: number;
      height?: number;
      file_size?: number;
    }>;
  };
  channel_post?: {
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

export type UploadStepKey =
  | 'title'
  | 'titleConfirm'
  | 'artist'
  | 'album'
  | 'cover'
  | 'genreConfirm'
  | 'genres'
  | 'playlist';

export type PendingUploadSession = {
  id: string;
  userId: string;
  chatId: string;
  actorLabel: string;
  lang: 'fa' | 'en';
  tempFilePath: string;
  originalName: string;
  ext: string;
  hashtags: string[];
  captionRaw?: string;
  extracted: {
    title: string;
    titleSuggested?: string;
    titleSuggestedFromTranslation?: boolean;
    titleSuggestedOriginalEn?: string;
    titleTranslationUnavailableReason?: 'missing_key' | 'disabled' | 'timeout' | 'api_error' | 'invalid_output';
    titleEn?: string;
    artist: string;
    album: string;
    albumEn?: string;
    albumCleared?: boolean;
    genres: string[];
    genresCleared?: boolean;
    playlist: string;
    hasCover: boolean;
    created_date?: string | null;
    createdDate?: number | null;
    createdAt?: number | null;
    format?: string;
    bitrate?: number | null;
    sampleRate?: number | null;
    channels?: number | null;
    trackNo?: number | null;
    trackTotal?: number | null;
    trackLabel?: string | null;
    discNo?: number | null;
    duration?: number | null;
    lyricsHint?: string | null;
    needsPersianTitle?: boolean;
  };
  customCoverTempPath?: string;
  customCoverExt?: string;
  coverSource?: 'embedded' | 'telegram' | 'external' | 'none';
  externalCoverUrl?: string;
  playlistOptions: string[];
  playlistEntries: PlaylistOption[];
  playlistPage: number;
  selectedPlaylists: string[];
  genreOptions: string[];
  genrePage: number;
  selectedGenres: string[];
  artistSuggestions?: string[];
  missingSteps: UploadStepKey[];
  stepIndex: number;
  editingField?: UploadStepKey | null;
  activeMessageId?: number;
  previewMessageId?: number;
  returnToPreview?: boolean;
  duplicateMatches?: Array<{ title: string; artist: string; path: string }>;
  duplicateBlocked?: boolean;
  awaitingConfirm?: boolean;
  batchReturnSessionKey?: string;
  batchItemId?: string;
  createdAt: number;
};

export type BatchUploadItemStatus = 'ready' | 'incomplete' | 'duplicate';

export type BatchUploadItem = {
  id: string;
  tempFilePath: string;
  originalName: string;
  ext: string;
  title: string;
  titleEn?: string;
  titleSuggestedFromTranslation?: boolean;
  titleSuggestedOriginalEn?: string;
  artist: string;
  album?: string;
  albumEn?: string;
  albumCleared?: boolean;
  hasCover: boolean;
  customCoverTempPath?: string;
  customCoverExt?: string;
  coverSource?: 'embedded' | 'telegram' | 'external' | 'none';
  captionRaw?: string;
  created_date?: string | null;
  createdDate?: number | null;
  createdAt?: number | null;
  format?: string;
  bitrate?: number | null;
  sampleRate?: number | null;
  channels?: number | null;
  trackNo?: number | null;
  trackTotal?: number | null;
  trackLabel?: string | null;
  discNo?: number | null;
  duration?: number | null;
  lyricsHint?: string | null;
  missingFields: Array<'title' | 'artist' | 'cover'>;
  duplicateMatches: Array<{ title: string; artist: string; path: string }>;
  status: BatchUploadItemStatus;
};

export type BatchUploadSession = {
  id: string;
  userId: string;
  chatId: string;
  actorLabel: string;
  lang: 'fa' | 'en';
  items: BatchUploadItem[];
  playlistOptions: string[];
  playlistEntries: PlaylistOption[];
  playlistPage: number;
  selectedPlaylists: string[];
  genreOptions: string[];
  genrePage: number;
  selectedGenres: string[];
  mode: 'dashboard' | 'playlists' | 'genres' | 'album_confirm' | 'tracks' | 'batch_text_edit';
  trackListPage?: number;
  albumDecisionState?: 'pending' | 'kept' | 'cleared' | 'custom';
  batchTextField?: 'album' | 'artist' | null;
  lastNotice?: string;
  activeMessageId?: number;
  manualMode?: boolean;
  createdAt: number;
};

export type SiteScanSession = {
  sourceUrl: string;
  mode: 'sarallah_api' | 'html';
  totalReported?: number;
  remotePage: number;
  displayPage: number;
  items: Array<ScannedSiteAudioItem & { duplicate: boolean }>;
  activeMessageId?: number;
  updatedAt: number;
};

export interface TelegramBotDeps {
  store: MontiboxDataStore;
  storageDir: string;
  backupPlatform: BackupPlatformService;
  getMusicIndex: () => Array<Record<string, unknown>>;
  indexSingleTrackFromFile: (fullPath: string, relativePath: string) => Promise<Record<string, unknown>>;
  onTrackIndexed?: (track: Record<string, unknown>, relativePath: string, fullPath: string) => Promise<void> | void;
  getKhimebanDigest?: () => Promise<string>;
  runKhimebanAudit?: (role: string) => Promise<string>;
  decideKhimebanAction?: (
    actionId: string,
    decision: 'approve' | 'manual' | 'reject',
    actor: string,
  ) => Promise<{ ok: boolean; text: string }>;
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
    defaultLanguage: 'fa',
    userLanguages: {},
    watchedChannels: ['namahang1446'],
    channelWatchEnabled: true,
    channelWatchIntervalMinutes: 2,
    channelWatchLastPostIds: {},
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

const SAFE_CHANNEL_USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/;

/** Strictly normalizes a Telegram public channel username or t.me URL (SSRF-safe). */
export function normalizeWatchedChannelUsername(input: unknown): string | null {
  let clean = String(input || '').trim();
  if (!clean) return null;
  clean = clean
    .replace(/^https?:\/\/(?:www\.)?t\.me\/(?:s\/)?/i, '')
    .replace(/^t\.me\/(?:s\/)?/i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    .trim();
  if (!SAFE_CHANNEL_USERNAME_RE.test(clean)) return null;
  return clean.toLowerCase();
}

export function normalizeWatchedChannelsList(input: unknown): string[] {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\s,،\n]+/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const norm = normalizeWatchedChannelUsername(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= 20) break;
  }
  return out;
}

/** Strict allowlist for downloading public Telegram channel media URLs (SSRF-safe). */
export function isAllowedTelegramMediaUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return false;
    return /(^|\.)(telesco\.pe|telegram\.org|cdn-telegram\.org)$/i.test(host);
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(
    String(input || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .trim();
}

/**
 * Parses public Telegram channel web preview HTML (https://t.me/s/<username>)
 * and extracts audio/music posts sorted ascending by postId.
 */
export function parsePublicChannelAudioPosts(
  html: string,
  channelUsername: string,
): ParsedChannelAudioPost[] {
  const safeUser = normalizeWatchedChannelUsername(channelUsername);
  if (!safeUser || !html) return [];

  const blocks = html.split(/(?=<div[^>]+data-post=")/i);
  const posts: ParsedChannelAudioPost[] = [];
  const seen = new Set<number>();

  for (const block of blocks) {
    const postMatch = block.match(/data-post="([A-Za-z0-9_]+)\/(\d+)"/i);
    if (!postMatch) continue;
    if (postMatch[1].toLowerCase() !== safeUser) continue;
    const postId = Math.floor(Number(postMatch[2]));
    if (!Number.isInteger(postId) || postId <= 0 || seen.has(postId)) continue;

    const docTitleMatch = block.match(
      /class="[^"]*tgme_widget_message_document_title[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const docExtraMatch = block.match(
      /class="[^"]*tgme_widget_message_document_extra[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const textMatch = block.match(
      /class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const audioSrcMatch = block.match(/<audio[^>]+src="(https:\/\/[^"]+)"/i);
    const hasAudioClass =
      /tgme_widget_message_audio/i.test(block) ||
      /<audio\b/i.test(block) ||
      /accent_audio/i.test(block);

    const rawDocTitle = docTitleMatch ? stripHtmlTags(docTitleMatch[1]) : '';
    const rawDocExtra = docExtraMatch ? stripHtmlTags(docExtraMatch[1]) : '';
    const caption = textMatch ? stripHtmlTags(textMatch[1]).slice(0, 600) : '';
    const audioExtRe = /\.(mp3|m4a|wav|flac|ogg|aac|wma)(\s|$)/i;
    const isAudioPost =
      hasAudioClass ||
      Boolean(audioSrcMatch) ||
      audioExtRe.test(rawDocTitle) ||
      /audio\//i.test(block);

    if (!isAudioPost) continue;

    const candidateUrl = audioSrcMatch ? decodeHtmlEntities(audioSrcMatch[1]) : '';
    const safeAudioUrl =
      candidateUrl && isAllowedTelegramMediaUrl(candidateUrl) ? candidateUrl : undefined;

    let title = rawDocTitle;
    let performer = '';
    if (rawDocTitle.includes(' - ')) {
      const idx = rawDocTitle.indexOf(' - ');
      performer = rawDocTitle.slice(0, idx).trim();
      title = rawDocTitle.slice(idx + 3).trim();
    } else if (rawDocExtra && !/\b(KB|MB|GB|B)\b/i.test(rawDocExtra)) {
      performer = rawDocExtra;
    }
    const cleanTitle = title.replace(/\.(mp3|m4a|wav|flac|ogg|aac|wma)$/i, '').trim();
    const filename = audioExtRe.test(rawDocTitle)
      ? rawDocTitle
      : `${cleanTitle || `track_${postId}`}.mp3`;

    seen.add(postId);
    posts.push({
      channelUsername: safeUser,
      postId,
      postUrl: `https://t.me/${safeUser}/${postId}`,
      title: cleanTitle || caption.split('\n')[0]?.slice(0, 80) || `Post #${postId}`,
      performer,
      caption,
      filename,
      audioUrl: safeAudioUrl,
    });
  }

  posts.sort((a, b) => a.postId - b.postId);
  return posts;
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

const CANONICAL_GENRE_HINTS: Array<{ genre: string; terms: string[] }> = [
  { genre: 'شور', terms: ['شور', 'هروله', 'شورش', 'shoor', 'shor', 'شور طوفانی', 'شور پایانی'] },
  { genre: 'زمینه', terms: ['زمینه', 'zamineh', 'zamine', 'زمینه محرم', 'تک و زمینه'] },
  { genre: 'واحد', terms: ['واحد', 'vahed', 'واحد تند', 'واحد سنگین'] },
  { genre: 'سنگین', terms: ['سنگین', 'sangin', 'سینه زنی سنگین', 'واحد سنگین'] },
  { genre: 'روضه', terms: ['روضه', 'مقتل', 'روضه خوانی', 'روزه خوانی', 'rowzeh', 'rozeh', 'roze', 'روضه باز', 'روضه مکشوف'] },
  { genre: 'مناجات', terms: ['مناجات', 'شب زنده داری', 'monajat', 'مناجات خوانی', 'سحر', 'ماه رمضان'] },
  { genre: 'دعا', terms: ['دعا', 'کمیل', 'توسل', 'ندبه', 'جوشن', 'مجیر', 'افتتاح', 'ابوحمزه', 'زیارت عاشورا', 'عهد', 'فرج', 'dua'] },
  { genre: 'مولودی', terms: ['مولودی', 'ولادت', 'جشن', 'سرود', 'عید', 'میلاد', 'شعبانیه', 'اعیاد', 'مولودیه', 'mowlodi', 'molodi', 'milad'] },
  { genre: 'نوحه', terms: ['نوحه', 'عزاداری', 'سینه زنی', 'نوحه خوانی', 'nohe', 'مداحی', 'madahi'] },
  { genre: 'تک', terms: ['تک', 'دمام', 'تک خوانی', 'tak'] },
  { genre: 'دودمه', terms: ['دودمه', 'dudame', 'دو دمه'] },
  { genre: 'مرثیه', terms: ['مرثیه', 'سوگواری', 'تعزیه', 'مصیبت', 'ماتم'] },
];

const THEME_CLUSTER_DEFAULT_GENRE: Record<number, string> = {
  14: 'مناجات',
  15: 'مولودی',
  16: 'روضه',
  17: 'شور',
  18: 'واحد',
  19: 'زمینه',
  20: 'نوحه',
};

function matchesTermInText(textNorm: string, padded: string, term: string): boolean {
  const tNorm = normalizeMatchText(term);
  if (!tNorm) return false;
  if (tNorm.includes(' ')) return textNorm.includes(tNorm);
  if (padded.includes(` ${tNorm} `)) return true;
  return tNorm.length >= 4 && textNorm.includes(tNorm);
}

function inferCanonicalGenres(opts: {
  tagsNorm: string[];
  captionNorm: string;
  titleNorm: string;
  combinedNorm: string;
  knownGenres: string[];
  durationSec?: number;
}): string[] {
  const out: string[] = [];
  const addUnique = (g: string) => {
    const clean = String(g || '').trim();
    if (!clean) return;
    if (!out.some((x) => normalizeMatchText(x) === normalizeMatchText(clean))) {
      out.push(clean);
    }
  };

  const resolveAgainstCatalog = (candidate: string): string => {
    const cNorm = normalizeMatchText(candidate);
    if (!cNorm) return candidate;
    const exact = opts.knownGenres.find((g) => normalizeMatchText(g) === cNorm);
    if (exact) return exact;
    const partial = opts.knownGenres.find((g) => {
      const gNorm = normalizeMatchText(g);
      return gNorm && (gNorm.includes(cNorm) || cNorm.includes(gNorm));
    });
    return partial || candidate;
  };

  // 1) Direct/fuzzy hits against existing catalog genres (hashtags > title > caption)
  for (const g of opts.knownGenres) {
    const gNorm = normalizeMatchText(g);
    if (!gNorm) continue;
    if (
      opts.tagsNorm.some((t) => t === gNorm || (t.length >= 3 && (gNorm.includes(t) || t.includes(gNorm)))) ||
      opts.titleNorm.includes(gNorm) ||
      opts.captionNorm.includes(gNorm)
    ) {
      addUnique(g);
    }
  }

  // 2) Weighted canonical Persian genre scoring from hashtags, title, caption
  const paddedTags = ` ${opts.tagsNorm.join(' ')} `;
  const paddedTitle = ` ${opts.titleNorm} `;
  const paddedCap = ` ${opts.captionNorm} `;
  const scored: Array<{ genre: string; score: number }> = [];

  for (const entry of CANONICAL_GENRE_HINTS) {
    let score = 0;
    for (const term of entry.terms) {
      if (matchesTermInText(opts.tagsNorm.join(' '), paddedTags, term)) score += 35;
      else if (matchesTermInText(opts.titleNorm, paddedTitle, term)) score += 26;
      else if (matchesTermInText(opts.captionNorm, paddedCap, term)) score += 16;
    }
    if (score > 0 && typeof opts.durationSec === 'number' && opts.durationSec > 0) {
      if (opts.durationSec >= 720 && (entry.genre === 'روضه' || entry.genre === 'مناجات' || entry.genre === 'دعا')) {
        score += 10;
      } else if (opts.durationSec <= 360 && (entry.genre === 'شور' || entry.genre === 'واحد' || entry.genre === 'مولودی' || entry.genre === 'تک')) {
        score += 8;
      }
    }
    if (score > 0) {
      scored.push({ genre: resolveAgainstCatalog(entry.genre), score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  for (const s of scored.slice(0, 3)) {
    addUnique(s.genre);
  }

  // 3) Theme cluster fallback only when nothing matched directly
  if (out.length === 0) {
    const clusters = getClusterIndices(opts.combinedNorm);
    for (const idx of clusters) {
      const def = THEME_CLUSTER_DEFAULT_GENRE[idx];
      if (def) addUnique(resolveAgainstCatalog(def));
    }
  }

  return out;
}

export function matchHashtagsAndCaption(opts: {
  hashtags: string[];
  caption: string;
  availablePlaylists: string[];
  knownGenres: string[];
  hashtagMap: Record<string, string>;
  title?: string;
  artist?: string;
  durationSec?: number;
}): {
  playlist: string;
  genres: string[];
  matchedReason?: string;
  score?: number;
  confidence?: 'high' | 'medium' | 'low';
} {
  const existingPlaylists = opts.availablePlaylists.filter((p) => String(p || '').trim().length > 0);
  const tagsNorm = opts.hashtags.map(normalizeMatchText).filter(Boolean);
  const captionNorm = normalizeMatchText(opts.caption);
  const titleNorm = normalizeMatchText(opts.title || '');
  const artistNorm = normalizeMatchText(opts.artist || '');
  const tagTextJoined = tagsNorm.join(' ');
  const combinedTextNorm = [tagTextJoined, titleNorm, captionNorm, artistNorm].filter(Boolean).join(' ');

  const tagTokens = new Set(extractMatchTokens(tagTextJoined));
  const titleTokens = new Set(extractMatchTokens(titleNorm));
  const captionTokens = new Set(extractMatchTokens(captionNorm));

  const tagClusters = new Set<number>();
  for (const t of tagsNorm) {
    for (const idx of getClusterIndices(t)) tagClusters.add(idx);
  }
  for (const idx of getClusterIndices(tagTextJoined)) tagClusters.add(idx);
  const titleClusters = getClusterIndices(titleNorm);
  const captionClusters = getClusterIndices(captionNorm);

  const matchedGenres = inferCanonicalGenres({
    tagsNorm,
    captionNorm,
    titleNorm,
    combinedNorm: combinedTextNorm,
    knownGenres: opts.knownGenres,
    durationSec: opts.durationSec,
  });
  const genreTokens = new Set(extractMatchTokens(matchedGenres.join(' ')));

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
          score += 110;
          reasons.push(`نگاشت #${rawTag}`);
        }
      }
    }

    // 2) Exact or substring hashtag match against existing playlist name
    for (const t of tagsNorm) {
      if (t === plNorm) {
        score += 95;
        reasons.push(`تطبیق دقیق #${t}`);
      } else if (t.length >= 3 && (plNorm.includes(t) || t.includes(plNorm))) {
        score += 58;
        reasons.push(`تطبیق #${t}`);
      }
    }

    // 3) Full playlist name present in title or caption description
    if (plNorm.length >= 3 && titleNorm.includes(plNorm)) {
      score += 48;
      reasons.push('نام در عنوان');
    } else if (plNorm.length >= 3 && captionNorm.includes(plNorm)) {
      score += 42;
      reasons.push('نام در توضیحات');
    }

    // 4) Token overlap between playlist name and hashtags/title/caption/genres
    let matchedTagTok = 0;
    let matchedTitleTok = 0;
    let matchedCapTok = 0;
    let matchedGenreTok = 0;
    for (const tok of plTokens) {
      if (tagTokens.has(tok)) matchedTagTok += 1;
      else if (titleTokens.has(tok)) matchedTitleTok += 1;
      else if (captionTokens.has(tok)) matchedCapTok += 1;
      else if (genreTokens.has(tok)) matchedGenreTok += 1;
    }
    if (matchedTagTok > 0) {
      score += matchedTagTok * 32;
      reasons.push('کلمات هشتگ');
    }
    if (matchedTitleTok > 0) {
      score += matchedTitleTok * 22;
      reasons.push('کلمات عنوان');
    }
    if (matchedCapTok > 0) {
      score += matchedCapTok * 15;
      reasons.push('کلمات توضیحات');
    }
    if (matchedGenreTok > 0) {
      score += matchedGenreTok * 18;
      reasons.push('تطبیق سبک');
    }

    // 5) Semantic Persian religious theme cluster overlap (hashtags > title > caption)
    let tagClusterHits = 0;
    let titleClusterHits = 0;
    let capClusterHits = 0;
    for (const cIdx of plClusters) {
      if (tagClusters.has(cIdx)) tagClusterHits += 1;
      else if (titleClusters.has(cIdx)) titleClusterHits += 1;
      else if (captionClusters.has(cIdx)) capClusterHits += 1;
    }
    if (tagClusterHits > 0) {
      score += tagClusterHits * 44;
      reasons.push('موضوع هشتگ');
    }
    if (titleClusterHits > 0) {
      score += titleClusterHits * 28;
      reasons.push('موضوع عنوان');
    }
    if (capClusterHits > 0) {
      score += capClusterHits * 20;
      reasons.push('موضوع توضیحات');
    }

    // 6) Duration-aware gentle nudge for روضه / مناجات / شور playlists when already relevant
    if (score > 0 && typeof opts.durationSec === 'number' && opts.durationSec > 0) {
      if (opts.durationSec >= 720 && /(روضه|مناجات|دعا|مقتل)/.test(plNorm)) {
        score += 8;
      } else if (opts.durationSec <= 360 && /(شور|واحد|مولودی|سرود)/.test(plNorm)) {
        score += 6;
      }
    }

    // Prefer more specific playlist names on ties when matched via tokens/clusters
    const bonusSpecificity = score > 0 ? Math.min(3, plTokens.length * 0.5) : 0;
    const totalScore = score + bonusSpecificity;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestPlaylist = pl;
      bestReason = [...new Set(reasons)].slice(0, 3).join(' + ');
    }
  }

  // Fallback: only add clean descriptive hashtags if canonical & catalog inference returned nothing
  if (matchedGenres.length === 0) {
    for (const rawTag of opts.hashtags) {
      const pretty = rawTag.replace(/_/g, ' ').trim();
      if (pretty && pretty.length >= 2 && !matchedGenres.includes(pretty)) {
        matchedGenres.push(pretty);
      }
    }
  }

  const confidence: 'high' | 'medium' | 'low' =
    bestScore >= 85 ? 'high' : bestScore >= 40 ? 'medium' : 'low';

  return {
    playlist: bestPlaylist,
    genres: [...new Set(matchedGenres)],
    matchedReason: bestReason || undefined,
    score: bestScore || 0,
    confidence,
  };
}

function isBlankOrUnknown(val: string, kind: 'title' | 'artist', rawFileName?: string): boolean {
  const clean = String(val || '').trim();
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (kind === 'artist') {
    if (
      lower === 'unknown' ||
      lower === 'unknown artist' ||
      lower === 'various artists' ||
      lower === 'n/a' ||
      clean === 'نامشخص' ||
      clean === 'مداح ناشناس' ||
      clean === 'ناشناس' ||
      /^\d+$/.test(clean)
    ) {
      return true;
    }
    return false;
  }
  const base = rawFileName ? path.basename(rawFileName, path.extname(rawFileName)).trim() : '';
  if (
    lower === 'unknown' ||
    lower === 'untitled' ||
    lower === 'track' ||
    lower === 'audio' ||
    lower === 'voice' ||
    /^(track|audio|file|voice|recording|sound|mp3)[-_\s]*\d*$/i.test(clean) ||
    /^\d+$/.test(clean)
  ) {
    return true;
  }
  if (base && (clean === base || clean === rawFileName)) {
    if (/^(audio|file|track|voice|recording|sound)?[-_\d\s]+$/i.test(base)) return true;
  }
  return false;
}

const IMAGE_COVER_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];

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
  private channelWatchTimer: NodeJS.Timeout | null = null;
  private channelWatchBootTimer: NodeJS.Timeout | null = null;
  private channelWatchInFlight = false;
  private lastChannelWatchAt = 0;
  private channelWatchStats: Record<string, { found: number; latestPostId: number; checkedAt: number }> = {};
  private backupInFlight = false;
  private lastAlertAt = new Map<'cpu' | 'ram' | 'disk', number>();
  private uploadSessions = new Map<string, PendingUploadSession>();
  private batchSessions = new Map<string, BatchUploadSession>();
  private batchSessionLocks = new Map<string, Promise<void>>();
  private scanSessions = new Map<string, SiteScanSession>();
  private pendingChannelAlerts = new Map<string, PendingChannelAlert>();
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
        defaultLanguage: raw.defaultLanguage === 'en' ? 'en' : 'fa',
        userLanguages:
          raw.userLanguages && typeof raw.userLanguages === 'object'
            ? Object.fromEntries(
                Object.entries(raw.userLanguages)
                  .slice(0, 500)
                  .filter(([, v]) => v === 'fa' || v === 'en')
                  .map(([k, v]) => [String(k), v as 'fa' | 'en']),
              )
            : {},
        watchedChannels: Array.isArray(raw.watchedChannels)
          ? normalizeWatchedChannelsList(raw.watchedChannels)
          : ['namahang1446'],
        channelWatchEnabled: raw.channelWatchEnabled !== false,
        channelWatchIntervalMinutes: Math.min(
          120,
          Math.max(1, Number(raw.channelWatchIntervalMinutes) || 2),
        ),
        channelWatchLastPostIds:
          raw.channelWatchLastPostIds && typeof raw.channelWatchLastPostIds === 'object'
            ? Object.fromEntries(
                Object.entries(raw.channelWatchLastPostIds)
                  .map(([k, v]): [string | null, number] => [
                    normalizeWatchedChannelUsername(k),
                    Math.floor(Number(v) || 0),
                  ])
                  .filter((e): e is [string, number] => Boolean(e[0]) && e[1] > 0),
              )
            : {},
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
      defaultLanguage: this.config.defaultLanguage,
      watchedChannels: this.config.watchedChannels,
      channelWatchEnabled: this.config.channelWatchEnabled,
      channelWatchIntervalMinutes: this.config.channelWatchIntervalMinutes,
      channelWatchLastPostIds: this.config.channelWatchLastPostIds,
      activityLog: this.config.activityLog.map((e) => ({ ...e, message: this.redact(e.message) })),
      runtime: {
        running: this.running,
        polling: this.polling,
        botUsername: this.botUsername,
        lastError: this.lastError ? this.redact(this.lastError) : null,
        activeUploadSessions: this.uploadSessions.size,
        pendingChannelAlerts: this.pendingChannelAlerts.size,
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
    if (patch.defaultLanguage === 'fa' || patch.defaultLanguage === 'en') {
      this.config.defaultLanguage = patch.defaultLanguage;
    }
    if (patch.watchedChannels !== undefined) {
      this.config.watchedChannels = normalizeWatchedChannelsList(patch.watchedChannels);
    }
    if (typeof patch.channelWatchEnabled === 'boolean') {
      this.config.channelWatchEnabled = patch.channelWatchEnabled;
    }
    if (patch.channelWatchIntervalMinutes !== undefined) {
      this.config.channelWatchIntervalMinutes = Math.min(
        120,
        Math.max(1, Number(patch.channelWatchIntervalMinutes) || 2),
      );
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

  /**
   * Lists ALL playlists from BOTH disk folders (storage/Playlists/*)
   * AND Admin Panel curated playlists (suggestions_config.customDailyPlaylists).
   */
  /**
   * Lists ALL playlists matching the Admin Panel `/admin/suggestion` studio
   * (`loadSuggestionsConfig(store).customDailyPlaylists`) merged with disk folders
   * under `deps.storageDir/Playlists/*`. Excludes only `latest-new-uploads` and `Albums/*`.
   */
  public async listAllPlaylistsMerged(): Promise<PlaylistOption[]> {
    const byKey = new Map<string, PlaylistOption>();
    const addOrUpdate = (opt: PlaylistOption) => {
      const key = normalizeMatchText(opt.name);
      const idKey = opt.curatedId ? `id:${opt.curatedId}` : '';
      const existing = (idKey && byKey.get(idKey)) || byKey.get(key);
      if (existing) {
        if (opt.folderName && !existing.folderName) {
          existing.folderName = opt.folderName;
          existing.kind = 'folder';
        }
        if (opt.curatedId && !existing.curatedId) {
          existing.curatedId = opt.curatedId;
        }
        if (opt.curatedId && opt.name) {
          existing.name = opt.name;
        }
        return;
      }
      byKey.set(idKey || key, opt);
    };

    // 1. Primary source: exact `/admin/suggestion` studio list via loadSuggestionsConfig
    try {
      const cfg = await loadSuggestionsConfig(this.deps.store);
      for (const pl of cfg.customDailyPlaylists) {
        const rawId = String(pl?.id || '').trim();
        if (!rawId || rawId === 'latest-new-uploads' || rawId.startsWith('Albums/')) continue;
        const displayName = String(pl?.name || rawId.replace(/^Playlists\//, '')).trim();
        if (!displayName) continue;

        if (rawId.startsWith('Playlists/')) {
          const folderName = rawId.slice('Playlists/'.length).trim();
          const folderFullPath = path.join(this.deps.storageDir, 'Playlists', folderName);
          const hasDir = fs.existsSync(folderFullPath);
          addOrUpdate({
            id: rawId,
            name: displayName,
            kind: hasDir ? 'folder' : 'curated',
            ...(hasDir ? { folderName } : {}),
            curatedId: rawId,
          });
        } else {
          addOrUpdate({
            id: rawId,
            name: displayName,
            kind: 'curated',
            curatedId: rawId,
          });
        }
      }
    } catch {
      /* fallback to raw suggestions_config doc below */
      try {
        const raw = await this.deps.store.loadAppDocument<{
          customDailyPlaylists?: Array<{ id?: string; name?: string }>;
        }>('suggestions_config');
        for (const pl of Array.isArray(raw?.customDailyPlaylists) ? raw.customDailyPlaylists : []) {
          const rawId = String(pl?.id || '').trim();
          if (!rawId || rawId === 'latest-new-uploads' || rawId.startsWith('Albums/')) continue;
          const displayName = String(pl?.name || rawId.replace(/^Playlists\//, '')).trim();
          if (!displayName) continue;
          addOrUpdate({ id: rawId, name: displayName, kind: 'curated', curatedId: rawId });
        }
      } catch {
        /* ignore */
      }
    }

    // 2. Also include any disk folders in deps.storageDir/Playlists (e.g. when running with temp test dir)
    for (const folderName of this.listAvailablePlaylists()) {
      if (folderName === 'Users-Musics') continue;
      const rawId = `Playlists/${folderName}`;
      const alreadyById = byKey.get(`id:${rawId}`);
      if (alreadyById) {
        if (!alreadyById.folderName) {
          alreadyById.folderName = folderName;
          alreadyById.kind = 'folder';
        }
        continue;
      }
      addOrUpdate({
        id: rawId,
        name: folderName,
        kind: 'folder',
        folderName,
      });
    }

    // Deduplicate entries that ended up with identical normalized names
    const dedup = new Map<string, PlaylistOption>();
    for (const item of byKey.values()) {
      const k = normalizeMatchText(item.name);
      const prev = dedup.get(k);
      if (!prev) {
        dedup.set(k, item);
      } else {
        dedup.set(k, {
          ...prev,
          kind: prev.folderName || item.folderName ? 'folder' : 'curated',
          folderName: prev.folderName || item.folderName,
          curatedId: prev.curatedId || item.curatedId,
        });
      }
    }

    return [...dedup.values()].sort((a, b) => a.name.localeCompare(b.name, 'fa'));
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
    if (!this.channelWatchTimer) {
      this.channelWatchTimer = setInterval(() => {
        void this.checkWatchedChannels();
      }, 60_000);
      this.channelWatchTimer.unref?.();
    }
    if (!this.channelWatchBootTimer) {
      // Run an initial baseline scan ~10s after start (no admin role required on public channels)
      this.channelWatchBootTimer = setTimeout(() => {
        this.channelWatchBootTimer = null;
        void this.checkWatchedChannels();
      }, 10_000);
      this.channelWatchBootTimer.unref?.();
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
    if (this.channelWatchTimer) {
      clearInterval(this.channelWatchTimer);
      this.channelWatchTimer = null;
    }
    if (this.channelWatchBootTimer) {
      clearTimeout(this.channelWatchBootTimer);
      this.channelWatchBootTimer = null;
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
        await this.transport
          .callJson(tok, 'setMyCommands', {
            commands: [
              { command: 'menu', description: 'منوی اصلی / Main menu' },
              { command: 'batch', description: 'آپلود گروهی / Batch upload' },
              { command: 'scan', description: 'اسکن سایت / Scan external site' },
              { command: 'watch', description: 'پایش کانال‌ها / Watch channels' },
              { command: 'playlists', description: 'پلی‌لیست‌ها / Playlists' },
              { command: 'genres', description: 'سبک‌ها / Genres' },
              { command: 'status', description: 'وضعیت سرور / Server status' },
              { command: 'backup', description: 'ارسال بکاپ فوری / Backup now' },
              { command: 'settings', description: 'تنظیمات / Settings' },
              { command: 'lang', description: 'تغییر زبان / Language (FA/EN)' },
              { command: 'help', description: 'راهنما / Help' },
              { command: 'cancel', description: 'لغو عملیات / Cancel' },
            ],
          })
          .catch(() => {});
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
          allowed_updates: ['message', 'callback_query', 'channel_post'],
        });
        backoffMs = 1500;
        this.lastError = null;
        if (Array.isArray(updates)) {
          for (const upd of updates) {
            if (typeof upd.update_id === 'number' && upd.update_id >= this.updateOffset) {
              this.updateOffset = upd.update_id + 1;
            }
            try {
              await this.handleUpdate(upd);
            } catch (updErr) {
              const redacted = this.redact(updErr);
              const actor = upd.message?.from?.username
                ? `@${upd.message.from.username}`
                : String(upd.message?.from?.id || upd.callback_query?.from?.id || 'system');
              const chatId = String(upd.message?.chat?.id || upd.callback_query?.message?.chat?.id || '');
              const hint = upd.message?.text
                ? `cmd=${String(upd.message.text).slice(0, 40)}`
                : upd.message?.audio || upd.message?.document
                  ? `file=${String(upd.message.audio?.file_name || upd.message.document?.file_name || 'audio').slice(0, 60)}`
                  : upd.callback_query?.data
                    ? `cb=${String(upd.callback_query.data).slice(0, 40)}`
                    : 'update';
              this.lastError = redacted;
              console.error('[TelegramBot] handleUpdate failed:', hint, redacted);
              this.appendLog('error', 'bot', actor, `خطا در پردازش درخواست (${hint}): ${redacted}`);
              await this.saveConfig().catch(() => {});
              if (chatId) {
                const lang = this.getLang(String(upd.message?.from?.id || upd.callback_query?.from?.id || chatId));
                await this.transport
                  .callJson(token, 'sendMessage', {
                    chat_id: chatId,
                    text: this.tr(
                      lang,
                      `⚠️ خطایی در پردازش این درخواست رخ داد (${hint}).\nجزئیات: ${redacted.slice(0, 220)}\nلطفاً مجدداً امتحان کنید یا لاگ ربات را در پنل مدیریت ببینید.`,
                      `⚠️ Failed to process this request (${hint}).\nDetails: ${redacted.slice(0, 220)}`,
                    ),
                  })
                  .catch(() => {});
              }
            }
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
    const snap = await collectServerTelemetrySnapshot();
    return {
      collectedAt: snap.collectedAt,
      hostname: snap.hostname,
      platform: snap.platform,
      uptimeSeconds: snap.uptimeSeconds,
      cpuPercent: snap.cpu.currentLoad,
      loadAvg: snap.cpu.loadAvg,
      ramTotalBytes: snap.mem.total,
      ramUsedBytes: snap.mem.active,
      ramPercent: snap.mem.usedPercent,
      diskTotalBytes: snap.disk.primary.totalBytes,
      diskUsedBytes: snap.disk.primary.usedBytes,
      diskPercent: snap.disk.primary.usedPercent,
      networkRxBytesPerSec: snap.netTotals.rxBytesPerSec,
      networkTxBytesPerSec: snap.netTotals.txBytesPerSec,
      processRssBytes: snap.mem.processRss,
      nodeVersion: snap.nodeVersion,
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

    if (upd.channel_post) {
      await this.handleIncomingChannelPost(token, upd.channel_post);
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
    const userIdStr = String(from?.id || '');
    const sessionKey = `${chatId}:${userIdStr}`;
    const lang = this.getLang(userIdStr || chatId);

    if (text.startsWith('/')) {
      const parts = text.split(/\s+/);
      const cmd = parts[0].split('@')[0].toLowerCase();
      const arg = (parts[1] || '').trim().toLowerCase();

      if (cmd === '/cancel') {
        const prev = this.uploadSessions.get(sessionKey);
        const batch = this.batchSessions.get(sessionKey);
        if (prev) {
          const msgToDelete = prev.previewMessageId || prev.activeMessageId;
          this.cleanupUploadSession(sessionKey);
          await this.deleteMessageSafe(token, chatId, msgToDelete);
          if (batch) {
            await this.renderBatchDashboard(token, batch, sessionKey);
          } else {
            await this.sendText(
              token,
              chatId,
              this.tr(lang, '🚫 آپلود نوا لغو گردید.', '🚫 Track upload cancelled.'),
            );
          }
        } else if (batch) {
          await this.cancelBatchSession(token, sessionKey, chatId, lang);
        } else {
          await this.sendText(
            token,
            chatId,
            this.tr(lang, 'عملیات فعالی برای لغو وجود ندارد.', 'No active operation to cancel.'),
          );
        }
        return;
      }
      if (cmd === '/skip') {
        const active = this.uploadSessions.get(sessionKey);
        if (active && !active.awaitingConfirm) {
          await this.advanceUploadStep(token, active, sessionKey, null);
          return;
        }
        await this.sendText(
          token,
          chatId,
          this.tr(lang, 'در حال حاضر سؤالی در جریان نیست.', 'No active question to skip right now.'),
        );
        return;
      }
      if (cmd === '/start' || cmd === '/menu') {
        await this.sendMainMenu(token, chatId, role, lang);
        return;
      }
      if (cmd === '/help') {
        await this.sendHelp(token, chatId, role, lang);
        return;
      }
      if (cmd === '/lang' || cmd === '/language') {
        if (arg === 'fa' || arg === 'en') {
          await this.setLang(userIdStr || chatId, arg);
          await this.sendMainMenu(token, chatId, role, arg);
          return;
        }
        await this.sendLanguageMenu(token, chatId, lang);
        return;
      }
      if (cmd === '/version') {
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            `ℹ️ *نسخه سرویس خیمه*\n• Node: \`${process.version}\`\n• وضعیت ربات: فعال (${this.botUsername ? `@${this.botUsername}` : 'متصل'})`,
            `ℹ️ *Khime Service Version*\n• Node: \`${process.version}\`\n• Bot status: Active (${this.botUsername ? `@${this.botUsername}` : 'connected'})`,
          ),
        );
        return;
      }
      if (cmd === '/status') {
        await this.sendServerStatus(token, chatId, lang);
        return;
      }
      if (cmd === '/cpu') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            `🔥 مصرف پردازنده (CPU): *${m.cpuPercent}%*\nمیزبان: ${this.mdEscape(m.hostname)}`,
            `🔥 CPU Usage: *${m.cpuPercent}%*\nHost: ${this.mdEscape(m.hostname)}`,
          ),
        );
        return;
      }
      if (cmd === '/ram') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            `🧠 مصرف حافظه (RAM): *${m.ramPercent}%*\nاستفاده‌شده: ${formatBytesFa(m.ramUsedBytes)} از ${formatBytesFa(m.ramTotalBytes)}\nفرآیند Node: ${formatBytesFa(m.processRssBytes)}`,
            `🧠 RAM Usage: *${m.ramPercent}%*\nUsed: ${formatBytesEn(m.ramUsedBytes)} of ${formatBytesEn(m.ramTotalBytes)}\nNode Process: ${formatBytesEn(m.processRssBytes)}`,
          ),
        );
        return;
      }
      if (cmd === '/disk') {
        const m = await this.getServerMetricsSnapshot();
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            `💾 فضای دیسک: *${m.diskPercent}%*\nاشغال‌شده: ${formatBytesFa(m.diskUsedBytes)} از ${formatBytesFa(m.diskTotalBytes)}`,
            `💾 Disk Usage: *${m.diskPercent}%*\nUsed: ${formatBytesEn(m.diskUsedBytes)} of ${formatBytesEn(m.diskTotalBytes)}`,
          ),
        );
        return;
      }
      if (cmd === '/playlists') {
        await this.sendPlaylistsSummary(token, chatId, lang);
        return;
      }
      if (cmd === '/genres') {
        await this.sendGenresSummary(token, chatId, lang);
        return;
      }
      if (cmd === '/backup') {
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            `⏳ در حال تهیه و ارسال بکاپ (${this.config.backupType}) به کانال...`,
            `⏳ Creating and sending backup (${this.config.backupType}) to channel...`,
          ),
        );
        const res = await this.runBackupToChannel({ actor: actorLabel, reason: 'telegram_cmd' });
        await this.sendText(
          token,
          chatId,
          res.ok
            ? this.tr(
                lang,
                `✅ بکاپ ${this.mdEscape(res.filename || '')} با موفقیت انجام شد.\n${this.mdEscape(res.note || '')}`,
                `✅ Backup ${this.mdEscape(res.filename || '')} completed.\n${this.mdEscape(res.note || '')}`,
              )
            : this.tr(
                lang,
                `❌ خطا در بکاپ: ${this.mdEscape(res.error || '')}`,
                `❌ Backup failed: ${this.mdEscape(res.error || '')}`,
              ),
        );
        return;
      }
      if (cmd === '/watch') {
        await this.handleWatchCommand(token, chatId, parts.slice(1), role, lang);
        return;
      }
      if (cmd === '/batch') {
        await this.startManualBatchSession(token, chatId, userIdStr, sessionKey, actorLabel, lang);
        return;
      }
      if (cmd === '/batchdone') {
        const batch = this.batchSessions.get(sessionKey);
        if (!batch) {
          await this.sendText(
            token,
            chatId,
            this.tr(lang, 'صف آپلود گروهی فعالی وجود ندارد.', 'No active batch upload session.'),
          );
          return;
        }
        await this.renderBatchDashboard(token, batch, sessionKey);
        return;
      }
      if (cmd === '/scan') {
        const targetUrl = String(parts[1] || '').trim();
        if (targetUrl) {
          await this.runExternalSiteScanAndShow(token, chatId, sessionKey, lang, targetUrl, 1);
        } else {
          await this.sendSiteScanMenu(token, chatId, lang);
        }
        return;
      }
      if (cmd === '/settings') {
        await this.sendSettingsMenu(token, chatId, role, lang);
        return;
      }
    }

    // Handle photo / image document uploads when waiting on the cover step
    const activeForCover = this.uploadSessions.get(sessionKey);
    const activeCoverStep =
      activeForCover &&
      !activeForCover.awaitingConfirm &&
      (activeForCover.editingField === 'cover' ||
        activeForCover.missingSteps[activeForCover.stepIndex] === 'cover');
    const photoArr = Array.isArray(msg.photo) ? msg.photo : [];
    const docRaw = msg.document;
    const isImageDoc =
      docRaw &&
      (String(docRaw.mime_type || '').startsWith('image/') ||
        IMAGE_COVER_EXTS.includes(path.extname(String(docRaw.file_name || '')).toLowerCase()));
    if (activeCoverStep && (photoArr.length > 0 || isImageDoc)) {
      const largestPhoto = photoArr.length > 0 ? photoArr[photoArr.length - 1] : null;
      const fileId = largestPhoto ? largestPhoto.file_id : docRaw!.file_id;
      const rawExt = isImageDoc ? path.extname(String(docRaw!.file_name || '')).toLowerCase() : '.jpg';
      const coverExt = IMAGE_COVER_EXTS.includes(rawExt) ? (rawExt === '.jpeg' ? '.jpg' : rawExt) : '.jpg';
      await this.handleIncomingCoverUpload(token, activeForCover!, sessionKey, fileId, coverExt);
      return;
    }

    const audio = msg.audio;
    const doc = msg.document;
    const isAudioDoc =
      doc &&
      (String(doc.mime_type || '').startsWith('audio/') ||
        ALLOWED_AUDIO_EXTS.includes(path.extname(String(doc.file_name || '')).toLowerCase()));

    if (audio || isAudioDoc) {
      if (!this.config.uploadEnabled) {
        await this.sendText(
          token,
          chatId,
          this.tr(
            lang,
            '⛔ آپلودر موزیک از طریق ربات در تنظیمات غیرفعال است.',
            '⛔ Music uploads via bot are currently disabled in settings.',
          ),
        );
        return;
      }
      await this.handleIncomingAudioMessage(token, msg, sessionKey, actorLabel, lang);
      return;
    }

    const pending = this.uploadSessions.get(sessionKey);
    if (pending && text) {
      await this.advanceUploadStep(token, pending, sessionKey, text);
      return;
    }

    const activeBatch = this.batchSessions.get(sessionKey);
    if (activeBatch && activeBatch.mode === 'batch_text_edit' && activeBatch.batchTextField && text) {
      await this.handleBatchTextReply(token, activeBatch, sessionKey, text);
    }
  }

  private getLang(key: string): 'fa' | 'en' {
    const saved = key ? this.config.userLanguages?.[key] : undefined;
    if (saved === 'en' || saved === 'fa') return saved;
    return this.config.defaultLanguage === 'en' ? 'en' : 'fa';
  }

  private async setLang(key: string, lang: 'fa' | 'en'): Promise<void> {
    if (!key) return;
    if (!this.config.userLanguages || typeof this.config.userLanguages !== 'object') {
      this.config.userLanguages = {};
    }
    this.config.userLanguages[key] = lang;
    // Keep map bounded
    const entries = Object.entries(this.config.userLanguages);
    if (entries.length > 500) {
      this.config.userLanguages = Object.fromEntries(entries.slice(entries.length - 500));
    }
    await this.saveConfig().catch(() => {});
  }

  private tr(lang: 'fa' | 'en', fa: string, en: string): string {
    return lang === 'en' ? en : fa;
  }

  private mdEscape(input: string): string {
    return String(input || '').replace(/([\\_*`\[\]])/g, '\\$1');
  }

  private async withBatchLock<T>(sessionKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.batchSessionLocks.get(sessionKey) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.batchSessionLocks.set(sessionKey, chained);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.batchSessionLocks.get(sessionKey) === chained) {
        this.batchSessionLocks.delete(sessionKey);
      }
    }
  }

  private async deleteMessageSafe(
    token: string,
    chatId: string | number,
    messageId?: number,
  ): Promise<void> {
    if (!chatId || !messageId) return;
    await this.transport
      .callJson(token, 'deleteMessage', {
        chat_id: chatId,
        message_id: messageId,
      })
      .catch(() => {});
  }

  private async sendMessageAndGetId(
    token: string,
    payload: Record<string, unknown>,
  ): Promise<number | undefined> {
    try {
      const res = await this.transport.callJson<{ message_id?: number }>(token, 'sendMessage', payload);
      return typeof res?.message_id === 'number' ? res.message_id : undefined;
    } catch (err) {
      const errMsg = this.redact(err);
      // Automatically retry as plain text if Telegram rejects Markdown entities
      if (payload.parse_mode) {
        try {
          const { parse_mode: _pm, ...plainPayload } = payload;
          const res = await this.transport.callJson<{ message_id?: number }>(token, 'sendMessage', plainPayload);
          this.appendLog('warn', 'bot', 'system', `پیام به دلیل خطای Markdown به صورت متن ساده ارسال شد: ${errMsg.slice(0, 140)}`);
          return typeof res?.message_id === 'number' ? res.message_id : undefined;
        } catch (retryErr) {
          const retryMsg = this.redact(retryErr);
          console.error('[TelegramBot] sendMessage plain fallback failed:', retryMsg);
          this.appendLog('error', 'bot', 'system', `خطا در ارسال پیام: ${retryMsg.slice(0, 200)}`);
          return undefined;
        }
      }
      console.error('[TelegramBot] sendMessage failed:', errMsg);
      this.appendLog('error', 'bot', 'system', `خطا در ارسال پیام: ${errMsg.slice(0, 200)}`);
      return undefined;
    }
  }

  private async editOrSendMessage(
    token: string,
    chatId: string,
    messageId: number | undefined,
    payload: {
      text: string;
      parse_mode?: string;
      reply_markup?: Record<string, unknown>;
    },
  ): Promise<number | undefined> {
    if (messageId) {
      try {
        await this.transport.callJson(token, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: payload.text,
          parse_mode: payload.parse_mode ?? 'Markdown',
          reply_markup: payload.reply_markup,
        });
        return messageId;
      } catch (err) {
        const msg = this.redact(err);
        if (/message is not modified/i.test(msg)) {
          return messageId;
        }
        if (/can't parse entities|parse/i.test(msg)) {
          try {
            await this.transport.callJson(token, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: payload.text,
              reply_markup: payload.reply_markup,
            });
            return messageId;
          } catch {
            // Fall through to sending a new plain message
          }
        }
      }
    }
    return this.sendMessageAndGetId(token, {
      chat_id: chatId,
      text: payload.text,
      parse_mode: payload.parse_mode ?? 'Markdown',
      reply_markup: payload.reply_markup,
    });
  }

  private async handleCallbackQuery(
    token: string,
    cb: NonNullable<TelegramUpdate['callback_query']>,
  ): Promise<void> {
    const role = this.getUserRole(cb.from);
    const userIdStr = String(cb.from.id || '');
    const chatId = String(cb.message?.chat?.id || '');
    const msgId = cb.message?.message_id;
    const lang = this.getLang(userIdStr || chatId);

    if (!role) {
      await this.transport
        .callJson(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: this.tr(lang, 'دسترسی غیرمجاز', 'Unauthorized'),
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    const data = String(cb.data || '');
    const sessionKey = `${chatId}:${userIdStr}`;
    const actor = `@${cb.from.username || cb.from.id}`;
    await this.transport.callJson(token, 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});

    // ---- Upload Wizard Callbacks ----
    if (data === 'up:cancel') {
      const prev = this.uploadSessions.get(sessionKey);
      const targetMsgId = msgId || prev?.previewMessageId || prev?.activeMessageId;
      const returnBatchKey = prev?.batchReturnSessionKey;
      this.cleanupUploadSession(sessionKey);
      await this.deleteMessageSafe(token, chatId, targetMsgId);
      if (returnBatchKey && this.batchSessions.has(returnBatchKey)) {
        const batch = this.batchSessions.get(returnBatchKey)!;
        batch.activeMessageId = undefined;
        await this.renderBatchDashboard(token, batch, returnBatchKey);
        return;
      }
      if (chatId) {
        await this.sendText(
          token,
          chatId,
          this.tr(lang, '🚫 آپلود نوا لغو گردید.', '🚫 Track upload cancelled.'),
        );
      }
      return;
    }

    if (data === 'up:batch:remove') {
      const prev = this.uploadSessions.get(sessionKey);
      const targetMsgId = msgId || prev?.previewMessageId || prev?.activeMessageId;
      const returnBatchKey = prev?.batchReturnSessionKey;
      const removeId = prev?.batchItemId;
      this.uploadSessions.delete(sessionKey);
      await this.deleteMessageSafe(token, chatId, targetMsgId);
      if (returnBatchKey && removeId && this.batchSessions.has(returnBatchKey)) {
        const batch = this.batchSessions.get(returnBatchKey)!;
        const idx = batch.items.findIndex((i) => i.id === removeId);
        if (idx >= 0) {
          const [removed] = batch.items.splice(idx, 1);
          if (removed) this.cleanupBatchItemTempFiles(removed);
        }
        batch.activeMessageId = undefined;
        batch.lastNotice = this.tr(lang, '🗑 ترک از صف گروهی حذف شد.', '🗑 Track removed from batch queue.');
        this.batchSessions.set(returnBatchKey, batch);
        if (batch.items.length > 0) {
          await this.renderBatchTrackList(token, batch, returnBatchKey);
        } else {
          await this.renderBatchDashboard(token, batch, returnBatchKey);
        }
      }
      return;
    }

    if (data === 'up:confirm') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending || !pending.awaitingConfirm) return;
      // Strict hard-block duplicate check before confirming!
      const strictDups = findStrictDuplicateTracks(
        pending.extracted.title,
        pending.extracted.artist,
        this.deps.getMusicIndex(),
      );
      if (strictDups.length > 0) {
        pending.duplicateMatches = strictDups;
        pending.duplicateBlocked = true;
        await this.sendUploadPreviewConfirmation(token, pending, sessionKey);
        return;
      }
      const targetMsgId = msgId || pending.previewMessageId || pending.activeMessageId;
      this.uploadSessions.delete(sessionKey);
      await this.deleteMessageSafe(token, chatId, targetMsgId);
      if (pending.batchReturnSessionKey && pending.batchItemId) {
        await this.applyFixedItemBackToBatch(token, pending);
      } else {
        await this.finalizeUploadSession(token, pending);
      }
      return;
    }

    if (data === 'up:skip') {
      const pending = this.uploadSessions.get(sessionKey);
      if (pending && !pending.awaitingConfirm) {
        pending.activeMessageId = msgId || pending.activeMessageId;
        await this.advanceUploadStep(token, pending, sessionKey, null);
      }
      return;
    }

    if (data.startsWith('up:artist:pick:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      const idx = Math.floor(Number(data.slice('up:artist:pick:'.length)));
      const suggestions = pending.artistSuggestions || [];
      if (!Number.isInteger(idx) || idx < 0 || idx >= suggestions.length) return;
      pending.extracted.artist = suggestions[idx];
      pending.activeMessageId = msgId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      if (pending.awaitingConfirm || pending.returnToPreview) {
        await this.sendUploadPreviewConfirmation(token, pending, sessionKey);
      } else {
        await this.finishCurrentWizardStep(token, pending, sessionKey);
      }
      return;
    }

    if (data === 'up:pl:none' || data === 'up:plnone') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.selectedPlaylists = [];
      pending.extracted.playlist = '';
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:pldone') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.extracted.playlist = pending.selectedPlaylists[0] || '';
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data.startsWith('up:plpage:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      const page = Math.max(0, Math.floor(Number(data.slice('up:plpage:'.length)) || 0));
      pending.playlistPage = page;
      pending.activeMessageId = msgId || pending.activeMessageId;
      await this.promptPlaylistPicker(token, pending, sessionKey);
      return;
    }

    if (data.startsWith('up:pltog:') || data.startsWith('up:pl:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      const prefix = data.startsWith('up:pltog:') ? 'up:pltog:' : 'up:pl:';
      const idx = Math.floor(Number(data.slice(prefix.length)));
      const chosen =
        Number.isInteger(idx) && idx >= 0 && idx < pending.playlistOptions.length
          ? pending.playlistOptions[idx]
          : '';
      if (!chosen) return;
      const set = new Set(pending.selectedPlaylists || []);
      if (set.has(chosen)) set.delete(chosen);
      else set.add(chosen);
      pending.selectedPlaylists = [...set];
      pending.extracted.playlist = pending.selectedPlaylists[0] || '';
      pending.activeMessageId = msgId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptPlaylistPicker(token, pending, sessionKey);
      return;
    }

    if (data.startsWith('up:gpage:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      const page = Math.max(0, Math.floor(Number(data.slice('up:gpage:'.length)) || 0));
      pending.genrePage = page;
      pending.activeMessageId = msgId || pending.activeMessageId;
      await this.promptGenrePicker(token, pending, sessionKey);
      return;
    }

    if (data.startsWith('up:gtog:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      const idx = Math.floor(Number(data.slice('up:gtog:'.length)));
      if (!Number.isInteger(idx) || idx < 0 || idx >= pending.genreOptions.length) return;
      const genre = pending.genreOptions[idx];
      const set = new Set(pending.selectedGenres);
      if (set.has(genre)) set.delete(genre);
      else set.add(genre);
      pending.selectedGenres = [...set];
      pending.activeMessageId = msgId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptGenrePicker(token, pending, sessionKey);
      return;
    }

    if (data === 'up:gdone') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.extracted.genres = [...pending.selectedGenres];
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:title:ok') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      if (pending.extracted.titleSuggested) {
        pending.extracted.title = pending.extracted.titleSuggested;
      }
      pending.extracted.needsPersianTitle = false;
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:album:keep') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.extracted.albumCleared = false;
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:album:clear') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.extracted.album = '';
      pending.extracted.albumEn = undefined;
      pending.extracted.albumCleared = true;
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:edit:album') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'album';
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptTextEditField(token, pending, sessionKey, 'album');
      return;
    }

    if (data === 'up:gn:keep') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.extracted.genresCleared = false;
      pending.selectedGenres = [...pending.extracted.genres];
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:gnone') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.activeMessageId = msgId || pending.activeMessageId;
      pending.selectedGenres = [];
      pending.extracted.genres = [];
      pending.extracted.genresCleared = true;
      await this.finishCurrentWizardStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:edit:title') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'title';
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptTextEditField(token, pending, sessionKey, 'title');
      return;
    }

    if (data === 'up:edit:artist') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'artist';
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptTextEditField(token, pending, sessionKey, 'artist');
      return;
    }

    if (data === 'up:edit:cover') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'cover';
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptCoverUploadStep(token, pending, sessionKey);
      return;
    }

    if (data === 'up:edit:pl') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'playlist';
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      const idx = pending.missingSteps.indexOf('playlist');
      if (idx >= 0) pending.stepIndex = idx;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptPlaylistPicker(token, pending, sessionKey);
      return;
    }

    if (data === 'up:edit:gn') {
      const pending = this.uploadSessions.get(sessionKey);
      if (!pending) return;
      pending.awaitingConfirm = false;
      pending.returnToPreview = true;
      pending.editingField = 'genres';
      pending.selectedGenres = [...pending.extracted.genres];
      pending.activeMessageId = msgId || pending.previewMessageId || pending.activeMessageId;
      const idx = pending.missingSteps.indexOf('genres');
      if (idx >= 0) pending.stepIndex = idx;
      this.uploadSessions.set(sessionKey, pending);
      await this.promptGenrePicker(token, pending, sessionKey);
      return;
    }

    if (data.startsWith('up:val:')) {
      const pending = this.uploadSessions.get(sessionKey);
      if (pending && !pending.awaitingConfirm) {
        pending.activeMessageId = msgId || pending.activeMessageId;
        await this.advanceUploadStep(token, pending, sessionKey, data.slice('up:val:'.length));
      }
      return;
    }

    // ---- Channel Watcher Callbacks ----
    if (data.startsWith('cw:start:')) {
      const alertId = data.slice('cw:start:'.length);
      await this.handleChannelAlertStart(token, alertId, chatId, userIdStr, actorLabelFromCb(cb), lang, msgId);
      return;
    }
    if (data.startsWith('cw:ignore:')) {
      const alertId = data.slice('cw:ignore:'.length);
      await this.handleChannelAlertIgnore(token, alertId, chatId, lang, msgId);
      return;
    }
    if (data === 'cw:check') {
      const result = await this.checkWatchedChannels({ manual: true });
      await this.sendWatchMenu(token, chatId, role, lang, msgId, result);
      return;
    }
    if (data === 'cw:toggle') {
      await this.updateConfig(
        { channelWatchEnabled: !this.config.channelWatchEnabled },
        { isOwner: role === 'owner', actor },
      );
      await this.sendWatchMenu(token, chatId, role, lang, msgId);
      return;
    }

    // ---- Main Menu & Submenu Callbacks ----
    if (data === 'menu:main') {
      await this.sendMainMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'menu:status') {
      await this.sendServerStatus(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:analytics') {
      await this.sendAnalyticsMenu(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:recent_users') {
      await this.sendRecentUsersMenu(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:khimeban') {
      await this.sendKhimebanMenu(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:khimeban_audit') {
      await this.sendKhimebanMenu(token, chatId, lang, msgId, true);
      return;
    }
    if (data.startsWith('kb_act:')) {
      const parts = data.split(':');
      const decision = parts[1];
      const actionId = parts[2] || '';
      if ((decision === 'approve' || decision === 'manual' || decision === 'reject') && /^[a-z0-9_]+$/i.test(actionId)) {
        if (role !== 'owner' && decision === 'approve') {
          await this.editOrSendMessage(token, chatId, msgId, {
            text: this.tr(lang, '⚠️ تأیید و اجرای تغییرات خودکار فقط در اختیار مالک سیستم است.', '⚠️ Only the Owner can approve auto-execution.'),
          });
          return;
        }
        const outcome = this.deps.decideKhimebanAction
          ? await this.deps.decideKhimebanAction(actionId, decision, actor)
          : { ok: false, text: 'سرویس اقدام خیمه‌بان متصل نیست.' };
        await this.editOrSendMessage(token, chatId, msgId, {
          text: outcome.text,
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: this.tr(lang, '🧠 خلاصه خیمه‌بان', '🧠 KhimeBan'), callback_data: 'menu:khimeban' }],
            ],
          },
        });
      }
      return;
    }
    if (data === 'menu:backup') {
      await this.sendBackupMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'menu:playlists') {
      await this.sendPlaylistsSummary(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:genres') {
      await this.sendGenresSummary(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:watch') {
      await this.sendWatchMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'menu:batch') {
      await this.startManualBatchSession(token, chatId, userIdStr, sessionKey, actor, lang, msgId);
      return;
    }
    if (data === 'menu:scan') {
      await this.sendSiteScanMenu(token, chatId, lang, msgId);
      return;
    }

    // ---- Batch Upload Callbacks ----
    if (data.startsWith('bt:')) {
      await this.handleBatchCallback(token, data, sessionKey, chatId, lang, msgId);
      return;
    }

    // ---- External Site Scanner Callbacks ----
    if (data.startsWith('sc:')) {
      await this.handleSiteScanCallback(token, data, sessionKey, chatId, userIdStr, actor, lang, msgId);
      return;
    }
    if (data === 'menu:upload') {
      await this.sendUploadGuide(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:settings') {
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'menu:lang') {
      await this.sendLanguageMenu(token, chatId, lang, msgId);
      return;
    }
    if (data === 'menu:help') {
      await this.sendHelp(token, chatId, role, lang, msgId);
      return;
    }

    if (data === 'cfg:lang:fa' || data === 'cfg:lang:en') {
      const nextLang: 'fa' | 'en' = data === 'cfg:lang:en' ? 'en' : 'fa';
      await this.setLang(userIdStr || chatId, nextLang);
      await this.sendMainMenu(token, chatId, role, nextLang, msgId);
      return;
    }

    // ---- Settings Callbacks ----
    if (data === 'cfg:toggle_bk') {
      await this.updateConfig({ backupEnabled: !this.config.backupEnabled }, { isOwner: role === 'owner', actor });
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data.startsWith('cfg:hr:')) {
      const hours = Number(data.slice('cfg:hr:'.length));
      await this.updateConfig({ backupIntervalHours: hours, backupEnabled: true }, { isOwner: role === 'owner', actor });
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data.startsWith('cfg:type:')) {
      const backupType = data.slice('cfg:type:'.length);
      await this.updateConfig({ backupType }, { isOwner: role === 'owner', actor });
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'cfg:run_bk') {
      await this.sendText(
        token,
        chatId,
        this.tr(lang, '⏳ در حال تهیه و ارسال بکاپ...', '⏳ Creating and sending backup...'),
      );
      const res = await this.runBackupToChannel({ actor, reason: 'telegram_btn' });
      await this.sendText(
        token,
        chatId,
        res.ok
          ? this.tr(
              lang,
              `✅ بکاپ با موفقیت به کانال ارسال شد.\n${this.mdEscape(res.note || '')}`,
              `✅ Backup sent to channel successfully.\n${this.mdEscape(res.note || '')}`,
            )
          : this.tr(
              lang,
              `❌ خطا در بکاپ: ${this.mdEscape(res.error || '')}`,
              `❌ Backup error: ${this.mdEscape(res.error || '')}`,
            ),
      );
      return;
    }
    if (data === 'cfg:toggle_up') {
      await this.updateConfig({ uploadEnabled: !this.config.uploadEnabled }, { isOwner: role === 'owner', actor });
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
    if (data === 'cfg:toggle_mon') {
      await this.updateConfig({ monitoringEnabled: !this.config.monitoringEnabled }, { isOwner: role === 'owner', actor });
      await this.sendSettingsMenu(token, chatId, role, lang, msgId);
      return;
    }
  }

  private async handleIncomingAudioMessage(
    token: string,
    msg: NonNullable<TelegramUpdate['message']>,
    sessionKey: string,
    actorLabel: string,
    lang: 'fa' | 'en',
  ): Promise<void> {
    const chatId = String(msg.chat.id);
    const userId = String(msg.from?.id || '');
    const media = msg.audio || msg.document!;
    const originalName =
      (msg.audio?.file_name || msg.document?.file_name || `track_${Date.now()}.mp3`).trim();
    const ext = ALLOWED_AUDIO_EXTS.includes(path.extname(originalName).toLowerCase())
      ? path.extname(originalName).toLowerCase()
      : '.mp3';

    // 1) Already in active Batch mode -> append directly to batch queue
    const existingBatch = this.batchSessions.get(sessionKey);
    if (existingBatch) {
      await this.downloadAndAppendToBatch(token, existingBatch, sessionKey, {
        fileId: media.file_id,
        originalName,
        ext,
        fallbackTitle: String(msg.audio?.title || '').trim(),
        fallbackArtist: String(msg.audio?.performer || '').trim(),
        caption: String(msg.caption || '').trim(),
      });
      return;
    }

    // 2) Auto-batch detection: if a fresh single upload arrived within the last 3.5s
    //    and user hasn't started answering it yet, promote both into a BatchUploadSession!
    const existingSingle = this.uploadSessions.get(sessionKey);
    if (
      existingSingle &&
      !existingSingle.awaitingConfirm &&
      !existingSingle.editingField &&
      existingSingle.stepIndex === 0 &&
      Date.now() - existingSingle.createdAt <= 3500
    ) {
      this.uploadSessions.delete(sessionKey);
      await this.deleteMessageSafe(token, chatId, existingSingle.activeMessageId);
      const batch = await this.createBatchSession(chatId, userId, actorLabel, lang, false);
      const firstItem = this.buildBatchItemFromTempFile({
        id: existingSingle.id,
        tempFilePath: existingSingle.tempFilePath,
        originalName: existingSingle.originalName,
        ext: existingSingle.ext,
        title: existingSingle.extracted.title,
        titleEn: existingSingle.extracted.titleEn,
        titleSuggestedFromTranslation: existingSingle.extracted.titleSuggestedFromTranslation,
        titleSuggestedOriginalEn: existingSingle.extracted.titleSuggestedOriginalEn,
        artist: existingSingle.extracted.artist,
        album: existingSingle.extracted.albumCleared ? '' : existingSingle.extracted.album,
        albumEn: existingSingle.extracted.albumCleared ? undefined : existingSingle.extracted.albumEn,
        albumCleared: Boolean(existingSingle.extracted.albumCleared),
        hasCover: existingSingle.extracted.hasCover,
        customCoverTempPath: existingSingle.customCoverTempPath,
        customCoverExt: existingSingle.customCoverExt,
        coverSource: existingSingle.coverSource,
        captionRaw: existingSingle.captionRaw,
        created_date: existingSingle.extracted.created_date,
        createdDate: existingSingle.extracted.createdDate,
        createdAt: existingSingle.extracted.createdAt,
        format: existingSingle.extracted.format,
        bitrate: existingSingle.extracted.bitrate,
        sampleRate: existingSingle.extracted.sampleRate,
        channels: existingSingle.extracted.channels,
        trackNo: existingSingle.extracted.trackNo,
        trackTotal: existingSingle.extracted.trackTotal,
        trackLabel: existingSingle.extracted.trackLabel,
        discNo: existingSingle.extracted.discNo,
        duration: existingSingle.extracted.duration,
        lyricsHint: existingSingle.extracted.lyricsHint,
      });
      batch.items.push(firstItem);
      this.batchSessions.set(sessionKey, batch);
      await this.downloadAndAppendToBatch(token, batch, sessionKey, {
        fileId: media.file_id,
        originalName,
        ext,
        fallbackTitle: String(msg.audio?.title || '').trim(),
        fallbackArtist: String(msg.audio?.performer || '').trim(),
        caption: String(msg.caption || '').trim(),
      });
      return;
    }

    // 3) Single track upload (instant, zero latency)
    await this.startMusicUploadFlow(token, msg, sessionKey, actorLabel, lang);
  }

  private async handleIncomingCoverUpload(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
    fileId: string,
    coverExt: string,
  ): Promise<void> {
    const lang = session.lang;
    const safeExt = IMAGE_COVER_EXTS.includes(coverExt) ? coverExt : '.jpg';
    const tempCoverPath = path.join(this.uploadTmpDir, `cover_${session.id}_${Date.now().toString(36)}${safeExt}`);
    try {
      await this.transport.downloadFile(token, fileId, tempCoverPath);
      if (session.customCoverTempPath && session.customCoverTempPath !== tempCoverPath) {
        try {
          if (fs.existsSync(session.customCoverTempPath)) fs.unlinkSync(session.customCoverTempPath);
        } catch {
          /* ignore */
        }
      }
      session.customCoverTempPath = tempCoverPath;
      session.customCoverExt = safeExt === '.jpeg' ? '.jpg' : safeExt;
      session.extracted.hasCover = true;
      session.coverSource = 'telegram';
      this.uploadSessions.set(sessionKey, session);
      await this.finishCurrentWizardStep(token, session, sessionKey);
    } catch (err) {
      await this.sendText(
        token,
        session.chatId,
        this.tr(
          lang,
          `❌ خطا در دریافت تصویر کاور: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
          `❌ Failed to download cover image: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
        ),
      );
      await this.promptCoverUploadStep(token, session, sessionKey);
    }
  }

  private async startMusicUploadFlow(
    token: string,
    msg: NonNullable<TelegramUpdate['message']>,
    sessionKey: string,
    actorLabel: string,
    lang: 'fa' | 'en',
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

    const statusMsgId = await this.sendMessageAndGetId(token, {
      chat_id: chatId,
      text: this.tr(
        lang,
        '📥 فایل دریافت شد؛ در حال بررسی مشخصات صوتی...',
        '📥 File received; reading audio details...',
      ),
    });

    try {
      await this.transport.downloadFile(token, media.file_id, tempFilePath);
    } catch (err) {
      await this.editOrSendMessage(token, chatId, statusMsgId, {
        text: this.tr(
          lang,
          `❌ خطا در دریافت فایل از تلگرام: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
          `❌ Failed to download file from Telegram: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
        ),
      });
      return;
    }

    await this.startUploadWizardFromTempFile({
      token,
      chatId,
      userId: String(msg.from?.id || ''),
      sessionKey,
      actorLabel,
      lang,
      sessionId,
      tempFilePath,
      originalName,
      ext,
      fallbackTitle: String(msg.audio?.title || '').trim(),
      fallbackArtist: String(msg.audio?.performer || '').trim(),
      caption: String(msg.caption || '').trim(),
      statusMsgId,
    });
  }

  private async startUploadWizardFromTempFile(opts: {
    token: string;
    chatId: string;
    userId: string;
    sessionKey: string;
    actorLabel: string;
    lang: 'fa' | 'en';
    sessionId: string;
    tempFilePath: string;
    originalName: string;
    ext: string;
    fallbackTitle?: string;
    fallbackArtist?: string;
    caption?: string;
    statusMsgId?: number;
    customCoverTempPath?: string;
    customCoverExt?: string;
    coverSource?: 'embedded' | 'telegram' | 'external' | 'none';
    batchReturnSessionKey?: string;
    batchItemId?: string;
    skipPlaylistAndGenres?: boolean;
    initialTitle?: string;
    initialTitleEn?: string;
    initialArtist?: string;
    initialAlbum?: string;
    initialAlbumEn?: string;
    initialAlbumCleared?: boolean;
    initialGenres?: string[];
    openInPreview?: boolean;
  }): Promise<void> {
    let richMeta: RichAudioMetadata | null = null;
    try {
      richMeta = await extractRichAudioMetadata(opts.tempFilePath, opts.originalName);
    } catch {
      /* parse rich metadata best effort */
    }

    let id3Artist = String(opts.initialArtist ?? richMeta?.artist ?? opts.fallbackArtist ?? '').trim();
    const musicIndex = this.deps.getMusicIndex();
    const knownArtists: string[] = [
      ...new Set(musicIndex.map((t) => String(t.artist || '').trim()).filter((a): a is string => Boolean(a))),
    ];
    const canonicalMatch = resolveCanonicalArtistCrossScript(id3Artist, knownArtists);
    if (canonicalMatch?.candidate?.display) {
      id3Artist = canonicalMatch.candidate.display;
    }

    const bilingual = extractBilingualTitles({
      filename: opts.originalName,
      id3Title: opts.initialTitle || richMeta?.title || opts.fallbackTitle,
      rawArtist: id3Artist,
      knownArtistNames: knownArtists,
      caption: opts.caption,
    });

    if (isBlankOrUnknown(id3Artist, 'artist', opts.originalName) && bilingual.detectedPersianArtist) {
      id3Artist = bilingual.detectedPersianArtist;
    }

    let detectedTitleFa = opts.initialTitle || bilingual.titleFa || '';
    const detectedTitleEn = opts.initialTitleEn || bilingual.titleEn || undefined;
    let needsPersianTitle = Boolean(bilingual.needsPersianTitle && !opts.initialTitle);
    let titleSuggestedFromTranslation = false;
    let titleSuggestedOriginalEn: string | undefined;
    let titleTranslationUnavailableReason:
      | 'missing_key'
      | 'disabled'
      | 'timeout'
      | 'api_error'
      | 'invalid_output'
      | undefined;

    // Strictly check filename AND metadata title first: only call Gemini when BOTH
    // contain zero Persian characters (most Latin titles in this archive are Finglish).
    const translationEligibility = opts.initialTitle
      ? { eligible: false as const, candidateEn: undefined }
      : evaluateSmartTranslationEligibility({
          filename: opts.originalName,
          metadataTitle: richMeta?.id3Title || richMeta?.title,
          fallbackTitle: opts.fallbackTitle,
          extractedTitleFa: detectedTitleFa,
          candidateEn:
            (bilingual.isFilenameEnglishOnly ? bilingual.filenameTitleEn : undefined) || detectedTitleEn,
        });
    const translationCandidateEn = translationEligibility.eligible
      ? translationEligibility.candidateEn
      : undefined;

    let activeStatusMsgId = opts.statusMsgId;
    if (translationCandidateEn) {
      if (activeStatusMsgId) {
        try {
          activeStatusMsgId = await this.editOrSendMessage(opts.token, opts.chatId, activeStatusMsgId, {
            text: this.tr(
              opts.lang,
              `✨ نام فایل و عنوان متادیتا فارسی نیستند (\`${this.mdEscape(translationCandidateEn)}\`).\n⏳ در حال تبدیل هوشمند فینگیلیش/انگلیسی به فارسی...`,
              `✨ Neither filename nor metadata title contains Persian (\`${this.mdEscape(translationCandidateEn)}\`).\n⏳ Converting Finglish/English title to Persian...`,
            ),
            parse_mode: 'Markdown',
          });
        } catch {
          /* status message update is best effort */
        }
      }
      const trRes = await smartTranslateEnglishTitleToPersian(translationCandidateEn, {
        artistContext: id3Artist,
        filenameHint: opts.originalName,
      });
      if (trRes.ok) {
        detectedTitleFa = trRes.titleFa;
        needsPersianTitle = false;
        titleSuggestedFromTranslation = true;
        titleSuggestedOriginalEn = translationCandidateEn;
      } else {
        const failReason = 'reason' in trRes ? trRes.reason : undefined;
        if (failReason && failReason !== 'empty_or_persian') {
          titleSuggestedOriginalEn = translationCandidateEn;
          titleTranslationUnavailableReason = failReason;
        }
      }
    }

    let hasCover = Boolean(opts.customCoverTempPath && fs.existsSync(opts.customCoverTempPath));
    let coverSource: 'embedded' | 'telegram' | 'external' | 'none' = hasCover
      ? (opts.coverSource || 'external')
      : 'none';

    if (!hasCover && richMeta?.hasCover) {
      hasCover = true;
      coverSource = 'embedded';
    }

    const playlistEntries = await this.listAllPlaylistsMerged();
    const playlistOptions = playlistEntries.map((p) => p.name);
    const genreOptions = this.listKnownGenres();

    const hasInitialAlbumOverride =
      opts.initialAlbum !== undefined ||
      opts.initialAlbumEn !== undefined ||
      Boolean(opts.initialAlbumCleared);
    const splitAlbum = hasInitialAlbumOverride
      ? {
          album: opts.initialAlbumCleared ? '' : String(opts.initialAlbum || '').trim(),
          albumEn: opts.initialAlbumCleared
            ? undefined
            : (String(opts.initialAlbumEn || '').trim() || undefined),
        }
      : splitBilingualAlbum(richMeta?.album);
    const detectedAlbumFa = splitAlbum.album || '';
    const detectedAlbumEn = splitAlbum.albumEn || undefined;
    const hasDetectedAlbum = Boolean(detectedAlbumFa || detectedAlbumEn);
    const initialAlbumCleared = Boolean(opts.initialAlbumCleared);

    const initialGenres = Array.isArray(opts.initialGenres) && opts.initialGenres.length > 0
      ? opts.initialGenres.filter(Boolean)
      : (richMeta?.genres && richMeta.genres.length > 0 ? richMeta.genres : []);

    const missingSteps: UploadStepKey[] = [];
    if (!opts.openInPreview) {
      if (isBlankOrUnknown(detectedTitleFa, 'title', opts.originalName) || needsPersianTitle) {
        missingSteps.push('title');
      } else if (!opts.initialTitle) {
        // Confirm filename-extracted or smart-translated Persian title with copyable block before continuing
        missingSteps.push('titleConfirm');
      }
      if (isBlankOrUnknown(id3Artist, 'artist', opts.originalName)) {
        missingSteps.push('artist');
      }
      if (hasDetectedAlbum && !hasInitialAlbumOverride) {
        // Never auto-delete album — always ask the user to keep, edit, or delete
        missingSteps.push('album');
      }
      if (!hasCover) missingSteps.push('cover');
      if (!opts.skipPlaylistAndGenres) {
        missingSteps.push('playlist');
        if (initialGenres.length > 0) {
          // Ask explicitly before deleting detected genres
          missingSteps.push('genreConfirm');
        } else {
          missingSteps.push('genres');
        }
      }
    }

    const session: PendingUploadSession = {
      id: opts.sessionId,
      userId: opts.userId,
      chatId: opts.chatId,
      actorLabel: opts.actorLabel,
      lang: opts.lang,
      tempFilePath: opts.tempFilePath,
      originalName: opts.originalName,
      ext: opts.ext,
      hashtags: extractHashtags(String(opts.caption || '').trim()),
      captionRaw: String(opts.caption || '').trim() || undefined,
      extracted: {
        title: detectedTitleFa || (detectedTitleEn ? detectedTitleEn : path.basename(opts.originalName, opts.ext)),
        titleSuggested: detectedTitleFa || undefined,
        titleSuggestedFromTranslation,
        titleSuggestedOriginalEn,
        titleTranslationUnavailableReason,
        titleEn: detectedTitleEn,
        artist: isBlankOrUnknown(id3Artist, 'artist') ? 'Unknown Artist' : id3Artist,
        album: detectedAlbumFa,
        albumEn: detectedAlbumEn,
        albumCleared: initialAlbumCleared,
        genres: initialGenres,
        genresCleared: false,
        playlist: '',
        hasCover,
        created_date: richMeta?.created_date || null,
        createdDate: richMeta?.createdDate || null,
        createdAt: richMeta?.createdAt || null,
        format: richMeta?.format || opts.ext.replace(/^\./, '').toUpperCase(),
        bitrate: richMeta?.bitrate || null,
        sampleRate: richMeta?.sampleRate || null,
        channels: richMeta?.channels || null,
        trackNo: richMeta?.trackNo ?? null,
        trackTotal: richMeta?.trackTotal ?? null,
        trackLabel: richMeta?.trackLabel || null,
        discNo: richMeta?.discNo ?? null,
        duration: richMeta?.duration || null,
        lyricsHint: richMeta?.lyricsHint || null,
        needsPersianTitle,
      },
      customCoverTempPath: opts.customCoverTempPath,
      customCoverExt: opts.customCoverExt,
      coverSource,
      playlistOptions,
      playlistEntries,
      playlistPage: 0,
      selectedPlaylists: [],
      genreOptions,
      genrePage: 0,
      selectedGenres: initialGenres,
      missingSteps,
      stepIndex: 0,
      editingField: null,
      activeMessageId: activeStatusMsgId,
      batchReturnSessionKey: opts.batchReturnSessionKey,
      batchItemId: opts.batchItemId,
      createdAt: Date.now(),
    };

    this.uploadSessions.set(opts.sessionKey, session);
    if (opts.openInPreview) {
      await this.sendUploadPreviewConfirmation(opts.token, session, opts.sessionKey);
    } else {
      await this.promptCurrentUploadStep(opts.token, session, opts.sessionKey);
    }
  }

  private detectDuplicateTracks(
    title: string,
    artist: string,
    _originalName: string,
  ): Array<{ title: string; artist: string; path: string }> {
    return findStrictDuplicateTracks(title, artist, this.deps.getMusicIndex());
  }

  private async sendUploadPreviewConfirmation(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    const lang = session.lang;
    session.awaitingConfirm = true;
    session.returnToPreview = false;

    const musicIndex = this.deps.getMusicIndex();
    session.duplicateMatches = findStrictDuplicateTracks(
      session.extracted.title,
      session.extracted.artist,
      musicIndex,
    );
    session.duplicateBlocked = session.duplicateMatches.length > 0;
    const suggestions = findCanonicalArtistSuggestions(session.extracted.artist, musicIndex, 4).filter(
      (s) => s !== session.extracted.artist,
    );
    session.artistSuggestions = suggestions;

    const technicalParts: string[] = [];
    if (session.extracted.format) technicalParts.push(session.extracted.format.toUpperCase());
    if (session.extracted.bitrate) technicalParts.push(`${session.extracted.bitrate} kbps`);
    if (session.extracted.sampleRate) {
      const khz = Math.round(session.extracted.sampleRate / 100) / 10;
      technicalParts.push(`${khz} kHz`);
    }
    if (session.extracted.channels) {
      technicalParts.push(session.extracted.channels === 2 ? 'Stereo' : session.extracted.channels === 1 ? 'Mono' : `${session.extracted.channels}ch`);
    }
    if (session.extracted.duration && session.extracted.duration > 0) {
      const mins = Math.floor(session.extracted.duration / 60);
      const secs = Math.floor(session.extracted.duration % 60);
      technicalParts.push(`${mins}:${secs < 10 ? '0' : ''}${secs}`);
    }
    if (session.extracted.trackLabel) {
      technicalParts.push(`ترک ${session.extracted.trackLabel}`);
    }

    const selectedPls = session.selectedPlaylists || [];
    const playlistLabel = selectedPls.length
      ? this.mdEscape(selectedPls.join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'بدون پلی‌لیست', 'None');
    const genresLabel = session.extracted.genres.length
      ? this.mdEscape(session.extracted.genres.join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'بدون سبک', 'None');
    const coverLabel = session.extracted.hasCover
      ? session.coverSource === 'telegram'
        ? this.tr(lang, 'کاور آپلودی ✅', 'Custom cover ✅')
        : session.coverSource === 'external'
          ? this.tr(lang, 'دریافت‌شده از سایت ✅', 'Fetched from site ✅')
          : this.tr(lang, 'دارد (داخل فایل) ✅', 'Embedded ✅')
      : this.tr(lang, 'ندارد ⚠️', 'Missing ⚠️');

    const isBatchFix = Boolean(session.batchReturnSessionKey && session.batchItemId);

    const lines = [
      isBatchFix
        ? this.tr(lang, '🔎 *پیش‌نمایش تکمیل اثر (بازگشت به صف گروهی)*', '🔎 *Track Edit Preview (Return to Batch)*')
        : this.tr(lang, '🔎 *پیش‌نمایش و تأیید نهایی انتشار*', '🔎 *Final Preview & Confirmation*'),
      '',
      this.tr(
        lang,
        `🎵 عنوان: *${this.mdEscape(session.extracted.title)}*` +
          (session.extracted.titleSuggestedFromTranslation &&
          session.extracted.titleSuggested === session.extracted.title
            ? ' _(ترجمه هوشمند)_'
            : ''),
        `🎵 Title: *${this.mdEscape(session.extracted.title)}*` +
          (session.extracted.titleSuggestedFromTranslation &&
          session.extracted.titleSuggested === session.extracted.title
            ? ' _(smart translation)_'
            : ''),
      ),
      ...(session.extracted.titleEn
        ? [this.tr(lang, `🌐 عنوان انگلیسی (ID3): *${this.mdEscape(session.extracted.titleEn)}*`, `🌐 English Title: *${this.mdEscape(session.extracted.titleEn)}*`)]
        : []),
      this.tr(lang, `🎙 مداح / هنرمند: *${this.mdEscape(session.extracted.artist)}*`, `🎙 Artist: *${this.mdEscape(session.extracted.artist)}*`),
      ...(session.extracted.created_date
        ? [this.tr(lang, `📅 تاریخ ثبت/انتشار: *${this.mdEscape(session.extracted.created_date)}*`, `📅 Release Date: *${this.mdEscape(session.extracted.created_date)}*`)]
        : []),
      ...(technicalParts.length > 0
        ? [this.tr(lang, `📻 مشخصات فنی: \`${this.mdEscape(technicalParts.join(' | '))}\``, `📻 Audio Specs: \`${this.mdEscape(technicalParts.join(' | '))}\``)]
        : []),
      ...(session.extracted.lyricsHint
        ? [this.tr(lang, `📝 متن شعر: همراه با فایل شناسایی شد ✅`, `📝 Lyrics: Embedded in audio tag ✅`)]
        : []),
      (() => {
        const parts: string[] = [];
        if (session.extracted.album) parts.push(this.mdEscape(session.extracted.album));
        if (session.extracted.albumEn) parts.push(this.mdEscape(session.extracted.albumEn));
        if (parts.length > 0) {
          return this.tr(lang, `💿 آلبوم: *${parts.join(' | ')}*`, `💿 Album: *${parts.join(' | ')}*`);
        }
        if (session.extracted.albumCleared) {
          return this.tr(lang, `💿 آلبوم: حذف‌شده (با تأیید شما)`, `💿 Album: Deleted (confirmed)`);
        }
        return this.tr(lang, `💿 آلبوم: ندارد`, `💿 Album: None`);
      })(),
      ...(isBatchFix
        ? []
        : [
            this.tr(lang, `📂 پلی‌لیست‌ها: ${playlistLabel}`, `📂 Playlists: ${playlistLabel}`),
            this.tr(lang, `🏷 سبک‌ها: ${genresLabel}`, `🏷 Genres: ${genresLabel}`),
          ]),
      this.tr(lang, `🖼 کاور: ${coverLabel}`, `🖼 Cover: ${coverLabel}`),
    ];

    if (suggestions.length > 0) {
      lines.push('');
      lines.push(
        this.tr(
          lang,
          '💡 *مداح‌های مشابه موجود در سایت* (برای یکپارچگی نام روی یکی بزنید):',
          '💡 *Similar existing artists* (tap to unify artist name):',
        ),
      );
    }

    if (session.duplicateBlocked && session.duplicateMatches && session.duplicateMatches.length > 0) {
      lines.push('');
      lines.push(
        this.tr(
          lang,
          '⛔ *اثر تکراری شناسایی شد — انتشار مسدود است!*',
          '⛔ *Duplicate track detected — publishing is blocked!*',
        ),
      );
      for (const m of session.duplicateMatches) {
        lines.push(`• ${this.mdEscape(m.title)} — ${this.mdEscape(m.artist)}`);
        lines.push(`  \`${this.mdEscape(m.path)}\``);
      }
      lines.push(
        this.tr(
          lang,
          '\nبرای ادامه باید عنوان یا نام مداح را اصلاح کنید یا آپلود را لغو کنید.',
          '\nEdit the title or artist to continue, or cancel this upload.',
        ),
      );
    } else {
      lines.push('');
      lines.push(
        isBatchFix
          ? this.tr(lang, 'اطلاعات تکمیل شد؟ روی ذخیره بزنید تا به صف گروهی برگردید:', 'Ready to save this track back to the batch queue?')
          : this.tr(lang, 'آیا مایل به انتشار این نوا در خیمه هستید؟', 'Do you want to publish this track to Khime?'),
      );
    }

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];

    // Hard-block: ONLY show confirm button when NOT a strict duplicate!
    if (!session.duplicateBlocked) {
      keyboard.push([
        {
          text: isBatchFix
            ? this.tr(lang, '✅ ذخیره و بازگشت به صف', '✅ Save & Back to Batch')
            : this.tr(lang, '✅ تأیید و انتشار', '✅ Confirm & Publish'),
          callback_data: 'up:confirm',
        },
      ]);
    }

    // One-tap canonical artist match buttons
    if (suggestions.length > 0) {
      for (let i = 0; i < suggestions.length; i += 2) {
        keyboard.push(
          suggestions.slice(i, i + 2).map((name, off) => ({
            text: `✨ ${name}`,
            callback_data: `up:artist:pick:${i + off}`,
          })),
        );
      }
    }

    keyboard.push([
      { text: this.tr(lang, '✏️ ویرایش عنوان', '✏️ Edit Title'), callback_data: 'up:edit:title' },
      { text: this.tr(lang, '🎙 ویرایش مداح', '🎙 Edit Artist'), callback_data: 'up:edit:artist' },
    ]);
    keyboard.push([
      { text: this.tr(lang, '🖼 ویرایش کاور', '🖼 Edit Cover'), callback_data: 'up:edit:cover' },
      ...(isBatchFix
        ? []
        : [{ text: this.tr(lang, '📂 تغییر پلی‌لیست', '📂 Edit Playlists'), callback_data: 'up:edit:pl' }]),
    ]);
    if (!isBatchFix) {
      keyboard.push([
        { text: this.tr(lang, '💿 ویرایش / حذف آلبوم', '💿 Edit / Clear Album'), callback_data: 'up:edit:album' },
        { text: this.tr(lang, '🏷 تغییر سبک‌ها', '🏷 Edit Genres'), callback_data: 'up:edit:gn' },
      ]);
      keyboard.push([
        { text: this.tr(lang, '❌ لغو آپلود', '❌ Cancel Upload'), callback_data: 'up:cancel' },
      ]);
    } else {
      keyboard.push([
        { text: this.tr(lang, '💿 ویرایش / حذف آلبوم', '💿 Edit / Clear Album'), callback_data: 'up:edit:album' },
        { text: this.tr(lang, '🗑 حذف این ترک از صف', '🗑 Remove from Batch'), callback_data: 'up:batch:remove' },
      ]);
      keyboard.push([
        { text: this.tr(lang, '↩ بازگشت به صف گروهی', '↩ Back to Batch'), callback_data: 'up:cancel' },
      ]);
    }

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId || session.previewMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: keyboard },
    });

    session.previewMessageId = msgId;
    session.activeMessageId = msgId;
    session.editingField = null;
    this.uploadSessions.set(sessionKey, session);
  }

  private async promptTextEditField(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
    field: 'title' | 'artist' | 'album',
  ): Promise<void> {
    const lang = session.lang;
    const copyableTitle = session.extracted.titleSuggested || session.extracted.title;
    const currentAlbumParts = [session.extracted.album, session.extracted.albumEn].filter(Boolean).join(' | ');
    const text =
      field === 'title'
        ? this.tr(
            lang,
            `✏️ *ویرایش عنوان فارسی اثر*\n` +
              (session.extracted.titleSuggestedFromTranslation
                ? `عنوان پیشنهادی فارسی (ترجمه هوشمند — برای کپی و اصلاح لمس کنید):\n`
                : `عنوان پیشنهادی (برای کپی و اصلاح لمس کنید):\n`) +
              `\`${this.mdEscape(copyableTitle)}\`` +
              (session.extracted.titleSuggestedOriginalEn
                ? `\n📄 عنوان انگلیسی فایل: \`${this.mdEscape(session.extracted.titleSuggestedOriginalEn)}\``
                : '') +
              (session.extracted.titleEn &&
              session.extracted.titleEn !== session.extracted.titleSuggestedOriginalEn
                ? `\n🌐 عنوان انگلیسی (متادیتای ID3 برای لیریکس): \`${this.mdEscape(session.extracted.titleEn)}\``
                : session.extracted.titleEn
                  ? `\n🌐 این عنوان انگلیسی برای یافتن لیریکس حفظ می‌شود.`
                  : '') +
              `\n\nعنوان فارسی جدید را تایپ و ارسال کنید:`,
            `✏️ *Edit Track Title*\n` +
              (session.extracted.titleSuggestedFromTranslation
                ? `Suggested Persian title (smart translation — tap to copy & edit):\n`
                : `Suggested (tap to copy & edit):\n`) +
              `\`${this.mdEscape(copyableTitle)}\`` +
              (session.extracted.titleSuggestedOriginalEn
                ? `\n📄 Original English filename title: \`${this.mdEscape(session.extracted.titleSuggestedOriginalEn)}\``
                : '') +
              (session.extracted.titleEn
                ? `\n🌐 English (ID3): \`${this.mdEscape(session.extracted.titleEn)}\``
                : '') +
              `\n\nType and send the new title:`,
          )
        : field === 'album'
          ? this.tr(
              lang,
              `💿 *ویرایش آلبوم (دوزبانه)*\nمقدار فعلی: ${currentAlbumParts ? `\`${this.mdEscape(currentAlbumParts)}\`` : 'ندارد'}\n\nنام آلبوم را به شکل \`نام فارسی | English Name\` یا تک‌نام ارسال کنید.\nبرای حذف کامل آلبوم روی دکمه «حذف آلبوم» بزنید:`,
              `💿 *Edit Album (Bilingual)*\nCurrent: ${currentAlbumParts ? `\`${this.mdEscape(currentAlbumParts)}\`` : 'None'}\n\nSend \`Persian Name | English Name\` or a single name, or tap "Delete Album":`,
            )
          : this.tr(
              lang,
              `🎙 *ویرایش نام مداح / هنرمند*\nمقدار فعلی: \`${this.mdEscape(session.extracted.artist)}\`\n\nنام جدید را تایپ و ارسال کنید:`,
              `🎙 *Edit Artist Name*\nCurrent: \`${this.mdEscape(session.extracted.artist)}\`\n\nType and send the new artist name:`,
            );

    const rows: Array<Array<{ text: string; callback_data: string }>> = [];
    if (field === 'album' && (session.extracted.album || session.extracted.albumEn)) {
      rows.push([
        { text: this.tr(lang, '🗑 حذف آلبوم', '🗑 Delete Album'), callback_data: 'up:album:clear' },
      ]);
    }
    rows.push([
      { text: this.tr(lang, '↩ بازگشت', '↩ Back'), callback_data: 'up:skip' },
      { text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' },
    ]);

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    session.activeMessageId = msgId;
    this.uploadSessions.set(sessionKey, session);
  }

  private async promptCoverUploadStep(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    const lang = session.lang;
    const text = this.tr(
      lang,
      `🖼 *تصویر کاور اثر*\n\n🎵 *${this.mdEscape(session.extracted.title)}* — ${this.mdEscape(session.extracted.artist)}\n` +
        (session.extracted.hasCover
          ? `کاور فعلی ثبت شده است. برای جایگزینی یک عکس (Photo یا فایل JPG/PNG/WebP) ارسال کنید:`
          : `این نوا کاور ندارد! لطفاً یک عکس (Photo یا فایل JPG/PNG/WebP) بفرستید تا به‌عنوان کاور روی سایت ثبت شود، یا روی «بدون کاور» بزنید:`),
      `🖼 *Track Cover Image*\n\n🎵 *${this.mdEscape(session.extracted.title)}* — ${this.mdEscape(session.extracted.artist)}\n` +
        (session.extracted.hasCover
          ? `A cover is already set. Send a photo or image file (JPG/PNG/WebP) to replace it:`
          : `This track has no cover image! Send a photo or image file (JPG/PNG/WebP), or tap "Skip / No cover":`),
    );

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '⏭ رد کردن / بدون کاور', '⏭ Skip / No cover'), callback_data: 'up:skip' },
            { text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' },
          ],
        ],
      },
    });
    session.activeMessageId = msgId;
    this.uploadSessions.set(sessionKey, session);
  }

  private async promptCurrentUploadStep(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    const step = session.missingSteps[session.stepIndex];
    if (!step) {
      await this.sendUploadPreviewConfirmation(token, session, sessionKey);
      return;
    }

    if (step === 'titleConfirm') {
      const lang = session.lang;
      const suggested = session.extracted.titleSuggested || session.extracted.title;
      const isSmartTranslated = Boolean(session.extracted.titleSuggestedFromTranslation);
      const originalEn = session.extracted.titleSuggestedOriginalEn;
      const text = isSmartTranslated
        ? this.tr(
            lang,
            `✨ *عنوان پیشنهادی فارسی (ترجمه هوشمند)*\n\n` +
              `نام فایل به زبان انگلیسی است و به‌صورت هوشمند به فارسی ترجمه شد:\n\n` +
              `عنوان پیشنهادی (برای کپی و اصلاح لمس کنید):\n\`${this.mdEscape(suggested)}\`\n` +
              (originalEn
                ? `\n📄 عنوان انگلیسی فایل: \`${this.mdEscape(originalEn)}\`\n`
                : '') +
              (session.extracted.titleEn && session.extracted.titleEn !== originalEn
                ? `🌐 عنوان انگلیسی متادیتا (برای یافتن لیریکس): \`${this.mdEscape(session.extracted.titleEn)}\`\n`
                : session.extracted.titleEn
                  ? `🌐 عنوان انگلیسی برای یافتن لیریکس دست‌نخورده حفظ می‌شود.\n`
                  : '') +
              `\nآیا این عنوان پیشنهادی مورد تأیید است؟`,
            `✨ *Suggested Persian Title (Smart Translation)*\n\n` +
              `The filename title is completely in English and was translated intelligently to Persian:\n\n` +
              `Suggested (tap to copy & edit):\n\`${this.mdEscape(suggested)}\`\n` +
              (originalEn
                ? `\n📄 English filename title: \`${this.mdEscape(originalEn)}\`\n`
                : '') +
              (session.extracted.titleEn
                ? `🌐 English title preserved for lyrics lookup.\n`
                : '') +
              `\nConfirm this suggested title?`,
          )
        : this.tr(
            lang,
            `🎵 *تأیید عنوان فارسی استخراج‌شده از نام فایل*\n\n` +
              `عنوان پیشنهادی (برای کپی و اصلاح لمس کنید):\n\`${this.mdEscape(suggested)}\`\n` +
              (session.extracted.titleEn
                ? `\n🌐 عنوان انگلیسی متادیتا (برای یافتن لیریکس): \`${this.mdEscape(session.extracted.titleEn)}\`\n`
                : '') +
              `\nآیا این عنوان فارسی مورد تأیید است؟`,
            `🎵 *Confirm Persian Title extracted from filename*\n\n` +
              `Suggested (tap to copy & edit):\n\`${this.mdEscape(suggested)}\`\n` +
              (session.extracted.titleEn
                ? `\n🌐 English metadata title (used for lyrics): \`${this.mdEscape(session.extracted.titleEn)}\`\n`
                : '') +
              `\nConfirm this title?`,
          );
      const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
        text,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: isSmartTranslated
                  ? this.tr(lang, '✅ تأیید عنوان پیشنهادی', '✅ Confirm Suggested')
                  : this.tr(lang, '✅ تأیید عنوان', '✅ Confirm Title'),
                callback_data: 'up:title:ok',
              },
              { text: this.tr(lang, '✏️ کپی و ویرایش', '✏️ Copy & Edit'), callback_data: 'up:edit:title' },
            ],
            [{ text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' }],
          ],
        },
      });
      session.activeMessageId = msgId;
      this.uploadSessions.set(sessionKey, session);
      return;
    }

    if (step === 'album') {
      const lang = session.lang;
      const albumDisplay = [session.extracted.album, session.extracted.albumEn].filter(Boolean).join(' | ');
      const text = this.tr(
        lang,
        `💿 *آلبوم شناسایی‌شده در فایل*\n\nآلبوم: \`${this.mdEscape(albumDisplay)}\`\n\nآیا این آلبوم حذف شود یا نگه داشته شود؟ (بدون تأیید شما حذف نمی‌شود)`,
        `💿 *Detected Album Metadata*\n\nAlbum: \`${this.mdEscape(albumDisplay)}\`\n\nKeep or delete this album? (Never auto-deleted)`,
      );
      const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
        text,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: this.tr(lang, '✅ نگه داشتن آلبوم', '✅ Keep Album'), callback_data: 'up:album:keep' },
              { text: this.tr(lang, '🗑 حذف آلبوم', '🗑 Delete Album'), callback_data: 'up:album:clear' },
            ],
            [
              { text: this.tr(lang, '✏️ ویرایش (فارسی | English)', '✏️ Edit Album'), callback_data: 'up:edit:album' },
              { text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' },
            ],
          ],
        },
      });
      session.activeMessageId = msgId;
      this.uploadSessions.set(sessionKey, session);
      return;
    }

    if (step === 'genreConfirm') {
      const lang = session.lang;
      const genresDisplay = session.extracted.genres.join(lang === 'en' ? ', ' : '، ');
      const text = this.tr(
        lang,
        `🏷 *سبک‌های شناسایی‌شده در فایل*\n\nسبک‌ها: \`${this.mdEscape(genresDisplay)}\`\n\nآیا این سبک‌ها حذف شوند یا نگه داشته شوند؟`,
        `🏷 *Detected Genres*\n\nGenres: \`${this.mdEscape(genresDisplay)}\`\n\nKeep or delete these genres?`,
      );
      const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
        text,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: this.tr(lang, '✅ نگه داشتن سبک‌ها', '✅ Keep Genres'), callback_data: 'up:gn:keep' },
              { text: this.tr(lang, '🗑 حذف سبک‌ها', '🗑 Delete Genres'), callback_data: 'up:gnone' },
            ],
            [
              { text: this.tr(lang, '✏️ تغییر / انتخاب سبک‌ها', '✏️ Edit Genres'), callback_data: 'up:edit:gn' },
              { text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' },
            ],
          ],
        },
      });
      session.activeMessageId = msgId;
      this.uploadSessions.set(sessionKey, session);
      return;
    }

    if (step === 'cover') {
      await this.promptCoverUploadStep(token, session, sessionKey);
      return;
    }
    if (step === 'playlist') {
      await this.promptPlaylistPicker(token, session, sessionKey);
      return;
    }
    if (step === 'genres') {
      await this.promptGenrePicker(token, session, sessionKey);
      return;
    }

    const lang = session.lang;
    const isNeedsPersian = session.extracted.needsPersianTitle || (session.extracted.titleEn && isBlankOrUnknown(session.extracted.title, 'title', session.originalName));
    const unavailableReason = session.extracted.titleTranslationUnavailableReason;
    const unavailableNoteFa =
      unavailableReason === 'missing_key'
        ? `⚠️ ترجمه هوشمند فعال نیست (کلید \`GEMINI_API_KEY\` روی سرور تنظیم نشده است).\n`
        : unavailableReason === 'disabled'
          ? `ℹ️ ترجمه هوشمند در پنل مدیریت غیرفعال است.\n`
          : unavailableReason === 'timeout'
            ? `⚠️ مهلت انتظار ترجمه هوشمند به پایان رسید.\n`
            : unavailableReason
              ? `⚠️ ترجمه هوشمند موقتاً در دسترس نبود.\n`
              : '';
    const unavailableNoteEn =
      unavailableReason === 'missing_key'
        ? `⚠️ Smart translation is unavailable (\`GEMINI_API_KEY\` is not configured on the server).\n`
        : unavailableReason === 'disabled'
          ? `ℹ️ Smart translation is disabled in the admin panel.\n`
          : unavailableReason === 'timeout'
            ? `⚠️ Smart translation timed out.\n`
            : unavailableReason
              ? `⚠️ Smart translation was temporarily unavailable.\n`
              : '';
    const promptText =
      step === 'title'
        ? isNeedsPersian
          ? this.tr(
              lang,
              `🎵 *عنوان فارسی اثر الزامی است*\n` +
                unavailableNoteFa +
                (session.extracted.titleSuggestedOriginalEn
                  ? `📄 عنوان انگلیسی فایل (برای کپی لمس کنید): \`${this.mdEscape(session.extracted.titleSuggestedOriginalEn)}\`\n`
                  : '') +
                (session.extracted.titleEn &&
                session.extracted.titleEn !== session.extracted.titleSuggestedOriginalEn
                  ? `🌐 عنوان انگلیسی شناسایی‌شده در تگ: \`${this.mdEscape(session.extracted.titleEn)}\`\n`
                  : '') +
                `فایل: \`${this.mdEscape(session.originalName)}\`\n\n` +
                `لطفاً عنوان فارسی این اثر را تایپ و ارسال کنید:`,
              `🎵 *Persian Title is required*\n` +
                unavailableNoteEn +
                (session.extracted.titleSuggestedOriginalEn
                  ? `📄 English filename title (tap to copy): \`${this.mdEscape(session.extracted.titleSuggestedOriginalEn)}\`\n`
                  : '') +
                (session.extracted.titleEn &&
                session.extracted.titleEn !== session.extracted.titleSuggestedOriginalEn
                  ? `🌐 English Title in tag: \`${this.mdEscape(session.extracted.titleEn)}\`\n`
                  : '') +
                `File: \`${this.mdEscape(session.originalName)}\`\n\n` +
                `Please type the Persian title for this track:`,
            )
          : this.tr(
              lang,
              `🎵 *نام اثر / عنوان* مشخص نیست\nفایل: \`${this.mdEscape(session.originalName)}\`\n\nلطفاً عنوان را تایپ و ارسال کنید، یا روی رد کردن بزنید:`,
              `🎵 *Track Title* is missing\nFile: \`${this.mdEscape(session.originalName)}\`\n\nPlease type the title, or tap Skip:`,
            )
        : this.tr(
            lang,
            `🎙 *نام مداح / هنرمند* مشخص نیست\n\nلطفاً نام را تایپ و ارسال کنید، یا روی رد کردن بزنید:`,
            `🎙 *Artist Name* is missing\n\nPlease type the artist name, or tap Skip:`,
          );

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
      text: promptText,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '⏭ رد کردن', '⏭ Skip'), callback_data: 'up:skip' },
            { text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' },
          ],
        ],
      },
    });
    session.activeMessageId = msgId;
    this.uploadSessions.set(sessionKey, session);
  }

  private async promptPlaylistPicker(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    const lang = session.lang;
    const pls = session.playlistOptions;
    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(pls.length / pageSize));
    const page = Math.min(Math.max(0, session.playlistPage || 0), totalPages - 1);
    session.playlistPage = page;

    const selectedSet = new Set(session.selectedPlaylists || []);
    const start = page * pageSize;
    const slice = pls.slice(start, start + pageSize);
    const rows: Array<Array<{ text: string; callback_data: string }>> = [];

    for (let i = 0; i < slice.length; i += 2) {
      rows.push(
        slice.slice(i, i + 2).map((name, offset) => {
          const idx = start + i + offset;
          const isSelected = selectedSet.has(name);
          return {
            text: `${isSelected ? '✅ ' : '▫️ '}${name}`,
            callback_data: `up:pltog:${idx}`,
          };
        }),
      );
    }

    if (totalPages > 1) {
      const navRow: Array<{ text: string; callback_data: string }> = [];
      if (page > 0) {
        navRow.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `up:plpage:${page - 1}` });
      }
      if (page < totalPages - 1) {
        navRow.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `up:plpage:${page + 1}` });
      }
      if (navRow.length > 0) rows.push(navRow);
    }

    rows.push([
      {
        text: this.tr(
          lang,
          `✅ ادامه (${selectedSet.size})`,
          `✅ Done (${selectedSet.size})`,
        ),
        callback_data: 'up:pldone',
      },
      {
        text: this.tr(lang, '⏭ بدون پلی‌لیست', '⏭ No playlist'),
        callback_data: 'up:plnone',
      },
    ]);
    rows.push([{ text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' }]);

    const selectedPreview = selectedSet.size
      ? this.mdEscape([...selectedSet].join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'هیچ‌کدام', 'None yet');

    const header = this.tr(
      lang,
      `📂 *انتخاب پلی‌لیست‌ها (چندانتخابی)* — مطابق استودیو پنل ادمین\n\n🎵 *${this.mdEscape(session.extracted.title)}* — ${this.mdEscape(session.extracted.artist)}\nانتخاب‌شده: *${selectedPreview}*\n` +
        (pls.length > 0
          ? `می‌توانید چند پلی‌لیست را تیک بزنید و سپس روی *ادامه* بزنید:${totalPages > 1 ? `\n_(صفحه ${page + 1} از ${totalPages})_` : ''}`
          : `هیچ پلی‌لیستی در سرور ثبت نشده است. برای ادامه «بدون پلی‌لیست» را بزنید.`),
      `📂 *Select Playlists (Multi-select)* — synced with Admin Studio\n\n🎵 *${this.mdEscape(session.extracted.title)}* — ${this.mdEscape(session.extracted.artist)}\nSelected: *${selectedPreview}*\n` +
        (pls.length > 0
          ? `Tap one or more playlists and press *Done*:${totalPages > 1 ? `\n_(Page ${page + 1} of ${totalPages})_` : ''}`
          : `No existing playlists found. Tap "No playlist" to continue.`),
    );

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
      text: header,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    session.activeMessageId = msgId;
    this.uploadSessions.set(sessionKey, session);
  }

  private async promptGenrePicker(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    const lang = session.lang;
    const genres = session.genreOptions;
    const pageSize = 12;
    const totalPages = Math.max(1, Math.ceil(genres.length / pageSize));
    const page = Math.min(Math.max(0, session.genrePage || 0), totalPages - 1);
    session.genrePage = page;

    const selectedSet = new Set(session.selectedGenres);
    const start = page * pageSize;
    const slice = genres.slice(start, start + pageSize);
    const rows: Array<Array<{ text: string; callback_data: string }>> = [];

    for (let i = 0; i < slice.length; i += 2) {
      rows.push(
        slice.slice(i, i + 2).map((g, offset) => {
          const idx = start + i + offset;
          return {
            text: `${selectedSet.has(g) ? '✅ ' : '▫️ '}${g}`,
            callback_data: `up:gtog:${idx}`,
          };
        }),
      );
    }

    if (totalPages > 1) {
      const navRow: Array<{ text: string; callback_data: string }> = [];
      if (page > 0) {
        navRow.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `up:gpage:${page - 1}` });
      }
      if (page < totalPages - 1) {
        navRow.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `up:gpage:${page + 1}` });
      }
      if (navRow.length > 0) rows.push(navRow);
    }

    rows.push([
      {
        text: this.tr(
          lang,
          `✅ ادامه (${session.selectedGenres.length})`,
          `✅ Done (${session.selectedGenres.length})`,
        ),
        callback_data: 'up:gdone',
      },
      {
        text: this.tr(lang, '⏭ بدون سبک', '⏭ No genres'),
        callback_data: 'up:gnone',
      },
    ]);
    rows.push([{ text: this.tr(lang, '❌ لغو', '❌ Cancel'), callback_data: 'up:cancel' }]);

    const selectedPreview = session.selectedGenres.length
      ? this.mdEscape(session.selectedGenres.join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'هیچ‌کدام', 'None yet');

    const header = this.tr(
      lang,
      `🏷 *انتخاب سبک‌ها (چندانتخابی)* (۲ از ۲)\n\nسبک‌های انتخاب‌شده: *${selectedPreview}*\nمی‌توانید چند سبک را تیک بزنید (یا نام سبک را تایپ و ارسال کنید) و سپس روی *ادامه* بزنید:`,
      `🏷 *Select Genres (Multi-select)* (2 of 2)\n\nSelected: *${selectedPreview}*\nTap multiple genres (or type comma-separated names) and then tap *Done*:`,
    );

    const msgId = await this.editOrSendMessage(token, session.chatId, session.activeMessageId, {
      text: header,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    session.activeMessageId = msgId;
    this.uploadSessions.set(sessionKey, session);
  }

  private async finishCurrentWizardStep(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
  ): Promise<void> {
    session.editingField = null;
    if (session.returnToPreview) {
      await this.sendUploadPreviewConfirmation(token, session, sessionKey);
      return;
    }
    session.stepIndex += 1;
    if (session.stepIndex < session.missingSteps.length) {
      await this.promptCurrentUploadStep(token, session, sessionKey);
      return;
    }
    await this.sendUploadPreviewConfirmation(token, session, sessionKey);
  }

  private async advanceUploadStep(
    token: string,
    session: PendingUploadSession,
    sessionKey: string,
    value: string | null,
  ): Promise<void> {
    const step = session.editingField || session.missingSteps[session.stepIndex];
    if (session.awaitingConfirm) return;

    if (value !== null && value.trim()) {
      const clean = value.trim();
      if (step === 'title' || step === 'titleConfirm') {
        session.extracted.title = clean;
        session.extracted.titleSuggested = clean;
        session.extracted.titleSuggestedFromTranslation = false;
        session.extracted.needsPersianTitle = false;
      } else if (step === 'artist') {
        session.extracted.artist = clean;
      } else if (step === 'album') {
        const parsedAlbum = splitBilingualAlbum(clean);
        session.extracted.album = parsedAlbum.album || '';
        session.extracted.albumEn = parsedAlbum.albumEn;
        session.extracted.albumCleared = false;
      } else if (step === 'genres' || step === 'genreConfirm') {
        const typed = clean
          .split(/[،,]/)
          .map((g) => g.trim())
          .filter(Boolean);
        session.selectedGenres = [...new Set([...session.selectedGenres, ...typed])];
        session.extracted.genres = [...session.selectedGenres];
      } else if (step === 'playlist') {
        const exact = session.playlistOptions.find(
          (p) => normalizeMatchText(p) === normalizeMatchText(clean),
        );
        if (!exact) {
          await this.sendText(
            token,
            session.chatId,
            this.tr(
              session.lang,
              `⚠️ پلی‌لیست «${this.mdEscape(clean)}» در لیست موجود نیست. لطفاً از دکمه‌ها انتخاب کنید یا «بدون پلی‌لیست» را بزنید.`,
              `⚠️ Playlist "${this.mdEscape(clean)}" does not exist. Please pick one from the buttons or tap "No playlist".`,
            ),
          );
          await this.promptPlaylistPicker(token, session, sessionKey);
          return;
        }
        session.selectedPlaylists = [...new Set([...(session.selectedPlaylists || []), exact])];
        session.extracted.playlist = session.selectedPlaylists[0] || '';
      }
    } else if (step === 'genres') {
      session.selectedGenres = [];
      session.extracted.genres = [];
    } else if (step === 'playlist') {
      session.selectedPlaylists = [];
      session.extracted.playlist = '';
    }

    await this.finishCurrentWizardStep(token, session, sessionKey);
  }

  private sortBatchItemsByTrackOrder(items: BatchUploadItem[]): void {
    if (items.length < 2) return;
    // Assign canonical group index using sameArtistAlbumGroup so comparator is strictly transitive
    // even across honorifics ("حاج مهدی رسولی" vs "مهدی رسولی") or bilingual album names.
    const groupRep: number[] = [];
    const itemGroup = new Map<BatchUploadItem, number>();
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      let matchedGroup = -1;
      for (let g = 0; g < groupRep.length; g += 1) {
        if (sameArtistAlbumGroup(it, items[groupRep[g]])) {
          matchedGroup = g;
          break;
        }
      }
      if (matchedGroup < 0) {
        matchedGroup = groupRep.length;
        groupRep.push(i);
      }
      itemGroup.set(it, matchedGroup);
    }
    items.sort((a, b) => {
      const ga = itemGroup.get(a) ?? 0;
      const gb = itemGroup.get(b) ?? 0;
      if (ga !== gb) return ga - gb;
      return compareByTrackOrder(a, b);
    });
  }

  private async attachTrackToSuggestionsPlaylists(
    relativePath: string,
    targetEntries: PlaylistOption[],
    uploadedTrack?: Record<string, unknown>,
  ): Promise<void> {
    if (targetEntries.length === 0) return;
    try {
      const rawCfg = (await this.deps.store.loadAppDocument<Record<string, unknown>>('suggestions_config')) || {};
      const list = Array.isArray(rawCfg.customDailyPlaylists)
        ? rawCfg.customDailyPlaylists.map((p) => ({ ...(p as Record<string, unknown>) }))
        : [];
      let changed = false;

      // Build track lookup including the freshly published track so album sorting sees latest metadata
      const trackByPath = new Map<string, Record<string, unknown>>();
      for (const t of this.deps.getMusicIndex()) {
        const p = String(t.path || '').trim();
        if (p) trackByPath.set(p, t);
      }
      if (uploadedTrack) {
        trackByPath.set(relativePath, uploadedTrack);
      }
      const refTrack = uploadedTrack || trackByPath.get(relativePath);
      const refHasAlbumAndTrack = Boolean(
        refTrack &&
          (String(refTrack.album || '').trim() || String(refTrack.albumEn || '').trim()),
      );

      for (const entry of targetEntries) {
        const matchId = entry.curatedId || entry.id;
        if (!matchId) continue;
        const targetIdx = list.findIndex((p) => String(p.id || '') === matchId);
        if (targetIdx >= 0) {
          const curPaths = Array.isArray(list[targetIdx].paths)
            ? [...(list[targetIdx].paths as string[])]
            : [];
          if (!curPaths.includes(relativePath)) {
            if (refHasAlbumAndTrack) {
              curPaths.push(relativePath);
            } else {
              curPaths.unshift(relativePath);
            }
            changed = true;
          }
          if (refTrack && refHasAlbumAndTrack) {
            const matchesRef = (p: string) => {
              const t = trackByPath.get(p);
              return t ? sameArtistAlbumGroup(t, refTrack) : false;
            };
            const groupHasTrackNum = curPaths.some((p) => {
              if (!matchesRef(p)) return false;
              const t = trackByPath.get(p);
              return parseTrackPosition(t).trackNo != null;
            });
            if (groupHasTrackNum) {
              const reordered = sortGroupSlotsInPlace(curPaths, matchesRef, (pa, pb) =>
                compareByTrackOrder(trackByPath.get(pa) || { path: pa }, trackByPath.get(pb) || { path: pb }),
              );
              if (reordered) changed = true;
            }
          }
          list[targetIdx].paths = curPaths;
        } else if (entry.kind === 'curated') {
          list.push({
            id: matchId,
            name: entry.name,
            genres: [],
            paths: [relativePath],
            showOnHome: false,
            visible: true,
          });
          changed = true;
        }
      }

      if (changed) {
        const nextBust = Number(rawCfg.cacheBustNonce || 0) + 1;
        await this.deps.store.saveAppDocument('suggestions_config', {
          ...rawCfg,
          cacheBustNonce: nextBust,
          customDailyPlaylists: list,
        });
      }
    } catch {
      /* best effort attach to suggestions_config */
    }
  }

  private async publishTrackToLibrary(opts: {
    tempFilePath: string;
    originalName: string;
    ext: string;
    title: string;
    titleEn?: string;
    artist: string;
    album?: string;
    albumEn?: string;
    albumCleared?: boolean;
    selectedPlaylists: string[];
    genres: string[];
    customCoverTempPath?: string;
    customCoverExt?: string;
    actorLabel: string;
    lang: 'fa' | 'en';
    created_date?: string | null;
    createdDate?: number | null;
    createdAt?: number | null;
    format?: string;
    bitrate?: number | null;
    sampleRate?: number | null;
    channels?: number | null;
    trackNo?: number | null;
    trackTotal?: number | null;
    trackLabel?: string | null;
    discNo?: number | null;
    lyricsHint?: string | null;
  }): Promise<{
    ok: boolean;
    blockedDuplicate?: boolean;
    duplicateMatches?: Array<{ title: string; artist: string; path: string }>;
    relativePath?: string;
    track?: Record<string, unknown>;
    shareCode?: string;
    resolvedPlaylists?: string[];
    hasCover?: boolean;
    error?: string;
  }> {
    const lang = opts.lang;
    try {
      // Server-side hard-block duplicate guard
      const dups = findStrictDuplicateTracks(opts.title, opts.artist, this.deps.getMusicIndex());
      if (dups.length > 0) {
        return { ok: false, blockedDuplicate: true, duplicateMatches: dups };
      }

      const mergedPlaylists = await this.listAllPlaylistsMerged();
      const requestedNames = [...new Set(opts.selectedPlaylists.map((p) => String(p || '').trim()).filter(Boolean))];
      const matchedEntries: PlaylistOption[] = [];
      for (const reqName of requestedNames) {
        const found = mergedPlaylists.find(
          (p) => normalizeMatchText(p.name) === normalizeMatchText(reqName) || p.id === reqName,
        );
        if (found) matchedEntries.push(found);
      }

      const primaryFolderEntry = matchedEntries.find((e) => e.kind === 'folder' && e.folderName);
      const relDir = primaryFolderEntry?.folderName
        ? `Playlists/${primaryFolderEntry.folderName}`
        : 'Singles';

      const destDir = path.join(this.deps.storageDir, relDir);
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }

      const cleanBase =
        sanitizeSafeSegment(opts.title || path.basename(opts.originalName, opts.ext)) || 'track';
      const finalFileName = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}_${cleanBase}${opts.ext}`;
      const destPath = path.join(destDir, finalFileName);
      fs.copyFileSync(opts.tempFilePath, destPath);
      try {
        if (fs.existsSync(opts.tempFilePath)) fs.unlinkSync(opts.tempFilePath);
      } catch {
        /* ignore */
      }

      // Persist optimized custom cover: BOTH visually-lossless .cover.webp sidecar AND MozJPEG embed tag
      let savedCustomCover = false;
      if (opts.customCoverTempPath && fs.existsSync(opts.customCoverTempPath)) {
        try {
          const opt = await writeOptimizedTrackSidecar(destPath, opts.customCoverTempPath);
          savedCustomCover = true;
          if (canEmbedMetadataInFile(destPath)) {
            await embedTrackCoverInFile(destPath, opt.result.embedJpegBuffer, '.jpg').catch(() => {});
          }
        } catch {
          /* sidecar/embed best effort */
        } finally {
          try {
            if (fs.existsSync(opts.customCoverTempPath)) fs.unlinkSync(opts.customCoverTempPath);
          } catch {
            /* ignore */
          }
        }
      } else {
        await ensureOptimizedTrackSidecarFromAudio(destPath).catch(() => false);
      }

      const relativePath = `${relDir}/${finalFileName}`.replace(/\\/g, '/');
      let track = await this.deps.indexSingleTrackFromFile(destPath, relativePath);

      const resolvedPlaylists = matchedEntries.map((e) => e.name);
      const primaryCategory = resolvedPlaylists[0] || '';
      const hasCover = Boolean(savedCustomCover || track.hasCover);

      const resolvedAlbum = opts.albumCleared ? '' : String(opts.album || '').trim();
      const resolvedAlbumEn = opts.albumCleared ? '' : String(opts.albumEn || '').trim();
      const parsedPos = parseTrackPosition({
        trackNo: opts.trackNo ?? (track.trackNo as number | null | undefined),
        trackTotal: opts.trackTotal ?? (track.trackTotal as number | null | undefined),
        trackLabel: opts.trackLabel ?? (track.trackLabel as string | null | undefined),
        discNo: opts.discNo ?? (track.discNo as number | null | undefined),
      });
      const metaPatch: TrackMetadataOverride = {
        title: opts.title,
        ...(opts.titleEn ? { titleEn: opts.titleEn } : {}),
        artist: opts.artist,
        artists: [opts.artist],
        ...(opts.albumCleared
          ? { album: '', albumEn: '' }
          : {
              ...(resolvedAlbum ? { album: resolvedAlbum } : {}),
              ...(resolvedAlbumEn ? { albumEn: resolvedAlbumEn } : {}),
            }),
        category: primaryCategory,
        genres: opts.genres.length > 0 ? opts.genres : [],
        ...(opts.created_date ? { created_date: opts.created_date } : {}),
        ...(opts.createdDate ? { createdDate: opts.createdDate } : {}),
        ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
        ...(opts.bitrate ? { bitrate: opts.bitrate } : {}),
        ...(opts.sampleRate ? { sampleRate: opts.sampleRate } : {}),
        ...(opts.channels ? { channels: opts.channels } : {}),
        ...(parsedPos.trackNo != null ? { trackNo: parsedPos.trackNo } : {}),
        ...(parsedPos.trackTotal != null ? { trackTotal: parsedPos.trackTotal } : {}),
        ...(parsedPos.trackLabel ? { trackLabel: parsedPos.trackLabel } : {}),
        ...(parsedPos.discNo != null ? { discNo: parsedPos.discNo } : {}),
        ...(opts.format ? { format: opts.format } : {}),
        ...(savedCustomCover ? { hasCover: true, coverBust: Date.now() } : {}),
      };

      await setTrackOverride(this.deps.store, relativePath, metaPatch);
      track = applyOverrideToTrack(track, metaPatch);
      if (opts.albumCleared) {
        track.album = '';
        delete track.albumEn;
      } else {
        if (resolvedAlbum) track.album = resolvedAlbum;
        if (resolvedAlbumEn) track.albumEn = resolvedAlbumEn;
      }
      track.category = primaryCategory;
      if (savedCustomCover) {
        track.hasCover = true;
        track.coverBust = metaPatch.coverBust;
      }
      await syncArtistsForSingleTrack(this.deps.store, track);

      // If lyricsHint was extracted from audio file tags and track doesn't have lyrics doc entry, save it atomically:
      if (opts.lyricsHint && opts.lyricsHint.trim()) {
        try {
          await mutateLyricsDoc(this.deps.store, (ldoc) => {
            const existing = ldoc.entries?.[relativePath];
            if (existing && existing.text?.trim()) {
              return { doc: ldoc, result: false, changed: false };
            }
            const now = Math.max(Date.now(), (existing?.updatedAt || 0) + 1);
            ldoc.entries = ldoc.entries || {};
            ldoc.entries[relativePath] = {
              text: opts.lyricsHint!.trim(),
              kind: 'plain',
              source: 'import',
              updatedBy: 'telegram-bot-id3',
              updatedAt: now,
              history: [{ username: 'telegram-bot-id3', at: now }],
            };
            return {
              doc: ldoc,
              result: true,
              verify: [{ key: relativePath, expectedUpdatedAt: now }],
            };
          });
        } catch {
          /* best effort auto-save lyrics */
        }
      }

      if (this.deps.onTrackIndexed) {
        await this.deps.onTrackIndexed(track, relativePath, destPath);
      }

      // Attach relativePath to ALL selected playlists in suggestions_config, keeping artist+album sorted by Track!
      await this.attachTrackToSuggestionsPlaylists(relativePath, matchedEntries, track);
      await bumpCatalogVersion(this.deps.store);
      const shareCode = await ensureTrackShareCode(this.deps.store, {
        ...track,
        path: relativePath,
        title: opts.title,
        artist: opts.artist,
        slug: buildTrackSeoSlug({ path: relativePath, title: opts.title, artist: opts.artist }),
      }).catch(() => '');
      invalidateSsrMetaCache();
      invalidateSitemapCache();

      const playlistLog = resolvedPlaylists.length
        ? resolvedPlaylists.join('، ')
        : this.tr(lang, 'بدون پلی‌لیست', 'No playlist');
      this.appendLog(
        'info',
        'upload',
        opts.actorLabel,
        `آپلود ترک «${opts.title}» (${opts.artist}) — ${playlistLog}`,
      );
      await this.saveConfig();

      return {
        ok: true,
        relativePath,
        track,
        ...(shareCode ? { shareCode } : {}),
        resolvedPlaylists,
        hasCover,
      };
    } catch (err) {
      return { ok: false, error: this.redact(err) };
    }
  }

  private async finalizeUploadSession(
    token: string,
    session: PendingUploadSession,
  ): Promise<void> {
    const lang = session.lang;
    const selectedPlaylists =
      session.selectedPlaylists && session.selectedPlaylists.length > 0
        ? session.selectedPlaylists
        : session.extracted.playlist
          ? [session.extracted.playlist]
          : [];

    const res = await this.publishTrackToLibrary({
      tempFilePath: session.tempFilePath,
      originalName: session.originalName,
      ext: session.ext,
      title: session.extracted.title,
      titleEn: session.extracted.titleEn,
      artist: session.extracted.artist,
      album: session.extracted.album,
      albumEn: session.extracted.albumEn,
      albumCleared: session.extracted.albumCleared,
      selectedPlaylists,
      genres: session.extracted.genres,
      customCoverTempPath: session.customCoverTempPath,
      customCoverExt: session.customCoverExt,
      actorLabel: session.actorLabel,
      lang,
      created_date: session.extracted.created_date,
      createdDate: session.extracted.createdDate,
      createdAt: session.extracted.createdAt,
      format: session.extracted.format,
      bitrate: session.extracted.bitrate,
      sampleRate: session.extracted.sampleRate,
      channels: session.extracted.channels,
      trackNo: session.extracted.trackNo,
      trackTotal: session.extracted.trackTotal,
      trackLabel: session.extracted.trackLabel,
      discNo: session.extracted.discNo,
      lyricsHint: session.extracted.lyricsHint,
    });

    if (!res.ok) {
      if (res.blockedDuplicate) {
        await this.sendText(
          token,
          session.chatId,
          this.tr(
            lang,
            `⛔ *انتشار مسدود شد:* اثر «${this.mdEscape(session.extracted.title)}» از *${this.mdEscape(session.extracted.artist)}* قبلاً در سایت ثبت شده است.`,
            `⛔ *Upload blocked:* "${this.mdEscape(session.extracted.title)}" by *${this.mdEscape(session.extracted.artist)}* already exists.`,
          ),
        );
        return;
      }
      this.appendLog('error', 'upload', session.actorLabel, `خطای ثبت ترک: ${res.error || 'unknown'}`);
      await this.saveConfig().catch(() => {});
      await this.sendText(
        token,
        session.chatId,
        this.tr(
          lang,
          `❌ خطا در ذخیره نهایی فایل: ${this.mdEscape(res.error || '')}`,
          `❌ Failed to publish track: ${this.mdEscape(res.error || '')}`,
        ),
      );
      return;
    }

    const seoSettings = await loadSeoSettings(this.deps.store).catch(() => null);
    const appBase = String(
      process.env.APP_URL || process.env.PUBLIC_URL || resolveSiteOrigin(null, seoSettings) || '',
    ).replace(/\/+$/, '');
    const relativePath = res.relativePath || '';
    const track = res.track || {};
    const canonicalSlug =
      (typeof track.slug === 'string' && track.slug.trim()) ||
      buildTrackSeoSlug({
        path: relativePath,
        title: session.extracted.title,
        artist: session.extracted.artist,
      });
    const shareCode =
      res.shareCode ||
      (await ensureTrackShareCode(this.deps.store, {
        ...track,
        path: relativePath,
        title: session.extracted.title,
        artist: session.extracted.artist,
        slug: canonicalSlug,
      }).catch(() => String(track.trackId || '')));
    const shareUrl =
      appBase && shareCode
        ? `\n🔗 ${this.tr(lang, 'لینک', 'Link')}: ${appBase}/s/${encodeURIComponent(shareCode)}`
        : '';

    const playlistLog = res.resolvedPlaylists && res.resolvedPlaylists.length
      ? res.resolvedPlaylists.join(lang === 'en' ? ', ' : '، ')
      : this.tr(lang, 'بدون پلی‌لیست', 'No playlist');
    const genresLine = session.extracted.genres.length
      ? this.tr(
          lang,
          `🏷 سبک‌ها: ${this.mdEscape(session.extracted.genres.join('، '))}`,
          `🏷 Genres: ${this.mdEscape(session.extracted.genres.join(', '))}`,
        )
      : this.tr(lang, '🏷 سبک‌ها: بدون سبک', '🏷 Genres: None');

    await this.sendText(
      token,
      session.chatId,
      [
        this.tr(lang, '✅ *آپلود نوا منتشر و تأیید شد.*', '✅ *Track upload confirmed and published.*'),
        '',
        this.tr(lang, `🎵 عنوان: ${this.mdEscape(session.extracted.title)}`, `🎵 Title: ${this.mdEscape(session.extracted.title)}`),
        ...(session.extracted.titleEn
          ? [this.tr(lang, `🌐 عنوان انگلیسی: ${this.mdEscape(session.extracted.titleEn)}`, `🌐 English Title: ${this.mdEscape(session.extracted.titleEn)}`)]
          : []),
        this.tr(lang, `🎙 مداح / هنرمند: ${this.mdEscape(session.extracted.artist)}`, `🎙 Artist: ${this.mdEscape(session.extracted.artist)}`),
        ...(session.extracted.created_date
          ? [this.tr(lang, `📅 تاریخ ثبت: ${this.mdEscape(session.extracted.created_date)}`, `📅 Release Date: ${this.mdEscape(session.extracted.created_date)}`)]
          : []),
        this.tr(lang, `📂 پلی‌لیست‌ها: ${this.mdEscape(playlistLog)}`, `📂 Playlists: ${this.mdEscape(playlistLog)}`),
        genresLine,
        this.tr(lang, `🖼 کاور: ${res.hasCover ? 'دارد ✅' : 'ندارد'}`, `🖼 Cover: ${res.hasCover ? 'Yes ✅' : 'No'}`),
      ].join('\n') + shareUrl,
    );
  }

  private cleanupUploadSession(sessionKey: string): void {
    const prev = this.uploadSessions.get(sessionKey);
    if (!prev) return;
    this.uploadSessions.delete(sessionKey);
    // Keep temp files alive if this upload was editing a batch item
    if (prev.batchReturnSessionKey && prev.batchItemId) return;
    try {
      if (fs.existsSync(prev.tempFilePath)) fs.unlinkSync(prev.tempFilePath);
    } catch {
      /* ignore */
    }
    if (prev.customCoverTempPath) {
      try {
        if (fs.existsSync(prev.customCoverTempPath)) fs.unlinkSync(prev.customCoverTempPath);
      } catch {
        /* ignore */
      }
    }
  }

  private async sendText(token: string, chatId: string, text: string): Promise<void> {
    try {
      await this.transport.callJson(token, 'sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
      });
    } catch (err) {
      const errMsg = this.redact(err);
      try {
        await this.transport.callJson(token, 'sendMessage', {
          chat_id: chatId,
          text,
        });
        this.appendLog('warn', 'bot', 'system', `ارسال متن ساده پس از خطای Markdown: ${errMsg.slice(0, 120)}`);
      } catch (retryErr) {
        const retryMsg = this.redact(retryErr);
        console.error('[TelegramBot] sendText failed:', retryMsg);
        this.appendLog('error', 'bot', 'system', `خطا در ارسال پیام متنی: ${retryMsg.slice(0, 200)}`);
      }
    }
  }

  private async sendMainMenu(
    token: string,
    chatId: string,
    role: 'owner' | 'admin',
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const roleLabel =
      role === 'owner'
        ? this.tr(lang, 'مالک', 'Owner')
        : this.tr(lang, 'ادمین', 'Admin');

    const totalTracks = this.deps.getMusicIndex().length;
    const text = this.tr(
      lang,
      `✨ *مرکز فرماندهی خیمه* (${roleLabel})\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `🎵 کاتالوگ فعال: *${totalTracks.toLocaleString('fa-IR')}* نوا\n` +
        `🟢 سیستم در حال پایش زنده و دریافت آپلودها است.\n\n` +
        `از دکمه‌های شیشه‌ای زیر برای مانیتورینگ زنده، آنالیز کاربران، دستیار خیمه‌بان، بکاپ و مدیریت استفاده کنید.\n` +
        `💡 _برای آپلود تکی یا گروهی نوا، فایل صوتی را همین‌جا ارسال یا فوروارد کنید._`,
      `✨ *Khime Command Center* (${roleLabel})\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `🎵 Active catalog: *${totalTracks}* tracks\n` +
        `🟢 Live monitoring & uploader ready.\n\n` +
        `Use the inline controls below for live health, analytics, KhimeBan AI, backups, and settings.`,
    );

    const reply_markup = {
      inline_keyboard: [
        [
          { text: this.tr(lang, '🖥 سلامت زنده سرور', '🖥 Live Health'), callback_data: 'menu:status' },
          { text: this.tr(lang, '📊 آنالیز و رشد', '📊 Analytics'), callback_data: 'menu:analytics' },
        ],
        [
          { text: this.tr(lang, '👥 کاربران جدید', '👥 New Users'), callback_data: 'menu:recent_users' },
          { text: this.tr(lang, '🧠 خیمه‌بان (AI)', '🧠 KhimeBan AI'), callback_data: 'menu:khimeban' },
        ],
        [
          { text: this.tr(lang, '📦 آپلود گروهی', '📦 Batch Upload'), callback_data: 'menu:batch' },
          { text: this.tr(lang, '📦 بکاپ و بازیابی', '📦 Backups'), callback_data: 'menu:backup' },
        ],
        [
          { text: this.tr(lang, '🌐 اسکن سایت', '🌐 Scan Site'), callback_data: 'menu:scan' },
          { text: this.tr(lang, '📡 پایش کانال', '📡 Watch Channel'), callback_data: 'menu:watch' },
        ],
        [
          { text: this.tr(lang, '📂 پلی‌لیست‌ها', '📂 Playlists'), callback_data: 'menu:playlists' },
          { text: this.tr(lang, '🏷 سبک‌ها', '🏷 Genres'), callback_data: 'menu:genres' },
        ],
        [
          { text: this.tr(lang, '⚙️ تنظیمات', '⚙️ Settings'), callback_data: 'menu:settings' },
          { text: this.tr(lang, '🌐 فارسی / EN', '🌐 EN / فارسی'), callback_data: 'menu:lang' },
        ],
        [
          { text: this.tr(lang, '🎵 راهنمای آپلود', '🎵 Upload Guide'), callback_data: 'menu:upload' },
          { text: this.tr(lang, '❓ راهنما', '❓ Help'), callback_data: 'menu:help' },
        ],
      ],
    };

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup,
    });
  }

  // ---- Batch / Bulk Forward Upload Mode ----

  private async createBatchSession(
    chatId: string,
    userId: string,
    actorLabel: string,
    lang: 'fa' | 'en',
    manualMode: boolean,
  ): Promise<BatchUploadSession> {
    let playlistEntries: PlaylistOption[] = [];
    try {
      playlistEntries = await this.listAllPlaylistsMerged();
    } catch (err) {
      this.appendLog('warn', 'upload', actorLabel, `بارگذاری لیست پلی‌لیست‌ها در صف گروهی ناموفق بود: ${this.redact(err).slice(0, 140)}`);
    }
    let genreOptions: string[] = [];
    try {
      genreOptions = this.listKnownGenres();
    } catch {
      genreOptions = [];
    }
    return {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      userId,
      chatId,
      actorLabel,
      lang,
      items: [],
      playlistOptions: playlistEntries.map((p) => p.name),
      playlistEntries,
      playlistPage: 0,
      selectedPlaylists: [],
      genreOptions,
      genrePage: 0,
      selectedGenres: [],
      mode: 'dashboard',
      trackListPage: 0,
      albumDecisionState: undefined,
      batchTextField: null,
      manualMode,
      createdAt: Date.now(),
    };
  }

  private async startManualBatchSession(
    token: string,
    chatId: string,
    userId: string,
    sessionKey: string,
    actorLabel: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    this.appendLog('info', 'upload', actorLabel, `شروع دستور /batch در چت ${chatId}`);
    await this.saveConfig().catch(() => {});
    await this.withBatchLock(sessionKey, async () => {
      this.cleanupUploadSession(sessionKey);
      const existing = this.batchSessions.get(sessionKey);
      if (existing) {
        await this.renderBatchDashboard(token, existing, sessionKey, editMessageId);
        return;
      }
      const batch = await this.createBatchSession(chatId, userId, actorLabel, lang, true);
      batch.activeMessageId = editMessageId;
      this.batchSessions.set(sessionKey, batch);
      await this.renderBatchDashboard(token, batch, sessionKey, editMessageId);
    });
  }

  private refreshBatchItemStatus(item: BatchUploadItem): BatchUploadItem {
    const missing: Array<'title' | 'artist' | 'cover'> = [];
    if (isBlankOrUnknown(item.title, 'title', item.originalName)) missing.push('title');
    if (isBlankOrUnknown(item.artist, 'artist', item.originalName)) missing.push('artist');
    if (!item.hasCover) missing.push('cover');
    item.missingFields = missing;

    const dups = findStrictDuplicateTracks(item.title, item.artist, this.deps.getMusicIndex());
    item.duplicateMatches = dups;
    if (dups.length > 0) {
      item.status = 'duplicate';
    } else if (missing.length > 0) {
      item.status = 'incomplete';
    } else {
      item.status = 'ready';
    }
    return item;
  }

  private getBatchAlbumSummary(items: BatchUploadItem[]): {
    uniqueAlbums: string[];
    tracksWithAlbumCount: number;
  } {
    const seen = new Set<string>();
    const uniqueAlbums: string[] = [];
    let tracksWithAlbumCount = 0;
    for (const item of items) {
      if (item.albumCleared) continue;
      const parts = [String(item.album || '').trim(), String(item.albumEn || '').trim()].filter(Boolean);
      if (parts.length === 0) continue;
      tracksWithAlbumCount += 1;
      const label = parts.join(' | ');
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueAlbums.push(label);
      }
    }
    return { uniqueAlbums, tracksWithAlbumCount };
  }

  private buildBatchItemFromTempFile(opts: {
    id: string;
    tempFilePath: string;
    originalName: string;
    ext: string;
    title: string;
    titleEn?: string;
    titleSuggestedFromTranslation?: boolean;
    titleSuggestedOriginalEn?: string;
    artist: string;
    album?: string;
    albumEn?: string;
    albumCleared?: boolean;
    hasCover: boolean;
    customCoverTempPath?: string;
    customCoverExt?: string;
    coverSource?: 'embedded' | 'telegram' | 'external' | 'none';
    captionRaw?: string;
    created_date?: string | null;
    createdDate?: number | null;
    createdAt?: number | null;
    format?: string;
    bitrate?: number | null;
    sampleRate?: number | null;
    channels?: number | null;
    trackNo?: number | null;
    trackTotal?: number | null;
    trackLabel?: string | null;
    discNo?: number | null;
    duration?: number | null;
    lyricsHint?: string | null;
  }): BatchUploadItem {
    const parsedPos = parseTrackPosition({
      trackNo: opts.trackNo,
      trackTotal: opts.trackTotal,
      trackLabel: opts.trackLabel,
      discNo: opts.discNo,
    });
    const item: BatchUploadItem = {
      id: opts.id,
      tempFilePath: opts.tempFilePath,
      originalName: opts.originalName,
      ext: opts.ext,
      title: opts.title || path.basename(opts.originalName, opts.ext),
      titleEn: opts.titleEn,
      titleSuggestedFromTranslation: opts.titleSuggestedFromTranslation,
      titleSuggestedOriginalEn: opts.titleSuggestedOriginalEn,
      artist: isBlankOrUnknown(opts.artist, 'artist') ? '' : opts.artist,
      album: opts.albumCleared ? '' : opts.album,
      albumEn: opts.albumCleared ? undefined : opts.albumEn,
      albumCleared: Boolean(opts.albumCleared),
      hasCover: opts.hasCover,
      customCoverTempPath: opts.customCoverTempPath,
      customCoverExt: opts.customCoverExt,
      coverSource: opts.coverSource || (opts.hasCover ? 'embedded' : 'none'),
      captionRaw: opts.captionRaw,
      created_date: opts.created_date,
      createdDate: opts.createdDate,
      createdAt: opts.createdAt,
      format: opts.format,
      bitrate: opts.bitrate,
      sampleRate: opts.sampleRate,
      channels: opts.channels,
      trackNo: parsedPos.trackNo,
      trackTotal: parsedPos.trackTotal,
      trackLabel: parsedPos.trackLabel,
      discNo: parsedPos.discNo,
      duration: opts.duration,
      lyricsHint: opts.lyricsHint,
      missingFields: [],
      duplicateMatches: [],
      status: 'incomplete',
    };
    return this.refreshBatchItemStatus(item);
  }

  private async downloadAndAppendToBatch(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    input: {
      fileId: string;
      originalName: string;
      ext: string;
      fallbackTitle?: string;
      fallbackArtist?: string;
      caption?: string;
    },
  ): Promise<void> {
    const itemId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    try {
      fs.mkdirSync(this.uploadTmpDir, { recursive: true });
    } catch {
      /* ignore */
    }
    const tempFilePath = path.join(this.uploadTmpDir, `bt_${itemId}${input.ext}`);
    try {
      await this.transport.downloadFile(token, input.fileId, tempFilePath);
    } catch (err) {
      const errMsg = this.redact(err);
      this.appendLog('error', 'upload', batch.actorLabel, `خطا در دانلود فایل گروهی «${input.originalName}»: ${errMsg.slice(0, 180)}`);
      await this.saveConfig().catch(() => {});
      await this.sendText(
        token,
        batch.chatId,
        this.tr(
          batch.lang,
          `⚠️ خطا در دریافت فایل «${input.originalName}»: ${errMsg.slice(0, 180)}`,
          `⚠️ Failed downloading "${input.originalName}": ${errMsg.slice(0, 180)}`,
        ),
      );
      return;
    }

    let richMeta: RichAudioMetadata | null = null;
    try {
      richMeta = await extractRichAudioMetadata(tempFilePath, input.originalName);
    } catch (err) {
      this.appendLog('warn', 'upload', batch.actorLabel, `خواندن متادیتای «${input.originalName}» ناموفق بود: ${this.redact(err).slice(0, 120)}`);
    }

    let artist = String(richMeta?.artist || input.fallbackArtist || '').trim();
    const musicIndex = this.deps.getMusicIndex();
    const knownArtists: string[] = [...new Set(musicIndex.map((t) => String(t.artist || '').trim()).filter((a): a is string => Boolean(a)))];
    try {
      const canonicalMatch = resolveCanonicalArtistCrossScript(artist, knownArtists);
      if (canonicalMatch?.candidate?.display) {
        artist = canonicalMatch.candidate.display;
      }
    } catch {
      /* best effort */
    }

    let bilingual: ReturnType<typeof extractBilingualTitles> = {
      titleFa: '',
      titleEn: '',
      detectedPersianArtist: '',
      isFilenameEnglishOnly: false,
      filenameTitleEn: '',
      needsPersianTitle: false,
    };
    try {
      bilingual = extractBilingualTitles({
        filename: input.originalName,
        id3Title: richMeta?.title || input.fallbackTitle,
        rawArtist: artist,
        knownArtistNames: knownArtists,
        caption: input.caption,
      });
    } catch {
      /* fallback below */
    }

    if (isBlankOrUnknown(artist, 'artist', input.originalName) && bilingual.detectedPersianArtist) {
      artist = bilingual.detectedPersianArtist;
    }

    let title = bilingual.titleFa || input.fallbackTitle || path.basename(input.originalName, input.ext);
    const titleEn = bilingual.titleEn || undefined;
    let titleSuggestedFromTranslation = false;
    let titleSuggestedOriginalEn: string | undefined;

    // Smart English->Persian title translation must NEVER block or crash batch uploads
    try {
      const translationEligibility = evaluateSmartTranslationEligibility({
        filename: input.originalName,
        metadataTitle: richMeta?.id3Title || richMeta?.title,
        fallbackTitle: input.fallbackTitle,
        extractedTitleFa: bilingual.titleFa,
        candidateEn: (bilingual.isFilenameEnglishOnly ? bilingual.filenameTitleEn : undefined) || titleEn,
      });
      if (translationEligibility.eligible && translationEligibility.candidateEn) {
        const candidateEn = translationEligibility.candidateEn;
        const trRes = await Promise.race([
          smartTranslateEnglishTitleToPersian(candidateEn, {
            artistContext: artist,
            filenameHint: input.originalName,
          }),
          new Promise<{ ok: false }>((resolve) => setTimeout(() => resolve({ ok: false }), 4500)),
        ]);
        if (trRes.ok) {
          title = trRes.titleFa;
          titleSuggestedFromTranslation = true;
          titleSuggestedOriginalEn = candidateEn;
        }
      }
    } catch (trErr) {
      this.appendLog('warn', 'upload', batch.actorLabel, `ترجمه هوشمند عنوان در صف گروهی رد شد: ${this.redact(trErr).slice(0, 120)}`);
    }

    const hasCover = Boolean(richMeta?.hasCover);
    const splitAlbum = splitBilingualAlbum(richMeta?.album);

    await this.withBatchLock(sessionKey, async () => {
      const activeBatch = this.batchSessions.get(sessionKey) || batch;
      const item = this.buildBatchItemFromTempFile({
        id: itemId,
        tempFilePath,
        originalName: input.originalName,
        ext: input.ext,
        title,
        titleEn,
        titleSuggestedFromTranslation,
        titleSuggestedOriginalEn,
        artist,
        album: splitAlbum.album || undefined,
        albumEn: splitAlbum.albumEn || undefined,
        hasCover,
        coverSource: hasCover ? 'embedded' : 'none',
        captionRaw: input.caption,
        created_date: richMeta?.created_date || null,
        createdDate: richMeta?.createdDate || null,
        createdAt: richMeta?.createdAt || null,
        format: richMeta?.format || input.ext.replace(/^\./, '').toUpperCase(),
        bitrate: richMeta?.bitrate || null,
        sampleRate: richMeta?.sampleRate || null,
        channels: richMeta?.channels || null,
        trackNo: richMeta?.trackNo ?? null,
        trackTotal: richMeta?.trackTotal ?? null,
        trackLabel: richMeta?.trackLabel || null,
        discNo: richMeta?.discNo ?? null,
        duration: richMeta?.duration || null,
        lyricsHint: richMeta?.lyricsHint || null,
      });
      activeBatch.items.push(item);
      if ((item.album || item.albumEn) && !activeBatch.albumDecisionState) {
        activeBatch.albumDecisionState = 'pending';
      }
      this.sortBatchItemsByTrackOrder(activeBatch.items);
      activeBatch.mode = 'dashboard';
      activeBatch.batchTextField = null;
      this.batchSessions.set(sessionKey, activeBatch);
      this.appendLog('info', 'upload', activeBatch.actorLabel, `فایل «${input.originalName}» به صف گروهی اضافه شد (تعداد صف: ${activeBatch.items.length})`);
      await this.renderBatchDashboard(token, activeBatch, sessionKey);
    });
  }

  private async renderBatchDashboard(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    editMessageId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    this.sortBatchItemsByTrackOrder(batch.items);
    for (const item of batch.items) {
      this.refreshBatchItemStatus(item);
    }
    const readyCount = batch.items.filter((i) => i.status === 'ready').length;
    const incompleteCount = batch.items.filter((i) => i.status === 'incomplete').length;
    const dupCount = batch.items.filter((i) => i.status === 'duplicate').length;
    const albumSummary = this.getBatchAlbumSummary(batch.items);

    const plText = batch.selectedPlaylists.length
      ? this.mdEscape(batch.selectedPlaylists.join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'هیچ‌کدام (بدون پلی‌لیست)', 'None');
    const gnText = batch.selectedGenres.length
      ? this.mdEscape(batch.selectedGenres.join(lang === 'en' ? ', ' : '، '))
      : this.tr(lang, 'هیچ‌کدام (بدون سبک)', 'None');
    const albumSummaryText = albumSummary.uniqueAlbums.length
      ? this.mdEscape(albumSummary.uniqueAlbums.slice(0, 3).join(lang === 'en' ? ' , ' : ' ، ')) +
        (albumSummary.uniqueAlbums.length > 3 ? ` (+${albumSummary.uniqueAlbums.length - 3})` : '')
      : batch.albumDecisionState === 'cleared'
        ? this.tr(lang, 'حذف‌شده برای همه', 'Cleared for all')
        : this.tr(lang, 'ندارد', 'None');

    const lines = [
      this.tr(lang, `📦 *داشبورد آپلود گروهی* (${batch.items.length} فایل)`, `📦 *Batch Upload Dashboard* (${batch.items.length} files)`),
      '',
      this.tr(lang, `📂 پلی‌لیست‌های مشترک: *${plText}*`, `📂 Shared playlists: *${plText}*`),
      this.tr(lang, `🏷 سبک‌های مشترک: *${gnText}*`, `🏷 Shared genres: *${gnText}*`),
      this.tr(
        lang,
        `💿 آلبوم‌های صف (${albumSummary.tracksWithAlbumCount} ترک): *${albumSummaryText}*`,
        `💿 Queue Albums (${albumSummary.tracksWithAlbumCount} tracks): *${albumSummaryText}*`,
      ),
      ...(albumSummary.tracksWithAlbumCount > 0 && (!batch.albumDecisionState || batch.albumDecisionState === 'pending')
        ? [
            this.tr(
              lang,
              '⚠️ _این صف دارای آلبوم است؛ می‌توانید مشخص کنید آلبوم‌ها نگه داشته یا حذف/تغییر یابند._',
              '⚠️ _Albums detected in this batch — confirm whether to keep, edit, or clear them._',
            ),
          ]
        : batch.albumDecisionState === 'kept' && albumSummary.tracksWithAlbumCount > 0
          ? [this.tr(lang, '✅ _آلبوم‌ها با تأیید شما نگه داشته می‌شوند (حذف نمی‌شوند)._', '✅ _Albums kept as confirmed._')]
          : []),
      this.tr(
        lang,
        `📊 وضعیت: ✅ آماده: *${readyCount}* | ⚠️ ناقص: *${incompleteCount}* | ⛔ تکراری: *${dupCount}*`,
        `📊 Status: ✅ Ready: *${readyCount}* | ⚠️ Incomplete: *${incompleteCount}* | ⛔ Duplicate: *${dupCount}*`,
      ),
      ...(batch.lastNotice ? ['', `_${this.mdEscape(batch.lastNotice)}_`] : []),
      '',
    ];
    batch.lastNotice = undefined;

    if (batch.items.length === 0) {
      lines.push(
        this.tr(
          lang,
          'فایل‌های صوتی را یکی‌یکی یا یکجا فوروارد کنید؛ همه به این صف اضافه می‌شوند.\nپس از اتمام ارسال، می‌توانید پلی‌لیست، سبک و آلبوم را تنظیم کرده و هر ترک را تکی ویرایش و منتشر کنید.',
          'Forward one or more audio files now; they will queue here.\nWhen done, configure playlists, genres, albums, edit any individual track, and publish.',
        ),
      );
    } else {
      batch.items.slice(0, 15).forEach((item, idx) => {
        const icon = item.status === 'ready' ? '✅' : item.status === 'duplicate' ? '⛔' : '⚠️';
        const trackBadge = item.trackLabel ? `\`[${this.mdEscape(item.trackLabel)}]\` ` : '';
        const albumParts = item.albumCleared
          ? []
          : [item.album, item.albumEn].filter((v): v is string => Boolean(String(v || '').trim()));
        const albumTag = albumParts.length > 0
          ? ` _(${this.mdEscape(albumParts.join(' | '))})_`
          : '';
        const missingLabel =
          item.status === 'incomplete'
            ? ` _(${item.missingFields.map((f) => (f === 'cover' ? 'کاور' : f === 'title' ? 'عنوان' : 'مداح')).join('، ')})_`
            : item.status === 'duplicate'
              ? this.tr(lang, ' _(تکراری — مسدود)_', ' _(duplicate — blocked)_')
              : '';
        const suggestedTag = item.titleSuggestedFromTranslation
          ? this.tr(lang, ' ✨_(عنوان پیشنهادی هوشمند)_', ' ✨_(smart suggested)_')
          : '';
        lines.push(
          `${idx + 1}. ${icon} ${trackBadge}*${this.mdEscape(item.title || item.originalName)}* — ${this.mdEscape(item.artist || this.tr(lang, 'نامشخص', 'Unknown'))}${albumTag}${suggestedTag}${missingLabel}`,
        );
      });
      if (batch.items.length > 15) {
        lines.push(this.tr(lang, `... و ${batch.items.length - 15} فایل دیگر`, `... and ${batch.items.length - 15} more`));
      }
    }

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [
      [
        {
          text: this.tr(lang, `📂 پلی‌لیست‌های مشترک (${batch.selectedPlaylists.length})`, `📂 Playlists (${batch.selectedPlaylists.length})`),
          callback_data: 'bt:pl',
        },
        {
          text: this.tr(lang, `🏷 سبک‌های مشترک (${batch.selectedGenres.length})`, `🏷 Genres (${batch.selectedGenres.length})`),
          callback_data: 'bt:gn',
        },
      ],
    ];
    if (batch.items.length > 0) {
      keyboard.push([
        {
          text: this.tr(
            lang,
            albumSummary.tracksWithAlbumCount > 0 && (!batch.albumDecisionState || batch.albumDecisionState === 'pending')
              ? `💿 آلبوم‌های صف (${albumSummary.tracksWithAlbumCount}) ⚠️`
              : `💿 آلبوم صف (${albumSummary.tracksWithAlbumCount})`,
            albumSummary.tracksWithAlbumCount > 0 && (!batch.albumDecisionState || batch.albumDecisionState === 'pending')
              ? `💿 Queue Albums (${albumSummary.tracksWithAlbumCount}) ⚠️`
              : `💿 Queue Albums (${albumSummary.tracksWithAlbumCount})`,
          ),
          callback_data: 'bt:album',
        },
        {
          text: this.tr(lang, '🎙 تغییر گروهی مداح', '🎙 Set Artist for All'),
          callback_data: 'bt:artistall',
        },
      ]);
      const editRow: Array<{ text: string; callback_data: string }> = [
        {
          text: this.tr(lang, `📝 ویرایش تکی ترک‌ها (${batch.items.length})`, `📝 Edit Each Track (${batch.items.length})`),
          callback_data: 'bt:tracks',
        },
      ];
      if (incompleteCount > 0) {
        editRow.push({
          text: this.tr(lang, `✏️ تکمیل ناقص‌ها (${incompleteCount})`, `✏️ Fix Incomplete (${incompleteCount})`),
          callback_data: 'bt:fix',
        });
      }
      keyboard.push(editRow);
    }
    if (readyCount > 0) {
      keyboard.push([
        {
          text: this.tr(lang, `🚀 انتشار همه آماده (${readyCount})`, `🚀 Publish Ready (${readyCount})`),
          callback_data: 'bt:confirm',
        },
      ]);
    }
    keyboard.push([
      { text: this.tr(lang, '❌ لغو گروهی', '❌ Cancel Batch'), callback_data: 'bt:cancel' },
    ]);

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: keyboard },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'dashboard';
    batch.batchTextField = null;
    this.batchSessions.set(sessionKey, batch);
  }

  private async renderBatchAlbumConfirm(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    editMessageId?: number,
    options?: { fromPublishGate?: boolean },
  ): Promise<void> {
    const lang = batch.lang;
    const { uniqueAlbums, tracksWithAlbumCount } = this.getBatchAlbumSummary(batch.items);
    const albumsLine = uniqueAlbums.length
      ? uniqueAlbums.map((a) => `• \`${this.mdEscape(a)}\``).join('\n')
      : this.tr(lang, '• در حال حاضر آلبومی روی ترک‌ها ثبت نشده است.', '• No album metadata is currently set.');

    const text = [
      this.tr(lang, '💿 *مدیریت و تأیید آلبوم‌های صف گروهی*', '💿 *Batch Album Check & Management*'),
      '',
      albumsLine,
      '',
      tracksWithAlbumCount > 0
        ? this.tr(
            lang,
            `❓ *این آپلودهای گروهی آلبوم دارند* (${tracksWithAlbumCount} از ${batch.items.length} ترک).\nآیا می‌خواهید آلبوم‌ها حذف شوند یا نگه داشته شوند؟`,
            `❓ *These batch tracks contain album metadata* (${tracksWithAlbumCount} of ${batch.items.length}).\nDo you want to delete the albums or keep them?`,
          )
        : this.tr(
            lang,
            'می‌توانید برای تمام ترک‌های صف یک نام آلبوم (دوزبانه `فارسی | English`) تنظیم کنید یا ترک‌ها را تکی ویرایش نمایید:',
            'You can set a shared album (`Persian | English`) for all tracks or edit each track individually:',
          ),
      ...(options?.fromPublishGate
        ? [
            '',
            this.tr(
              lang,
              '_(پیش از انتشار نهایی، وضعیت آلبوم را مشخص کنید — سپس می‌توانید ترک‌ها را تکی ویرایش یا فوراً منتشر کنید.)_',
              '_(Confirm album handling before publishing; you can then edit individual tracks or publish immediately.)_',
            ),
          ]
        : []),
    ].join('\n');

    const rows: Array<Array<{ text: string; callback_data: string }>> = [];
    if (tracksWithAlbumCount > 0) {
      rows.push([
        {
          text: this.tr(lang, '✅ نه، حذف نشود (نگه‌داشتن آلبوم‌ها)', '✅ No, Keep Albums'),
          callback_data: 'bt:alb:keep',
        },
      ]);
    }
    rows.push([
      {
        text: this.tr(lang, '✏️ تغییر آلبوم کل صف (فارسی | EN)', '✏️ Set Album for All'),
        callback_data: 'bt:alb:setall',
      },
      ...(tracksWithAlbumCount > 0
        ? [
            {
              text: this.tr(lang, '🗑 بله، همه آلبوم‌ها حذف شود', '🗑 Yes, Clear All Albums'),
              callback_data: 'bt:alb:clearall',
            },
          ]
        : []),
    ]);
    rows.push([
      {
        text: this.tr(lang, `📝 ویرایش تکی ترک‌ها (${batch.items.length})`, `📝 Edit Each Track (${batch.items.length})`),
        callback_data: 'bt:tracks',
      },
      {
        text: this.tr(lang, '↩ بازگشت به صف گروهی', '↩ Back to Dashboard'),
        callback_data: 'bt:dash',
      },
    ]);

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'album_confirm';
    batch.batchTextField = null;
    this.batchSessions.set(sessionKey, batch);
  }

  private async renderBatchTrackList(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    editMessageId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    this.sortBatchItemsByTrackOrder(batch.items);
    for (const item of batch.items) {
      this.refreshBatchItemStatus(item);
    }
    const pageSize = 6;
    const totalPages = Math.max(1, Math.ceil(batch.items.length / pageSize));
    const page = Math.min(Math.max(0, batch.trackListPage || 0), totalPages - 1);
    batch.trackListPage = page;
    const start = page * pageSize;
    const slice = batch.items.slice(start, start + pageSize);

    const lines = [
      this.tr(
        lang,
        `📝 *ویرایش تکی ترک‌های صف* (${batch.items.length} ترک)` +
          (totalPages > 1 ? ` — صفحه ${page + 1} از ${totalPages}` : ''),
        `📝 *Edit Individual Batch Tracks* (${batch.items.length} tracks)` +
          (totalPages > 1 ? ` — Page ${page + 1} of ${totalPages}` : ''),
      ),
      this.tr(
        lang,
        'روی هر ترک بزنید تا بتوانید نام، مداح، آلبوم یا کاور آن را تغییر دهید (یا حذفش کنید) و سپس به صف برگردید:',
        'Tap any track to edit its title, artist, album, cover, or remove it from the batch:',
      ),
      '',
    ];

    const rows: Array<Array<{ text: string; callback_data: string }>> = [];
    if (slice.length === 0) {
      lines.push(this.tr(lang, 'صف در حال حاضر خالی است.', 'The batch queue is currently empty.'));
    } else {
      slice.forEach((item, off) => {
        const idx = start + off;
        const icon = item.status === 'ready' ? '✅' : item.status === 'duplicate' ? '⛔' : '⚠️';
        const trackBadge = item.trackLabel ? `[${item.trackLabel}] ` : '';
        const albumParts = item.albumCleared
          ? []
          : [item.album, item.albumEn].filter((v): v is string => Boolean(String(v || '').trim()));
        const albumDisplay = albumParts.length ? ` | 💿 ${albumParts.join(' / ')}` : '';
        const coverDisplay = item.hasCover ? '🖼' : '⚠️بی‌کاور';
        lines.push(
          `${idx + 1}. ${icon} *${this.mdEscape(item.title || item.originalName)}* — ${this.mdEscape(item.artist || this.tr(lang, 'نامشخص', 'Unknown'))}` +
            (albumDisplay ? ` _(${this.mdEscape(albumParts.join(' | '))})_` : '') +
            ` [${coverDisplay}]`,
        );
        const btnTitle = `${idx + 1}. ${trackBadge}${item.title || item.originalName}`.slice(0, 42);
        rows.push([
          {
            text: `✏️ ${btnTitle}`,
            callback_data: `bt:track:${item.id}`,
          },
        ]);
      });
    }

    if (totalPages > 1) {
      const nav: Array<{ text: string; callback_data: string }> = [];
      if (page > 0) nav.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `bt:tpage:${page - 1}` });
      if (page < totalPages - 1) nav.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `bt:tpage:${page + 1}` });
      if (nav.length) rows.push(nav);
    }

    rows.push([
      { text: this.tr(lang, '💿 مدیریت آلبوم صف', '💿 Batch Albums'), callback_data: 'bt:album' },
      { text: this.tr(lang, '↩ بازگشت به صف گروهی', '↩ Back to Batch'), callback_data: 'bt:dash' },
    ]);

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'tracks';
    batch.batchTextField = null;
    this.batchSessions.set(sessionKey, batch);
  }

  private async renderBatchTextEditPrompt(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    field: 'album' | 'artist',
    editMessageId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    const { uniqueAlbums } = this.getBatchAlbumSummary(batch.items);
    const currentArtists = [...new Set(batch.items.map((i) => String(i.artist || '').trim()).filter(Boolean))];
    const text =
      field === 'album'
        ? this.tr(
            lang,
            `💿 *تغییر آلبوم برای کل صف (${batch.items.length} ترک)*\n` +
              `آلبوم فعلی: ${uniqueAlbums.length ? `\`${this.mdEscape(uniqueAlbums.join(' ، '))}\`` : 'ندارد'}\n\n` +
              `نام آلبوم جدید را به شکل \`نام فارسی | English Name\` (یا تک‌نام) ارسال کنید تا روی تمام ترک‌های صف اعمال شود:`,
            `💿 *Set Album for Entire Batch (${batch.items.length} tracks)*\n` +
              `Current: ${uniqueAlbums.length ? `\`${this.mdEscape(uniqueAlbums.join(', '))}\`` : 'None'}\n\n` +
              `Send \`Persian Name | English Name\` (or a single name) to apply to all tracks in this batch:`,
          )
        : this.tr(
            lang,
            `🎙 *تغییر نام مداح / هنرمند برای کل صف (${batch.items.length} ترک)*\n` +
              `مقدار فعلی: ${currentArtists.length ? `\`${this.mdEscape(currentArtists.join(' ، '))}\`` : 'نامشخص'}\n\n` +
              `نام مداح جدید را تایپ و ارسال کنید تا روی تمام ترک‌های صف اعمال شود:`,
            `🎙 *Set Artist for Entire Batch (${batch.items.length} tracks)*\n` +
              `Current: ${currentArtists.length ? `\`${this.mdEscape(currentArtists.join(', '))}\`` : 'Unknown'}\n\n` +
              `Type and send the artist name to apply to all tracks in this batch:`,
          );

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: this.tr(lang, '↩ انصراف و بازگشت به صف', '↩ Back to Batch'), callback_data: 'bt:dash' }],
        ],
      },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'batch_text_edit';
    batch.batchTextField = field;
    this.batchSessions.set(sessionKey, batch);
  }

  private async handleBatchTextReply(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    rawText: string,
  ): Promise<void> {
    const clean = rawText.trim();
    const field = batch.batchTextField;
    batch.mode = 'dashboard';
    batch.batchTextField = null;
    if (!clean || !field) {
      await this.renderBatchDashboard(token, batch, sessionKey);
      return;
    }

    if (field === 'album') {
      const parsed = splitBilingualAlbum(clean);
      for (const item of batch.items) {
        item.album = parsed.album || '';
        item.albumEn = parsed.albumEn;
        item.albumCleared = false;
        this.refreshBatchItemStatus(item);
      }
      batch.albumDecisionState = 'custom';
      const displayAlbum = [parsed.album, parsed.albumEn].filter(Boolean).join(' | ') || clean;
      batch.lastNotice = this.tr(
        batch.lang,
        `💿 آلبوم کل صف روی «${displayAlbum}» تنظیم شد.`,
        `💿 Batch album updated to "${displayAlbum}".`,
      );
    } else if (field === 'artist') {
      const musicIndex = this.deps.getMusicIndex();
      const knownArtists = [
        ...new Set(musicIndex.map((t) => String(t.artist || '').trim()).filter((a): a is string => Boolean(a))),
      ];
      const canonical = resolveCanonicalArtistCrossScript(clean, knownArtists);
      const finalArtist = canonical?.candidate?.display || clean;
      for (const item of batch.items) {
        item.artist = finalArtist;
        this.refreshBatchItemStatus(item);
      }
      batch.lastNotice = this.tr(
        batch.lang,
        `🎙 نام مداح کل صف روی «${finalArtist}» تنظیم شد.`,
        `🎙 Batch artist updated to "${finalArtist}".`,
      );
    }

    this.sortBatchItemsByTrackOrder(batch.items);
    this.batchSessions.set(sessionKey, batch);
    await this.renderBatchDashboard(token, batch, sessionKey);
  }

  private async renderBatchPlaylistPicker(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    editMessageId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    const pls = batch.playlistOptions;
    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(pls.length / pageSize));
    const page = Math.min(Math.max(0, batch.playlistPage || 0), totalPages - 1);
    batch.playlistPage = page;
    const selectedSet = new Set(batch.selectedPlaylists);
    const start = page * pageSize;
    const slice = pls.slice(start, start + pageSize);
    const rows: Array<Array<{ text: string; callback_data: string }>> = [];
    for (let i = 0; i < slice.length; i += 2) {
      rows.push(
        slice.slice(i, i + 2).map((name, off) => {
          const idx = start + i + off;
          return { text: `${selectedSet.has(name) ? '✅ ' : '▫️ '}${name}`, callback_data: `bt:pltog:${idx}` };
        }),
      );
    }
    if (totalPages > 1) {
      const nav: Array<{ text: string; callback_data: string }> = [];
      if (page > 0) nav.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `bt:plpage:${page - 1}` });
      if (page < totalPages - 1) nav.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `bt:plpage:${page + 1}` });
      if (nav.length) rows.push(nav);
    }
    rows.push([
      { text: this.tr(lang, `✅ ذخیره (${selectedSet.size})`, `✅ Save (${selectedSet.size})`), callback_data: 'bt:dash' },
      { text: this.tr(lang, '🧹 پاک کردن', '🧹 Clear'), callback_data: 'bt:plclear' },
    ]);

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text: this.tr(
        lang,
        `📂 *پلی‌لیست‌های مشترک آپلود گروهی* (چندانتخابی)\nانتخاب‌شده: *${selectedSet.size ? this.mdEscape([...selectedSet].join('، ')) : 'هیچ‌کدام'}*`,
        `📂 *Shared Batch Playlists* (Multi-select)\nSelected: *${selectedSet.size ? this.mdEscape([...selectedSet].join(', ')) : 'None'}*`,
      ),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'playlists';
    batch.batchTextField = null;
    this.batchSessions.set(sessionKey, batch);
  }

  private async renderBatchGenrePicker(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    editMessageId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    const genres = batch.genreOptions;
    const pageSize = 12;
    const totalPages = Math.max(1, Math.ceil(genres.length / pageSize));
    const page = Math.min(Math.max(0, batch.genrePage || 0), totalPages - 1);
    batch.genrePage = page;
    const selectedSet = new Set(batch.selectedGenres);
    const start = page * pageSize;
    const slice = genres.slice(start, start + pageSize);
    const rows: Array<Array<{ text: string; callback_data: string }>> = [];
    for (let i = 0; i < slice.length; i += 2) {
      rows.push(
        slice.slice(i, i + 2).map((g, off) => {
          const idx = start + i + off;
          return { text: `${selectedSet.has(g) ? '✅ ' : '▫️ '}${g}`, callback_data: `bt:gtog:${idx}` };
        }),
      );
    }
    if (totalPages > 1) {
      const nav: Array<{ text: string; callback_data: string }> = [];
      if (page > 0) nav.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `bt:gpage:${page - 1}` });
      if (page < totalPages - 1) nav.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `bt:gpage:${page + 1}` });
      if (nav.length) rows.push(nav);
    }
    rows.push([
      { text: this.tr(lang, `✅ ذخیره (${selectedSet.size})`, `✅ Save (${selectedSet.size})`), callback_data: 'bt:dash' },
      { text: this.tr(lang, '🧹 پاک کردن', '🧹 Clear'), callback_data: 'bt:gclear' },
    ]);

    const msgId = await this.editOrSendMessage(token, batch.chatId, editMessageId ?? batch.activeMessageId, {
      text: this.tr(
        lang,
        `🏷 *سبک‌های مشترک آپلود گروهی* (چندانتخابی)\nانتخاب‌شده: *${selectedSet.size ? this.mdEscape([...selectedSet].join('، ')) : 'هیچ‌کدام'}*`,
        `🏷 *Shared Batch Genres* (Multi-select)\nSelected: *${selectedSet.size ? this.mdEscape([...selectedSet].join(', ')) : 'None'}*`,
      ),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: rows },
    });
    batch.activeMessageId = msgId;
    batch.mode = 'genres';
    batch.batchTextField = null;
    this.batchSessions.set(sessionKey, batch);
  }

  private async applyFixedItemBackToBatch(
    token: string,
    session: PendingUploadSession,
  ): Promise<void> {
    const batchKey = session.batchReturnSessionKey!;
    const batch = this.batchSessions.get(batchKey);
    if (!batch) return;
    const item = batch.items.find((i) => i.id === session.batchItemId);
    if (item) {
      item.title = session.extracted.title;
      item.titleEn = session.extracted.titleEn;
      item.artist = session.extracted.artist;
      item.albumCleared = Boolean(session.extracted.albumCleared);
      item.album = session.extracted.albumCleared ? '' : session.extracted.album;
      item.albumEn = session.extracted.albumCleared ? undefined : session.extracted.albumEn;
      item.hasCover = session.extracted.hasCover;
      item.customCoverTempPath = session.customCoverTempPath;
      item.customCoverExt = session.customCoverExt;
      item.coverSource = session.coverSource;
      item.created_date = session.extracted.created_date;
      item.createdDate = session.extracted.createdDate;
      item.createdAt = session.extracted.createdAt;
      item.format = session.extracted.format;
      item.bitrate = session.extracted.bitrate;
      item.sampleRate = session.extracted.sampleRate;
      item.channels = session.extracted.channels;
      item.trackNo = session.extracted.trackNo;
      item.trackTotal = session.extracted.trackTotal;
      item.trackLabel = session.extracted.trackLabel;
      item.discNo = session.extracted.discNo;
      item.duration = session.extracted.duration;
      item.lyricsHint = session.extracted.lyricsHint;
      this.refreshBatchItemStatus(item);
      // Even if user explicitly skipped cover/title/artist during interactive fix, mark as ready unless duplicate!
      if (item.status === 'incomplete') {
        item.status = 'ready';
        item.missingFields = [];
      }
      batch.lastNotice = this.tr(
        batch.lang,
        `✅ تغییرات «${item.title}» ذخیره شد و به صف بازگشتید.`,
        `✅ Saved changes for "${item.title}" back to batch.`,
      );
    }
    this.sortBatchItemsByTrackOrder(batch.items);
    this.batchSessions.set(batchKey, batch);
    batch.activeMessageId = undefined;
    await this.renderBatchDashboard(token, batch, batchKey);
  }

  private async publishBatchSession(
    token: string,
    batch: BatchUploadSession,
    sessionKey: string,
    msgId?: number,
  ): Promise<void> {
    const lang = batch.lang;
    this.batchSessions.delete(sessionKey);
    await this.deleteMessageSafe(token, batch.chatId, msgId ?? batch.activeMessageId);

    let published = 0;
    let skippedDuplicates = 0;
    let skippedIncomplete = 0;
    let failed = 0;
    const publishedTitles: string[] = [];

    // Always publish in artist/album/Track order
    this.sortBatchItemsByTrackOrder(batch.items);
    for (const item of batch.items) {
      this.refreshBatchItemStatus(item);
      if (item.status === 'duplicate') {
        skippedDuplicates += 1;
        this.cleanupBatchItemTempFiles(item);
        continue;
      }
      if (item.status === 'incomplete' && item.missingFields.length > 0) {
        // Keep publishing items explicitly marked ready earlier; skip unfixed incomplete items
        skippedIncomplete += 1;
        this.cleanupBatchItemTempFiles(item);
        continue;
      }

      const res = await this.publishTrackToLibrary({
        tempFilePath: item.tempFilePath,
        originalName: item.originalName,
        ext: item.ext,
        title: item.title,
        titleEn: item.titleEn,
        artist: item.artist || 'Unknown Artist',
        album: item.albumCleared ? '' : item.album,
        albumEn: item.albumCleared ? undefined : item.albumEn,
        albumCleared: item.albumCleared,
        selectedPlaylists: batch.selectedPlaylists,
        genres: batch.selectedGenres,
        customCoverTempPath: item.customCoverTempPath,
        customCoverExt: item.customCoverExt,
        actorLabel: batch.actorLabel,
        lang,
        created_date: item.created_date,
        createdDate: item.createdDate,
        createdAt: item.createdAt,
        format: item.format,
        bitrate: item.bitrate,
        sampleRate: item.sampleRate,
        channels: item.channels,
        trackNo: item.trackNo,
        trackTotal: item.trackTotal,
        trackLabel: item.trackLabel,
        discNo: item.discNo,
        lyricsHint: item.lyricsHint,
      });

      if (res.ok) {
        published += 1;
        const trackBadge = item.trackLabel ? `[${this.mdEscape(item.trackLabel)}] ` : '';
        const batchBase = String(process.env.APP_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
        const linkSuffix = res.shareCode && batchBase ? ` — ${batchBase}/s/${encodeURIComponent(res.shareCode)}` : '';
        publishedTitles.push(`• ${trackBadge}${this.mdEscape(item.title)} — ${this.mdEscape(item.artist || 'Unknown Artist')}${linkSuffix}`);
      } else if (res.blockedDuplicate) {
        skippedDuplicates += 1;
        this.cleanupBatchItemTempFiles(item);
      } else {
        failed += 1;
        this.appendLog('error', 'upload', batch.actorLabel, `خطا در انتشار «${item.title || item.originalName}»: ${this.redact(res.error || 'unknown').slice(0, 180)}`);
        this.cleanupBatchItemTempFiles(item);
      }
    }

    this.appendLog(
      failed > 0 ? 'warn' : 'info',
      'upload',
      batch.actorLabel,
      `انتشار صف گروهی پایان یافت — منتشر: ${published} | تکراری: ${skippedDuplicates} | ناقص: ${skippedIncomplete} | خطا: ${failed}`,
    );
    await this.saveConfig().catch(() => {});

    const lines = [
      this.tr(lang, '✅ *نتیجه انتشار آپلود گروهی*', '✅ *Batch Upload Summary*'),
      '',
      this.tr(lang, `• منتشرشده: *${published}*`, `• Published: *${published}*`),
      skippedDuplicates > 0
        ? this.tr(lang, `• ردشده (تکراری): *${skippedDuplicates}*`, `• Skipped (duplicates): *${skippedDuplicates}*`)
        : '',
      skippedIncomplete > 0
        ? this.tr(lang, `• ردشده (ناقص): *${skippedIncomplete}*`, `• Skipped (incomplete): *${skippedIncomplete}*`)
        : '',
      failed > 0 ? this.tr(lang, `• خطا: *${failed}*`, `• Failed: *${failed}*`) : '',
      publishedTitles.length ? `\n${publishedTitles.slice(0, 12).join('\n')}` : '',
    ].filter(Boolean);

    await this.sendText(token, batch.chatId, lines.join('\n'));
  }

  private cleanupBatchItemTempFiles(item: BatchUploadItem): void {
    try {
      if (fs.existsSync(item.tempFilePath)) fs.unlinkSync(item.tempFilePath);
    } catch {
      /* ignore */
    }
    if (item.customCoverTempPath) {
      try {
        if (fs.existsSync(item.customCoverTempPath)) fs.unlinkSync(item.customCoverTempPath);
      } catch {
        /* ignore */
      }
    }
  }

  private async cancelBatchSession(
    token: string,
    sessionKey: string,
    chatId: string,
    lang: 'fa' | 'en',
    msgId?: number,
  ): Promise<void> {
    const batch = this.batchSessions.get(sessionKey);
    this.batchSessions.delete(sessionKey);
    if (batch) {
      for (const item of batch.items) {
        this.cleanupBatchItemTempFiles(item);
      }
    }
    await this.deleteMessageSafe(token, chatId, msgId ?? batch?.activeMessageId);
    await this.sendText(
      token,
      chatId,
      this.tr(lang, '🚫 صف آپلود گروهی لغو و پاک‌سازی شد.', '🚫 Batch upload cancelled and cleared.'),
    );
  }

  private async openBatchItemInEditor(
    token: string,
    batch: BatchUploadSession,
    item: BatchUploadItem,
    sessionKey: string,
    options: { msgId?: number; openInPreview: boolean },
  ): Promise<void> {
    await this.startUploadWizardFromTempFile({
      token,
      chatId: batch.chatId,
      userId: batch.userId,
      sessionKey,
      actorLabel: batch.actorLabel,
      lang: batch.lang,
      sessionId: item.id,
      tempFilePath: item.tempFilePath,
      originalName: item.originalName,
      ext: item.ext,
      initialTitle: item.title,
      initialTitleEn: item.titleEn,
      initialArtist: item.artist,
      initialAlbum: item.album,
      initialAlbumEn: item.albumEn,
      initialAlbumCleared: item.albumCleared,
      customCoverTempPath: item.customCoverTempPath,
      customCoverExt: item.customCoverExt,
      coverSource: item.coverSource,
      caption: item.captionRaw,
      statusMsgId: options.msgId ?? batch.activeMessageId,
      batchReturnSessionKey: sessionKey,
      batchItemId: item.id,
      skipPlaylistAndGenres: true,
      openInPreview: options.openInPreview,
    });
  }

  private async handleBatchCallback(
    token: string,
    data: string,
    sessionKey: string,
    chatId: string,
    lang: 'fa' | 'en',
    msgId?: number,
  ): Promise<void> {
    if (data === 'bt:cancel') {
      await this.cancelBatchSession(token, sessionKey, chatId, lang, msgId);
      return;
    }
    const batch = this.batchSessions.get(sessionKey);
    if (!batch) {
      await this.sendText(
        token,
        chatId,
        this.tr(lang, 'صف آپلود گروهی منقضی یا بسته شده است.', 'Batch session expired or closed.'),
      );
      return;
    }
    if (data === 'bt:dash') {
      await this.renderBatchDashboard(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:album') {
      await this.renderBatchAlbumConfirm(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:alb:keep') {
      batch.albumDecisionState = 'kept';
      batch.lastNotice = this.tr(
        lang,
        '✅ آلبوم‌ها نگه داشته شدند (حذف نمی‌شوند). می‌توانید ترک‌ها را تکی ویرایش یا صف را منتشر کنید.',
        '✅ Albums kept (will not be deleted). You can now edit individual tracks or publish.',
      );
      this.batchSessions.set(sessionKey, batch);
      await this.renderBatchDashboard(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:alb:clearall') {
      for (const item of batch.items) {
        item.album = '';
        item.albumEn = undefined;
        item.albumCleared = true;
        this.refreshBatchItemStatus(item);
      }
      batch.albumDecisionState = 'cleared';
      batch.lastNotice = this.tr(
        lang,
        '🗑 آلبوم از تمام ترک‌های صف حذف شد.',
        '🗑 Album metadata cleared for all queued tracks.',
      );
      this.batchSessions.set(sessionKey, batch);
      await this.renderBatchDashboard(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:alb:setall') {
      await this.renderBatchTextEditPrompt(token, batch, sessionKey, 'album', msgId);
      return;
    }
    if (data === 'bt:artistall') {
      await this.renderBatchTextEditPrompt(token, batch, sessionKey, 'artist', msgId);
      return;
    }
    if (data === 'bt:tracks') {
      batch.trackListPage = 0;
      await this.renderBatchTrackList(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:tpage:')) {
      batch.trackListPage = Math.max(0, Math.floor(Number(data.slice('bt:tpage:'.length)) || 0));
      await this.renderBatchTrackList(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:track:')) {
      const targetId = data.slice('bt:track:'.length);
      const target = batch.items.find((i) => i.id === targetId);
      if (!target) {
        await this.renderBatchTrackList(token, batch, sessionKey, msgId);
        return;
      }
      await this.openBatchItemInEditor(token, batch, target, sessionKey, {
        msgId,
        openInPreview: true,
      });
      return;
    }
    if (data === 'bt:pl') {
      await this.renderBatchPlaylistPicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:plclear') {
      batch.selectedPlaylists = [];
      await this.renderBatchPlaylistPicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:plpage:')) {
      batch.playlistPage = Math.max(0, Math.floor(Number(data.slice('bt:plpage:'.length)) || 0));
      await this.renderBatchPlaylistPicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:pltog:')) {
      const idx = Math.floor(Number(data.slice('bt:pltog:'.length)));
      if (!Number.isInteger(idx) || idx < 0 || idx >= batch.playlistOptions.length) return;
      const name = batch.playlistOptions[idx];
      const set = new Set(batch.selectedPlaylists);
      if (set.has(name)) set.delete(name);
      else set.add(name);
      batch.selectedPlaylists = [...set];
      await this.renderBatchPlaylistPicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:gn') {
      await this.renderBatchGenrePicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:gclear') {
      batch.selectedGenres = [];
      await this.renderBatchGenrePicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:gpage:')) {
      batch.genrePage = Math.max(0, Math.floor(Number(data.slice('bt:gpage:'.length)) || 0));
      await this.renderBatchGenrePicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data.startsWith('bt:gtog:')) {
      const idx = Math.floor(Number(data.slice('bt:gtog:'.length)));
      if (!Number.isInteger(idx) || idx < 0 || idx >= batch.genreOptions.length) return;
      const g = batch.genreOptions[idx];
      const set = new Set(batch.selectedGenres);
      if (set.has(g)) set.delete(g);
      else set.add(g);
      batch.selectedGenres = [...set];
      await this.renderBatchGenrePicker(token, batch, sessionKey, msgId);
      return;
    }
    if (data === 'bt:fix') {
      const incomplete = batch.items.find((i) => i.status === 'incomplete');
      if (!incomplete) {
        await this.renderBatchDashboard(token, batch, sessionKey, msgId);
        return;
      }
      await this.openBatchItemInEditor(token, batch, incomplete, sessionKey, {
        msgId,
        openInPreview: false,
      });
      return;
    }
    if (data === 'bt:confirm') {
      const { tracksWithAlbumCount } = this.getBatchAlbumSummary(batch.items);
      if (tracksWithAlbumCount > 0 && (!batch.albumDecisionState || batch.albumDecisionState === 'pending')) {
        await this.renderBatchAlbumConfirm(token, batch, sessionKey, msgId, { fromPublishGate: true });
        return;
      }
      await this.publishBatchSession(token, batch, sessionKey, msgId);
      return;
    }
  }

  // ---- External Website Audio Scanner Menu ----

  private async sendSiteScanMenu(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
    note?: string,
  ): Promise<void> {
    const text = [
      this.tr(lang, '🌐 *اسکن هوشمند سایت‌های صوتی*', '🌐 *Smart External Site Scanner*'),
      '',
      this.tr(
        lang,
        'با این بخش می‌توانید آثار صوتی جدید سایت‌های مجاز (مثل `sarallah-zn.com/media`) را مستقیم اسکن کنید، وضعیت تکراری‌بودن را ببینید و هر اثر را تکی یا گروهی وارد خیمه کنید.\n\n• برای اسکن مستقیم دستور `/scan https://sarallah-zn.com/media` هم فعال است.',
        'Scan allowlisted external audio sites (such as `sarallah-zn.com/media`), automatically detect duplicates against Khime, and import tracks individually or in batch.\n\n• You can also use `/scan https://sarallah-zn.com/media`.',
      ),
      note ? `\n${note}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: this.tr(lang, '🔍 اسکن sarallah-zn.com/media', '🔍 Scan sarallah-zn.com/media'),
              callback_data: 'sc:run:sarallah:1',
            },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private async runExternalSiteScanAndShow(
    token: string,
    chatId: string,
    sessionKey: string,
    lang: 'fa' | 'en',
    targetUrl: string,
    remotePage = 1,
    editMessageId?: number,
  ): Promise<void> {
    if (!isAllowedScannerUrl(targetUrl)) {
      await this.sendSiteScanMenu(
        token,
        chatId,
        lang,
        editMessageId,
        this.tr(
          lang,
          '⛔ این آدرس در فهرست دامنه‌های HTTPS مجاز اسکن قرار ندارد.',
          '⛔ This URL is not in the allowed HTTPS scanner host list.',
        ),
      );
      return;
    }

    const waitId = await this.editOrSendMessage(token, chatId, editMessageId, {
      text: this.tr(
        lang,
        `⏳ در حال اسکن ${this.mdEscape(targetUrl)} (صفحه ${remotePage})...`,
        `⏳ Scanning ${this.mdEscape(targetUrl)} (page ${remotePage})...`,
      ),
      parse_mode: 'Markdown',
    });

    try {
      const result = await scanExternalSite(targetUrl, { page: remotePage, limit: 12 });
      const musicIndex = this.deps.getMusicIndex();
      const annotated = result.items.map((item) => ({
        ...item,
        duplicate: findStrictDuplicateTracks(item.title, item.artist, musicIndex).length > 0,
      }));
      const scanSession: SiteScanSession = {
        sourceUrl: result.sourceUrl,
        mode: result.mode,
        totalReported: result.totalReported,
        remotePage: result.page,
        displayPage: 0,
        items: annotated,
        activeMessageId: waitId,
        updatedAt: Date.now(),
      };
      this.scanSessions.set(sessionKey, scanSession);
      await this.renderSiteScanResults(token, chatId, scanSession, sessionKey, lang, waitId);
    } catch (err) {
      await this.sendSiteScanMenu(
        token,
        chatId,
        lang,
        waitId,
        this.tr(
          lang,
          `❌ خطا در اسکن سایت: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
          `❌ Site scan failed: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`,
        ),
      );
    }
  }

  private async renderSiteScanResults(
    token: string,
    chatId: string,
    scan: SiteScanSession,
    sessionKey: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const newItems = scan.items.filter((i) => !i.duplicate);
    const pageSize = 6;
    const totalPages = Math.max(1, Math.ceil(scan.items.length / pageSize));
    const page = Math.min(Math.max(0, scan.displayPage || 0), totalPages - 1);
    scan.displayPage = page;
    const start = page * pageSize;
    const slice = scan.items.slice(start, start + pageSize);

    const lines = [
      this.tr(lang, `🌐 *نتایج اسکن سایت* (صفحه منبع ${scan.remotePage})`, `🌐 *Site Scan Results* (source page ${scan.remotePage})`),
      this.tr(
        lang,
        `• منبع: \`${this.mdEscape(scan.sourceUrl)}\`\n• یافت‌شده: *${scan.items.length}* | 🆕 جدید: *${newItems.length}* | ⛔ تکراری: *${scan.items.length - newItems.length}*`,
        `• Source: \`${this.mdEscape(scan.sourceUrl)}\`\n• Found: *${scan.items.length}* | 🆕 New: *${newItems.length}* | ⛔ Duplicate: *${scan.items.length - newItems.length}*`,
      ),
      '',
    ];

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
    if (slice.length === 0) {
      lines.push(this.tr(lang, 'فایل صوتی در این صفحه پیدا نشد.', 'No audio files found on this page.'));
    } else {
      slice.forEach((item, off) => {
        const idx = start + off;
        const badge = item.duplicate ? '⛔' : '🆕';
        lines.push(
          `${idx + 1}. ${badge} *${this.mdEscape(item.title)}* — ${this.mdEscape(item.artist || this.tr(lang, 'نامشخص', 'Unknown'))}` +
            (item.date ? ` _(${item.date})_` : ''),
        );
        if (!item.duplicate) {
          keyboard.push([
            {
              text: `📥 ${idx + 1}. ${item.title.slice(0, 32)}`,
              callback_data: `sc:pick:${idx}`,
            },
          ]);
        }
      });
    }

    if (newItems.length > 0) {
      keyboard.unshift([
        {
          text: this.tr(lang, `📦 افزودن همه جدیدها به صف گروهی (${newItems.length})`, `📦 Queue All New (${newItems.length})`),
          callback_data: 'sc:batch',
        },
      ]);
    }

    const nav: Array<{ text: string; callback_data: string }> = [];
    if (page > 0) nav.push({ text: this.tr(lang, '◀ قبلی', '◀ Prev'), callback_data: `sc:page:${page - 1}` });
    if (page < totalPages - 1) nav.push({ text: this.tr(lang, 'بعدی ▶', 'Next ▶'), callback_data: `sc:page:${page + 1}` });
    if (nav.length) keyboard.push(nav);

    if (scan.mode === 'sarallah_api') {
      const apiNav: Array<{ text: string; callback_data: string }> = [];
      if (scan.remotePage > 1) {
        apiNav.push({
          text: this.tr(lang, `⏪ صفحه سایت ${scan.remotePage - 1}`, `⏪ Site Page ${scan.remotePage - 1}`),
          callback_data: `sc:run:sarallah:${scan.remotePage - 1}`,
        });
      }
      apiNav.push({
        text: this.tr(lang, `⏩ صفحه سایت ${scan.remotePage + 1}`, `⏩ Site Page ${scan.remotePage + 1}`),
        callback_data: `sc:run:sarallah:${scan.remotePage + 1}`,
      });
      keyboard.push(apiNav);
    }

    keyboard.push([
      { text: this.tr(lang, '🔙 بازگشت', '🔙 Back'), callback_data: 'menu:scan' },
      { text: this.tr(lang, '🏠 منو', '🏠 Menu'), callback_data: 'menu:main' },
    ]);

    const msgId = await this.editOrSendMessage(token, chatId, editMessageId ?? scan.activeMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: keyboard },
    });
    scan.activeMessageId = msgId;
    this.scanSessions.set(sessionKey, scan);
  }

  private async downloadScannedItemToTemp(
    item: ScannedSiteAudioItem,
  ): Promise<{
    audioTempPath: string;
    ext: string;
    coverTempPath?: string;
    coverExt?: string;
  }> {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const rawExt = path.extname(item.filename || '').toLowerCase();
    const ext = ALLOWED_AUDIO_EXTS.includes(rawExt) ? rawExt : '.mp3';
    const audioTempPath = path.join(this.uploadTmpDir, `sc_${id}${ext}`);
    await downloadAllowlistedMedia(item.audioUrl, audioTempPath, {
      referer: item.sourceSite.includes('sarallah') ? SARALLAH_REFERER : undefined,
      kind: 'audio',
    });

    let coverTempPath: string | undefined;
    let coverExt: string | undefined;
    if (item.coverUrl && isAllowedScannerUrl(item.coverUrl)) {
      try {
        const rawCExt = path.extname(new URL(item.coverUrl).pathname).toLowerCase();
        coverExt = IMAGE_COVER_EXTS.includes(rawCExt) ? (rawCExt === '.jpeg' ? '.jpg' : rawCExt) : '.jpg';
        coverTempPath = path.join(this.uploadTmpDir, `sc_cov_${id}${coverExt}`);
        await downloadAllowlistedMedia(item.coverUrl, coverTempPath, {
          referer: item.sourceSite.includes('sarallah') ? SARALLAH_REFERER : undefined,
          kind: 'cover',
        });
      } catch {
        coverTempPath = undefined;
        coverExt = undefined;
      }
    }
    return { audioTempPath, ext, coverTempPath, coverExt };
  }

  private async handleSiteScanCallback(
    token: string,
    data: string,
    sessionKey: string,
    chatId: string,
    userId: string,
    actorLabel: string,
    lang: 'fa' | 'en',
    msgId?: number,
  ): Promise<void> {
    if (data.startsWith('sc:run:sarallah:')) {
      const remotePage = Math.max(1, Math.floor(Number(data.slice('sc:run:sarallah:'.length)) || 1));
      await this.runExternalSiteScanAndShow(token, chatId, sessionKey, lang, SARALLAH_MEDIA_PAGE_URL, remotePage, msgId);
      return;
    }
    const scan = this.scanSessions.get(sessionKey);
    if (!scan) {
      await this.sendSiteScanMenu(token, chatId, lang, msgId);
      return;
    }
    if (data.startsWith('sc:page:')) {
      scan.displayPage = Math.max(0, Math.floor(Number(data.slice('sc:page:'.length)) || 0));
      await this.renderSiteScanResults(token, chatId, scan, sessionKey, lang, msgId);
      return;
    }
    if (data.startsWith('sc:pick:')) {
      const idx = Math.floor(Number(data.slice('sc:pick:'.length)));
      const item = Number.isInteger(idx) && idx >= 0 && idx < scan.items.length ? scan.items[idx] : null;
      if (!item) return;
      if (item.duplicate) {
        await this.sendText(token, chatId, this.tr(lang, '⛔ این اثر قبلاً در سایت ثبت شده است.', '⛔ This track already exists in Khime.'));
        return;
      }
      const statusMsgId = await this.editOrSendMessage(token, chatId, msgId, {
        text: this.tr(lang, `📥 در حال دریافت «${this.mdEscape(item.title)}» و کاور...`, `📥 Downloading "${this.mdEscape(item.title)}" & cover...`),
        parse_mode: 'Markdown',
      });
      try {
        const dl = await this.downloadScannedItemToTemp(item);
        this.cleanupUploadSession(sessionKey);
        await this.startUploadWizardFromTempFile({
          token,
          chatId,
          userId,
          sessionKey,
          actorLabel,
          lang,
          sessionId: `sc_${Date.now().toString(36)}`,
          tempFilePath: dl.audioTempPath,
          originalName: item.filename,
          ext: dl.ext,
          initialTitle: item.title,
          initialArtist: item.artist,
          customCoverTempPath: dl.coverTempPath,
          customCoverExt: dl.coverExt,
          coverSource: dl.coverTempPath ? 'external' : 'none',
          caption: item.caption,
          statusMsgId,
        });
      } catch (err) {
        await this.sendSiteScanMenu(
          token,
          chatId,
          lang,
          statusMsgId,
          this.tr(lang, `❌ خطا در دانلود اثر: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`, `❌ Download failed: ${this.mdEscape(err instanceof Error ? err.message : String(err))}`),
        );
      }
      return;
    }
    if (data === 'sc:batch') {
      const fresh = scan.items.filter((i) => !i.duplicate).slice(0, 10);
      if (fresh.length === 0) {
        await this.sendText(token, chatId, this.tr(lang, 'اثر جدیدی برای افزودن وجود ندارد.', 'No new tracks to queue.'));
        return;
      }
      const waitId = await this.editOrSendMessage(token, chatId, msgId, {
        text: this.tr(lang, `⏳ در حال دریافت ${fresh.length} اثر جدید و افزودن به صف گروهی...`, `⏳ Downloading ${fresh.length} new tracks into batch queue...`),
        parse_mode: 'Markdown',
      });
      const batch = await this.createBatchSession(chatId, userId, actorLabel, lang, false);
      batch.activeMessageId = waitId;
      for (const item of fresh) {
        try {
          const dl = await this.downloadScannedItemToTemp(item);
          batch.items.push(
            this.buildBatchItemFromTempFile({
              id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
              tempFilePath: dl.audioTempPath,
              originalName: item.filename,
              ext: dl.ext,
              title: item.title,
              artist: item.artist,
              hasCover: Boolean(dl.coverTempPath),
              customCoverTempPath: dl.coverTempPath,
              customCoverExt: dl.coverExt,
              coverSource: dl.coverTempPath ? 'external' : 'none',
              captionRaw: item.caption,
            }),
          );
        } catch {
          /* skip single failed item so rest still queue */
        }
      }
      this.sortBatchItemsByTrackOrder(batch.items);
      this.batchSessions.set(sessionKey, batch);
      await this.renderBatchDashboard(token, batch, sessionKey, waitId);
      return;
    }
  }

  private async sendLanguageMenu(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const text = this.tr(
      lang,
      '🌐 *انتخاب زبان ربات*\nلطفاً زبان مورد نظر خود را انتخاب کنید:',
      '🌐 *Choose Bot Language*\nSelect your preferred language:',
    );
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: `${lang === 'fa' ? '✅ ' : ''}🇮🇷 فارسی`, callback_data: 'cfg:lang:fa' },
            { text: `${lang === 'en' ? '✅ ' : ''}🇬🇧 English`, callback_data: 'cfg:lang:en' },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private async sendBackupMenu(
    token: string,
    chatId: string,
    role: 'owner' | 'admin',
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    void role;
    const statusLabel =
      this.config.lastBackupStatus === 'success'
        ? this.tr(lang, '✅ موفق', '✅ Success')
        : this.config.lastBackupStatus === 'failed'
          ? this.tr(lang, '❌ ناموفق', '❌ Failed')
          : this.tr(lang, '⏳ هنوز اجرا نشده', '⏳ Idle');
    const lastAt = this.config.lastBackupAt
      ? new Date(this.config.lastBackupAt).toLocaleString(lang === 'en' ? 'en-US' : 'fa-IR')
      : this.tr(lang, 'ثبت نشده', 'Never');

    const text = [
      this.tr(lang, '📦 *مرکز مدیریت بکاپ*', '📦 *Backup Control Center*'),
      '',
      this.tr(
        lang,
        `• کانال مقصد: ${this.mdEscape(this.config.channelId || 'تنظیم‌نشده')}`,
        `• Target channel: ${this.mdEscape(this.config.channelId || 'Not set')}`,
      ),
      this.tr(
        lang,
        `• بکاپ خودکار: ${this.config.backupEnabled ? `روشن (هر ${this.config.backupIntervalHours} ساعت)` : 'خاموش'}`,
        `• Auto backup: ${this.config.backupEnabled ? `On (every ${this.config.backupIntervalHours}h)` : 'Off'}`,
      ),
      this.tr(lang, `• نوع بکاپ: \`${this.config.backupType}\``, `• Backup type: \`${this.config.backupType}\``),
      this.tr(lang, `• آخرین وضعیت: ${statusLabel}`, `• Last status: ${statusLabel}`),
      this.tr(lang, `• آخرین اجرا: ${this.mdEscape(lastAt)}`, `• Last run: ${this.mdEscape(lastAt)}`),
    ].join('\n');

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🚀 ارسال بکاپ الان', '🚀 Backup Now'), callback_data: 'cfg:run_bk' },
            { text: this.tr(lang, '⚙️ تنظیمات بکاپ', '⚙️ Backup Settings'), callback_data: 'menu:settings' },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private async sendPlaylistsSummary(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const pls = await this.listAllPlaylistsMerged();
    const body = pls.length
      ? pls
          .map((p) => `• ${this.mdEscape(p.name)}${p.kind === 'curated' ? (lang === 'en' ? ' _(Admin)_' : ' _(پنل ادمین)_') : ''}`)
          .join('\n')
      : this.tr(lang, 'پلی‌لیستی ثبت نشده است.', 'No playlists found.');
    const text = `${this.tr(lang, `📂 *همه پلی‌لیست‌های موجود* (${pls.length})`, `📂 *All Available Playlists* (${pls.length})`)}\n\n${body}`;
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }]],
      },
    });
  }

  private async handleWatchCommand(
    token: string,
    chatId: string,
    args: string[],
    role: 'owner' | 'admin',
    lang: 'fa' | 'en',
  ): Promise<void> {
    const sub = String(args[0] || '').toLowerCase();
    const actor = `${role}:${chatId}`;
    if (sub === 'check') {
      const note = await this.checkWatchedChannels({ manual: true });
      await this.sendWatchMenu(token, chatId, role, lang, undefined, note);
      return;
    }
    if (sub === 'add' && args[1]) {
      const username = normalizeWatchedChannelUsername(args[1]);
      if (!username) {
        await this.sendText(
          token,
          chatId,
          this.tr(lang, '⚠️ آدرس یا یوزرنیم کانال نامعتبر است.', '⚠️ Invalid channel username or link.'),
        );
        return;
      }
      const next = normalizeWatchedChannelsList([...this.config.watchedChannels, username]);
      await this.updateConfig({ watchedChannels: next }, { isOwner: role === 'owner', actor });
      await this.sendWatchMenu(
        token,
        chatId,
        role,
        lang,
        undefined,
        this.tr(lang, `✅ کانال @${username} اضافه شد.`, `✅ Added @${username}.`),
      );
      return;
    }
    if ((sub === 'remove' || sub === 'del') && args[1]) {
      const username = normalizeWatchedChannelUsername(args[1]);
      if (!username) return;
      const next = this.config.watchedChannels.filter((c) => c !== username);
      await this.updateConfig({ watchedChannels: next }, { isOwner: role === 'owner', actor });
      await this.sendWatchMenu(
        token,
        chatId,
        role,
        lang,
        undefined,
        this.tr(lang, `🗑 کانال @${username} حذف شد.`, `🗑 Removed @${username}.`),
      );
      return;
    }
    await this.sendWatchMenu(token, chatId, role, lang);
  }

  private async sendWatchMenu(
    token: string,
    chatId: string,
    _role: 'owner' | 'admin',
    lang: 'fa' | 'en',
    editMessageId?: number,
    statusNote?: string,
  ): Promise<void> {
    const channels = this.config.watchedChannels || [];
    const listText = channels.length
      ? channels
          .map((c) => {
            const st = this.channelWatchStats[c];
            const lastId = Number(this.config.channelWatchLastPostIds?.[c] || 0);
            const detail = st
              ? this.tr(lang, ` — ${st.found} صوتی | آخرین پست: #${st.latestPostId || lastId || 0}`, ` — ${st.found} audio | last #${st.latestPostId || lastId || 0}`)
              : lastId > 0
                ? this.tr(lang, ` — آخرین پست: #${lastId}`, ` — last #${lastId}`)
                : '';
            return `• @${this.mdEscape(c)} (https://t.me/${c})${detail}`;
          })
          .join('\n')
      : this.tr(lang, 'هیچ کانالی ثبت نشده است.', 'No channels configured.');

    const text = [
      this.tr(lang, '📡 *پایش مداوم کانال‌های عمومی*', '📡 *Continuous Public Channel Watcher*'),
      '',
      this.tr(
        lang,
        `• وضعیت: ${this.config.channelWatchEnabled ? '✅ فعال' : '⏸ متوقف'}\n• بازه پایش: هر ${this.config.channelWatchIntervalMinutes} دقیقه\n• حالت: پایش مستقیم لینک عمومی \`t.me/s\` *(بدون نیاز به ادمین بودن ربات در کانال)*`,
        `• Status: ${this.config.channelWatchEnabled ? '✅ Active' : '⏸ Paused'}\n• Interval: every ${this.config.channelWatchIntervalMinutes} min\n• Mode: Public \`t.me/s\` polling *(no bot admin role required)*`,
      ),
      '',
      listText,
      '',
      this.tr(
        lang,
        'با افزودن یا حذف: `/watch add @channel` و `/watch remove @channel`',
        'Manage channels: `/watch add @channel` or `/watch remove @channel`',
      ),
      statusNote ? `\n${statusNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🔍 بررسی الان', '🔍 Check Now'), callback_data: 'cw:check' },
            {
              text: this.config.channelWatchEnabled
                ? this.tr(lang, '⏸ توقف پایش', '⏸ Pause')
                : this.tr(lang, '▶️ شروع پایش', '▶️ Resume'),
              callback_data: 'cw:toggle',
            },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private getNotifyRecipientChatIds(): string[] {
    const out = new Set<string>();
    for (const id of [...this.config.ownerIds, ...this.config.adminIds]) {
      const clean = String(id || '').trim();
      if (/^-?\d+$/.test(clean)) out.add(clean);
    }
    return [...out];
  }

  private rememberChannelAlert(alert: PendingChannelAlert): void {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [k, v] of this.pendingChannelAlerts.entries()) {
      if (v.createdAt < cutoff) this.pendingChannelAlerts.delete(k);
    }
    if (this.pendingChannelAlerts.size >= 100) {
      const firstKey = this.pendingChannelAlerts.keys().next().value;
      if (firstKey) this.pendingChannelAlerts.delete(firstKey);
    }
    this.pendingChannelAlerts.set(alert.id, alert);
  }

  private async notifyAdminsOfChannelPost(token: string, alert: PendingChannelAlert): Promise<void> {
    const recipients = this.getNotifyRecipientChatIds();
    if (recipients.length === 0) return;

    for (const chatId of recipients) {
      const lang = this.getLang(chatId);
      const captionPreview = alert.caption ? `\n📝 ${this.mdEscape(alert.caption.slice(0, 220))}` : '';
      const text = this.tr(
        lang,
        `📢 *پست صوتی جدید در کانال @${this.mdEscape(alert.channelUsername)}*\n\n` +
          `🎵 عنوان: *${this.mdEscape(alert.title)}*\n` +
          (alert.performer ? `🎙 مداح / هنرمند: *${this.mdEscape(alert.performer)}*\n` : '') +
          `🔗 لینک پست: ${alert.postUrl}${captionPreview}\n\n` +
          `آیا مایل به شروع آپلود هوشمند این نوا هستید؟`,
        `📢 *New audio post in @${this.mdEscape(alert.channelUsername)}*\n\n` +
          `🎵 Title: *${this.mdEscape(alert.title)}*\n` +
          (alert.performer ? `🎙 Artist: *${this.mdEscape(alert.performer)}*\n` : '') +
          `🔗 Post: ${alert.postUrl}${captionPreview}\n\n` +
          `Would you like to start the smart upload wizard for this track?`,
      );
      const messageId = await this.sendMessageAndGetId(token, {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              { text: this.tr(lang, '✅ بله، شروع آپلود', '✅ Yes, start upload'), callback_data: `cw:start:${alert.id}` },
              { text: this.tr(lang, '❌ نادیده گرفتن', '❌ Ignore'), callback_data: `cw:ignore:${alert.id}` },
            ],
          ],
        },
      });
      alert.notifiedMessages.push({ chatId, messageId });
    }
  }

  private async handleIncomingChannelPost(
    token: string,
    post: NonNullable<TelegramUpdate['channel_post']>,
  ): Promise<void> {
    const channelUser = normalizeWatchedChannelUsername(post.chat?.username);
    if (!channelUser) return;
    const watched = new Set(this.config.watchedChannels || []);
    if (!this.config.channelWatchEnabled || !watched.has(channelUser)) return;

    const audio = post.audio;
    const doc = post.document;
    const isAudioDoc =
      doc &&
      (String(doc.mime_type || '').startsWith('audio/') ||
        ALLOWED_AUDIO_EXTS.includes(path.extname(String(doc.file_name || '')).toLowerCase()));
    if (!audio && !isAudioDoc) return;

    const postId = Number(post.message_id || 0);
    const prevLast = Number(this.config.channelWatchLastPostIds?.[channelUser] || 0);
    if (postId > 0 && postId <= prevLast) return;
    if (postId > 0) {
      this.config.channelWatchLastPostIds = {
        ...this.config.channelWatchLastPostIds,
        [channelUser]: postId,
      };
      await this.saveConfig().catch(() => {});
    }

    const media = audio || doc!;
    const filename = (audio?.file_name || doc?.file_name || `track_${postId || Date.now()}.mp3`).trim();
    const alert: PendingChannelAlert = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      channelUsername: channelUser,
      postId,
      postUrl: `https://t.me/${channelUser}/${postId}`,
      title: String(audio?.title || path.basename(filename, path.extname(filename))).trim(),
      performer: String(audio?.performer || '').trim(),
      caption: String(post.caption || post.text || '').trim(),
      filename,
      fileId: media.file_id,
      mimeType: media.mime_type,
      fileSize: media.file_size,
      createdAt: Date.now(),
      notifiedMessages: [],
    };
    this.rememberChannelAlert(alert);
    this.appendLog('info', 'upload', `@${channelUser}`, `پست صوتی جدید شناسایی شد: ${alert.title}`);
    await this.saveConfig().catch(() => {});
    await this.notifyAdminsOfChannelPost(token, alert);
  }

  public async checkWatchedChannels(opts?: { manual?: boolean }): Promise<string> {
    if (this.channelWatchInFlight) {
      return '⏳ بررسی کانال‌ها هم‌اکنون در حال اجرا است.';
    }
    if (!this.config.channelWatchEnabled && !opts?.manual) return '';
    const token = this.getEffectiveToken();
    if (!token && !opts?.manual) return '';

    const intervalMs = Math.max(1, this.config.channelWatchIntervalMinutes || 5) * 60_000;
    if (!opts?.manual && Date.now() - this.lastChannelWatchAt < intervalMs) return '';

    const channels = normalizeWatchedChannelsList(this.config.watchedChannels);
    if (channels.length === 0) return 'هیچ کانالی برای پایش ثبت نشده است.';

    this.channelWatchInFlight = true;
    this.lastChannelWatchAt = Date.now();
    let newAlerts = 0;
    let updatedWatermark = false;

    try {
      for (const username of channels) {
        if (!SAFE_CHANNEL_USERNAME_RE.test(username)) continue;
        const url = `https://t.me/s/${username}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10_000);
        try {
          const res = await fetch(url, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KhimeChannelWatcher/1.0)' },
          });
          if (!res.ok) continue;
          const html = (await res.text()).slice(0, 2_000_000);
          const posts = parsePublicChannelAudioPosts(html, username);
          if (posts.length === 0) continue;

          const maxId = posts[posts.length - 1].postId;
          this.channelWatchStats[username] = {
            found: posts.length,
            latestPostId: maxId,
            checkedAt: Date.now(),
          };
          const prevLast = Number(this.config.channelWatchLastPostIds?.[username] || 0);

          if (prevLast <= 0 && !opts?.manual) {
            // First scan: record baseline watermark so old history isn't spammed
            this.config.channelWatchLastPostIds = {
              ...this.config.channelWatchLastPostIds,
              [username]: maxId,
            };
            updatedWatermark = true;
            continue;
          }

          const fresh = prevLast > 0 ? posts.filter((p) => p.postId > prevLast) : posts.slice(-1);
          if (fresh.length > 0 && maxId > prevLast) {
            this.config.channelWatchLastPostIds = {
              ...this.config.channelWatchLastPostIds,
              [username]: maxId,
            };
            updatedWatermark = true;
          }

          for (const p of fresh.slice(-5)) {
            const alert: PendingChannelAlert = {
              id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
              channelUsername: p.channelUsername,
              postId: p.postId,
              postUrl: p.postUrl,
              title: p.title,
              performer: p.performer,
              caption: p.caption,
              filename: p.filename,
              audioUrl: p.audioUrl,
              createdAt: Date.now(),
              notifiedMessages: [],
            };
            this.rememberChannelAlert(alert);
            newAlerts += 1;
            if (token) await this.notifyAdminsOfChannelPost(token, alert);
          }
        } catch {
          /* network/timeout failure for one channel doesn't break others */
        } finally {
          clearTimeout(timer);
        }
      }

      if (updatedWatermark) {
        await this.saveConfig().catch(() => {});
      }
      const statSummary = channels
        .map((c) => {
          const st = this.channelWatchStats[c];
          return st ? `@${c}: ${st.found} فایل صوتی (آخرین پست #${st.latestPostId})` : '';
        })
        .filter(Boolean)
        .join(' | ');
      return newAlerts > 0
        ? `✅ ${newAlerts} پست جدید شناسایی و به مدیران اطلاع داده شد.${statSummary ? `\n${statSummary}` : ''}`
        : `ℹ️ پست صوتی جدیدی یافت نشد.${statSummary ? `\n${statSummary}` : ''}`;
    } finally {
      this.channelWatchInFlight = false;
    }
  }

  private async handleChannelAlertIgnore(
    token: string,
    alertId: string,
    chatId: string,
    lang: 'fa' | 'en',
    msgId?: number,
  ): Promise<void> {
    const alert = this.pendingChannelAlerts.get(alertId);
    this.pendingChannelAlerts.delete(alertId);
    await this.deleteMessageSafe(token, chatId, msgId);
    await this.sendText(
      token,
      chatId,
      this.tr(
        lang,
        `⏭ پست ${alert ? `«${this.mdEscape(alert.title)}» ` : ''}نادیده گرفته شد.`,
        `⏭ Post ${alert ? `"${this.mdEscape(alert.title)}" ` : ''}ignored.`,
      ),
    );
  }

  private async handleChannelAlertStart(
    token: string,
    alertId: string,
    chatId: string,
    userId: string,
    actorLabel: string,
    lang: 'fa' | 'en',
    msgId?: number,
  ): Promise<void> {
    const alert = this.pendingChannelAlerts.get(alertId);
    if (!alert) {
      await this.deleteMessageSafe(token, chatId, msgId);
      await this.sendText(
        token,
        chatId,
        this.tr(lang, 'این اعلان منقضی یا قبلاً بررسی شده است.', 'This notification has expired or was already handled.'),
      );
      return;
    }

    this.pendingChannelAlerts.delete(alertId);
    await this.deleteMessageSafe(token, chatId, msgId);

    const sessionKey = `${chatId}:${userId}`;
    this.cleanupUploadSession(sessionKey);
    const sessionId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const ext = ALLOWED_AUDIO_EXTS.includes(path.extname(alert.filename).toLowerCase())
      ? path.extname(alert.filename).toLowerCase()
      : '.mp3';
    const tempFilePath = path.join(this.uploadTmpDir, `${sessionId}${ext}`);

    const statusMsgId = await this.sendMessageAndGetId(token, {
      chat_id: chatId,
      text: this.tr(
        lang,
        `📥 در حال دریافت «${this.mdEscape(alert.title)}» از کانال @${this.mdEscape(alert.channelUsername)}...`,
        `📥 Downloading "${this.mdEscape(alert.title)}" from @${this.mdEscape(alert.channelUsername)}...`,
      ),
    });

    try {
      if (alert.fileId) {
        await this.transport.downloadFile(token, alert.fileId, tempFilePath);
      } else if (alert.audioUrl && isAllowedTelegramMediaUrl(alert.audioUrl)) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 45_000);
        try {
          const res = await fetch(alert.audioUrl, { signal: ctrl.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > TELEGRAM_MAX_DOCUMENT_BYTES) {
            throw new Error(this.tr(lang, 'حجم فایل بیش از ۴۸ مگابایت است.', 'File exceeds 48 MB limit.'));
          }
          fs.mkdirSync(path.dirname(tempFilePath), { recursive: true });
          await fs.promises.writeFile(tempFilePath, buf);
        } finally {
          clearTimeout(timer);
        }
      } else {
        await this.editOrSendMessage(token, chatId, statusMsgId, {
          text: this.tr(
            lang,
            `ℹ️ تلگرام لینک دانلود مستقیم این فایل را در پیش‌نمایش عمومی نمایش نداده است.\nلطفاً این پست را مستقیماً به ربات *فوروارد* کنید تا مراحل هوشمند آپلود فوراً شروع شود:\n${alert.postUrl}`,
            `ℹ️ Telegram did not expose a direct audio URL in the public preview.\nPlease *forward* this post directly to the bot to launch the upload wizard immediately:\n${alert.postUrl}`,
          ),
        });
        return;
      }
    } catch (err) {
      await this.editOrSendMessage(token, chatId, statusMsgId, {
        text: this.tr(
          lang,
          `⚠️ دریافت خودکار ناموفق بود (${this.mdEscape(err instanceof Error ? err.message : String(err))}).\nلطفاً پست را مستقیم به ربات فوروارد کنید:\n${alert.postUrl}`,
          `⚠️ Auto-download failed (${this.mdEscape(err instanceof Error ? err.message : String(err))}).\nPlease forward the post directly to the bot:\n${alert.postUrl}`,
        ),
      });
      return;
    }

    await this.startUploadWizardFromTempFile({
      token,
      chatId,
      userId,
      sessionKey,
      actorLabel,
      lang,
      sessionId,
      tempFilePath,
      originalName: alert.filename,
      ext,
      fallbackTitle: alert.title,
      fallbackArtist: alert.performer,
      caption: alert.caption,
      statusMsgId,
    });
  }

  private async sendGenresSummary(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const genres = this.listKnownGenres();
    const text =
      `${this.tr(lang, `🏷 *سبک‌های شناخته‌شده* (${genres.length})`, `🏷 *Known Genres* (${genres.length})`)}\n\n` +
      genres.map((g) => `• ${this.mdEscape(g)}`).join('\n');
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }]],
      },
    });
  }

  private async sendUploadGuide(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const text = this.tr(
      lang,
      `🎵 *راهنمای آپلود هوشمند نوا*\n\n` +
        `۱. فایل صوتی را مستقیم بفرستید (یا چند فایل پشت سر هم برای *آپلود گروهی* / \`/batch\`).\n` +
        `۲. عنوان فارسی از **نام فایل** استخراج و برای تأیید/کپی‌کردن نمایش داده می‌شود و عنوان انگلیسی از متادیتا برای یافتن لیریکس نگه داشته می‌شود.\n` +
        `۳. *آلبوم و سبک‌ها هرگز خودکار حذف نمی‌شوند* — ربات قبل از حذف، از شما تأیید می‌گیرد (آلبوم دوزبانه فارسی | English پشتیبانی می‌شود).\n` +
        `۴. پلی‌لیست‌ها از استودیو پنل ادمین (\`/admin/suggestion\`) خوانده می‌شوند و **چندانتخابی** هستند.\n` +
        `۵. اثر تکراری (هم‌نام و هم‌مداح) به‌طور کامل مسدود می‌شود.\n` +
        `۶. با \`/scan\` می‌توانید آثار جدید سایت \`sarallah-zn.com/media\` را اسکن و تکی یا گروهی وارد کنید.`,
      `🎵 *Smart Track Upload Guide*\n\n` +
        `1. Send any audio file (or multiple files together for *Batch Upload* / \`/batch\`).\n` +
        `2. Persian title is extracted from the **filename** with copyable confirmation; English ID3 title is kept for LRCLIB lyrics lookup.\n` +
        `3. *Album and genres are never auto-deleted* — the bot always asks before removing them (bilingual Persian | English album supported).\n` +
        `4. Playlists sync directly from Admin Studio (\`/admin/suggestion\`) and support **multi-select**.\n` +
        `5. Strict duplicates (same artist + same title) are hard-blocked.\n` +
        `6. Use \`/scan\` to scan \`sarallah-zn.com/media\` and import new tracks individually or in batch.`,
    );
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }]],
      },
    });
  }

  private async sendHelp(
    token: string,
    chatId: string,
    role: 'owner' | 'admin',
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const text = this.tr(
      lang,
      [
        `🤖 *ربات مدیریت خیمه* (${role === 'owner' ? 'مالک' : 'ادمین'})`,
        ``,
        `📌 *دستورات:*`,
        `/menu — داشبورد دکمه‌ای اصلی`,
        `/batch — شروع آپلود گروهی (یا فوروارد چند فایل پشت سر هم)`,
        `/batchdone — نمایش داشبورد صف گروهی`,
        `/scan — اسکن سایت‌های صوتی مجاز (sarallah-zn.com/media)`,
        `/watch — پایش مداوم کانال‌های عمومی (بدون نیاز به ادمین)`,
        `/playlists — لیست پلی‌لیست‌های پنل ادمین`,
        `/genres — لیست سبک‌های فعال`,
        `/status — وضعیت لحظه‌ای CPU، RAM و دیسک`,
        `/backup — تهیه و ارسال فوری بکاپ`,
        `/settings — تنظیمات ربات و بکاپ`,
        `/lang — تغییر زبان (فارسی / English)`,
        `/version — نسخه سرویس`,
        `/cancel — لغو آپلود فعال`,
      ].join('\n'),
      [
        `🤖 *Khime Management Bot* (${role === 'owner' ? 'Owner' : 'Admin'})`,
        ``,
        `📌 *Commands:*`,
        `/menu — Interactive main dashboard`,
        `/batch — Start batch upload queue`,
        `/batchdone — Show active batch dashboard`,
        `/scan — Scan allowlisted audio sites (sarallah-zn.com/media)`,
        `/watch — Continuous public channel watcher (no admin needed)`,
        `/playlists — List playlists from Admin Studio`,
        `/genres — List available genres`,
        `/status — Live CPU, RAM & Disk status`,
        `/backup — Create and send backup now`,
        `/settings — Bot & backup settings`,
        `/lang — Switch language (FA / EN)`,
        `/version — Service version info`,
        `/cancel — Cancel active upload`,
      ].join('\n'),
    );
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }]],
      },
    });
  }

  private formatPercentBar(percent: number): string {
    const safe = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const filled = Math.round(safe / 10);
    return `${'▓'.repeat(filled)}${'░'.repeat(10 - filled)} ${safe}%`;
  }

  private async collectQuickUserStats(): Promise<{
    totalUsers: number;
    newLast1h: number;
    newLast6h: number;
    newLast24h: number;
    newLast7d: number;
    newLast30d: number;
    totalPlays: number;
    platforms: Array<{ name: string; count: number }>;
    recentUsers: Array<{ username: string; displayName: string; platform: string; createdAt: number }>;
    topUsers: Array<{ username: string; displayName: string; plays: number }>;
  }> {
    const now = Date.now();
    const h1 = now - 3600_000;
    const h6 = now - 6 * 3600_000;
    const h24 = now - 24 * 3600_000;
    const d7 = now - 7 * 86400_000;
    const d30 = now - 30 * 86400_000;
    const usernames = await this.deps.store.listUsernames().catch(() => [] as string[]);
    let newLast1h = 0;
    let newLast6h = 0;
    let newLast24h = 0;
    let newLast7d = 0;
    let newLast30d = 0;
    let totalPlays = 0;
    const platMap = new Map<string, number>();
    const recentUsers: Array<{ username: string; displayName: string; platform: string; createdAt: number }> = [];
    const topUsers: Array<{ username: string; displayName: string; plays: number }> = [];

    const limit = Math.min(usernames.length, 400);
    for (let i = 0; i < limit; i += 1) {
      const row = await this.deps.store.getUserRow(usernames[i]).catch(() => null);
      if (!row) continue;
      const prof = (row.profile || {}) as Record<string, unknown>;
      const createdAt = Number(prof.createdAt || prof.joinedAt || (row as any).createdAt || 0);
      const platform = String(prof.signupPlatform || prof.platform || 'وب').trim() || 'وب';
      platMap.set(platform, (platMap.get(platform) || 0) + 1);
      if (createdAt >= h1) newLast1h += 1;
      if (createdAt >= h6) newLast6h += 1;
      if (createdAt >= h24) newLast24h += 1;
      if (createdAt >= d7) newLast7d += 1;
      if (createdAt >= d30) newLast30d += 1;
      const displayName = String(prof.displayName || prof.stageName || row.username).trim();
      if (createdAt > 0) {
        recentUsers.push({ username: row.username, displayName, platform, createdAt });
      }
      const playHistory = Array.isArray((row as any).listeningHistory)
        ? (row as any).listeningHistory.length
        : Array.isArray((row as any).playHistory)
          ? (row as any).playHistory.length
          : 0;
      const statsPlays = Number((row as any).stats?.totalPlays || prof.totalPlays || 0);
      const plays = Math.max(statsPlays, playHistory);
      if (plays > 0) {
        totalPlays += plays;
        topUsers.push({ username: row.username, displayName, plays });
      }
    }
    recentUsers.sort((a, b) => b.createdAt - a.createdAt);
    topUsers.sort((a, b) => b.plays - a.plays);
    return {
      totalUsers: usernames.length,
      newLast1h,
      newLast6h,
      newLast24h,
      newLast7d,
      newLast30d,
      totalPlays,
      platforms: Array.from(platMap.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      recentUsers: recentUsers.slice(0, 10),
      topUsers: topUsers.slice(0, 6),
    };
  }

  public async notifyNewUserSignup(params: {
    username: string;
    displayName: string;
    platform: string;
    method?: string;
    at?: number;
  }): Promise<void> {
    try {
      const token = this.getEffectiveToken();
      if (!token || !this.config.enabled) return;
      const targets = new Set<string>();
      for (const id of this.config.ownerIds || []) targets.add(String(id));
      for (const id of this.config.adminIds || []) targets.add(String(id));
      if (this.config.channelId && targets.size === 0) targets.add(String(this.config.channelId));
      if (!targets.size) return;

      const atStr = new Date(params.at || Date.now()).toLocaleString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: 'short',
      });
      const text = [
        '🎉 *ثبت‌نام کاربر جدید در خیمه*',
        '━━━━━━━━━━━━━━━━━━',
        `👤 نام: *${this.mdEscape(params.displayName || params.username)}*`,
        `🆔 نام کاربری: \`@${this.mdEscape(params.username)}\``,
        `📱 پلتفرم/منبع: *${this.mdEscape(params.platform || 'وب')}*`,
        params.method ? `🔐 روش ورود: ${this.mdEscape(params.method)}` : null,
        `🕒 زمان: ${this.mdEscape(atStr)}`,
      ]
        .filter(Boolean)
        .join('\n');

      const markup = {
        inline_keyboard: [
          [
            { text: '👥 لیست کاربران جدید', callback_data: 'menu:recent_users' },
            { text: '📊 آنالیز رشد', callback_data: 'menu:analytics' },
          ],
        ],
      };

      for (const chatId of targets) {
        await this.transport
          .callJson(token, 'sendMessage', {
            chat_id: chatId,
            text,
            parse_mode: 'Markdown',
            reply_markup: markup,
          })
          .catch(() => {});
      }
    } catch {
      // Never break signup flow if Telegram alert fails
    }
  }

  private async sendServerStatus(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const [m, uStats] = await Promise.all([
      this.getServerMetricsSnapshot(),
      this.collectQuickUserStats(),
    ]);
    const healthEmoji =
      m.cpuPercent >= 85 || m.ramPercent >= 85 || m.diskPercent >= 88
        ? '🔴'
        : m.cpuPercent >= 65 || m.ramPercent >= 70 || m.diskPercent >= 75
          ? '🟡'
          : '🟢';
    const stamp = new Date().toLocaleTimeString(lang === 'fa' ? 'fa-IR' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const tracksCount = this.deps.getMusicIndex().length;

    const lines = [
      this.tr(
        lang,
        `${healthEmoji} *گزارش زنده سلامت سرور خیمه*\n\`${this.mdEscape(m.hostname)}\` · ${this.mdEscape(stamp)}`,
        `${healthEmoji} *Khime Live Health Report*\n\`${this.mdEscape(m.hostname)}\` · ${this.mdEscape(stamp)}`,
      ),
      '━━━━━━━━━━━━━━━━━━',
      `⚙️ *CPU:* \`${this.formatPercentBar(m.cpuPercent)}\``,
      lang === 'en'
        ? `🧠 *RAM:* \`${this.formatPercentBar(m.ramPercent)}\`\n    ↳ ${formatBytesEn(m.ramUsedBytes)} / ${formatBytesEn(m.ramTotalBytes)}`
        : `🧠 *RAM:* \`${this.formatPercentBar(m.ramPercent)}\`\n    ↳ ${formatBytesFa(m.ramUsedBytes)} از ${formatBytesFa(m.ramTotalBytes)}`,
      lang === 'en'
        ? `💾 *Disk:* \`${this.formatPercentBar(m.diskPercent)}\`\n    ↳ ${formatBytesEn(m.diskUsedBytes)} / ${formatBytesEn(m.diskTotalBytes)}`
        : `💾 *دیسک:* \`${this.formatPercentBar(m.diskPercent)}\`\n    ↳ ${formatBytesFa(m.diskUsedBytes)} از ${formatBytesFa(m.diskTotalBytes)}`,
      '',
      this.tr(
        lang,
        `📦 فرآیند برنامه: *${formatBytesFa(m.processRssBytes)}* · آپتایم: *${formatDurationFa(m.uptimeSeconds)}*`,
        `📦 App RSS: *${formatBytesEn(m.processRssBytes)}* · Uptime: *${formatDurationEn(m.uptimeSeconds)}*`,
      ),
      this.tr(
        lang,
        `🎵 نواهای فعال: *${tracksCount.toLocaleString('fa-IR')}* · پخش ثبت‌شده: *${uStats.totalPlays.toLocaleString('fa-IR')}*`,
        `🎵 Tracks: *${tracksCount}* · Tracked Plays: *${uStats.totalPlays}*`,
      ),
      this.tr(
        lang,
        `👥 کاربران جدید: ۶h (*${uStats.newLast6h}*) · ۲۴h (*${uStats.newLast24h}*) · ۷d (*${uStats.newLast7d}*)`,
        `👥 New users: 6h (*${uStats.newLast6h}*) · 24h (*${uStats.newLast24h}*) · 7d (*${uStats.newLast7d}*)`,
      ),
      this.tr(
        lang,
        `🛡 بکاپ خودکار: ${this.config.backupEnabled ? `✅ هر ${this.config.backupIntervalHours} ساعت (${this.config.backupType})` : '⏸ خاموش'}`,
        `🛡 Auto backup: ${this.config.backupEnabled ? `✅ every ${this.config.backupIntervalHours}h (${this.config.backupType})` : '⏸ Off'}`,
      ),
    ];

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🔄 بروزرسانی زنده', '🔄 Live Refresh'), callback_data: 'menu:status' },
            { text: this.tr(lang, '📊 آنالیز کامل', '📊 Analytics'), callback_data: 'menu:analytics' },
          ],
          [
            { text: this.tr(lang, '👥 کاربران جدید', '👥 New Users'), callback_data: 'menu:recent_users' },
            { text: this.tr(lang, '🧠 خیمه‌بان', '🧠 KhimeBan'), callback_data: 'menu:khimeban' },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private async sendAnalyticsMenu(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const u = await this.collectQuickUserStats();
    const lines = [
      this.tr(lang, '📊 *آنالیز رشد و کاربران خیمه*', '📊 *Khime Growth & Analytics*'),
      '━━━━━━━━━━━━━━━━━━',
      this.tr(lang, `• کل کاربران ثبت‌نام‌شده: *${u.totalUsers.toLocaleString('fa-IR')}*`, `• Total users: *${u.totalUsers}*`),
      this.tr(lang, `• ساعت اخیر: *${u.newLast1h}* | ۶ ساعت: *${u.newLast6h}*`, `• 1h: *${u.newLast1h}* | 6h: *${u.newLast6h}*`),
      this.tr(lang, `• ۲۴ ساعت اخیر: *${u.newLast24h}* | ۷ روز: *${u.newLast7d}* | ۳۰ روز: *${u.newLast30d}*`, `• 24h: *${u.newLast24h}* | 7d: *${u.newLast7d}* | 30d: *${u.newLast30d}*`),
      this.tr(lang, `• مجموع پخش‌های ثبت‌شده: *${u.totalPlays.toLocaleString('fa-IR')}*`, `• Tracked plays: *${u.totalPlays}*`),
    ];

    if (u.platforms.length) {
      lines.push('', this.tr(lang, '📱 *پلتفرم‌های ثبت‌نام:*', '📱 *Signup platforms:*'));
      for (const p of u.platforms) {
        lines.push(`  ↳ ${this.mdEscape(p.name)}: *${p.count}*`);
      }
    }

    if (u.topUsers.length) {
      lines.push('', this.tr(lang, '🏆 *فعال‌ترین شنوندگان:*', '🏆 *Top listeners:*'));
      u.topUsers.forEach((tu, i) => {
        lines.push(`  ${i + 1}. ${this.mdEscape(tu.displayName)} — *${tu.plays}* پخش`);
      });
    }

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🔄 بروزرسانی', '🔄 Refresh'), callback_data: 'menu:analytics' },
            { text: this.tr(lang, '👥 کاربران جدید', '👥 New Users'), callback_data: 'menu:recent_users' },
          ],
          [
            { text: this.tr(lang, '🖥 سلامت سرور', '🖥 Health'), callback_data: 'menu:status' },
            { text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' },
          ],
        ],
      },
    });
  }

  private async sendRecentUsersMenu(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const u = await this.collectQuickUserStats();
    const lines = [
      this.tr(lang, '👥 *آخرین کاربران ثبت‌نام‌شده*', '👥 *Latest Registered Users*'),
      '━━━━━━━━━━━━━━━━━━',
    ];
    if (!u.recentUsers.length) {
      lines.push(this.tr(lang, 'هنوز کاربری با تاریخ ثبت‌نام یافت نشد.', 'No recent users found.'));
    } else {
      for (const ru of u.recentUsers.slice(0, 8)) {
        const dt = new Date(ru.createdAt).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US', {
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        lines.push(`• *${this.mdEscape(ru.displayName)}* (\`@${this.mdEscape(ru.username)}\`)\n  ↳ ${this.mdEscape(ru.platform)} · ${this.mdEscape(dt)}`);
      }
    }

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🔄 بروزرسانی', '🔄 Refresh'), callback_data: 'menu:recent_users' },
            { text: this.tr(lang, '📊 آنالیز کامل', '📊 Analytics'), callback_data: 'menu:analytics' },
          ],
          [{ text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' }],
        ],
      },
    });
  }

  private async sendKhimebanMenu(
    token: string,
    chatId: string,
    lang: 'fa' | 'en',
    editMessageId?: number,
    runAudit = false,
  ): Promise<void> {
    let text = this.tr(
      lang,
      '🧠 <b>دستیار خیمه‌بان</b>\n━━━━━━━━━━━━━━━━━━\nسرویس خیمه‌بان در حال آماده‌سازی است.',
      '🧠 <b>KhimeBan AI</b>\n━━━━━━━━━━━━━━━━━━\nInitializing...',
    );
    try {
      if (runAudit && this.deps.runKhimebanAudit) {
        text = await this.deps.runKhimebanAudit('overview');
      } else if (this.deps.getKhimebanDigest) {
        text = await this.deps.getKhimebanDigest();
      }
    } catch {
      text = '⚠️ خیمه‌بان موقتاً در حالت محافظتی است؛ سرویس اصلی خیمه کاملاً پایدار است.';
    }
    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: this.tr(lang, '🔄 خلاصه لحظه‌ای', '🔄 Quick Digest'), callback_data: 'menu:khimeban' },
            { text: this.tr(lang, '✨ ممیزی هوشمند AI', '✨ Run AI Audit'), callback_data: 'menu:khimeban_audit' },
          ],
          [
            { text: this.tr(lang, '🖥 سلامت سرور', '🖥 Health'), callback_data: 'menu:status' },
            { text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' },
          ],
        ],
      },
    });
  }

  private escHtml(raw: string): string {
    return String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  public async notifyKhimebanHighSensitivityAction(proposal: {
    id: string;
    title: string;
    summary: string;
    sensitivity: string;
    canAutoExecute: boolean;
    diffLines: Array<{ field: string; before: string; after: string }>;
  }): Promise<boolean> {
    try {
      const token = this.getEffectiveToken();
      if (!token || !this.config.enabled) return false;
      const targets = new Set<string>();
      for (const id of this.config.ownerIds || []) targets.add(String(id));
      if (targets.size === 0) {
        for (const id of this.config.adminIds || []) targets.add(String(id));
      }
      if (!targets.size) return false;

      const sevBadge = proposal.sensitivity === 'critical' ? '🚨 بحرانی' : '⚠️ حساسیت بالا';
      const diffText = (proposal.diffLines || [])
        .slice(0, 6)
        .map((d) => `• <b>${this.escHtml(d.field)}</b>\n   قبل: <code>${this.escHtml(d.before)}</code>\n   بعد: <code>${this.escHtml(d.after)}</code>`)
        .join('\n');

      const text = [
        `🧠 <b>پیشنهاد حساس خیمه‌بان</b> (${sevBadge})`,
        '━━━━━━━━━━━━━━━━━━',
        `<b>${this.escHtml(proposal.title)}</b>`,
        this.escHtml(proposal.summary),
        '',
        diffText ? `📋 <b>مقایسه قبل و بعد:</b>\n${diffText}` : '',
        '',
        proposal.canAutoExecute
          ? 'آیا خیمه‌بان این تغییر را اعمال کند و گزارش Markdown بسازد؟'
          : 'این مورد صرفاً مشورتی است و باید توسط مالک بررسی شود.',
      ]
        .filter(Boolean)
        .join('\n');

      const rows: Array<Array<{ text: string; callback_data: string }>> = [];
      if (proposal.canAutoExecute) {
        rows.push([{ text: '✅ تأیید و اجرا توسط خیمه‌بان', callback_data: `kb_act:approve:${proposal.id}` }]);
      }
      rows.push([
        { text: '👤 خودم انجام می‌دم', callback_data: `kb_act:manual:${proposal.id}` },
        { text: '❌ رد', callback_data: `kb_act:reject:${proposal.id}` },
      ]);

      let delivered = false;
      for (const chatId of targets) {
        try {
          await this.transport.callJson(token, 'sendMessage', {
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: rows },
          });
          delivered = true;
        } catch {
          // Continue notifying remaining owners
        }
      }
      return delivered;
    } catch {
      return false;
    }
  }

  private async sendSettingsMenu(
    token: string,
    chatId: string,
    role: 'owner' | 'admin',
    lang: 'fa' | 'en',
    editMessageId?: number,
  ): Promise<void> {
    const roleLabel = role === 'owner' ? this.tr(lang, 'مالک', 'Owner') : this.tr(lang, 'ادمین', 'Admin');
    const text = [
      this.tr(lang, `⚙️ *تنظیمات ربات خیمه* (${roleLabel})`, `⚙️ *Khime Bot Settings* (${roleLabel})`),
      '',
      this.tr(lang, `• کانال بکاپ: ${this.mdEscape(this.config.channelId || 'تنظیم‌نشده')}`, `• Backup channel: ${this.mdEscape(this.config.channelId || 'Not set')}`),
      this.tr(
        lang,
        `• بکاپ خودکار: ${this.config.backupEnabled ? '✅ روشن' : '⏸ خاموش'} (هر ${this.config.backupIntervalHours} ساعت)`,
        `• Auto backup: ${this.config.backupEnabled ? '✅ On' : '⏸ Off'} (every ${this.config.backupIntervalHours}h)`,
      ),
      this.tr(lang, `• نوع بکاپ: \`${this.config.backupType}\``, `• Backup type: \`${this.config.backupType}\``),
      this.tr(lang, `• آپلودر موزیک: ${this.config.uploadEnabled ? '✅ فعال' : '⛔ غیرفعال'}`, `• Music uploader: ${this.config.uploadEnabled ? '✅ Enabled' : '⛔ Disabled'}`),
      this.tr(
        lang,
        `• مانیتورینگ سرور: ${this.config.monitoringEnabled ? '✅ فعال' : '⏸ خاموش'} (CPU ${this.config.cpuThresholdPercent}% / RAM ${this.config.ramThresholdPercent}%)`,
        `• Monitoring: ${this.config.monitoringEnabled ? '✅ On' : '⏸ Off'} (CPU ${this.config.cpuThresholdPercent}% / RAM ${this.config.ramThresholdPercent}%)`,
      ),
    ].join('\n');

    const reply_markup = {
      inline_keyboard: [
        [
          {
            text: this.config.backupEnabled
              ? this.tr(lang, '⏸ توقف بکاپ خودکار', '⏸ Pause Auto Backup')
              : this.tr(lang, '▶️ فعال‌سازی بکاپ خودکار', '▶️ Enable Auto Backup'),
            callback_data: 'cfg:toggle_bk',
          },
          { text: this.tr(lang, '🚀 ارسال بکاپ الان', '🚀 Backup Now'), callback_data: 'cfg:run_bk' },
        ],
        [
          { text: this.tr(lang, '۱ ساعت', '1h'), callback_data: 'cfg:hr:1' },
          { text: this.tr(lang, '۲ ساعت', '2h'), callback_data: 'cfg:hr:2' },
          { text: this.tr(lang, '۶ ساعت', '6h'), callback_data: 'cfg:hr:6' },
          { text: this.tr(lang, '۲۴ ساعت', '24h'), callback_data: 'cfg:hr:24' },
        ],
        [
          { text: this.tr(lang, 'دیتابیس', 'DB'), callback_data: 'cfg:type:database' },
          { text: this.tr(lang, 'افزایشی', 'Incr'), callback_data: 'cfg:type:incremental' },
          { text: this.tr(lang, 'کامل', 'Full'), callback_data: 'cfg:type:full' },
          { text: this.tr(lang, 'رسانه', 'Media'), callback_data: 'cfg:type:media' },
        ],
        [
          {
            text: this.config.uploadEnabled
              ? this.tr(lang, '🎵 آپلودر: روشن', '🎵 Upload: On')
              : this.tr(lang, '🎵 آپلودر: خاموش', '🎵 Upload: Off'),
            callback_data: 'cfg:toggle_up',
          },
          {
            text: this.config.monitoringEnabled
              ? this.tr(lang, '📡 مانیتور: روشن', '📡 Monitor: On')
              : this.tr(lang, '📡 مانیتور: خاموش', '📡 Monitor: Off'),
            callback_data: 'cfg:toggle_mon',
          },
        ],
        [
          { text: this.tr(lang, '🌐 زبان / Language', '🌐 Language / زبان'), callback_data: 'menu:lang' },
          { text: this.tr(lang, '🔙 منوی اصلی', '🔙 Main Menu'), callback_data: 'menu:main' },
        ],
      ],
    };

    await this.editOrSendMessage(token, chatId, editMessageId, {
      text,
      parse_mode: 'Markdown',
      reply_markup,
    });
  }
}

function formatBytesEn(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatDurationEn(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

function actorLabelFromCb(cb: NonNullable<TelegramUpdate['callback_query']>): string {
  return cb.from?.username ? `@${cb.from.username}` : String(cb.from?.id || 'unknown');
}
