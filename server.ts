import './lib/utils/initFontConfig';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import timeout from 'connect-timeout';
import crypto from 'crypto';
import http from 'http';
import os from 'os';
import si from 'systeminformation';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { parseFile } from 'music-metadata';
import dotenv from 'dotenv';
import { processProfilePhotoFromTemp, PROFILE_PHOTO_FULL_NAME, PROFILE_PHOTO_THUMB_NAME, profilePhotoApiPath } from './lib/services/profilePhotoProcess';
import {
    ensureOptimizedTrackSidecarFromAudio,
    optimizeBannerImage,
    optimizeCollectionCover,
    writeOptimizedTrackSidecar,
} from './lib/utils/imageOptimizer';
import ffmpeg from 'fluent-ffmpeg';
import pdfThumbnail from 'pdf-thumbnail';
import MongoStore from 'connect-mongo';
import axios from 'axios';
import { MontiboxDataStore } from './lib/persistence/montiboxDataStore';
import {
    compareByTrackOrder,
    extractBilingualTitles,
    extractRichAudioMetadata,
    parseTrackPosition,
    resolveUnifiedTrackDates,
    sameArtistAlbumGroup,
    sortGroupSlotsInPlace,
} from './lib/services/smartAudioMetadata';
import {
    hydrateCatalogIdentities,
    isMediaAssetId,
    isTrackId,
    migrationPreservesLegacyKeys,
} from './lib/identity/trackIdentity';
import { loadTrackIdentityBook, saveTrackIdentityBook } from './lib/identity/trackIdentityStore';
import { bumpPlatformMetric, recordShellPageView } from './lib/services/platformAnalytics';
import {
    bumpCampaignMetric,
    recordCampaignPlay,
    touchCampaignUser,
    getActiveNow,
} from './lib/services/campaignAnalytics';
import { detectClientDevice } from './lib/services/analyticsDevice';
import { registerAdminAnalyticsRoutes } from './lib/routes/registerAdminAnalyticsRoutes';
import { registerProductAnalyticsRoutes } from './lib/routes/registerProductAnalyticsRoutes';
import { recordProductEvent } from './lib/services/productAnalytics';
import { createRequestMetricsMiddleware, summarizeRequestMetrics } from './lib/services/requestMetrics';
import { appendShellVisitLog, listShellVisitLog } from './lib/services/shellVisitLog';
import { catalogPathFromLyricsClientInput, findLyricsEntry } from './src/shared/lyricsPath';
import {
    loadLyricsDoc as loadSharedLyricsDoc,
    saveLyricsDoc as saveSharedLyricsDoc,
    mutateLyricsDoc as mutateSharedLyricsDoc,
    invalidateLyricsDocCache as invalidateSharedLyricsDocCache,
    registerLyricsInvalidationListener,
    type LyricsDoc,
    type LyricsEntry as StoreLyricsEntry,
} from './lib/services/lyricsStore';
import {
    normalizeLrclibResponse,
    parseLrcSyncedBody,
    pickBestLrclibHit,
    plainTextFromSynced,
} from './lib/utils/lyricsSync';
import type { SyncedLyricLine } from './lib/utils/lyricsSync';
import {
    buildLrclibQuerySearchUrl,
    buildLyricsOvhUrl,
    buildLyricsTemplateVars,
    lrclibUrlForMode,
    type LrclibLookupMode,
    DEFAULT_LYRICS_SETTINGS,
    extractOvhLyricsText,
    fetchLyricsWithRoutes,
    maskSecretsInCommand,
    mergeLyricsSettings,
    validateLyricsRoutes,
    type LyricsFetchExecResult,
    type LyricsRouteFetchOutcome,
    type LyricsSettingsDoc,
} from './lib/services/lyricsFetcher';
import { registerCatalogAdminRoutes, applyAllOverridesToMusicIndex } from './lib/routes/registerCatalogAdminRoutes';
import { registerNamayehRoutes } from './lib/routes/registerNamayehRoutes';
import { initQueueInfra } from './lib/queue/queue';
import { registerAdminArtistRoutes } from './lib/routes/registerAdminArtistRoutes';
import { registerAdminNamayehRoutes } from './lib/routes/registerAdminNamayehRoutes';
import { generateLyricsPage, renderLyricsHtmlForTrack } from './lib/services/generateLyricsPage';
import { invalidateSitemapCache, registerSitemapRoutes } from './lib/routes/registerSitemapRoutes';
import { registerAdminSeoRoutes } from './lib/routes/registerAdminSeoRoutes';
import {
    buildLyricsSnippet,
    injectSeoIntoHtml,
    loadSeoSettings,
    resolveSiteOrigin,
    resolveSsrSeoMeta,
} from './lib/services/seoService';
import { buildTrackSeoSlug, matchTrackBySlugOrRef, safeSeoHandle } from './src/shared/seoSlug';
import { registerUnifiedMeiliSearchRoutes } from './lib/routes/registerUnifiedMeiliSearchRoutes';
import { registerAdminUserReportsRoutes } from './lib/routes/registerAdminUserReportsRoutes';
import { registerAdminBackupRoutes, startMongoBackupScheduler } from './lib/routes/registerAdminBackupRoutes';
import { BackupPlatformService, getPlatformBackupDir } from './lib/services/backupPlatform';
import { getMongoBackupDir } from './lib/services/mongoBackup';
import { buildSimilarTracksRadio } from './lib/services/similarTracksRadio';
import { notifyFollowersOfNewRelease } from './lib/services/artistReleaseNotifier';
import {
    deleteLongTrackProgress,
    loadLongTrackProgressDoc,
    upsertLongTrackProgress,
} from './lib/services/longTrackProgress';
import { recordDeepListenEvent } from './lib/services/deepListeningAnalytics';
import {
    collectServerTelemetrySnapshot,
    initServerTelemetry,
    onActiveStreamsChanged,
    trackActiveMediaStream,
    triggerDiskBreakdownScan,
} from './lib/services/serverTelemetryService';
import { registerBackupPlatformRoutes } from './lib/routes/registerBackupPlatformRoutes';
import { TelegramBotService } from './lib/services/telegramBot';
import { registerAdminTelegramBotRoutes } from './lib/routes/registerAdminTelegramBotRoutes';
import { Server as SocketIOServer } from 'socket.io';
import { initTelpatStore, closeTelpatStore } from './lib/persistence/telpatStore';
import { buildSocketServerOptions } from './lib/realtime/socketConfig';
import { registerSocketHandlers } from './lib/realtime/socketHandlers';
import { registerTelpatRoutes } from './lib/routes/registerTelpatRoutes';
import { registerMahfelApiRoutes } from './lib/routes/registerMahfelApiRoutes';
import { registerAdminIntegrationsRoutes } from './lib/routes/registerAdminIntegrationsRoutes';
import { registerAdminVpnRoutes } from './lib/routes/registerAdminVpnRoutes';
import { registerAdminAiRoutes } from './lib/routes/registerAdminAiRoutes';
import { registerAdminBilingualRoutes } from './lib/routes/registerAdminBilingualRoutes';
import { applyBilingualAuditItems } from './lib/services/bilingualAuditService';
import { KhimebanService } from './lib/services/khimebanService';
import { registerBatchCatalogCompletionRoutes } from './lib/services/batchCatalogCompletion';
import { registerAdminKhimebanRoutes } from './lib/routes/registerAdminKhimebanRoutes';
import { bindGeminiSettingsStore } from './lib/services/geminiSettings';
import {
    MEDIA_CACHE_POLICY_DOC_ID,
    applyImageCdnCacheHeaders,
    applyRuntimeMediaCachePolicy,
    isCdnCacheableImagePath,
} from './lib/utils/cdnImageCache';
import {
    canMintStreamToken,
    hasValidPlaybackCookie,
    issuePlaybackCookie,
    signStreamToken,
} from './lib/utils/audioStreamGuard';
import { configureSharpMemoryLimits } from './lib/utils/sharpConfig';

configureSharpMemoryLimits();
import { registerAdminLyricsRoutes } from './lib/routes/registerAdminLyricsRoutes';
import { registerAiLyricsStudioRoutes } from './lib/routes/registerAiLyricsStudioRoutes';
import { registerSubtitleSearchRoutes } from './lib/routes/registerSubtitleSearchRoutes';
import { recoverAiLyricsJobs } from './lib/services/aiLyrics/jobOrchestrator';
import { cleanupOrphanedAudioWorkspaces } from './lib/services/aiLyrics/audioProcessor';
import { registerUserReportRoutes } from './lib/routes/registerUserReportRoutes';
import { reportAppEntity } from './lib/services/musicReports';
import { extractReportForensics } from './lib/utils/reportForensics';
import {
    createAntiScraperGuardMiddleware,
    getAntiScraperConfig,
    getAntiScraperStats,
    updateAntiScraperConfig,
} from './lib/utils/antiScraperGuard';
import {
    createFullPermissions,
    normalizeAdminPermissions,
    type AdminPermissions,
} from './lib/utils/adminPermissions';
import { registerBehaviorAnalyticsRoutes } from './lib/routes/registerBehaviorAnalyticsRoutes';
import {
    buildBehaviorSummary,
    computePersonalizedRecommendations as computeBehaviorRecs,
    loadBehaviorDoc,
    sanitizeGuestId,
} from './lib/services/behaviorAnalytics';
import { resolveReportReason } from './src/shared/reportReasons';
import { containInsideStorage } from './lib/utils/storagePath';
import { registerPlaylistPlayRoutes } from './lib/routes/registerPlaylistPlayRoutes';
import { registerPlaylistShortLinkRoutes } from './lib/routes/registerPlaylistShortLinkRoutes';
import { registerShareRoutes } from './lib/routes/registerShareRoutes';
import { followArtist, followState, loadArtistFollows, unfollowArtist } from './lib/services/artistFollows';
import {
    registerPreRegistrationRoutes,
    completeOtpLoginResponse,
} from './lib/routes/registerPreRegistrationRoutes';
import { createOtpUserRow, signupSourceLabel, SIGNUP_SOURCE_APP, SIGNUP_SOURCE_EITAA } from './lib/services/otpUserRegistration';
import { registerHomeExploreAdminRoutes,
    buildBrowseInitExploreExtras,
    fetchBrowseFeaturedArtists,
    fetchCatalogArtistsBrowse,
} from './lib/routes/registerHomeExploreAdminRoutes';
import { registerHomePromoRoutes } from './lib/routes/registerHomePromoRoutes';
import { registerFileManagerRoutes } from './lib/routes/registerFileManagerRoutes';
import { registerManagerRoutes } from './lib/routes/registerManagerRoutes';
import { registerAdminManagerRoutes } from './lib/routes/registerAdminManagerRoutes';
import { createManagerAuthenticate, createManagerSessionMiddleware } from './lib/utils/managerAuth';
import { assertProductionSessionSecret, sessionCookieOptions } from './lib/utils/sessionHardening';
import { registerDonateLinkRoutes } from './lib/routes/registerDonateLinkRoutes';
import { registerSiteLinksRoutes } from './lib/routes/registerSiteLinksRoutes';
import { registerEitaaRoutes } from './lib/routes/registerEitaaRoutes';
import { EitaaBotConfigService } from './lib/services/eitaaBotConfig';
import { registerAdminEitaaBotRoutes } from './lib/routes/registerAdminEitaaBotRoutes';
import { applyEitaaFrameHeaders, injectEitaaIntoHtml, isEitaaRequestPath } from './lib/utils/eitaaAuth';
import { createTrafficAnalyticsMiddleware } from './lib/services/trafficAnalytics';
import { registerUserLibraryRoutes } from './lib/routes/registerUserLibraryRoutes';
import { registerAppVersionRoutes } from './lib/routes/registerAppVersionRoutes';
import { registerAppDeepLinksRoutes } from './lib/routes/registerAppDeepLinksRoutes';
import {
    getCachedAasaJson,
    getCachedAssetLinksJson,
    initAppDeepLinksCache,
} from './lib/services/appDeepLinks';
import { buildNewReleasesPlaylistPayload } from './src/shared/newReleasesPlaylist';
import {
    ensureTrackShareCode,
    getTrackShareCodeSync,
    isShareCodeFormat,
    loadUniversalShareMap,
    warmUniversalShareCache,
} from './lib/services/universalShare';
import { loadSuggestionsConfig, resolveDailyPlaylistTracks } from './lib/services/suggestionsHelper';
import {
    loadHomeExploreCuration,
    normalizeCatalogArtistKey,
    resolveCatalogArtistDisplay,
    trackMatchesCatalogArtist,
} from './lib/services/homeExploreCuration';
import { buildGenreRowsFromRegistry, enrichGenreRowsWithCoverMosaic, loadCatalogGenreRegistry } from './lib/services/catalogGenreRegistry';
import { tryIncrementTrackPlayCount } from './lib/services/trackPlayStats';
import { canUseArtistStudio, getArtistProfile } from './lib/services/namayehStore';
import { isValidIranMobile, normalizePhone } from './src/shared/phoneNormalize';
import { parseListQuery, paginateArray } from './lib/utils/apiPagination';
import { apiVersionMiddleware, sendApiError } from './lib/utils/http';
import { normalizeApiPathMiddleware } from './lib/utils/normalizeApiPath';
import {
    requireUserSession,
    requireAdminSession,
    requireOwnerSession,
    sanitizePublicProfile,
    createAttachAuthUserMiddleware,
    getRequestAdmin,
    getRequestUser,
    getRequestAuthMethod,
    markUserDeleted,
    markUserActive,
} from './lib/utils/auth';
import { ensureOwnEitaaKhimeCode } from './lib/services/eitaaUserService';
import { createAdminCsrfMiddleware } from './lib/utils/adminCsrf';
import {
    extractAdminToken,
    issueAdminAccessToken,
    resolveAdminAccessToken,
    revokeAdminAccessToken,
    revokeAllAdminAccessTokensForUser,
} from './lib/utils/adminAccessToken';
import { hashFmPassword } from './lib/utils/fmPassword';
import { extractBearerToken, issueAccessToken, revokeAccessToken, resolveAccessToken, revokeAllAccessTokens } from './lib/utils/accessToken';
import { registerOfflineLibraryRoutes } from './lib/routes/offlineLibraryRoutes';
import { registerPushRoutes } from './lib/routes/registerPushRoutes';
import { registerNotificationRoutes } from './lib/routes/registerNotificationRoutes';
import { ensureVapidKeys } from './lib/services/webPush';
import { deactivatePushDevice } from './lib/services/notificationPlatform';
import { registerListeningIntelligenceRoutes } from './lib/routes/registerListeningIntelligenceRoutes';
import {
    applyListeningEventToRow,
    buildPersonalizedRecommendations,
    normalizeDurationIncrement,
    scheduleUserProfileRecalculation,
    type TrackMeta,
} from './lib/services/listeningIntelligence';
import { resolveInsideStorage } from './lib/utils/storagePath';
import {
    isAllowedPublicFile,
    isIndexableStoragePath,
    isSkippedStorageDirName,
} from './lib/utils/publicMedia';
import { issueRefreshToken, resolveRefreshToken, revokeRefreshToken, revokeAllRefreshTokens } from './lib/utils/refreshToken';
import {
    clearVerifiedMobile,
    consumeMobileVerified,
    markMobileVerified,
} from './lib/utils/otpStore';
import { getOtpBackendHealth, setOtpMongoDb } from './lib/security/otpBackend';
import { resolveClientIp, trustedRateLimitKeyGenerator } from './lib/security/clientIp';
import { getActiveChallengeMode } from './lib/security/otpChallenge';
import {
    getRecentOtpAlerts,
    getRecentOtpAuditEvents,
    setOtpAuditSink,
} from './lib/security/otpAudit';
import { getCircuitBreakerState, getOtpRateLimitConfig } from './lib/security/otpRateLimiter';
import { getSmsProviderHealth } from './lib/services/smsIrProvider';
import {
    handleHardenedOtpSend,
    handleHardenedOtpVerify,
    normalizeOtpPurpose,
} from './lib/services/otpOrchestrator';
import { loadArtistIndex, resolveArtistUsername, saveArtistIndex, splitArtistCredits, upsertArtistIndexEntry } from './lib/services/artistIndex';
import { syncArtistsForSingleTrack, syncArtistsFromCatalogTracks } from './lib/services/artistAutoSync';
import { getArtistVerification, isArtistUser, isProfilePublic, isVerifiedArtist, publicStageName, loadNamayehCatalog, saveNamayehCatalog } from './lib/services/namayehStore';
import {
    ensureNonPhoneUsername,
    findUserRowByPhone,
    isUsernameAvailable,
    migrateAllPhoneUsernames,
    registerPhoneIndex,
    renameUserAccount,
    resolveUserRowByIdentifier,
    safePublicUsername,
    validateCustomUsername,
    waitForPhoneUsernameMigration,
} from './lib/services/usernameService';
import { playbackLeaseActive, sanitizePlaybackSession, type UserPlaybackSession } from './lib/services/userPlaybackSession';
import { applyOverrideToTrack, loadMetadataOverrides, loadCatalogVersion, setTrackOverride } from './lib/services/musicMetadataOverrides';
import {
    UPLOADED_MUSICS_PLAYLIST_ID,
    appendTrackToUploadedPlaylist,
    canSeeUploadedMusicsPlaylist,
    createUploadedMusicsPlaylist,
    ensureUploadedMusicsPlaylist,
    isUploadedMusicsPlaylist,
    removeTrackFromUploadedPlaylist,
} from './src/shared/uploadedPlaylist';
import {
    collectAudioPathsUnder,
    normalizeTrackPath,
    pruneUserRowMissingTracks,
    purgeTrackReferencesForUser,
    trackFileExists,
} from './lib/services/trackReferences';
import { purgeDeletedTrackFromSystem, purgeDeletedTracksFromSystem } from './lib/services/trackCatalogCleanup';
import { canEmbedMetadataInFile, embedTrackCoverInFile } from './lib/media/embedTrackMetadata';
import {
    CURATED_DAILY_PREFIX,
    PUBLIC_ALBUM_PREFIX,
    PUBLIC_PLAYLIST_PREFIX,
    canSavePlaylistToLibrary,
    enrichSavedLibraryPlaylist,
    parseCuratorIdFromCatalogRef,
    playlistLibraryRef,
    preparePlaylistForLibrarySave,
    sameLibraryPlaylist,
    snapshotFromDailyBuilt,
    snapshotFromPublicAlbum,
    snapshotFromPublicPlaylist,
    syncCuratedDailyFavoritesAsync,
    type SavedLibraryPlaylist,
} from './src/shared/playlistLibraryRefs';
import { extractUserPreferredGenres, mergeUserPreferences } from './lib/services/userPreferences';
import { setupFfmpeg } from './lib/media/ffmpegSetup';
import { MusicIndexer, type MusicIndexCacheFile } from './lib/media/musicIndexer';

dotenv.config({ quiet: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = process.cwd();

const storageDir = path.join(__dirname, 'storage');
const playlistsDir = path.join(storageDir, 'Playlists');
const albumsDir = path.join(storageDir, 'Albums');

const MUSIC_FILE_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma']);

/** Sorted music filenames inside an on-disk album folder (same ordering as /api/albums/tracks). */
async function sortedMusicFilesInAlbumFolder(albumPath: string): Promise<string[]> {
    if (!fs.existsSync(albumPath)) return [];
    const files = fs.readdirSync(albumPath).filter((f) => MUSIC_FILE_EXTENSIONS.has(path.extname(f).toLowerCase()));
    if (files.length === 0) return [];
    const enriched = await Promise.all(
        files.map(async (name) => {
            const fullPath = path.join(albumPath, name);
            try {
                const m = await parseFile(fullPath);
                const trackNo = m.common.track?.no ?? null;
                const discNo = m.common.disk?.no ?? null;
                return {
                    name,
                    trackNo: trackNo != null ? Number(trackNo) : 9999,
                    discNo: discNo != null ? Number(discNo) : 0,
                };
            } catch {
                return { name, trackNo: 9999, discNo: 0 };
            }
        }),
    );
    enriched.sort((a, b) => {
        if (a.discNo !== b.discNo) return a.discNo - b.discNo;
        if (a.trackNo !== b.trackNo) return a.trackNo - b.trackNo;
        return String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
    });
    return enriched.map((x) => x.name);
}
const thumbnailsDir = path.join(storageDir, '.thumbnails');
const usersDir = path.join(root, 'users');

if (!fs.existsSync(storageDir)) {
    fs.mkdirSync(storageDir, { recursive: true });
}
if (!fs.existsSync(playlistsDir)) {
    fs.mkdirSync(playlistsDir, { recursive: true });
}
if (!fs.existsSync(albumsDir)) {
    fs.mkdirSync(albumsDir, { recursive: true });
}
if (!fs.existsSync(thumbnailsDir)) {
    fs.mkdirSync(thumbnailsDir, { recursive: true });
}
if (!fs.existsSync(usersDir)) {
    fs.mkdirSync(usersDir, { recursive: true });
}

class FileSessionStore extends session.Store {
    constructor(private readonly sessionsDir: string) {
        super();
        fs.mkdirSync(this.sessionsDir, { recursive: true });
    }

    private sessionPath(sid: string) {
        return path.join(this.sessionsDir, `${encodeURIComponent(sid)}.json`);
    }

    get(sid: string, callback: (err: any, session?: any | null) => void) {
        fs.readFile(this.sessionPath(sid), 'utf-8', (error, raw) => {
            if (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                    callback(null, null);
                    return;
                }
                callback(error);
                return;
            }

            try {
                const value = JSON.parse(raw);
                const expires = value?.cookie?.expires ? new Date(value.cookie.expires).getTime() : null;
                if (expires && expires <= Date.now()) {
                    this.destroy(sid, () => callback(null, null));
                    return;
                }
                callback(null, value);
            } catch (parseError) {
                callback(parseError);
            }
        });
    }

    set(sid: string, sess: any, callback?: (err?: any) => void) {
        try {
            fs.mkdirSync(this.sessionsDir, { recursive: true });
            const target = this.sessionPath(sid);
            const temp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
            fs.writeFile(temp, JSON.stringify(sess), (writeError) => {
                if (writeError) {
                    callback?.(writeError);
                    return;
                }
                fs.rename(temp, target, (renameError) => callback?.(renameError || undefined));
            });
        } catch (error) {
            callback?.(error);
        }
    }

    destroy(sid: string, callback?: (err?: any) => void) {
        fs.rm(this.sessionPath(sid), { force: true }, (error) => callback?.(error || undefined));
    }

    touch(sid: string, sess: any, callback?: (err?: any) => void) {
        this.set(sid, sess, callback);
    }
}

declare module 'express-session' {
  interface SessionData {
    user?: {
      username: string;
      displayName: string;
      profilePic?: string | null;
    };
    adminRole?: 'owner' | 'limited';
    adminAuthSource?: 'env' | 'db';
    adminIssuedAt?: number;
    /** Timestamp when /api/file-manager/unlock succeeded (Khime file browser). */
    fileManagerUnlockedAt?: number;
    adminPending2FASecret?: string;
    adminPending2FAIssuedAt?: number;
    verifiedMobile?: string;
    verifiedMobilePurpose?: 'login' | 'register' | 'pre_register' | 'recovery' | 'auth';
    /** Manager panel session fields — populated by khime_manager_sid cookie only. */
    managerUsername?: string;
    artistUsername?: string;
    managerDisplayName?: string;
    managerPermissions?: {
      uploadMusic: boolean;
      uploadNamayeh: boolean;
      editProfile: boolean;
      editLyrics: boolean;
      manageAlbums: boolean;
      editBanner: boolean;
    };
  }
}

const profileColors = [
    '#1DB954', '#1ed760', '#509bf5', '#f573a0', '#b49bc8',
    '#f037a5', '#e91429', '#ff6437', '#907efc', '#535353'
];

let cachedDirSizes: { [key: string]: { size: number, timestamp: number } } = {};
const getDirectorySize = async (dirPath: string): Promise<number> => {
    const now = Date.now();
    if (cachedDirSizes[dirPath] && now - cachedDirSizes[dirPath].timestamp < 60000) { // 1 min cache
        return cachedDirSizes[dirPath].size;
    }

    let size = 0;
    try {
        const files = await fs.promises.readdir(dirPath);
        for (const file of files) {
            const filePath = path.join(dirPath, file);
            const stats = await fs.promises.stat(filePath);
            if (stats.isDirectory()) {
                size += await getDirectorySize(filePath);
            } else {
                size += stats.size;
            }
        }
    } catch (e) {}

    const keys = Object.keys(cachedDirSizes);
    if (keys.length >= 100) {
        for (const k of keys) {
            if (now - cachedDirSizes[k].timestamp >= 60000) {
                delete cachedDirSizes[k];
            }
        }
        const remaining = Object.keys(cachedDirSizes);
        if (remaining.length >= 100) {
            cachedDirSizes = {};
        }
    }

    cachedDirSizes[dirPath] = { size, timestamp: now };
    return size;
};

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

function toBase32(buf: Buffer): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += alphabet[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
    return out;
}

function fromBase32(raw: string): Buffer {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const normalized = String(raw || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const ch of normalized) {
        const idx = alphabet.indexOf(ch);
        if (idx < 0) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
}

function computeTotp(secretBase32: string, unixSeconds = Math.floor(Date.now() / 1000)): string {
    const secret = fromBase32(secretBase32);
    if (!secret.length) return '';
    const counter = Math.floor(unixSeconds / TOTP_PERIOD_SECONDS);
    const counterBuf = Buffer.alloc(8);
    counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
    counterBuf.writeUInt32BE(counter >>> 0, 4);
    const hmac = crypto.createHmac('sha1', secret).update(counterBuf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
        ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff);
    return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

function verifyTotpCode(secretBase32: string, rawCode: unknown): boolean {
    const code = String(rawCode || '').trim();
    if (!/^\d{6}$/.test(code)) return false;
    const now = Math.floor(Date.now() / 1000);
    for (const drift of [-1, 0, 1]) {
        if (computeTotp(secretBase32, now + drift * TOTP_PERIOD_SECONDS) === code) return true;
    }
    return false;
}

async function startServer() {
    await setupFfmpeg();
    const app = express();
    // Never blindly trust X-Forwarded-For via Express; all IP decisions flow through resolveClientIp()
    app.set('trust proxy', false);
    app.set('strict routing', false);
    app.use(compression({ threshold: 1024 }));
    app.use(helmet({
        contentSecurityPolicy: process.env.NODE_ENV === 'production'
            ? {
                useDefaults: true,
                directives: {
                    defaultSrc: ["'self'"],
                    scriptSrc: ["'self'"],
                    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
                    imgSrc: ["'self'", 'data:', 'blob:'],
                    mediaSrc: ["'self'", 'blob:'],
                    connectSrc: ["'self'"],
                    fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
                    workerSrc: ["'self'", 'blob:'],
                    objectSrc: ["'none'"],
                    baseUri: ["'self'"],
                    formAction: ["'self'"],
                    frameAncestors: ["'none'"],
                    upgradeInsecureRequests: [],
                },
            }
            : false,
        crossOriginEmbedderPolicy: false,
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        frameguard: process.env.NODE_ENV === 'production' && !process.env.CSP_HEADER_VALUE ? { action: 'sameorigin' } : false,
    }));
    app.use(applyEitaaFrameHeaders);
    app.disable('x-powered-by');

    // Ultra-fast RAM-backed Android Digital Asset Links & iOS Universal Links (.well-known).
    // Mounted BEFORE rate limiters, timeouts, session middleware, API scope gates, and Vite/dist
    // so mobile OS verifiers (Google Asset Links / Apple AASA CDN) always get HTTP 200 JSON in <1ms.
    app.get('/.well-known/assetlinks.json', (_req, res) => {
        res.status(200);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(getCachedAssetLinksJson());
    });

    app.get('/.well-known/apple-app-site-association', (_req, res) => {
        res.status(200);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(getCachedAasaJson());
    });

    // Rate limiters — strictly keyed through centralized ParsPack/Nginx trusted-proxy IP resolver
    const otpSendLimiter = rateLimit({
        windowMs: 60_000,
        max: 15,
        keyGenerator: trustedRateLimitKeyGenerator,
        validate: { keyGeneratorIpFallback: false },
        message: { error: 'تعداد درخواست بیش از حد مجاز' },
        standardHeaders: true,
        legacyHeaders: false,
    });
    const otpVerifyLimiter = rateLimit({
        windowMs: 60_000,
        max: 20,
        keyGenerator: trustedRateLimitKeyGenerator,
        validate: { keyGeneratorIpFallback: false },
        message: { error: 'تعداد درخواست بیش از حد مجاز' },
        standardHeaders: true,
        legacyHeaders: false,
    });
    // Per-IP API rate limit. The default of 100/min was far too low: several admin/manager
    // panels behind one office IP (NAT) share the budget, and a single page restart fires
    // dozens of requests at once → 429 blackout for ~40s with no app-level log. Raised to a
    // generous default (override with API_RATE_LIMIT) and we exclude read-only media/asset
    // reads (covers, banners, photos, streams, namayeh media) which a page loads in bulk and
    // which must never count toward the limit.
    const API_RATE_MAX = Number(process.env.API_RATE_LIMIT || 1200);
    const apiLimiter = rateLimit({
        windowMs: 60_000,
        max: API_RATE_MAX,
        keyGenerator: trustedRateLimitKeyGenerator,
        validate: { keyGeneratorIpFallback: false },
        message: { error: 'تعداد درخواست بیش از حد مجاز' },
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => {
            // This limiter is mounted with `app.use('/api/', apiLimiter)`, so Express strips
            // the `/api` mount prefix from req.url/req.path inside here (req.path === '/stream'
            // for a request to '/api/stream'). Match against originalUrl — which keeps the full
            // path — otherwise these media/stream exemptions silently never fire and heavy
            // range/streaming traffic gets throttled at the global API rate limit.
            const p = req.originalUrl.split('?')[0];
            return (
                p.startsWith('/api/stream') ||
                p.startsWith('/api/share/stream') ||
                p.startsWith('/api/file/') ||
                p.startsWith('/api/music/download') ||
                p.startsWith('/api/cover') ||
                p.startsWith('/api/share/cover') ||
                p.startsWith('/api/share/og') ||
                p.startsWith('/api/share/story') ||
                p.startsWith('/api/share/card') ||
                p.startsWith('/api/share/qr') ||
                p.startsWith('/api/playlist/cover') ||
                p.startsWith('/api/artist/banner') ||
                p.startsWith('/api/artist-banner') ||
                p.startsWith('/api/artist-photo') ||
                p.startsWith('/api/namayeh/media') ||
                p.startsWith('/api/backup-platform/signed')
            );
        },
    });
    app.use('/api/', apiLimiter);

    // 30-second request timeout — skip for streaming, backup, and large upload endpoints
    app.use((req, res, next) => {
        const p = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
        if (
            p.startsWith('/api/stream') ||
            p.startsWith('/api/share/stream') ||
            p.startsWith('/api/music/download') ||
            p.startsWith('/api/file/') ||
            p.startsWith('/api/backup-platform/') ||
            p.startsWith('/api/admin/backup-platform/') ||
            p.startsWith('/api/admin/backups') ||
            p.startsWith('/api/manager/uploads/') ||
            p.startsWith('/api/manager/music/upload') ||
            p.startsWith('/api/manager/namayeh/upload')
        ) {
            return next();
        }
        timeout('30s')(req, res, next);
    });
    app.use((req: express.Request & { timedout?: boolean }, _res, next) => {
        if (!(req as any).timedout) next();
    });

    app.use(normalizeApiPathMiddleware);
    const server = http.createServer(app);
    const envPort = process.env.PORT;
    const isContainerNginxPortCollision = Boolean(
        process.env.NGINX_PORT && envPort && envPort === process.env.NGINX_PORT
    );
    const PORT = Number(
        (isContainerNginxPortCollision ? process.env.DEFAULT_APP_PORT || '3000' : envPort) || 3000
    );
    const API_SCOPE = String(process.env.MONTIBOX_API_SCOPE || 'all').toLowerCase();
    const SERVE_WEB = process.env.MONTIBOX_SERVE_WEB !== '0';
    const ALLOWED_HOSTS = [
        ...new Set([
            'montibox.ir',
            'khime.app',
            'web.khime.app',
            'www.khime.app',
            'localhost',
            '127.0.0.1',
            ...[
                process.env.APP_URL,
                process.env.PUBLIC_URL,
                process.env.PUBLIC_APP_URL,
                process.env.SITE_URL,
            ]
                .map((u) => {
                    try {
                        const raw = String(u || '').trim();
                        return raw ? new URL(raw).hostname.toLowerCase() : '';
                    } catch {
                        return '';
                    }
                })
                .filter(Boolean),
            ...String(process.env.MONTIBOX_ALLOWED_HOSTS || '')
                .split(',')
                .map(host => host.trim())
                .filter(Boolean),
            ...String(process.env.KHIME_ALLOWED_HOSTS || '')
                .split(',')
                .map(host => host.trim())
                .filter(Boolean),
            ...String(process.env.NG_ALLOWED_HOSTS || '')
                .split(',')
                .map(host => host.trim())
                .filter(Boolean),
        ]),
    ];

    const store = new MontiboxDataStore(root);
    await store.init();
    app.use(createTrafficAnalyticsMiddleware(store));
    await store.ensureFmPasswordHashed();
    // Attach MongoDB atomic fallback for OTP rate limiting/locks/hashing (used when Redis is unavailable)
    try {
        const otpDb = store.getClient().db(process.env.MONGO_DB_NAME || undefined);
        setOtpMongoDb(otpDb);
        setOtpAuditSink(async (event) => {
            try {
                await otpDb.collection('otp_security_audit').insertOne({
                    ...event,
                    _at: new Date(event.ts),
                });
            } catch {
                // never break auth flow on audit persistence hiccup
            }
        });
    } catch {
        // Mongo unavailable in local preview/dev; mutex-protected memory backend stays active
    }
    const loadedTrackIdentity = await loadTrackIdentityBook(store);
    let trackIdentityBook = loadedTrackIdentity.book;
    let trackIdentityWritable = loadedTrackIdentity.writable;

    // Boot the optional BullMQ job queue (no-op unless QUEUE_ENABLED=1 + Redis reachable).
    // Awaited so workers registered during route setup see a ready connection. Never throws.
    await initQueueInfra();
    await initTelpatStore();
    await initAppDeepLinksCache(store, root);

    // Auto-migration: Assign userIds to all existing users and update Namayeh artistIds
    console.log('[Migration] Checking for missing user IDs...');
    const usersList = await store.listUsernames();
    for (const u of usersList) {
        const row = await store.getUserRow(u);
        if (row && !row.id) {
            row.id = crypto.randomUUID();
            await store.saveUserRow(row);
        }
    }
    const cat = await loadNamayehCatalog(store);
    let catChanged = false;
    for (const item of cat.items) {
        if (!item.artistId && item.artistUsername) {
            const r = await store.getUserRow(item.artistUsername);
            if (r && r.id) {
                item.artistId = r.id;
                catChanged = true;
            }
        }
    }
    if (catChanged) {
        await saveNamayehCatalog(store, cat);
        console.log('[Migration] Namayeh catalog updated with artistIds');
    }

    const phoneMig = await migrateAllPhoneUsernames(store, { storageDir });
    if (phoneMig.migrated > 0 || phoneMig.failed > 0) {
        console.log(`[Migration] Phone usernames check: migrated=${phoneMig.migrated}, skipped=${phoneMig.skipped}, failed=${phoneMig.failed}`);
    }

    console.log(store.mongo ? '[Data] MongoDB' : '[Data] filesystem', store.mongo ? (process.env.MONGO_DB_NAME || 'montibox') : store.usersDir);

    const shellVisitDedupe = new Map<string, number>();
    type HealthSample = {
        t: number;
        rss: number;
        heapUsed: number;
        heapTotal: number;
        external: number;
        rssVsMachine: number;
    };
    const healthSamples: HealthSample[] = [];

    const appendServerIncident = async (payload: { kind: string; message: string; stack?: string }) => {
        try {
            const prev = (await store.loadAppDocument<{ version: 1; items: any[] }>('server_incidents')) || {
                version: 1,
                items: [],
            };
            const items = Array.isArray(prev.items) ? [...prev.items] : [];
            items.unshift({
                at: Date.now(),
                ...payload,
            });
            await store.saveAppDocument('server_incidents', { version: 1, items: items.slice(0, 200) });
        } catch (e) {
            console.error('[Incidents] persist failed', e);
        }
    };

    const logActivity = async (req: express.Request, action: string, details: any) => {
        const ipInfo = resolveClientIp(req);
        const ip = ipInfo.ip;
        const log = {
            timestamp: Date.now(),
            username: getRequestAdmin(req)?.username || getRequestUser(req)?.username || 'Guest',
            ip,
            userAgent: req.headers['user-agent'],
            action,
            details: typeof details === 'object' ? JSON.stringify(details) : details,
        };
        await store.appendActivity(log);
    };

    const userUpdateQueues = new Map<string, Promise<void>>();

    const updateListeningDuration = async (
        username: string,
        songId: string,
        duration: number,
        meta?: {
            eventId?: string;
            eventType?: 'heartbeat' | 'play' | 'complete' | 'skip';
            trackDurationSec?: number;
            artist?: string;
        },
    ) => {
        const eventType = meta?.eventType || 'heartbeat';
        const d = normalizeDurationIncrement(duration);
        if (d <= 0 && eventType === 'heartbeat') return;

        const currentQueue = userUpdateQueues.get(username) || Promise.resolve();

        const nextUpdate = currentQueue.then(async () => {
            const row = await store.getUserRow(username);
            if (!row) return;

            const applied = applyListeningEventToRow(
                row,
                {
                    username,
                    songId,
                    eventType,
                    durationSec: d,
                    trackDurationSec: meta?.trackDurationSec,
                    eventId: meta?.eventId,
                    artist: meta?.artist,
                    timestamp: Date.now(),
                },
                canonicalSongId,
            );
            if (!applied.applied) return;

            await store.saveUserRow(row);
            // Non-blocking background profile update (never delays HTTP response)
            scheduleUserProfileRecalculation(store, username, () => musicIndex as unknown as TrackMeta[]);

            if (applied.durationAdded > 0) {
                const secs = Math.floor(applied.durationAdded);
                void bumpPlatformMetric(store, 'listenSeconds', secs).catch(() => undefined);
                void bumpCampaignMetric(store, 'listenSeconds', secs, { username }).catch(() => undefined);
            }
            void touchCampaignUser(store, username, { kind: 'listen', isPlaying: true }).catch(() => undefined);
        }).catch((err) => {
            console.error(`[Queue] Error processing update for ${username}:`, err);
        });

        userUpdateQueues.set(username, nextUpdate);
        return nextUpdate;
    };

    if (API_SCOPE === 'all' || API_SCOPE === 'montify') {
        setInterval(() => {
            const m = process.memoryUsage();
            const totalM = os.totalmem();
            const rssRatio = totalM > 0 ? m.rss / totalM : 0;
            healthSamples.push({
                t: Date.now(),
                rss: m.rss,
                heapUsed: m.heapUsed,
                heapTotal: m.heapTotal,
                external: m.external,
                rssVsMachine: rssRatio,
            });
            if (healthSamples.length > 360) healthSamples.splice(0, healthSamples.length - 360);
        }, 30_000);
    }

    app.use(express.json({ limit: '50mb' }));
    app.use(express.urlencoded({ extended: true, limit: '50mb' }));

    // Issue a short-lived HttpOnly playback cookie to legitimate browser/PWA visitors
    // so inline audio streaming stays seamless while bots and direct scrapers remain blocked.
    app.use((req, res, next) => {
        if (req.method === 'GET' && !req.path.startsWith('/api/stream') && !req.path.startsWith('/api/share/stream')) {
            const accept = String(req.headers.accept || '');
            if ((accept.includes('text/html') || req.path === '/api/tracks' || req.path === '/api/auth/me') && !hasValidPlaybackCookie(req)) {
                issuePlaybackCookie(req, res);
            }
        }
        next();
    });

    // Smart Anti-Scraper Guard: blocks CLI/Python/ripping libraries on protected API/stream routes
    // while leaving real browsers, native Khime apps, health checks, updates, and OG cards untouched.
    app.use(
        createAntiScraperGuardMiddleware({
            resolveIp: (req) => resolveClientIp(req).ip,
        }),
    );

    const sessionStore = store.mongo
        ? MongoStore.create({
              mongoUrl: process.env.MONGO_URI!,
              dbName: process.env.MONGO_DB_NAME || 'montibox',
              touchAfter: 24 * 3600,
          })
        : new FileSessionStore(path.join(store.usersDir, 'sessions'));

    const devFallbackSessionSecret = crypto.randomBytes(32).toString('hex');
    const rawSessionMiddleware = session({
        secret: process.env.SESSION_SECRET || devFallbackSessionSecret,
        store: sessionStore,
        resave: false,
        saveUninitialized: false,
        rolling: true,
        proxy: true,
        cookie: sessionCookieOptions(30 * 24 * 60 * 60 * 1000, 'lax'),
    });
    const sessionMiddleware: express.RequestHandler = (req, res, next) => {
        rawSessionMiddleware(req, res, (err?: unknown) => {
            if (err) return next(err);
            const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
            const isHttps = req.secure || proto.includes('https');
            const syncCookiePolicy = () => {
                if (req.session?.cookie) {
                    if (isHttps) {
                        req.session.cookie.secure = true;
                        req.session.cookie.sameSite = 'none';
                        (req.session.cookie as unknown as { partitioned?: boolean }).partitioned = true;
                    } else {
                        req.session.cookie.secure = false;
                        req.session.cookie.sameSite = 'lax';
                    }
                }
            };
            syncCookiePolicy();
            if (req.session && typeof req.session.regenerate === 'function') {
                const origRegenerate = req.session.regenerate.bind(req.session);
                req.session.regenerate = ((cb: (regenErr?: unknown) => void) =>
                    origRegenerate((regenErr?: unknown) => {
                        if (!regenErr) syncCookiePolicy();
                        cb(regenErr);
                    })) as typeof req.session.regenerate;
            }
            next();
        });
    };
    const managerSessionMiddleware = createManagerSessionMiddleware(store);
    app.use((req, res, next) => {
        const pathOnly = (req.originalUrl || '').split('?')[0];
        if (pathOnly.startsWith('/api/manager')) return managerSessionMiddleware(req, res, next);
        return sessionMiddleware(req, res, next);
    });
    const attachAuthUser = createAttachAuthUserMiddleware(store);
    app.use((req, res, next) => {
        const pathOnly = (req.originalUrl || '').split('?')[0];
        if (pathOnly.startsWith('/api/manager')) return next();
        return attachAuthUser(req, res, next);
    });
    const managerAuthenticateGate = createManagerAuthenticate(store);
    const adminCsrfMiddleware = createAdminCsrfMiddleware({ allowedHosts: ALLOWED_HOSTS });
    const purgeAdminFileSessions = (targetUsername: string, keepSid?: string): number => {
        if (store.mongo) return 0;
        const sessionsDir = path.join(store.usersDir, 'sessions');
        if (!fs.existsSync(sessionsDir)) return 0;
        const normalizedTarget = normalizeAdminUsername(targetUsername);
        let removed = 0;
        for (const file of fs.readdirSync(sessionsDir)) {
            if (!file.endsWith('.json')) continue;
            const sid = decodeURIComponent(file.replace(/\.json$/, ''));
            if (keepSid && sid === keepSid) continue;
            const full = path.join(sessionsDir, file);
            try {
                const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
                if (!raw?.adminRole) continue;
                if (normalizeAdminUsername(raw?.user?.username) !== normalizedTarget) continue;
                fs.rmSync(full, { force: true });
                removed += 1;
            } catch {
                /* ignore malformed session file */
            }
        }
        return removed;
    };
    const isEnvOwnerEnabled = () => {
        const envUser = normalizeAdminUsername(process.env.ADMIN_USERNAME || '');
        const envPass = String(process.env.ADMIN_PASSWORD || '');
        return { envUser, envPass, enabled: Boolean(envUser && envPass) };
    };
    const attachAdminTokenAuth: express.RequestHandler = async (req, _res, next) => {
        try {
            const pathOnly = (req.originalUrl || '').split('?')[0];
            if (pathOnly.startsWith('/api/manager') || pathOnly === '/api/admin/login') return next();
            if (req.session?.user?.username && req.session.adminRole) return next();
            const rawAdminToken = extractAdminToken(req);
            if (!rawAdminToken) return next();
            const resolvedAdmin = await resolveAdminAccessToken(store, rawAdminToken);
            if (!resolvedAdmin) return next();
            const envOwner = isEnvOwnerEnabled();
            const normUser = normalizeAdminUsername(resolvedAdmin.username);
            let valid = false;
            if (resolvedAdmin.authSource === 'env') {
                valid = Boolean(envOwner.enabled && normUser === envOwner.envUser && resolvedAdmin.role === 'owner');
            } else {
                const admins = await getAdminUsers();
                const admin = admins.find((a) => normalizeAdminUsername(a.username) === normUser);
                const invalidatedAfter = Number(admin?.sessionInvalidatedAfter || 0);
                if (
                    admin &&
                    admin.role === resolvedAdmin.role &&
                    !(invalidatedAfter > 0 && resolvedAdmin.issuedAt < invalidatedAfter)
                ) {
                    valid = true;
                } else if (!admin && envOwner.enabled && normUser === envOwner.envUser && resolvedAdmin.role === 'owner') {
                    valid = true;
                }
            }
            if (valid) {
                req.adminAuth = {
                    username: resolvedAdmin.username,
                    displayName: resolvedAdmin.displayName,
                    role: resolvedAdmin.role,
                    authSource: resolvedAdmin.authSource,
                    issuedAt: resolvedAdmin.issuedAt,
                };
            } else {
                await revokeAdminAccessToken(store, rawAdminToken).catch(() => undefined);
            }
            return next();
        } catch (err) {
            return next(err);
        }
    };
    app.use(attachAdminTokenAuth);
    // Allow safe method-override tunneling (POST + X-HTTP-Method-Override: PUT|PATCH|DELETE)
    // on admin/manager/lyrics APIs so CDNs/proxies that block or strip bodies on PUT/PATCH/DELETE still work.
    // Mounted before adminCsrfMiddleware and auth gates so all security checks run identically.
    app.use(['/api/admin', '/api/manager', '/api/lyrics'], (req, _res, next) => {
        if (req.method === 'POST') {
            const override = String(req.headers['x-http-method-override'] || '').trim().toUpperCase();
            if (override === 'PUT' || override === 'PATCH' || override === 'DELETE') {
                req.method = override;
            }
        }
        next();
    });
    app.use('/api/admin', adminCsrfMiddleware, async (req, res, next) => {
        const pathOnly = (req.originalUrl || '').split('?')[0];
        if (pathOnly === '/api/admin/login') return next();
        const rawAdminToken = extractAdminToken(req);
        requireAdminSession(req, res, () => {
            void (async () => {
                try {
                    const activeAdmin = getRequestAdmin(req);
                    const sessionUsername = normalizeAdminUsername(activeAdmin?.username);
                    const sessionRole = activeAdmin?.role;
                    const authSource = activeAdmin?.authSource;
                    const envOwner = isEnvOwnerEnabled();
                    if (authSource === 'env') {
                        if (envOwner.enabled && sessionUsername === envOwner.envUser && sessionRole === 'owner') {
                            return next();
                        }
                        if (rawAdminToken) {
                            await revokeAdminAccessToken(store, rawAdminToken).catch(() => undefined);
                        }
                        if (req.session?.adminRole) {
                            req.session.destroy(() => {
                                res.clearCookie('connect.sid');
                                res.status(403).json({ error: 'session_revoked' });
                            });
                        } else {
                            res.status(403).json({ error: 'session_revoked' });
                        }
                        return;
                    }
                    const admins = await getAdminUsers();
                    const admin = admins.find((a) => normalizeAdminUsername(a.username) === sessionUsername);
                    // Preserve legitimate pre-existing env-owner sessions created before adminAuthSource was stamped
                    if (!admin && envOwner.enabled && sessionUsername === envOwner.envUser && sessionRole === 'owner') {
                        return next();
                    }
                    const invalidatedAfter = Number(admin?.sessionInvalidatedAfter || 0);
                    const issuedAt = Number(activeAdmin?.issuedAt || 0);
                    if (
                        !admin ||
                        admin.role !== sessionRole ||
                        (invalidatedAfter > 0 && issuedAt < invalidatedAfter)
                    ) {
                        if (rawAdminToken) {
                            await revokeAdminAccessToken(store, rawAdminToken).catch(() => undefined);
                        }
                        if (req.session?.adminRole) {
                            req.session.destroy(() => {
                                res.clearCookie('connect.sid');
                                res.status(403).json({ error: 'session_revoked' });
                            });
                        } else {
                            res.status(403).json({ error: 'session_revoked' });
                        }
                        return;
                    }
                    return next();
                } catch (err) {
                    next(err);
                }
            })();
        });
    });
    app.use('/api/manager', (req, res, next) => {
        const pathOnly = (req.originalUrl || '').split('?')[0];
        if (
            pathOnly === '/api/manager/auth/login' ||
            pathOnly === '/api/manager/auth/logout' ||
            pathOnly === '/api/manager/auth/me' ||
            pathOnly.startsWith('/api/manager/album-cover/')
        ) {
            return next();
        }
        return managerAuthenticateGate(req, res, next);
    });
    app.use('/api', apiVersionMiddleware);
    app.use(createRequestMetricsMiddleware(store));
    if (API_SCOPE === 'all' || API_SCOPE === 'montify') {
        app.use((req, res, next) => {
            if (req.method !== 'GET') return next();
            const p = req.path.split('?')[0];
            if (p !== '/' && p !== '/montify' && p !== '/montify/') return next();
            const ipInfo = resolveClientIp(req);
            const key = ipInfo.ip || 'unknown';
            const now = Date.now();
            const prev = shellVisitDedupe.get(key) || 0;
            if (now - prev < 75_000) return next();
            if (shellVisitDedupe.size > 1500) {
                for (const [k, ts] of shellVisitDedupe) {
                    if (now - ts >= 300_000) shellVisitDedupe.delete(k);
                }
                while (shellVisitDedupe.size > 2500) {
                    const oldestKey = shellVisitDedupe.keys().next().value;
                    if (!oldestKey) break;
                    shellVisitDedupe.delete(oldestKey);
                }
            }
            shellVisitDedupe.set(key, now);
            void recordShellPageView(store, key).catch(() => undefined);
            void bumpCampaignMetric(store, 'pageViews', 1).catch(() => undefined);
            const ua = String(req.headers['user-agent'] || '').slice(0, 420);
            const uname = (req as express.Request & { session?: { user?: { username?: string } } }).session?.user?.username;
            void appendShellVisitLog(store, {
                at: now,
                ip: key,
                userAgent: ua,
                path: p,
                username: typeof uname === 'string' && uname ? uname : null,
            }).catch(() => undefined);
            next();
        });
    }

    const apiScopeAllows = (scope: string, requestPath: string) => {
        if (scope === 'all') return true;
        if (requestPath.startsWith('/api/docs')) return true;
        if (requestPath.startsWith('/api/system/loading')) return true;
        if (requestPath.startsWith('/api/auth')) return true;

        const scopePrefixes: Record<string, string[]> = {
            fileify: [
                '/api/storage-info',
                '/api/list',
                '/api/upload',
                '/api/create_folder',
                '/api/delete',
                '/api/rename',
                '/api/copy',
                '/api/move',
                '/api/download',
                '/api/stream',
                '/api/thumbnail',
                '/api/sidebar',
                '/api/file-manager/',
            ],
            montify: [
                '/api/music',
                '/api/search',
                '/api/browse',
                '/api/admin/system-stats',
                '/api/admin/monitoring',
                '/api/admin/online-users',
                '/api/admin/config',
                '/api/admin/suggestions-config',
                '/api/admin/users',
                '/api/admin/login',
                '/api/admin/logs',
                '/api/admin/notifications',
                '/api/admin/feedback',
                '/api/admin/readiness',
                '/api/admin/analytics',
                '/api/admin/visit-log',
                '/api/admin/health-timeline',
                '/api/admin/incidents',
                '/api/admin/broadcast-capacity',
                '/api/public/config',
                '/api/public/trust',
                '/api/file-manager/',
                '/api/admin/music-reindex',
                '/api/admin/app-version',
                '/api/admin/app-deep-links',
                '/api/app/',
                '/api/admin/request-metrics',
                '/api/admin/lyrics-settings',
                '/api/admin/lyrics-count',
                '/api/admin/backups',
                '/api/admin/user-reports',
                '/api/notifications',
                '/api/user',
                '/api/users',
                '/api/playlists',
                '/api/albums',
                '/api/cover',
                '/api/playlist/cover',
                '/api/stream',
                '/api/thumbnail',
                '/api/suggestions',
                '/api/feedback',
                '/api/reports',
                '/api/home/promo-slides',
                '/api/analytics',
                '/api/share',
                '/api/uploads',
                '/api/lyrics',
                '/api/eitaa',
                '/api/auth/eitaa',
                '/api/admin/eitaa-bot',
                '/api/admin/telegram-bot',
            ],
        };

        return (scopePrefixes[scope] || []).some(prefix => requestPath.startsWith(prefix));
    };

    app.get('/api/health', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-API-Version', '1');
        res.json({ ok: true, api: 'khime', version: '1' });
    });

    // Block /api/docs in production — internal developer tool only
    const docsGuard = (req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (process.env.NODE_ENV === 'production' && process.env.ENABLE_API_DOCS !== '1') {
            return res.status(404).json({ error: 'Not found' });
        }
        next();
    };

    app.get('/api/docs/openapi.yaml', docsGuard, (_req, res) => {
        res.type('application/yaml').sendFile(path.resolve(root, 'openapi', 'khime.public.yaml'));
    });

    app.get('/api/docs/openapi.json', docsGuard, (_req, res) => {
        res.redirect(302, '/api/docs/openapi.yaml');
    });

    app.get('/api/docs/routes.json', docsGuard, (_req, res) => {
        const routesPath = path.resolve(root, 'openapi', 'khime.routes.json');
        if (fs.existsSync(routesPath)) {
            res.type('application/json').sendFile(routesPath);
            return;
        }
        res.json({ routes: [], note: 'Run npm run openapi to generate khime.routes.json' });
    });

    app.get('/api/docs', docsGuard, (_req, res) => {
        res.type('html').send(`
<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <title>مستندات API — خِیمه</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
    <style>
      :root{color-scheme:light;--bg:#f6f8fb;--card:#fff;--ink:#102033;--muted:#64748b;--line:#dbe4ef;--brand:#0f766e}
      *{box-sizing:border-box}
      body{margin:0;background:linear-gradient(180deg,#eef6f4 0,#f8fafc 220px);color:var(--ink);font-family:'Vazirmatn',Inter,ui-sans-serif,system-ui,sans-serif}
      .shell{max-width:1240px;margin:0 auto;padding:28px 22px 48px}
      .hero{border:1px solid var(--line);background:rgba(255,255,255,.86);box-shadow:0 18px 50px rgba(15,23,42,.08);border-radius:28px;padding:26px 28px;margin-bottom:22px}
      .eyebrow{letter-spacing:.12em;color:var(--brand);font-weight:800;font-size:12px}
      h1{margin:8px 0 8px;font-size:34px;line-height:1.15}
      .sub{margin:0;color:var(--muted);font-size:15px;line-height:1.8}
      .links{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
      .pill{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:999px;padding:9px 13px;background:#fff;color:var(--ink);font-weight:700;text-decoration:none;font-size:13px}
      #swagger-ui{border:1px solid var(--line);border-radius:24px;background:var(--card);padding:12px;overflow:hidden;box-shadow:0 14px 40px rgba(15,23,42,.06);direction:ltr}
      .swagger-ui,.swagger-ui .info .title,.swagger-ui .opblock-tag,.swagger-ui table thead tr td,.swagger-ui table thead tr th,.swagger-ui .parameter__name,.swagger-ui .response-col_status{color:var(--ink)!important}
      .swagger-ui .topbar,.swagger-ui .info{display:none!important}
      .swagger-ui .scheme-container{box-shadow:none!important;padding:12px 16px!important;margin:0 0 12px!important;background:#f8fafc!important;border-radius:16px!important;border:1px solid var(--line)!important}
      .swagger-ui .wrapper{padding:0 8px!important;max-width:none!important}
      .swagger-ui .opblock{border-radius:16px!important;box-shadow:none!important;border-color:var(--line)!important;background:#fff!important}
      .swagger-ui .opblock .opblock-summary{padding:12px 16px!important}
      .swagger-ui .opblock-tag{border-bottom:1px solid var(--line)!important;font-size:20px!important}
      .swagger-ui input,.swagger-ui textarea,.swagger-ui select{background:#fff!important;color:var(--ink)!important;border-color:var(--line)!important}
      .swagger-ui .model-box,.swagger-ui section.models{background:#fff!important;border-color:var(--line)!important}
      .swagger-ui .btn{border-radius:999px!important}
    </style>
  </head>
  <body>
    <main class="shell">
      <section class="hero">
        <div class="eyebrow">Khime · API v1</div>
        <h1>API Reference</h1>
        <p class="sub">Use paths <strong>without</strong> trailing slash (<code>/api/auth/send-otp</code> not <code>.../send-otp/</code>). Login: send-otp → verify-otp → Authorize Bearer. Only <code>Content-Type: application/json</code> on POST bodies.</p>
        <div class="links">
          <a class="pill" href="/api/docs/openapi.yaml">OpenAPI YAML</a>
          <a class="pill" href="/api/docs/routes.json">فهرست routeها</a>
          <a class="pill" href="/">بازگشت به اپ</a>
        </div>
      </section>
      <div id="swagger-ui"></div>
    </main>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      window.ui = SwaggerUIBundle({
        url: '/api/docs/openapi.yaml',
        dom_id: '#swagger-ui',
        docExpansion: 'list',
        defaultModelsExpandDepth: 1,
        persistAuthorization: true,
        tryItOutEnabled: true,
        withCredentials: true,
        requestInterceptor: function(req) {
          req.credentials = 'include';
          try {
            if (typeof req.url === 'string') {
              var pathOnly = req.url.split('?')[0];
              var qs = req.url.indexOf('?') >= 0 ? req.url.slice(req.url.indexOf('?')) : '';
              if (pathOnly.indexOf('/api/') === 0 && pathOnly.length > 5 && pathOnly.charAt(pathOnly.length - 1) === '/') {
                req.url = pathOnly.replace(/\\/+$/, '') + qs;
              }
            }
          } catch (_) {}
          return req;
        },
        responseInterceptor: function(res) {
          try {
            var body = res.body;
            if (typeof body === 'string') body = JSON.parse(body);
            if (body && body.accessToken && window.ui) {
              localStorage.setItem('khime.swagger.lastToken', body.accessToken);
              window.ui.authActions.authorize({
                bearerToken: {
                  name: 'bearerToken',
                  schema: { type: 'http', in: 'header', scheme: 'bearer' },
                  value: body.accessToken
                }
              });
            }
          } catch (_) {}
          return res;
        },
        onComplete: function() {
          var token = localStorage.getItem('khime.swagger.lastToken');
          if (token && window.ui) {
            window.ui.authActions.authorize({
              bearerToken: {
                name: 'bearerToken',
                schema: { type: 'http', in: 'header', scheme: 'bearer' },
                value: token
              }
            });
          }
        }
      });
    </script>
  </body>
</html>`);
    });

    app.use('/api', (req, res, next) => {
        if (apiScopeAllows(API_SCOPE, req.path.startsWith('/') ? `/api${req.path}` : `/api/${req.path}`)) {
            next();
            return;
        }
        sendApiError(res, 404, 'scope_disabled', 'این مسیر در این فرایند سرور فعال نیست', {
            scope: API_SCOPE,
            path: req.originalUrl,
        });
    });

    const uploadsDir = path.join(__dirname, 'uploads/');
    fs.mkdirSync(uploadsDir, { recursive: true });
    const upload = multer({ dest: uploadsDir });

    const safeRenameSync = (src: string, dest: string) => {
        try {
            fs.renameSync(src, dest);
        } catch (err: any) {
            if (err.code === 'EXDEV') {
                fs.copyFileSync(src, dest);
                fs.unlinkSync(src);
            } else {
                throw err;
            }
        }
    };

    const profileTempDir = store.mongo ? path.join(root, 'uploads', 'profile-temp') : path.join(store.usersDir, 'temp');
    fs.mkdirSync(profileTempDir, { recursive: true });
    const PROFILE_PHOTO_MIN_BYTES = 8 * 1024;
    const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
    const profileUpload = multer({
        dest: profileTempDir,
        limits: { fileSize: PROFILE_PHOTO_MAX_BYTES },
        fileFilter: (_req, file, cb) => {
            if (!file.mimetype?.startsWith('image/')) {
                cb(new Error('invalid_image'));
                return;
            }
            cb(null, true);
        },
    });

    // Auth Middleware
    
    type AdminUser = {
        username: string;
        passwordHash: string;
        role: 'owner' | 'limited';
        createdAt: number;
        displayName?: string;
        telegramUserId?: string;
        permissions?: AdminPermissions;
        twoFactorEnabled?: boolean;
        twoFactorSecret?: string;
        sessionInvalidatedAfter?: number;
    };
    
    const getAdminUsers = async (): Promise<AdminUser[]> => {
        const payload = await store.loadAppDocument<{ admins: AdminUser[] }>('admin_users');
        if (payload && Array.isArray(payload.admins) && payload.admins.length > 0) {
            return payload.admins;
        }
        return [];
    };
    
    const saveAdminUsers = async (admins: AdminUser[]) => {
        await store.saveAppDocument('admin_users', { admins });
    };

    const PASSWORD_MIN_LEN = 10;
    const normalizeAdminUsername = (raw: unknown): string => String(raw || '').trim().toLowerCase().slice(0, 60);
    const hasStrongPassword = (raw: unknown): boolean => {
        const s = String(raw || '');
        return (
            s.length >= PASSWORD_MIN_LEN &&
            /[a-z]/.test(s) &&
            /[A-Z]/.test(s) &&
            /\d/.test(s)
        );
    };

    const authenticate = requireUserSession;
    const adminAuthenticate = requireAdminSession;
    const ownerAuthenticate = requireOwnerSession;

    registerOfflineLibraryRoutes(app, store, authenticate);
    registerPushRoutes(app, store, authenticate);


    // Admin: Get user listening history (Mongo or filesystem via store — never read JSON paths directly here)
    app.get('/api/admin/users/:username/history', adminAuthenticate, async (req, res) => {
        const { username } = req.params;
        const row = await resolveUserRowByIdentifier(store, username);
        if (!row) return res.json({ history: [], stats: { daily: {} } });
        res.json({
            history: Array.isArray(row.listeningHistory) ? row.listeningHistory : [],
            stats: row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} },
        });
    });

    app.get('/api/admin/track-identity', adminAuthenticate, (_req, res) => {
        const doc = trackIdentityBook.toJSON();
        res.json({
            readMode: doc.readMode,
            healthConfirmed: doc.healthConfirmed,
            linkCount: doc.links.length,
            auditCount: doc.audit.length,
            recentAudit: doc.audit.slice(-20),
            deletesLegacyKeys: false,
        });
    });

    app.post('/api/admin/track-identity/rollback', adminAuthenticate, async (req, res) => {
        const actor = `admin:${getRequestAdmin(req)?.username || 'unknown'}`;
        trackIdentityBook.rollback(actor);
        if (trackIdentityWritable) await saveTrackIdentityBook(store, trackIdentityBook);
        res.json({ readMode: trackIdentityBook.readMode, healthConfirmed: trackIdentityBook.healthConfirmed, deleted: 0 });
    });

    app.post('/api/admin/track-identity/confirm-health', adminAuthenticate, async (req, res) => {
        const actor = `admin:${getRequestAdmin(req)?.username || 'unknown'}`;
        trackIdentityBook.confirmHealth(actor);
        if (trackIdentityWritable) await saveTrackIdentityBook(store, trackIdentityBook);
        res.json({
            readMode: trackIdentityBook.readMode,
            healthConfirmed: trackIdentityBook.healthConfirmed,
            deleted: 0,
            deletesLegacyKeys: false,
        });
    });

    // User: Get personal stats
    app.get('/api/user/stats', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.json({ history: [], stats: { daily: {} } });
        const pruned = pruneUserRowMissingTracks(row, storageDir);
        if (pruned.changed) await store.saveUserRow(row);
        await reloadMusicIndexFromCacheIfStale();
        const rawHistory = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
        const history = rawHistory.map((entry: any) => {
            const songId = entry?.songId;
            if (!songId) return entry;
            const normalizeStoredCover = (raw: unknown): string => {
                const s = String(raw || '').trim();
                if (!s) return '';
                if (s.startsWith('/api/thumbnail?')) {
                    return s.replace('/api/thumbnail?', '/api/cover?').replace(/&size=\d+/g, '');
                }
                return s;
            };
            const indexed = lookupCatalogTrack(String(songId));
            if (!indexed) {
                const fallbackPath = String(entry?.path || songId || '').replace(/\\/g, '/').replace(/^\/+/, '');
                const cleanStored = normalizeStoredCover(entry?.coverUrl);
                const hasPathCover = Boolean(cleanStored) || fallbackPath.includes('/');
                return {
                    ...entry,
                    path: entry?.path || fallbackPath,
                    coverUrl: cleanStored || (hasPathCover ? `/api/cover?file=${encodeURIComponent(fallbackPath)}` : ''),
                };
            }
            const title = indexed?.title?.trim();
            const relPath = String(indexed.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
            const computedCover = indexed.hasCover
                ? `/api/cover?file=${encodeURIComponent(relPath)}${indexed.coverBust ? `&v=${indexed.coverBust}` : ''}`
                : normalizeStoredCover(entry?.coverUrl);
            return {
                ...entry,
                path: relPath,
                hasCover: Boolean(indexed.hasCover),
                coverUrl: computedCover,
                ...(title ? { title, songName: title } : {}),
                ...(indexed.artist ? { artist: indexed.artist } : {}),
                ...(Array.isArray(indexed.artists) ? { artists: indexed.artists } : {}),
                ...(indexed.album ? { album: indexed.album } : {}),
                ...(indexed.duration ? { duration: indexed.duration } : {}),
                slug: buildTrackSeoSlug(indexed),
                ...(indexed.trackId ? { trackId: indexed.trackId } : {}),
                ...(indexed.mediaAssetId ? { mediaAssetId: indexed.mediaAssetId } : {}),
            };
        });
        res.json({
            history,
            stats: row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} },
        });
    });

    // Music Play Event
    app.post('/api/music/play', authenticate, async (req, res) => {
        const { songId: incomingSongId, songName, artist, coverUrl, device: bodyDevice } = req.body || {};
        const songId = canonicalSongId(incomingSongId);
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const device = detectClientDevice(req, bodyDevice);
        const existing = await store.getUserRow(username);
        if (!existing) return res.status(404).json({ error: 'User not found' });

        const currentQueue = userUpdateQueues.get(username) || Promise.resolve();

        const nextUpdate = currentQueue.then(async () => {
            const row = await store.getUserRow(username);
            if (!row) throw new Error('User not found');
            let history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
            const existingSong = history.find((s: any) => s.songId === songId) as any;
            if (existingSong) {
                existingSong.playCount = (Number(existingSong.playCount) || 0) + 1;
                if (songName) existingSong.songName = songName;
                if (artist) existingSong.artist = artist;
                if (coverUrl) existingSong.coverUrl = coverUrl;
            } else {
                history.push({ songId, songName, artist, coverUrl, playCount: 1, totalDuration: 0 });
            }
            row.listeningHistory = history;
            await store.saveUserRow(row);
            if (songId) {
                void recordPlayWithRetry(String(songId), username, device, { trackTitle: songName });
            }
            // Bust per-user suggestion caches so the next fetch uses fresh DB history.
            try {
                const dayKey = todayKey();
                delete tasteCache[`${dayKey}:${username}`];
                delete tasteCache[`foryou:${dayKey}:${username}`];
            } catch { /* caches may not exist yet on cold start */ }
        }).catch((err) => {
            console.error(`[Queue] Error processing play event for ${username}:`, err);
        });

        userUpdateQueues.set(username, nextUpdate);

        nextUpdate
            .then(() => {
                res.json({ success: true, device });
            })
            .catch(() => {
                res.status(500).json({ error: 'Failed to log play' });
            });
    });

    // Batch play stats — for the mobile client that buffers plays offline and pushes them in
    // one request. Aggregates by songId (cap 1000), updates listening history, and records each
    // unique track's play with the same anti-abuse path as /api/music/play.
    app.post('/api/music/play/batch', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const device = detectClientDevice(req, req.body?.device);
        const rawPlays: any[] = Array.isArray(req.body?.plays) ? req.body.plays : [];
        if (!rawPlays.length) return res.status(400).json({ error: 'plays array required' });

        const existing = await store.getUserRow(username);
        if (!existing) return res.status(404).json({ error: 'User not found' });

        type Agg = { songId: string; songName: string; artist: string; coverUrl: string; count: number; duration: number };
        const agg = new Map<string, Agg>();
        for (const p of rawPlays.slice(0, 1000)) {
            const songId = canonicalSongId(p?.songId);
            if (!songId) continue;
            const cur: Agg = agg.get(songId) || { songId, songName: '', artist: '', coverUrl: '', count: 0, duration: 0 };
            cur.count += Math.max(1, Math.floor(Number(p?.playCount) || 1));
            cur.duration += Math.max(0, Number(p?.durationSec ?? p?.totalDuration) || 0);
            if (p?.songName) cur.songName = String(p.songName);
            if (p?.artist) cur.artist = String(p.artist);
            if (p?.coverUrl) cur.coverUrl = String(p.coverUrl);
            agg.set(songId, cur);
        }
        if (agg.size === 0) return res.status(400).json({ error: 'no valid plays (songId required)' });

        const currentQueue = userUpdateQueues.get(username) || Promise.resolve();
        const nextUpdate = currentQueue.then(async () => {
            const row = await store.getUserRow(username);
            if (!row) throw new Error('User not found');
            const history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
            for (const item of agg.values()) {
                const ex = history.find((s: any) => s.songId === item.songId) as any;
                if (ex) {
                    ex.playCount = (Number(ex.playCount) || 0) + item.count;
                    ex.totalDuration = (Number(ex.totalDuration) || 0) + item.duration;
                    if (item.songName) ex.songName = item.songName;
                    if (item.artist) ex.artist = item.artist;
                    if (item.coverUrl) ex.coverUrl = item.coverUrl;
                } else {
                    history.push({ songId: item.songId, songName: item.songName, artist: item.artist, coverUrl: item.coverUrl, playCount: item.count, totalDuration: item.duration });
                }
            }
            row.listeningHistory = history;
            await store.saveUserRow(row);
            for (const item of agg.values()) {
                void recordPlayWithRetry(String(item.songId), username, device, { trackTitle: item.songName });
            }
            try {
                const dayKey = todayKey();
                delete tasteCache[`${dayKey}:${username}`];
                delete tasteCache[`foryou:${dayKey}:${username}`];
            } catch { /* caches may not exist yet on cold start */ }
        }).catch((err) => {
            console.error(`[Queue] Error processing batch play for ${username}:`, err);
        });

        userUpdateQueues.set(username, nextUpdate);
        nextUpdate
            .then(() => res.json({ success: true, recorded: agg.size, device }))
            .catch(() => res.status(500).json({ error: 'Failed to log plays' }));
    });

    app.post('/api/music/duration', authenticate, async (req, res) => {
        const { songId: incomingSongId, duration } = req.body;
        const songId = canonicalSongId(incomingSongId);
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        if (!songId || duration === undefined) return res.status(400).json({ error: 'Missing data' });
        
        try {
            await updateListeningDuration(username, songId, duration);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: 'Failed to update duration' });
        }
    });
    
    // Always load cached music for API functionality (single canonical MusicIndexer instance below)
    let musicIndex: any[] = [];
    let musicIndexByPath = new Map<string, any>();
    let musicIndexByTrackId = new Map<string, any>();
    let musicIndexByMediaAssetId = new Map<string, any>();

    type BrowseCacheEntry = { data: unknown; ts: number };
    let browseInitCache: BrowseCacheEntry | null = null;
    const BROWSE_CACHE_TTL = 60_000;

    let loadingProgress = 0;
    let loadingStage = 'درحال راه‌اندازی سرور...';

    const emitLoadingProgress = (progress: number, stage: string) => {
        if (loadingProgress >= 100 && progress < 100) return;
        loadingProgress = Math.max(loadingProgress, Math.min(100, Math.max(0, progress)));
        loadingStage = stage;
        if (/^Indexing music/.test(stage)) return;
        console.log(`  \x1b[2m·\x1b[0m ${stage}`);
    };

    const syncServerTrackMaps = (tracks: any[]) => {
        musicIndex = tracks;
        musicIndexByPath = new Map();
        musicIndexByTrackId = new Map();
        musicIndexByMediaAssetId = new Map();
        for (const t of musicIndex) {
            if (t?.path) {
                musicIndexByPath.set(t.path, t);
                musicIndexByPath.set(catalogPathFromLyricsClientInput(t.path), t);
            }
            if (isTrackId(t?.trackId)) musicIndexByTrackId.set(t.trackId, t);
            if (isMediaAssetId(t?.mediaAssetId)) musicIndexByMediaAssetId.set(t.mediaAssetId, t);
        }
    };

    const lookupCatalogTrack = (key: unknown): any | null => {
        const raw = String(key || '').trim();
        if (!raw) return null;
        if (isTrackId(raw)) return musicIndexByTrackId.get(raw) || null;
        if (isMediaAssetId(raw)) return musicIndexByMediaAssetId.get(raw) || null;
        const byPath = lookupMusicIndexByRelativePath(raw);
        if (byPath) return byPath;
        const resolved = trackIdentityBook.resolve(raw);
        if (!resolved) return null;
        return musicIndexByTrackId.get(resolved.link.trackId)
            || lookupMusicIndexByRelativePath(resolved.link.storagePath)
            || lookupMusicIndexByRelativePath(resolved.link.songId)
            || null;
    };

    const canonicalSongId = (key: unknown): string => trackIdentityBook.legacyWriteKey(key);

    const persistTrackIdentityIfSafe = async (before: ReturnType<typeof trackIdentityBook.toJSON>, changed: boolean) => {
        if (!changed || !trackIdentityWritable) return;
        const after = trackIdentityBook.toJSON();
        if (!migrationPreservesLegacyKeys(before, after)) {
            console.error('[TrackIdentity] Skipped ledger write because a legacy key would be dropped.');
            return;
        }
        await saveTrackIdentityBook(store, trackIdentityBook);
    };

    const ensureTrackIdentity = async (track: any) => {
        if (!track || !track.path) return track;
        if (isTrackId(track.trackId)) return track;
        const identityBefore = trackIdentityBook.toJSON();
        const ensured = trackIdentityBook.ensure(track, { assign: true, actor: 'share' });
        if (ensured.changed) {
            Object.assign(track, ensured.track);
            rebuildMusicIndexPathMap();
            await persistTrackIdentityIfSafe(identityBefore, true);
        }
        return track;
    };

    const lyricsMetaByPath = new Map<string, { hasLyrics: boolean; lyricsKind: 'synced' | 'plain' }>();
    let lyricsMetaLoadedAt = 0;
    const syncLyricsMetaMap = (entries: Record<string, { text?: string; kind?: string; syncedLines?: unknown[] }>) => {
        lyricsMetaByPath.clear();
        for (const [k, v] of Object.entries(entries || {})) {
            const text = String(v?.text || '').trim();
            const hasSynced = Array.isArray(v?.syncedLines) && v.syncedLines.length > 0;
            if (text || hasSynced) {
                lyricsMetaByPath.set(catalogPathFromLyricsClientInput(k), {
                    hasLyrics: true,
                    lyricsKind: v?.kind === 'synced' || hasSynced ? 'synced' : 'plain',
                });
            }
        }
        lyricsMetaLoadedAt = Date.now();
    };
    const updateSingleLyricsMeta = (trackPath: string, hasLyrics: boolean, lyricsKind: 'synced' | 'plain' | null) => {
        const key = catalogPathFromLyricsClientInput(trackPath);
        if (hasLyrics && lyricsKind) {
            lyricsMetaByPath.set(key, { hasLyrics: true, lyricsKind });
        } else {
            lyricsMetaByPath.delete(key);
        }
        const indexed = lookupMusicIndexByRelativePath(trackPath);
        if (indexed) {
            indexed.hasLyrics = hasLyrics;
            indexed.lyricsKind = hasLyrics ? lyricsKind : null;
        }
    };
    const ensureLyricsMetaLoaded = async () => {
        if (lyricsMetaLoadedAt && Date.now() - lyricsMetaLoadedAt < 5000) return;
        try {
            const doc = await loadSharedLyricsDoc(store);
            syncLyricsMetaMap(doc?.entries || {});
        } catch {
            /* ignore */
        }
    };

    registerLyricsInvalidationListener((doc) => {
        if (doc && doc.entries) {
            syncLyricsMetaMap(doc.entries);
        } else {
            lyricsMetaLoadedAt = 0;
        }
    });

    const hydratePlaylistTracks = async (rawTracks: any[]): Promise<any[]> => {
        if (!Array.isArray(rawTracks) || rawTracks.length === 0) return [];
        await Promise.all([
            reloadMusicIndexFromCacheIfStale().catch(() => undefined),
            ensureLyricsMetaLoaded(),
        ]);
        const identityBefore = trackIdentityBook.toJSON();
        let anyChanged = false;
        const out = rawTracks.map((raw) => {
            if (!raw || typeof raw !== 'object') return raw;
            const relPath = String(raw.path || '').trim();
            const indexed = relPath ? lookupMusicIndexByRelativePath(relPath) : null;
            const merged: any = indexed
                ? {
                      ...indexed,
                      ...raw,
                      trackId: raw.trackId || indexed.trackId,
                      mediaAssetId: raw.mediaAssetId || indexed.mediaAssetId,
                      hasCover: raw.hasCover !== undefined ? raw.hasCover : indexed.hasCover,
                      coverBust: raw.coverBust ?? indexed.coverBust,
                      duration: typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : indexed.duration,
                      titleEn: raw.titleEn || indexed.titleEn,
                      artistEn: raw.artistEn || indexed.artistEn,
                      albumEn: raw.albumEn || indexed.albumEn,
                  }
                : { ...raw };
            if (relPath) {
                const lm = lyricsMetaByPath.get(catalogPathFromLyricsClientInput(relPath));
                merged.hasLyrics = Boolean(lm?.hasLyrics);
                merged.lyricsKind = lm?.lyricsKind ?? null;
            }
            if (merged.path && !isTrackId(merged.trackId)) {
                const ensured = trackIdentityBook.ensure(merged, { assign: true, actor: 'playlist' });
                if (ensured.changed) {
                    anyChanged = true;
                    Object.assign(merged, ensured.track);
                    if (indexed) {
                        Object.assign(indexed, {
                            trackId: merged.trackId,
                            mediaAssetId: merged.mediaAssetId,
                            trackPathHash: merged.trackPathHash,
                        });
                    }
                }
            }
            return {
                ...merged,
                slug: merged.slug || buildTrackSeoSlug(merged),
            };
        });
        if (anyChanged) {
            rebuildMusicIndexPathMap();
            await persistTrackIdentityIfSafe(identityBefore, true).catch(() => undefined);
        }
        return out;
    };

    const musicIndexer = new MusicIndexer(store, storageDir, {
        probeDurationSec: async (fullPath) => {
            const { probeVideoDurationSec } = await import('./lib/services/namayehVideo');
            return probeVideoDurationSec(fullPath);
        },
        onTransformLoadedTracks: async (tracks) => {
            await ensureLyricsMetaLoaded();
            return tracks.map((t) => {
                const lm = lyricsMetaByPath.get(catalogPathFromLyricsClientInput(String(t.path || '')));
                return {
                    ...t,
                    hasLyrics: Boolean(lm?.hasLyrics),
                    lyricsKind: lm?.lyricsKind ?? null,
                };
            });
        },
        onHydrateTracks: async (tracks, actor) => {
            const assignIdentity = process.env.TRACK_IDENTITY_AUTOSAVE === '1';
            const identityBefore = trackIdentityBook.toJSON();
            const hydrated = hydrateCatalogIdentities(tracks, trackIdentityBook, {
                actor,
                assign: assignIdentity,
            });
            if (assignIdentity) await persistTrackIdentityIfSafe(identityBefore, hydrated.changed);
            return hydrated;
        },
        onAfterRebuildMaps: syncServerTrackMaps,
        onAfterIndex: async (tracks) => {
            try {
                await syncArtistsFromCatalogTracks(store, tracks);
            } catch (syncErr) {
                console.warn('[MusicIndex] Artist auto-sync warning:', syncErr);
            }
        },
        onProgress: emitLoadingProgress,
        onFinally: () => {
            browseInitCache = null;
        },
        autoSyncMeili: false,
    });

    const loadMusicIndexCache = (): Promise<MusicIndexCacheFile> => musicIndexer.loadMusicIndexCache();
    const saveMusicIndexCache = (cache: MusicIndexCacheFile) => musicIndexer.saveMusicIndexCache(cache);
    const rebuildMusicIndexPathMap = () => {
        musicIndexer.musicIndex = musicIndex;
        musicIndexer.rebuildMusicIndexPathMap();
    };
    const lookupMusicIndexByRelativePath = (relativePath: string): any | null =>
        musicIndexer.lookupMusicIndexByRelativePath(relativePath);
    const applyMusicIndexFromCache = (cache: MusicIndexCacheFile) => musicIndexer.applyMusicIndexFromCache(cache);
    const reloadMusicIndexFromCacheIfStale = () => musicIndexer.reloadMusicIndexFromCacheIfStale();
    const indexSingleTrackFromFile = (fullPath: string, relativePath: string) =>
        musicIndexer.indexSingleTrackFromFile(fullPath, relativePath);
    const indexMusic = (opts?: { quiet?: boolean }) => musicIndexer.indexMusic(opts);
    const scheduleMusicIndexSoon = () => musicIndexer.scheduleMusicIndexSoon(API_SCOPE);

    const musicIndexPurgeDeps = {
        getMusicIndex: () => musicIndex as Record<string, unknown>[],
        setMusicIndex: (tracks: Record<string, unknown>[]) => {
            musicIndex = tracks;
            musicIndexer.musicIndex = tracks;
        },
        rebuildMusicIndexPathMap,
        loadMusicIndexCache,
        saveMusicIndexCache,
    };

    const enrichTrackDuration = (track: Record<string, unknown>) => {
        const relPath = String(track.path || '');
        const indexed = relPath ? lookupMusicIndexByRelativePath(relPath) : null;
        const lm = relPath ? lyricsMetaByPath.get(catalogPathFromLyricsClientInput(relPath)) : undefined;
        const d = track.duration;
        const nextDuration =
            typeof d === 'number' && Number.isFinite(d) && d > 0
                ? d
                : typeof indexed?.duration === 'number' && Number.isFinite(indexed.duration) && indexed.duration > 0
                  ? indexed.duration
                  : d;
        return {
            ...track,
            ...(nextDuration !== undefined ? { duration: nextDuration } : {}),
            ...(indexed?.titleEn && !track.titleEn ? { titleEn: indexed.titleEn } : {}),
            ...(indexed?.albumEn && !track.albumEn ? { albumEn: indexed.albumEn } : {}),
            hasLyrics: Boolean(lm?.hasLyrics ?? track.hasLyrics),
            lyricsKind: lm?.lyricsKind ?? (track.lyricsKind as 'synced' | 'plain' | null | undefined) ?? null,
        };
    };

    // Load cached music during startup
    emitLoadingProgress(10, 'درحال بارگذاری حافظه موقت موسیقی...');
    const initialMusicIndexCache = await loadMusicIndexCache();
    await applyMusicIndexFromCache(initialMusicIndexCache);

    if (musicIndex.length > 0) {
        console.log(`[MusicIndex] Loaded ${musicIndex.length} cached tracks.`);
        emitLoadingProgress(25, `بارگذاری ${musicIndex.length} نوا از حافظه موقت`);
    }

    app.get('/api/system/loading', (_req, res) => {
        res.json({
            progress: loadingProgress,
            stage: loadingStage,
            musicIndex: musicIndexer.musicIndexStatus,
            tracksLoaded: musicIndex.length,
            scope: API_SCOPE,
            serveWeb: SERVE_WEB,
        });
    });

    if ((API_SCOPE === 'all' || API_SCOPE === 'montify') && process.env.MONTIBOX_SKIP_MUSIC_INDEX !== '1') {
        setTimeout(() => {
            indexMusic().catch((error) => console.error('[MusicIndex] Background index crashed:', error));
        }, 250);
        const periodicMs = Number(process.env.MUSIC_INDEX_INTERVAL_MS || '');
        if (Number.isFinite(periodicMs) && periodicMs >= 60_000) {
            setInterval(() => {
                indexMusic({ quiet: true }).catch((error) => console.error('[MusicIndex] Scheduled index crashed:', error));
            }, periodicMs);
            console.log(`[MusicIndex] Periodic re-scan enabled every ${periodicMs}ms (MUSIC_INDEX_INTERVAL_MS).`);
        } else {
            console.log(
                '[MusicIndex] Periodic re-scan is off by default. Uploads trigger a quiet re-index; set MUSIC_INDEX_INTERVAL_MS (ms, ≥60000) to enable scheduled scans, or use Admin → Home → Rebuild music index.',
            );
        }
    } else if (API_SCOPE === 'fileify') {
        musicIndexer.musicIndexStatus.enabled = false;
        console.log('[Khime] Fileify scope: serving music from shared index cache (re-index runs on Khime process).');
        setInterval(() => {
            void reloadMusicIndexFromCacheIfStale();
        }, 15_000);
    } else {
        musicIndexer.musicIndexStatus.enabled = false;
        console.log(`[Khime] Skipping music indexing for ${API_SCOPE} scope`);
    }

    const getDb = () => {
        if (store.mongo) {
            return store.getClient().db(process.env.MONGO_DB_NAME || 'montibox');
        }
        return null;
    };

    const getFallbackPlaylists = (): any[] => {
        try {
            const items = fs.readdirSync(playlistsDir, { withFileTypes: true });
            return items
                .filter(item => item.isDirectory())
                .map(item => {
                    const playlistPath = path.join(playlistsDir, item.name);
                    let cover = null;
                    const exts = ['.jpg', '.jpeg', '.png', '.webp'];
                    for (const ext of exts) {
                        if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
                            cover = `/api/stream?file=Playlists/${item.name}/cover${ext}`;
                            break;
                        }
                    }
                    return { 
                        name: item.name, 
                        path: "Playlists/" + item.name, 
                        cover, 
                        isPublic: true 
                    };
                });
        } catch {
            return [];
        }
    };

    app.get('/api/search', async (req, res) => {
        await reloadMusicIndexFromCacheIfStale();
        const { runUnifiedSearch } = await import('./lib/services/unifiedSearch');
        const excludeUsername = (req as any).session?.user?.username as string | undefined;
        const payload = await runUnifiedSearch(req, {
            store,
            musicIndex,
            playlistsDir,
            excludeUsername,
        });
        const q = String(req.query.q || '').trim();
        if (q.length >= 2) {
            const p = payload as { tracks?: unknown[]; artists?: unknown[]; playlists?: unknown[]; albums?: unknown[]; users?: unknown[] };
            const totalHits =
                (Array.isArray(p.tracks) ? p.tracks.length : 0) +
                (Array.isArray(p.artists) ? p.artists.length : 0) +
                (Array.isArray(p.playlists) ? p.playlists.length : 0) +
                (Array.isArray(p.albums) ? p.albums.length : 0) +
                (Array.isArray(p.users) ? p.users.length : 0);
            void recordProductEvent(store, {
                event: 'search_performed',
                req,
                username: excludeUsername || null,
                query: q,
                resultCount: totalHits,
                path: '/search',
            }).catch(() => undefined);
        }
        res.json(payload);
    });

    // Browsing APIs
    app.get('/api/browse/init', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
        res.setHeader('Vary', 'Accept-Encoding');
        if (browseInitCache && Date.now() - browseInitCache.ts < BROWSE_CACHE_TTL) {
            return res.json(browseInitCache.data);
        }

        const categoryCounts: Record<string, number> = {};
        musicIndex.forEach((track) => {
            if (track.category) {
                categoryCounts[track.category] = (categoryCounts[track.category] || 0) + 1;
            }
        });

        const explore = await buildBrowseInitExploreExtras(
            store,
            musicIndex,
            storageDir,
            playlistsDir,
            albumsDir,
        );

        const responseData = {
            genres: explore.genres,
            categories: Object.entries(categoryCounts)
                .map(([name, count]) => ({ name, count }))
                .sort((a, b) => b.count - a.count),
            featuredArtists: explore.featuredArtists,
            latestUploads: explore.latestUploads,
            topTracks: explore.topTracks,
            newReleases: explore.newReleases,
            artists: [],
            trendingArtists: [],
        };
        browseInitCache = { data: responseData, ts: Date.now() };
        res.json(responseData);
    });

    app.get('/api/browse/latest-uploads', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
        res.setHeader('Vary', 'Accept-Encoding');
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
        const sortField = String(req.query.sort || 'createdDate');
        const sortOrder = String(req.query.order || 'desc');
        const payload = buildNewReleasesPlaylistPayload(musicIndex);
        let tracks = payload.tracks;
        if (sortField === 'createdDate' || sortField === 'created_date') {
            // Default — already sorted by trackReleaseTimestamp desc; re-sort only if order=asc
            if (sortOrder === 'asc') tracks = [...tracks].reverse();
        } else if (sortField === 'modified') {
            tracks = [...tracks].sort((a, b) => {
                const diff = (Number(b.modified) || 0) - (Number(a.modified) || 0);
                return sortOrder === 'asc' ? -diff : diff;
            });
        }
        res.json({
            ...payload,
            tracks: tracks.slice(0, limit),
            playlist: { ...payload.playlist, trackCount: Math.min(limit, tracks.length) },
        });
    });

    app.get('/api/browse/featured-artists', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
        res.setHeader('Vary', 'Accept-Encoding');
        const rawLimit = req.query.limit;
        const limit =
            rawLimit != null && String(rawLimit).trim() !== ''
                ? Math.min(100, Math.max(1, Number(rawLimit)))
                : undefined;
        const payload = await fetchBrowseFeaturedArtists(store, musicIndex, limit);
        res.json(payload);
    });

    app.get('/api/browse/catalog-artists', async (req, res) => {
        try {
            await reloadMusicIndexFromCacheIfStale();
            const query = parseListQuery(req, { defaultLimit: 80, maxLimit: 200 });
            const verifiedOnly = req.query.verifiedOnly === 'true';
            const payload = await fetchCatalogArtistsBrowse(store, musicIndex, {
                q: query.q,
                offset: query.offset,
                limit: query.limit,
                verifiedOnly,
            });
            res.json(payload);
        } catch (err) {
            console.error('[browse/catalog-artists]', err);
            res.status(500).json({ error: 'catalog_artists_failed' });
        }
    });

    app.get('/api/browse/genre/:genre', (req, res) => {
        const { genre } = req.params;
        // User wants tracks directly for genres now
        const tracks = musicIndex.filter(track => 
            track.genres && Array.isArray(track.genres) && track.genres.includes(genre)
        );
        
        res.json({
            genre,
            tracks: tracks
        });
    });

    app.get('/api/browse/category/:category', (req, res) => {
        const { category } = req.params;
        const tracks = musicIndex.filter(track => track.category === category);
        res.json({ category, tracks });
    });

    app.get('/api/browse/artist/:artist', async (req, res) => {
        const { artist } = req.params;
        const curation = await loadHomeExploreCuration(store);
        const aliases = curation.catalogArtistAliases || {};
        const displayName = resolveCatalogArtistDisplay(artist, aliases);

        let account = await resolveArtistUsername(store, artist);
        if (!account && displayName && displayName !== artist) {
            account = await resolveArtistUsername(store, displayName);
        }
        let row = account ? await resolveUserRowByIdentifier(store, account) : null;
        if (!row) {
            row = await resolveUserRowByIdentifier(store, artist);
            if (row) account = row.username;
        }
        if (!account && !row) {
            return res.status(404).json({ error: 'artist_profile_required' });
        }

        const profile = (row?.profile || {}) as Record<string, unknown>;
        const ap = getArtistProfile(profile);
        const canonical = row?.username || account || artist;
        const publicHandle = row ? safePublicUsername(profile, canonical) : canonical;
        const stage = row ? publicStageName(profile, publicHandle) : displayName;
        const resolvedDisplayName = displayName || stage || artist;

        const tracks = musicIndex.filter(
            (track) =>
                trackMatchesCatalogArtist(artist, track, aliases) ||
                (stage && stage !== artist && trackMatchesCatalogArtist(stage, track, aliases)) ||
                (canonical && String(track.artistUsername || '') === canonical),
        );

        const coverOverrides =
            (await store.loadAppDocument<Record<string, string>>('catalog_artist_covers').catch(() => null)) || {};
        const overrideKeys = [artist, resolvedDisplayName, stage, canonical, publicHandle]
            .map((k) => normalizeCatalogArtistKey(String(k || '')))
            .filter(Boolean);
        let coverOverride: string | null = null;
        for (const k of overrideKeys) {
            if (coverOverrides[k]) {
                coverOverride = String(coverOverrides[k]).trim();
                break;
            }
        }

        const artistSlug = canonical.replace(/\s+/g, '_');
        const managerDiskPhoto = fs.existsSync(path.join(storageDir, 'ArtistBanners', artistSlug, 'profile.webp'))
            ? `/api/artist-photo/${encodeURIComponent(artistSlug)}/profile.webp`
            : null;

        const fullProfileUrl = String(profile.profilePhotoUrl || '').trim();
        const shortProfileUrl = String(profile.profilePic || '').trim();
        const trackWithCover = tracks.find((t) => Boolean(t?.hasCover && t?.path));
        const fallbackTrackCover = trackWithCover?.path
            ? `/api/cover?file=${encodeURIComponent(String(trackWithCover.path))}${
                  trackWithCover.coverBust ? `&v=${trackWithCover.coverBust}` : ''
              }`
            : null;

        const resolvedProfilePic =
            fullProfileUrl || shortProfileUrl || managerDiskPhoto || coverOverride || fallbackTrackCover || null;
        const resolvedBannerUrl =
            String(ap.bannerUrl || profile.bannerUrl || '').trim() || null;
        const resolvedBio = String(ap.bio || profile.bio || '').trim();

        const viewer = getRequestUser(req)?.username ?? null;
        const follow = await followState(store, resolvedDisplayName, viewer);

        res.json({
            id: row?.id || undefined,
            username: publicHandle,
            artist,
            displayName: resolvedDisplayName,
            profilePic: resolvedProfilePic,
            profilePhotoUrl: resolvedProfilePic,
            image: resolvedProfilePic,
            bannerUrl: resolvedBannerUrl,
            bio: resolvedBio,
            headline: ap.headline || '',
            verified: row ? isVerifiedArtist(profile, canonical) : false,
            isArtist: row ? isArtistUser(profile) : false,
            artistProfile: {
                stageName: stage,
                headline: ap.headline || '',
                bio: resolvedBio,
                bannerUrl: resolvedBannerUrl,
            },
            trackCount: tracks.length,
            tracks,
            followedByMe: follow.isFollowing,
            followerCount: follow.followerCount,
        });
    });

    app.post('/api/browse/artist/:artist/follow', authenticate, async (req, res) => {
        const { artist } = req.params;
        const account = await resolveArtistUsername(store, artist);
        if (!account) return res.status(404).json({ error: 'artist_profile_required' });
        const username = getRequestUser(req)?.username;
        if (!username) return res.status(401).json({ error: 'Unauthorized' });
        const curation = await loadHomeExploreCuration(store);
        const displayName =
            resolveCatalogArtistDisplay(artist, curation.catalogArtistAliases) || artist;
        const wantsFollow = req.body?.follow !== false;
        const result = wantsFollow
            ? await followArtist(store, displayName, username)
            : await unfollowArtist(store, displayName, username);
        res.json({
            followedByMe: result.isFollowing,
            followerCount: result.followerCount,
        });
    });

    app.get('/api/browse/album/:album', (req, res) => {
        const { album } = req.params;
        const tracks = musicIndex.filter(track => track.album === album);
        // Sort album tracks by disc number, then numeric track number (handles "14/17" labels too)
        tracks.sort(compareByTrackOrder);
        res.json({ album, tracks });
    });

    // ---------------------------------------------------------------------
    // Suggestion engine
    //
    // Three flavors of suggestions, all designed to be cheap on the server:
    //   1. GET /api/suggestions/daily         — global, deterministic per day.
    //   2. GET /api/suggestions/my-taste      — per-user, daily playlist built
    //                                           from listening history.
    //   3. GET /api/suggestions/by-preferences — per-user, daily playlist built
    //                                            from the genres a user picked
    //                                            in their profile.
    //
    // All results are cached per UTC day so the hot path stays a simple cache
    // lookup. The shapes returned are full "playlist" objects with a stable id,
    // a friendly name, a cover (first track that has one) and a track list, so
    // the client can drop them straight into the playlist view.
    // ---------------------------------------------------------------------

    // Brand string — centralize so it's easy to rename later. Keep this in
    // sync with src/lib/brand.ts on the client side.
    const BRAND_NAME = process.env.BRAND_NAME || 'Khime';

    const SUGGEST_PLAYLIST_COUNT = 10;               // number of daily public playlists
    const SUGGEST_TRACKS_MIN = 18;                   // try to keep playlists chunky
    const SUGGEST_TRACKS_MAX = 30;
    const SUGGEST_MIN_GENRE_TRACKS = 11;             // skip thin genres entirely
    const TASTE_PLAYLIST_SIZE = 25;
    const PREFS_PLAYLIST_SIZE = 25;
    const TASTE_MIN_HISTORY = 5;                     // minimum unique songs for a personal taste playlist

    const recordPlayWithRetry = async (
        trackPath: string,
        username: string,
        device: import('./lib/services/analyticsDevice').ClientDevice = 'unknown',
        meta?: { trackTitle?: string },
        retries = 2,
    ): Promise<void> => {
        try {
            const result = await tryIncrementTrackPlayCount(store, trackPath, username, device);
            void recordCampaignPlay(store, username, !!result.counted, device, {
                trackPath,
                trackTitle: meta?.trackTitle,
            }).catch(() => undefined);
        } catch (e) {
            if (retries > 0) {
                setTimeout(
                    () => void recordPlayWithRetry(trackPath, username, device, meta, retries - 1),
                    1000,
                );
            } else {
                console.error('[play-stats] failed after retries:', e);
            }
        }
    };

    let dailySuggestCache: Record<string, { generatedAt: number; payload: any }> = {};
    let tasteCache: Record<string, { generatedAt: number; payload: any }> = {};
    const CACHE_MAX_ENTRIES = 120;
    const guardCacheSize = () => {
        const pruneMap = (map: Record<string, { generatedAt: number; payload: any }>) => {
            const keys = Object.keys(map);
            if (keys.length <= CACHE_MAX_ENTRIES) return map;
            const day = todayKey();
            for (const k of keys) {
                if (!k.includes(day)) delete map[k];
            }
            const leftover = Object.keys(map);
            if (leftover.length <= CACHE_MAX_ENTRIES) return map;
            leftover.sort((a, b) => (map[a]?.generatedAt || 0) - (map[b]?.generatedAt || 0));
            for (const k of leftover.slice(0, leftover.length - Math.floor(CACHE_MAX_ENTRIES * 0.75))) {
                delete map[k];
            }
            return map;
        };
        dailySuggestCache = pruneMap(dailySuggestCache);
        tasteCache = pruneMap(tasteCache);
    };
    const prefsGenreSignature = (g: string[]) =>
        [...new Set((g || []).filter((x) => typeof x === 'string' && x.trim()))].sort().join('\u0000');

    const normalizeGenreKey = (g: string) => String(g || '').trim().toLowerCase();

    const buildPreferredGenreSet = (genres: string[]) =>
        new Set(genres.map(normalizeGenreKey).filter(Boolean));

    const trackMatchesPreferredGenres = (track: any, prefSet: Set<string>) => {
        if (!prefSet.size || !track) return false;
        const trackGenres: string[] = Array.isArray(track.genres) ? track.genres : [];
        if (trackGenres.some((g) => prefSet.has(normalizeGenreKey(g)))) return true;
        const cat = normalizeGenreKey(track.category || '');
        return Boolean(cat && prefSet.has(cat));
    };

    const filterTracksByPreferredGenres = (preferredGenres: string[]) => {
        const prefSet = buildPreferredGenreSet(preferredGenres);
        return musicIndex.filter((t) => trackMatchesPreferredGenres(t, prefSet));
    };

    const todayKey = () => {
        const d = new Date();
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    };

    // Mulberry32 — fast, deterministic seeded PRNG (no extra dependency).
    const seededRng = (seed: number) => {
        let s = seed >>> 0;
        return () => {
            s = (s + 0x6d2b79f5) >>> 0;
            let t = s;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const hashString = (input: string) => {
        let h = 2166136261 >>> 0;
        for (let i = 0; i < input.length; i++) {
            h = Math.imul(h ^ input.charCodeAt(i), 16777619);
        }
        return h >>> 0;
    };

    const shuffleInPlace = <T,>(arr: T[], rng: () => number) => {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    };

    const slugify = (input: string) =>
        input
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');

    const projectTrack = (track: any) => ({
        name: track.name,
        path: track.path,
        ...(isTrackId(track.trackId) ? { trackId: track.trackId } : {}),
        ...(isMediaAssetId(track.mediaAssetId) ? { mediaAssetId: track.mediaAssetId } : {}),
        slug: track.slug || buildTrackSeoSlug(track),
        title: track.title,
        ...(track.titleEn ? { titleEn: track.titleEn } : {}),
        artist: track.artist,
        ...(track.artistEn ? { artistEn: track.artistEn } : {}),
        album: track.album,
        ...(track.albumEn ? { albumEn: track.albumEn } : {}),
        duration: track.duration,
        hasCover: track.hasCover,
        hasLyrics: Boolean(track.hasLyrics),
        lyricsKind: track.lyricsKind ?? null,
        genres: track.genres,
        ...(track.created_date ? { created_date: track.created_date } : {}),
        ...(track.createdAt || track.createdDate ? { createdAt: track.createdAt || track.createdDate } : {}),
    });

    // Pick up to N track paths to use as a mosaic cover.
    //
    // Rules:
    //   1. Prefer tracks with embedded covers (hasCover).
    //   2. Don't pick more than one track from the same album — that's the
    //      common case where mosaic tiles look identical because the embedded
    //      art is the album art.
    //   3. If we still don't have enough, fall back to any unused track to
    //      fill the slots (still uniqueness-aware on path).
    const pickMosaic = (tracks: any[], count = 4) => {
        const result: string[] = [];
        const seenAlbums = new Set<string>();
        const seenPaths = new Set<string>();

        const albumKey = (t: any) => {
            const key = (t?.album || '').trim().toLowerCase();
            return key || `__no-album-${(t?.path || '').toLowerCase()}`;
        };

        // Pass 1: tracks with covers + unique album.
        for (const t of tracks) {
            if (!t?.path) continue;
            if (!t.hasCover) continue;
            const ak = albumKey(t);
            if (seenAlbums.has(ak)) continue;
            seenAlbums.add(ak);
            seenPaths.add(t.path);
            result.push(t.path);
            if (result.length >= count) return result;
        }

        // Pass 2: any track with cover (even repeating album) but unique path.
        for (const t of tracks) {
            if (!t?.path || seenPaths.has(t.path)) continue;
            if (!t.hasCover) continue;
            seenPaths.add(t.path);
            result.push(t.path);
            if (result.length >= count) return result;
        }

        // Pass 3: anything else with a unique path.
        for (const t of tracks) {
            if (!t?.path || seenPaths.has(t.path)) continue;
            seenPaths.add(t.path);
            result.push(t.path);
            if (result.length >= count) return result;
        }

        return result;
    };

    // A handful of expressive playlist names that we cycle through. The final
    // playlist name is "<genre> — <flair>" so it still tells the user what's
    // inside while feeling editorial.
    const PLAYLIST_FLAIR = [
        'Daily Mix', 'Heat', 'Pulse', 'Refuge', 'Late Night', 'Sunrise',
        'Throwback', 'Fresh Cuts', 'On Repeat', 'Mood Board', 'Slow Burn', 'Heavy Rotation',
    ];

    // Build a single playlist (SUGGEST_TRACKS_MIN..SUGGEST_TRACKS_MAX tracks)
    // for a given genre on a given day.
    const buildGenrePlaylist = (
        genre: string,
        dayKey: string,
        opts?: {
            tracksMin?: number;
            tracksMax?: number;
            minGenreTracks?: number;
            seedExtra?: string;
        },
    ): any | null => {
        const minGenreTracks = opts?.minGenreTracks ?? SUGGEST_MIN_GENRE_TRACKS;
        const tracksMin = opts?.tracksMin ?? SUGGEST_TRACKS_MIN;
        const tracksMax = opts?.tracksMax ?? SUGGEST_TRACKS_MAX;
        const seedExtra = opts?.seedExtra ?? '';
        const matches = musicIndex.filter(t => Array.isArray(t.genres) && t.genres.includes(genre));
        if (matches.length < minGenreTracks) return null;

        const local = matches.slice();
        const rng = seededRng(hashString(`${dayKey}:${genre}:${seedExtra}`));
        shuffleInPlace(local, rng);

        const target = Math.min(
            tracksMax,
            Math.max(tracksMin, Math.floor(tracksMin + rng() * (tracksMax - tracksMin + 1))),
        );
        const tracks = local.slice(0, Math.min(target, local.length)).map(projectTrack);

        const flair = PLAYLIST_FLAIR[Math.floor(rng() * PLAYLIST_FLAIR.length)];
        const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
        const rawForMosaic = tracks.map((t: any) => musicIndex.find((x) => x.path === t.path)).filter(Boolean);
        const coverMosaic = pickMosaic(rawForMosaic, 4);

        return {
            id: `daily:${dayKey}:${slugify(genre)}`,
            kind: 'daily',
            name: `${genre} • ${flair}`,
            genre,
            description: `نوحه‌های تازه در سبک ${genre} — هر روز به‌روز می‌شود.`,
            coverPath: coverTrack?.hasCover ? coverTrack.path : null,
            coverMosaic,
            trackCount: tracks.length,
            tracks,
        };
    };

    type CustomDailyPlaylistConfig = {
        id: string;
        name: string;
        nameEn?: string;
        genres: string[];
        /** Exact track count for genre/path playlists (preferred over trackMin/trackMax). */
        trackCount?: number;
        trackMin?: number;
        trackMax?: number;
        paths?: string[];
        /**
         * Track ordering for path-based playlists:
         *  - 'manual'  → keep the explicit `paths` order (admin drag-and-drop). Default.
         *  - 'newest'  → sort by نوا upload/release date, newest first.
         *  - 'oldest'  → sort by نوا upload/release date, oldest first.
         *  - 'title'   → sort alphabetically by track title.
         */
        sortMode?: 'manual' | 'newest' | 'oldest' | 'title';
        /** When false, playlist hidden everywhere in app. */
        visible?: boolean;
        /** When false, hidden from home «انتخاب‌های روز» (still in full list). */
        showOnHome?: boolean;
        /** Manual cover path (CuratedCovers/{id}.jpg or track path). */
        coverPath?: string | null;
    };

    type SuggestionsConfigDoc = {
        cacheBustNonce?: number;
        dailyRefreshMinutes?: number;
        dailyPlaylistCount?: number;
        dailyTracksMin?: number;
        dailyTracksMax?: number;
        dailyMinGenreTracks?: number;
        customDailyPlaylists?: CustomDailyPlaylistConfig[] | null;
    };

    type ResolvedSuggestionsConfig = {
        cacheBustNonce: number;
        dailyRefreshMinutes: number;
        dailyPlaylistCount: number;
        dailyTracksMin: number;
        dailyTracksMax: number;
        dailyMinGenreTracks: number;
        customDailyPlaylists: CustomDailyPlaylistConfig[];
    };

    async function loadSuggestionsConfig(): Promise<ResolvedSuggestionsConfig> {
        const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
        const custom = Array.isArray(raw.customDailyPlaylists)
            ? raw.customDailyPlaylists.filter((x) => x && String(x.id || '').trim())
            : [];
        const dailyTracksMin = Math.max(1, Math.min(200, Number(raw.dailyTracksMin) || SUGGEST_TRACKS_MIN));
        let dailyTracksMax = Math.max(1, Math.min(200, Number(raw.dailyTracksMax) || SUGGEST_TRACKS_MAX));
        if (dailyTracksMax < dailyTracksMin) dailyTracksMax = dailyTracksMin;
        return {
            cacheBustNonce: Number.isFinite(raw.cacheBustNonce) ? Number(raw.cacheBustNonce) : 0,
            dailyRefreshMinutes: Math.max(5, Math.min(7 * 24 * 60, Number(raw.dailyRefreshMinutes) || 60)),
            dailyPlaylistCount: Math.max(1, Math.min(50, Number(raw.dailyPlaylistCount) || SUGGEST_PLAYLIST_COUNT)),
            dailyTracksMin,
            dailyTracksMax,
            dailyMinGenreTracks: Math.max(1, Math.min(500, Number(raw.dailyMinGenreTracks) || SUGGEST_MIN_GENRE_TRACKS)),
            customDailyPlaylists: custom.map((c) => {
                const id = String(c.id || '').trim();
                const name = String(c.name || 'Playlist').trim() || 'Playlist';
                const nameEn = c.nameEn ? String(c.nameEn).trim() : undefined;
                const genres = Array.isArray(c.genres) ? c.genres.map((g) => String(g).trim()).filter(Boolean) : [];
                const paths = Array.isArray(c.paths) ? c.paths.map((p) => String(p).trim()).filter(Boolean) : undefined;
                let trackCount: number | undefined;
                if (c.trackCount !== undefined && c.trackCount !== null && Number.isFinite(Number(c.trackCount))) {
                    trackCount = Math.max(1, Math.min(200, Math.floor(Number(c.trackCount))));
                } else if (
                    c.trackMin !== undefined &&
                    c.trackMax !== undefined &&
                    Number(c.trackMin) === Number(c.trackMax) &&
                    Number.isFinite(Number(c.trackMin))
                ) {
                    trackCount = Math.max(1, Math.min(200, Math.floor(Number(c.trackMin))));
                }
                const trackMin = c.trackMin !== undefined ? Number(c.trackMin) : undefined;
                const trackMax = c.trackMax !== undefined ? Number(c.trackMax) : undefined;
                const showOnHome = c.showOnHome !== false;
                const visible = c.visible !== false;
                const coverPath = c.coverPath ? String(c.coverPath).trim() : null;
                const sortMode: CustomDailyPlaylistConfig['sortMode'] =
                    c.sortMode === 'newest' || c.sortMode === 'oldest' || c.sortMode === 'title' ? c.sortMode : 'manual';
                return { id, name, ...(nameEn ? { nameEn } : {}), genres, paths, trackCount, trackMin, trackMax, sortMode, showOnHome, visible, coverPath };
            }),
        };
    }

    const resolveTrackByCatalogPath = (rawPath: string) => {
        const key = catalogPathFromLyricsClientInput(rawPath);
        for (const t of musicIndex) {
            if (!t?.path) continue;
            if (t.path === rawPath || catalogPathFromLyricsClientInput(t.path) === key) return t;
        }
        return null;
    };

    const buildCustomDailyPlaylist = (
        pl: CustomDailyPlaylistConfig,
        dayKey: string,
        period: number,
        cfg: ResolvedSuggestionsConfig,
        userSalt = '',
    ): any | null => {
        let fixedCount: number | null = null;
        if (pl.trackCount !== undefined && pl.trackCount !== null && Number.isFinite(Number(pl.trackCount))) {
            fixedCount = Math.max(1, Math.min(200, Math.floor(Number(pl.trackCount))));
        } else if (
            pl.trackMin !== undefined &&
            pl.trackMax !== undefined &&
            Number(pl.trackMin) === Number(pl.trackMax) &&
            Number.isFinite(Number(pl.trackMin))
        ) {
            fixedCount = Math.max(1, Math.min(200, Math.floor(Number(pl.trackMin))));
        }
        const tMin = fixedCount ?? Math.max(1, pl.trackMin ?? cfg.dailyTracksMin);
        let tMax = fixedCount ?? Math.max(tMin, pl.trackMax ?? cfg.dailyTracksMax);
        tMax = Math.min(200, tMax);
        const seedExtra = `${cfg.cacheBustNonce}:${period}:${pl.id}${userSalt ? `:${userSalt}` : ''}`;
        const rng = seededRng(hashString(seedExtra));

        if (pl.paths && pl.paths.length > 0) {
            const resolvedRaw = pl.paths.map((p) => resolveTrackByCatalogPath(p)).filter(Boolean) as any[];
            // 'manual' keeps the admin-defined `paths` order; 'newest'/'oldest' sort by the
            // نوا's upload/release date (created_date → createdDate → file mtime fallback).
            if (pl.sortMode === 'newest' || pl.sortMode === 'oldest') {
                const releaseTs = (t: any): number =>
                    t?.created_date ? Date.parse(String(t.created_date)) : Number(t?.createdAt || t?.createdDate || t?.modified || 0);
                resolvedRaw.sort((a, b) => pl.sortMode === 'oldest' ? releaseTs(a) - releaseTs(b) : releaseTs(b) - releaseTs(a));
            } else if (pl.sortMode === 'title') {
                resolvedRaw.sort((a, b) =>
                    String(a?.title || a?.name || '').localeCompare(String(b?.title || b?.name || ''), 'fa'),
                );
            }
            const tracks = resolvedRaw.map(projectTrack);
            if (!tracks.length) return null;
            const cap = fixedCount ?? tMax;
            const trimmed = tracks.slice(0, Math.min(tracks.length, cap));
            const coverTrack = trimmed.find((t: any) => t.hasCover) || trimmed[0];
            const rawForMosaic = trimmed.map((t: any) => musicIndex.find((x) => x.path === t.path)).filter(Boolean);
            const coverMosaic = pickMosaic(rawForMosaic, 4);
            const coverPath = pl.coverPath || (coverTrack?.hasCover ? coverTrack.path : null);
            return {
                id: `daily:${dayKey}:${slugify(pl.id)}`,
                curatorId: pl.id,
                kind: 'daily',
                name: pl.name,
                ...(pl.nameEn ? { nameEn: pl.nameEn } : {}),
                genre: pl.genres[0] || 'منتخب',
                description:
                    pl.genres.length > 0
                        ? `گلچین دستی — ${pl.genres.join('، ')}.`
                        : 'گلچین دستی از کتابخانه خیمه.',
                coverPath,
                coverMosaic,
                trackCount: trimmed.length,
                tracks: trimmed,
            };
        }

        const genreSet = new Set(pl.genres);
        if (!genreSet.size) return null;
        const pool = musicIndex.filter((t) => Array.isArray(t.genres) && t.genres.some((g) => genreSet.has(g)));
        if (!pool.length) return null;

        const local = pool.slice();
        shuffleInPlace(local, rng);
        const target =
            fixedCount != null
                ? Math.min(fixedCount, local.length)
                : Math.min(tMax, Math.max(tMin, Math.floor(tMin + rng() * (tMax - tMin + 1))));
        const tracks = local.slice(0, Math.min(target, local.length)).map(projectTrack);
        if (!tracks.length) return null;

        const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
        const rawForMosaic = tracks.map((t: any) => musicIndex.find((x) => x.path === t.path)).filter(Boolean);
        const coverMosaic = pickMosaic(rawForMosaic, 4);
        const coverPath = pl.coverPath || (coverTrack?.hasCover ? coverTrack.path : null);

        return {
            id: `daily:${dayKey}:${slugify(pl.id)}`,
            curatorId: pl.id,
            kind: 'daily',
            name: pl.name,
            genre: pl.genres.length === 1 ? pl.genres[0] : pl.genres.join(' + '),
            description: `گلچین روزانه از ${pl.genres.join('، ')}.`,
            coverPath,
            coverMosaic,
            trackCount: tracks.length,
            tracks,
        };
    };

    async function buildDailySuggestionsPayload(
        cfg?: ResolvedSuggestionsConfig,
        personalize?: { username: string; preferredGenres: string[] },
        opts?: { homeOnly?: boolean },
    ): Promise<{ date: string; playlists: any[] }> {
        const resolved = cfg ?? (await loadSuggestionsConfig());
        const dayKey = todayKey();
        const refreshMs = resolved.dailyRefreshMinutes * 60 * 1000;
        const period = Math.floor(Date.now() / refreshMs);
        let playlists: any[];
        const userSalt = personalize?.username || '';

        if (resolved.customDailyPlaylists.length > 0) {
            const visible = resolved.customDailyPlaylists.filter((pl) => pl.visible !== false);
            const source = opts?.homeOnly
                ? visible.filter((pl) => pl.showOnHome !== false)
                : visible;
            playlists = source
                .map((pl) => buildCustomDailyPlaylist(pl, dayKey, period, resolved, userSalt))
                .filter(Boolean);
        } else {
            const genreCounts: Record<string, number> = {};
            for (const t of musicIndex) {
                if (Array.isArray(t.genres)) {
                    for (const g of t.genres) genreCounts[g] = (genreCounts[g] || 0) + 1;
                }
            }

            const popularGenres = Object.entries(genreCounts)
                .filter(([_, count]) => count >= resolved.dailyMinGenreTracks)
                .sort((a, b) => b[1] - a[1]);

            let selectedGenres: [string, number][];
            if (personalize?.username) {
                const rngPick = seededRng(
                    hashString(
                        `dailyGenres:${dayKey}:${period}:${resolved.cacheBustNonce}:${personalize.username}`,
                    ),
                );
                const pool = popularGenres.slice();
                shuffleInPlace(pool, rngPick);
                const pref = new Set((personalize.preferredGenres || []).filter(Boolean));
                if (pref.size > 0) {
                    const preferred = pool.filter(([g]) => pref.has(g));
                    const rest = pool.filter(([g]) => !pref.has(g));
                    selectedGenres = [...preferred, ...rest].slice(0, resolved.dailyPlaylistCount);
                } else {
                    selectedGenres = pool.slice(0, resolved.dailyPlaylistCount);
                }
            } else {
                selectedGenres = popularGenres.slice(0, resolved.dailyPlaylistCount);
            }

            playlists = selectedGenres
                .map(([genre]) =>
                    buildGenrePlaylist(genre, dayKey, {
                        tracksMin: resolved.dailyTracksMin,
                        tracksMax: resolved.dailyTracksMax,
                        minGenreTracks: resolved.dailyMinGenreTracks,
                        seedExtra: `${resolved.cacheBustNonce}:${period}${userSalt ? `:${userSalt}` : ''}`,
                    }),
                )
                .filter(Boolean);
        }

        return { date: dayKey, playlists };
    }

    // ---------- /api/suggestions/daily ------------------------------------
    // Daily genre playlists: when a session exists, selection and shuffle are
    // per-account (from DB preferences + stable username seed), not one global mix.
    app.get('/api/suggestions/daily', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const cfg = await loadSuggestionsConfig();
        const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
        const period = Math.floor(Date.now() / refreshMs);
        const username =
            ((req as any).authUser?.username as string | undefined) ||
            ((req as any).session?.user?.username as string | undefined);
        const guestId = sanitizeGuestId(req.query.guestId || req.headers['x-khime-guest-id']);
        let personalize: { username: string; preferredGenres: string[] } | undefined;
        let behaviorSummary: ReturnType<typeof buildBehaviorSummary> | null = null;
        try {
            const bDoc = await loadBehaviorDoc(store);
            const bProfile = (username && bDoc.users[username]) || (guestId && bDoc.guests[guestId]) || null;
            if (bProfile) behaviorSummary = buildBehaviorSummary(bProfile);
        } catch {
            /* ignore behavior load error */
        }
        const behaviorGenres = (behaviorSummary?.topGenres || []).slice(0, 5).map((g) => g.name);
        if (username) {
            const row = await store.getUserRow(username);
            const savedGenres = extractUserPreferredGenres(row);
            const mergedGenres = [...new Set([...savedGenres, ...behaviorGenres])];
            personalize = { username, preferredGenres: mergedGenres };
        } else if (guestId && behaviorGenres.length > 0) {
            personalize = { username: `guest:${guestId}`, preferredGenres: behaviorGenres };
        }
        const cacheTag = username || (guestId ? `guest:${guestId}` : 'anon');
        const homeOnly = String(req.query.scope || '') !== 'all';
        const sig = behaviorGenres.slice(0, 3).join(',');
        const cacheKey = `daily:${period}:${cfg.cacheBustNonce}:u:${cacheTag}:g:${sig}:scope:${homeOnly ? 'home' : 'all'}`;
        if (dailySuggestCache[cacheKey]) return res.json(dailySuggestCache[cacheKey].payload);

        const basePayload = await buildDailySuggestionsPayload(cfg, personalize, { homeOnly });
        const payload = {
            ...basePayload,
            personalized: {
                audience: username ? 'user' : guestId ? 'guest' : 'anonymous',
                topGenres: behaviorSummary?.topGenres?.slice(0, 5) || [],
                topArtists: behaviorSummary?.topArtists?.slice(0, 5) || [],
                favoritePlaylists: behaviorSummary?.topPlaylists?.slice(0, 6) || [],
            },
        };
        guardCacheSize();
        dailySuggestCache[cacheKey] = { generatedAt: Date.now(), payload };
        res.json(payload);
    });

    app.get('/api/suggestions/daily/tracks', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const id = String(req.query.id || req.query.playlist || '').trim();
        if (!id) return res.status(400).json({ error: 'id is required' });

        const username = (req as any).session?.user?.username as string | undefined;
        let personalize: { username: string; preferredGenres: string[] } | undefined;
        if (username) {
            const row = await store.getUserRow(username);
            personalize = { username, preferredGenres: extractUserPreferredGenres(row) };
        }

        const resolved = await resolveDailyPlaylistTracks(store, () => musicIndex, id, personalize);
        if (!resolved) {
            return res.status(404).json({ error: 'Daily playlist not found', id });
        }
        res.json(resolved);
    });

    const buildCuratedDailySnapshotForLibrary = async (
        curatorId: string,
        username?: string,
    ): Promise<SavedLibraryPlaylist | null> => {
        const cfg = await loadSuggestionsConfig();
        const pl = cfg.customDailyPlaylists.find((c) => c.id === curatorId);
        if (!pl) return null;
        const dayKey = todayKey();
        const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
        const period = Math.floor(Date.now() / refreshMs);
        const built = buildCustomDailyPlaylist(pl, dayKey, period, cfg, username || '');
        if (!built) return null;
        return snapshotFromDailyBuilt(built as Record<string, unknown>, curatorId);
    };

    const resolveLibraryPlaylistWithTracks = async (catalogRef: string, username: string) => {
        const ref = String(catalogRef || '').trim();
        if (!ref) return null;

        if (ref.startsWith(CURATED_DAILY_PREFIX)) {
            const curatorId = parseCuratorIdFromCatalogRef(ref);
            if (!curatorId) return null;
            const cfg = await loadSuggestionsConfig();
            const pl = cfg.customDailyPlaylists.find((c) => c.id === curatorId);
            if (!pl) return null;
            const dayKey = todayKey();
            const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
            const period = Math.floor(Date.now() / refreshMs);
            const built = buildCustomDailyPlaylist(pl, dayKey, period, cfg, username);
            if (!built) return null;
            const snap = snapshotFromDailyBuilt(built as Record<string, unknown>, curatorId);
            return {
                ...snap,
                tracks: built.tracks,
                owner: 'montify-daily',
            };
        }

        if (ref.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
            const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
            const name = folderPath.replace(/^Playlists\//, '');
            const playlistPath = path.join(playlistsDir, name);
            if (!fs.existsSync(playlistPath)) return null;
            const files = fs
                .readdirSync(playlistPath)
                .filter((f) => MUSIC_FILE_EXTENSIONS.has(path.extname(f).toLowerCase()));
            const tracks = await Promise.all(
                files.map(async (f) => {
                    const catalogPath = `Playlists/${name}/${f}`;
                    const indexed = resolveTrackByCatalogPath(catalogPath);
                    if (indexed) return projectTrack(indexed);
                    const full = path.join(playlistPath, f);
                    const stats = fs.statSync(full);
                    let metadata: Record<string, unknown> = {};
                    try {
                        const m = await parseFile(full);
                        metadata = {
                            artist: m.common.artist,
                            album: m.common.album,
                            title: m.common.title,
                            duration: m.format.duration,
                            hasCover: !!m.common.picture?.[0],
                        };
                    } catch {
                        /* ignore metadata errors */
                    }
                    return projectTrack({
                        name: f,
                        path: catalogPath,
                        size: stats.size,
                        modified: stats.mtime.getTime(),
                        hasCover:
                            Boolean(metadata.hasCover) ||
                            fs.existsSync(path.join(playlistPath, f.replace(/\.[^.]+$/, '.jpg'))),
                        ...metadata,
                    });
                }),
            );
            let cover = null;
            const exts = ['.jpg', '.jpeg', '.png', '.webp'];
            for (const ext of exts) {
                if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
                    cover = `/api/stream?file=Playlists/${name}/cover${ext}`;
                    break;
                }
            }
            return {
                ...snapshotFromPublicPlaylist({ name, path: `Playlists/${name}`, cover }),
                tracks,
            };
        }

        if (ref.startsWith(PUBLIC_ALBUM_PREFIX)) {
            const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
            const albumName = folderPath.replace(/^Albums\//, '');
            const albumPath = path.join(albumsDir, albumName);
            if (!fs.existsSync(albumPath)) return null;

            const files = fs.readdirSync(albumPath);
            const musicFiles = files.filter((file) =>
                MUSIC_FILE_EXTENSIONS.has(path.extname(file).toLowerCase()),
            );

            const tracks = await Promise.all(
                musicFiles.map(async (file) => {
                    const catalogPath = `Albums/${albumName}/${file}`;
                    const indexed = resolveTrackByCatalogPath(catalogPath);
                    if (indexed) return projectTrack(indexed);
                    const fullPath = path.join(albumPath, file);
                    const stats = fs.statSync(fullPath);
                    let metadata: Record<string, unknown> = {};
                    try {
                        const m = await parseFile(fullPath);
                        metadata = {
                            artist: m.common.artist,
                            album: m.common.album || albumName,
                            title: m.common.title || file,
                            duration: m.format.duration,
                            hasCover: !!m.common.picture?.[0],
                            trackNo: m.common.track?.no ?? null,
                            discNo: m.common.disk?.no ?? null,
                        };
                    } catch {
                        /* ignore metadata errors */
                    }
                    return projectTrack({
                        name: file,
                        path: catalogPath,
                        size: stats.size,
                        modified: stats.mtime.getTime(),
                        ...metadata,
                    });
                }),
            );

            tracks.sort((a: { discNo?: number | null; trackNo?: number | null; name?: string }, b: typeof a) => {
                const da = a.discNo != null ? Number(a.discNo) : 0;
                const db = b.discNo != null ? Number(b.discNo) : 0;
                if (da !== db) return da - db;
                const ta = a.trackNo != null ? Number(a.trackNo) : 9999;
                const tb = b.trackNo != null ? Number(b.trackNo) : 9999;
                if (ta !== tb) return ta - tb;
                return String(a.name || '').localeCompare(String(b.name || ''), undefined, {
                    numeric: true,
                    sensitivity: 'base',
                });
            });

            const sorted = await sortedMusicFilesInAlbumFolder(albumPath);
            const cover = sorted[0]
                ? `/api/cover?file=${encodeURIComponent(`Albums/${albumName}/${sorted[0]}`)}`
                : null;

            return {
                ...snapshotFromPublicAlbum({ name: albumName, path: folderPath, cover }),
                tracks,
            };
        }

        return null;
    };

    const syncAllUsersCuratedLibraryPlaylists = async () => {
        const cfg = await loadSuggestionsConfig();
        const activeIds = new Set(cfg.customDailyPlaylists.map((c) => c.id));
        const users = await store.listUsernames();
        for (const username of users) {
            const row = await store.getUserRow(username);
            if (!row) continue;
            const before = Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : [];
            const after = await syncCuratedDailyFavoritesAsync(before, activeIds, (curatorId) =>
                buildCuratedDailySnapshotForLibrary(curatorId, username),
            );
            if (JSON.stringify(before) !== JSON.stringify(after)) {
                row.favoritePlaylists = after;
                await store.saveUserRow(row);
            }
        }
    };

    const normalizeUserFavoritePlaylists = async (username: string, favorites: unknown[]) => {
        const cfg = await loadSuggestionsConfig();
        const activeIds = new Set(cfg.customDailyPlaylists.map((c) => c.id));
        let synced = await syncCuratedDailyFavoritesAsync(favorites, activeIds, (curatorId) =>
            buildCuratedDailySnapshotForLibrary(curatorId, username),
        );
        return synced.map((item) => {
            if (!item || typeof item !== 'object') return item;
            return enrichSavedLibraryPlaylist(item as Record<string, unknown>);
        });
    };

    // ---------- /api/suggestions/foryou -----------------------------------
    // Unified personalized suggestion engine.
    // 1. If history >= 5 tracks -> use history-based recommendation.
    // 2. Else if user has selected genres -> use preference-based recommendation.
    // 3. Otherwise -> return onboarding state.
    app.get('/api/suggestions/foryou', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        await reloadMusicIndexFromCacheIfStale();

        const dayKey = todayKey();
        const username =
            ((req as any).authUser?.username as string | undefined) ||
            ((req as any).session?.user?.username as string | undefined) ||
            '';
        const guestId = sanitizeGuestId(req.query.guestId || req.headers['x-khime-guest-id']);

        let bDoc: Awaited<ReturnType<typeof loadBehaviorDoc>> | null = null;
        try {
            bDoc = await loadBehaviorDoc(store);
        } catch {
            bDoc = null;
        }
        const bProfile = bDoc
            ? (username && bDoc.users[username]) || (guestId && bDoc.guests[guestId]) || null
            : null;
        const bSummary = bProfile ? buildBehaviorSummary(bProfile) : null;
        const bRecs = computeBehaviorRecs(bProfile, musicIndex as unknown as Array<Record<string, unknown>>, TASTE_PLAYLIST_SIZE);
        const buildBehaviorExtras = () => ({
            audience: username ? 'user' : guestId ? 'guest' : 'anonymous',
            favoritePlaylists: (bSummary?.topPlaylists || []).slice(0, 8),
            recommendedArtists: bRecs.artists,
            recommendedGenres: bRecs.genres,
            behaviorSignals: bSummary
                ? {
                      totalPlays: bSummary.totalPlays,
                      totalListenSec: bSummary.totalListenSec,
                      topGenres: bSummary.topGenres.slice(0, 5),
                      topArtists: bSummary.topArtists.slice(0, 5),
                      recentSearches: bSummary.recentSearches.slice(0, 5),
                      segments: bSummary.segments,
                  }
                : null,
        });

        // Guest & Anonymous personalized "پیشنهاد ویژه" powered directly by behavior analytics
        if (!username) {
            const indexByPathGuest = new Map<string, any>();
            for (const t of musicIndex) {
                if (t?.path) indexByPathGuest.set(t.path, t);
            }
            const guestTracks = bRecs.tracks
                .map((rec) => {
                    const base = indexByPathGuest.get(rec.path);
                    if (!base) return null;
                    return { ...projectTrack(base), recommendationReason: rec.reason };
                })
                .filter(Boolean);
            const coverTrack = guestTracks.find((t: any) => t?.hasCover) || guestTracks[0] || null;
            const topGenre = bSummary?.topGenres?.[0]?.name || null;
            const topArtist = bSummary?.topArtists?.[0]?.name || null;
            const tasteLabel = [topArtist, topGenre].filter(Boolean).join(' و ');
            return res.json({
                date: dayKey,
                type: 'history',
                playlist: guestTracks.length
                    ? {
                          id: `foryou:guest:${dayKey}:${guestId || 'anon'}`,
                          kind: 'taste' as const,
                          name: 'پیشنهاد ویژه برای شما',
                          description: tasteLabel
                              ? `چیده‌شده بر اساس علاقه شما به ${tasteLabel}.`
                              : 'مجموعه‌ای پیشنهادی بر اساس محبوب‌ترین و تازه‌ترین نواهای خیمه.',
                          coverPath: coverTrack?.hasCover ? coverTrack.path : null,
                          coverMosaic: pickMosaic(guestTracks, 4),
                          trackCount: guestTracks.length,
                          tracks: guestTracks,
                      }
                    : null,
                diversityApplied: true,
                explanations: bRecs.basedOn,
                confidence: bProfile && bProfile.totalPlays >= 5 ? 0.65 : 0.25,
                sections: {
                    dailyNawa: bRecs.tracks.slice(0, 8).map((rec) => {
                        const base = indexByPathGuest.get(rec.path);
                        return base ? { track: projectTrack(base), score: rec.score, reason: rec.reason } : null;
                    }).filter(Boolean),
                    preferredArtists: bRecs.artists.slice(0, 4).map((artist) => ({
                        artist,
                        score: 1,
                        explanation: `بر اساس فعالیت شنیداری و جستجوهای شما`,
                        tracks: guestTracks.filter((t: any) => t?.artist === artist).slice(0, 4),
                    })),
                    recommendedCollections: [],
                    similarContent: [],
                    newRelevantContent: [],
                },
                ...buildBehaviorExtras(),
            });
        }

        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });

        const history: any[] = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
        const heardPaths = new Set<string>();
        const genreWeights: Record<string, number> = {};
        const artistWeights: Record<string, number> = {};

        const indexByPath: Record<string, any> = {};
        for (const t of musicIndex) {
            if (t?.path) indexByPath[t.path] = t;
        }

        const markHeard = (rawPath: string) => {
            const p = catalogPathFromLyricsClientInput(rawPath);
            if (!p) return;
            heardPaths.add(p);
        };

        const datedHistory = history.filter((entry) => entry?.songId);
        datedHistory.forEach((entry, index) => {
            const songId: string = entry.songId;
            markHeard(songId);
            const span = Math.max(datedHistory.length - 1, 1);
            const recency = 1 + index / span;
            const plays = Math.max(1, Number(entry.playCount) || 1) * recency;
            const indexed = indexByPath[songId] || lookupMusicIndexByRelativePath(songId);
            if (!indexed) return;
            markHeard(indexed.path);
            const genres: string[] = (indexed.genres || []).filter(Boolean);
            const artist: string = indexed.artist || entry.artist;
            for (const g of genres) genreWeights[g] = (genreWeights[g] || 0) + plays;
            const category = indexed.category;
            if (category && !genres.includes(category)) {
                genreWeights[category] = (genreWeights[category] || 0) + plays;
            }
            if (artist) artistWeights[artist] = (artistWeights[artist] || 0) + plays;
        });

        const rng = seededRng(hashString(`foryou:${dayKey}:${username}`));
        let preferredGenres = extractUserPreferredGenres(row);
        if (preferredGenres.length > 0) {
            const merged = mergeUserPreferences(row);
            const prevJson = JSON.stringify(row.preferences?.genres || []);
            const nextJson = JSON.stringify(merged.genres || []);
            if (prevJson !== nextJson) {
                row.preferences = merged;
                try {
                    await store.saveUserRow(row);
                } catch (e) {
                    console.error('[ForYou] Failed to persist migrated genre preferences:', e);
                }
            }
        }

        const buildPrefsPlaylistPayload = (tracks: any[]) => {
            const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
            const coverMosaic = pickMosaic(tracks, 4);
            return {
                id: `foryou:prefs:${dayKey}:${username}`,
                kind: 'preferences' as const,
                name: 'گلچین برای شما',
                description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
                coverPath: coverTrack?.hasCover ? coverTrack.path : null,
                coverMosaic,
                trackCount: tracks.length,
                tracks,
            };
        };

        const buildHistoryPlaylistPayload = (tracks: any[]) => {
            const topGenre = Object.entries(genreWeights).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
            const topArtist = Object.entries(artistWeights).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
            const tasteLabel = [topArtist, topGenre].filter(Boolean).join(' و ');
            const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
            const coverMosaic = pickMosaic(tracks, 4);
            return {
                id: `foryou:history:${dayKey}:${username}`,
                kind: 'taste' as const,
                name: 'پیشنهاد ویژه برای شما',
                description: tasteLabel
                    ? `بر اساس علاقه شما به ${tasteLabel}.`
                    : 'گلچین روزانه شخصی‌سازی شده بر اساس سابقه گوش دادن شما.',
                coverPath: coverTrack?.hasCover ? coverTrack.path : null,
                coverMosaic,
                trackCount: tracks.length,
                tracks,
            };
        };

        const buildHistoryTracks = () => {
            const scored: { track: any; score: number }[] = [];
            for (const track of musicIndex) {
                const pathKey = catalogPathFromLyricsClientInput(track.path);
                if (heardPaths.has(pathKey)) continue;
                let score = 0;
                if (Array.isArray(track.genres)) {
                    for (const g of track.genres) {
                        score += (genreWeights[g] || 0) * 2;
                    }
                }
                if (track.artist && artistWeights[track.artist]) {
                    score += artistWeights[track.artist] * 3;
                }
                if (
                    track.category &&
                    !(Array.isArray(track.genres) && track.genres.includes(track.category))
                ) {
                    score += (genreWeights[track.category] || 0) * 2;
                }
                if (score > 0) scored.push({ track, score });
            }
            scored.sort((a, b) => b.score - a.score);
            const topSlice = scored.slice(0, Math.max(TASTE_PLAYLIST_SIZE * 3, TASTE_PLAYLIST_SIZE));
            shuffleInPlace(topSlice, rng);
            let tracks = topSlice.slice(0, TASTE_PLAYLIST_SIZE).map((s) => projectTrack(s.track));
            if (tracks.length === 0 && musicIndex.length > 0) {
                const pool = musicIndex.filter(
                    (t) => !heardPaths.has(catalogPathFromLyricsClientInput(t.path)),
                );
                shuffleInPlace(pool, rng);
                tracks = pool.slice(0, TASTE_PLAYLIST_SIZE).map(projectTrack);
            }
            return tracks;
        };

        const historyCount = history.filter((e) => e?.songId).length;

        const persistTaste = async () => {
            const next = {
                updatedAt: Date.now(),
                historyCount,
                genres: genreWeights,
                artists: artistWeights,
            };
            const prev = row.tasteProfile as
                | { historyCount?: number; genres?: Record<string, number>; artists?: Record<string, number> }
                | null
                | undefined;
            const unchanged =
                !!prev &&
                prev.historyCount === historyCount &&
                JSON.stringify(prev.genres || {}) === JSON.stringify(genreWeights) &&
                JSON.stringify(prev.artists || {}) === JSON.stringify(artistWeights);
            if (unchanged) return;
            row.tasteProfile = next;
            try {
                await store.saveUserRow(row);
            } catch (e) {
                console.error('[ForYou] Failed to persist tasteProfile:', e);
            }
        };

        // Use completed InterestProfileV2 recommendation engine (diversity cap, dedupe, recency decay, cold-start fallback)
        const v2Rec = buildPersonalizedRecommendations({
            row,
            username,
            dayKey,
            musicIndex: musicIndex as unknown as TrackMeta[],
            preferredGenres,
            targetSize: TASTE_PLAYLIST_SIZE,
            maxPerArtist: 2,
        });

        const buildRecommendationSectionsPayload = () => ({
            dailyNawa: v2Rec.sections.dailyNawa.map((item) => ({
                track: projectTrack(item.track as any),
                score: item.score,
                reason: item.reason,
            })),
            preferredArtists: v2Rec.sections.preferredArtists.map((a) => ({
                artist: a.artist,
                score: a.score,
                explanation: a.explanation,
                tracks: a.tracks.map((t) => projectTrack(t as any)),
            })),
            recommendedCollections: v2Rec.sections.recommendedCollections.map((c) => ({
                name: c.name,
                score: c.score,
                trackCount: c.trackCount,
                tracks: c.tracks.map((t) => projectTrack(t as any)),
            })),
            similarContent: v2Rec.sections.similarContent.map((s) => ({
                track: projectTrack(s.track as any),
                reason: s.reason,
            })),
            newRelevantContent: v2Rec.sections.newRelevantContent.map((s) => ({
                track: projectTrack(s.track as any),
                reason: s.reason,
            })),
        });

        // One listened track is enough. Uses exponential recency decay & weighted engagement signals.
        if (historyCount >= 1) {
            scheduleUserProfileRecalculation(store, username, () => musicIndex as unknown as TrackMeta[]);
            const historyTracks = v2Rec.dailyTracks.map((t) => projectTrack(t as any));
            if (historyTracks.length > 0) {
                return res.json({
                    date: dayKey,
                    type: 'history',
                    playlist: buildHistoryPlaylistPayload(historyTracks),
                    diversityApplied: v2Rec.diversityApplied,
                    explanations: [...new Set([...(bRecs.basedOn || []), ...(v2Rec.explanations || [])])],
                    confidence: v2Rec.profile.confidence,
                    sections: buildRecommendationSectionsPayload(),
                    ...buildBehaviorExtras(),
                });
            }
        }

        // 2) Genre preferences → "Picked for You".
        if (preferredGenres.length > 0) {
            const sig = prefsGenreSignature(preferredGenres);
            const pf = row.pickedForYou as { date?: string; preferredGenres?: string[]; playlist?: any } | null | undefined;
            const cachedTracks =
                pf &&
                pf.date === dayKey &&
                pf.playlist &&
                prefsGenreSignature(Array.isArray(pf.preferredGenres) ? pf.preferredGenres : []) === sig
                    ? Array.isArray(pf.playlist.tracks)
                        ? pf.playlist.tracks
                        : []
                    : [];

            if (cachedTracks.length > 0) {
                const pl = pf!.playlist;
                return res.json({
                    date: dayKey,
                    type: 'preferences',
                    playlist: {
                        id: `foryou:prefs:${dayKey}:${username}`,
                        kind: 'preferences',
                        name: pl.name || 'گلچین برای شما',
                        description:
                            pl.description ||
                            `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
                        coverPath: pl.coverPath ?? null,
                        coverMosaic: pl.coverMosaic,
                        trackCount: pl.trackCount ?? cachedTracks.length,
                        tracks: cachedTracks.map((t: any) =>
                            t?.path && t?.title ? t : projectTrack(t),
                        ),
                    },
                    ...buildBehaviorExtras(),
                });
            }

            let local = filterTracksByPreferredGenres(preferredGenres);
            if (local.length === 0 && musicIndex.length > 0) {
                local = musicIndex.slice();
            }
            shuffleInPlace(local, rng);
            const prefTracks = local.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);

            if (prefTracks.length > 0) {
                const innerPlaylist = {
                    id: `prefs:${dayKey}:${username}`,
                    kind: 'preferences',
                    name: 'گلچین برای شما',
                    description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
                    coverPath: prefTracks.find((t: any) => t.hasCover)?.path ?? prefTracks[0]?.path ?? null,
                    coverMosaic: pickMosaic(prefTracks, 4),
                    trackCount: prefTracks.length,
                    tracks: prefTracks,
                };
                row.pickedForYou = { date: dayKey, preferredGenres: [...preferredGenres], playlist: innerPlaylist };
                try {
                    await store.saveUserRow(row);
                } catch (e) {
                    console.error('[ForYou] Failed to persist pickedForYou:', e);
                }
                return res.json({
                    date: dayKey,
                    type: 'preferences',
                    playlist: buildPrefsPlaylistPayload(prefTracks),
                    ...buildBehaviorExtras(),
                });
            }
        }

        // 3) If behavior analytics has activity (e.g., converted guest / search / playlist plays), personalize from it!
        if (bRecs.tracks.length > 0 && bProfile && bProfile.totalPlays > 0) {
            const bTracks = bRecs.tracks
                .map((rec) => {
                    const base = indexByPath[rec.path];
                    return base ? { ...projectTrack(base), recommendationReason: rec.reason } : null;
                })
                .filter(Boolean);
            if (bTracks.length > 0) {
                return res.json({
                    date: dayKey,
                    type: 'history',
                    playlist: buildHistoryPlaylistPayload(bTracks),
                    explanations: bRecs.basedOn,
                    ...buildBehaviorExtras(),
                });
            }
        }

        // 4) Catalog has music — never show "pick genres" when we can serve a mix.
        if (musicIndex.length > 0) {
            const pool = musicIndex.slice();
            shuffleInPlace(pool, rng);
            const tracks = pool.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);
            const usePrefs = preferredGenres.length > 0;
            return res.json({
                date: dayKey,
                type: usePrefs ? 'preferences' : 'history',
                playlist: usePrefs
                    ? buildPrefsPlaylistPayload(tracks)
                    : buildHistoryPlaylistPayload(tracks),
                ...buildBehaviorExtras(),
            });
        }

        // User already picked genres — never send onboarding (that shows "Pick your genres").
        if (preferredGenres.length > 0) {
            return res.json({
                date: dayKey,
                type: 'preferences',
                playlist: null,
                message:
                    'گلچین سبک‌های شما در حال آماده‌سازی است. آرشیو نوحه‌ها هنوز در حال بارگذاری است — لحظاتی دیگر دوباره تلاش کنید.',
                preferredGenres,
                missing: {
                    history: historyCount,
                    requiredHistory: TASTE_MIN_HISTORY,
                    genres: preferredGenres.length,
                    catalogTracks: musicIndex.length,
                },
            });
        }

        return res.json({
            date: dayKey,
            type: 'onboarding',
            playlist: null,
            message:
                'چند سبک مورد علاقه خود را انتخاب کنید تا یک میکس روزانه اختصاصی برای شما بسازیم.',
            missing: {
                history: historyCount,
                requiredHistory: TASTE_MIN_HISTORY,
                genres: 0,
                catalogTracks: musicIndex.length,
            },
        });
    });

    // ---------- /api/suggestions/my-taste ---------------------------------
    // Builds a personalized "Your Taste" playlist for the current user using
    // their listening history. The algorithm is intentionally simple:
    //   1. Aggregate the user's top genres + artists by play weight.
    //   2. Score every catalog track by overlapping genres/artists.
    //   3. Drop tracks already over-played and shuffle the top-scoring slice.
    // The output is cached per (user, day) so repeated hits are O(1).
    app.get('/api/suggestions/my-taste', authenticate, async (req, res) => {
        await reloadMusicIndexFromCacheIfStale();

        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const dayKey = todayKey();
        const cacheKey = `${dayKey}:${username}`;
        // Exactly one daily playlist per user — no manual refresh, no replays.
        // The mix is deterministic (seeded by user+day) so this acts as a
        // self-regenerating cache: same input always produces the same output.
        const cached = tasteCache[cacheKey];
        if (cached) return res.json(cached.payload);

        const row = await store.getUserRow(username);
        const history: any[] = Array.isArray(row?.listeningHistory) ? row!.listeningHistory : [];
        const heard = new Set<string>();
        const genreWeights: Record<string, number> = {};
        const artistWeights: Record<string, number> = {};

        // Build a path -> track lookup once for fast joins against history.
        const indexByPath: Record<string, any> = {};
        for (const t of musicIndex) indexByPath[t.path] = t;

        for (const entry of history) {
            const songId: string = entry?.songId;
            if (!songId) continue;
            const plays = Math.max(1, Number(entry.playCount) || 1);
            heard.add(songId);
            const indexed = indexByPath[songId];
            const genres: string[] = (indexed?.genres || []).filter(Boolean);
            const artist: string | undefined = indexed?.artist || entry.artist;
            for (const g of genres) genreWeights[g] = (genreWeights[g] || 0) + plays;
            if (artist) artistWeights[artist] = (artistWeights[artist] || 0) + plays;
        }

        if (heard.size < TASTE_MIN_HISTORY) {
            const payload = {
                date: dayKey,
                playlist: null,
                onboarding: {
                    heard: heard.size,
                    required: TASTE_MIN_HISTORY,
                    message: `حداقل به ${TASTE_MIN_HISTORY} نوحه مختلف گوش دهید تا بتوانیم سلیقه شما را شناسایی کنیم.`,
                },
            };
            guardCacheSize();
            tasteCache[cacheKey] = { generatedAt: Date.now(), payload };
            return res.json(payload);
        }

        const rng = seededRng(hashString(`taste:${dayKey}:${username}`));

        const scored: { track: any; score: number }[] = [];
        for (const track of musicIndex) {
            if (heard.has(track.path)) continue;
            let score = 0;
            if (Array.isArray(track.genres)) {
                for (const g of track.genres) score += (genreWeights[g] || 0) * 2;
            }
            if (track.artist && artistWeights[track.artist]) {
                score += artistWeights[track.artist] * 3;
            }
            if (score > 0) scored.push({ track, score });
        }

        // Sort by score, take a generous top-N, then shuffle deterministically
        // for the day so the user always sees the same playlist on a given day
        // but a slightly different selection each new day.
        scored.sort((a, b) => b.score - a.score);
        const topSlice = scored.slice(0, Math.max(TASTE_PLAYLIST_SIZE * 3, TASTE_PLAYLIST_SIZE));
        shuffleInPlace(topSlice, rng);
        const tracks = topSlice.slice(0, TASTE_PLAYLIST_SIZE).map(s => projectTrack(s.track));

        const topGenre = Object.entries(genreWeights).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
        const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
        const coverMosaic = pickMosaic(tracks, 4);

        const payload = {
            date: dayKey,
            playlist: tracks.length === 0 ? null : {
                id: `taste:${dayKey}:${username}`,
                kind: 'taste',
                name: 'پیشنهاد ویژه برای شما',
                description: topGenre
                    ? `گلچین روزانه بر اساس سابقه گوش دادن شما — با گرایش به ${topGenre}.`
                    : 'گلچین روزانه شخصی‌سازی شده بر اساس سابقه گوش دادن شما.',
                coverPath: coverTrack?.hasCover ? coverTrack.path : null,
                coverMosaic,
                trackCount: tracks.length,
                tracks,
                signals: {
                    historySize: heard.size,
                    topGenre,
                    topArtists: Object.entries(artistWeights).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name),
                },
            },
        };
        guardCacheSize();
        tasteCache[cacheKey] = { generatedAt: Date.now(), payload };
        res.json(payload);
    });

    // ---------- /api/suggestions/by-preferences ---------------------------
    // Uses the genre list the user picked manually in their profile.
    // Persists the generated playlist on the user row (Mongo or picked_for_you.json)
    // so each user keeps exactly one daily "Picked for You" without recomputing.
    app.get('/api/suggestions/by-preferences', authenticate, async (req, res) => {
        await reloadMusicIndexFromCacheIfStale();

        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const dayKey = todayKey();

        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const preferredGenres = extractUserPreferredGenres(row);
        if (preferredGenres.length === 0) {
            return res.json({ date: dayKey, playlist: null, preferredGenres: [] });
        }
        const sig = prefsGenreSignature(preferredGenres);
        const pf = row.pickedForYou as { date?: string; preferredGenres?: string[]; playlist?: any } | null | undefined;
        if (
            pf &&
            pf.date === dayKey &&
            prefsGenreSignature(Array.isArray(pf.preferredGenres) ? pf.preferredGenres : []) === sig
        ) {
            const cachedTracks = Array.isArray(pf.playlist?.tracks) ? pf.playlist.tracks : [];
            if (cachedTracks.length > 0) {
                return res.json({
                    date: dayKey,
                    preferredGenres,
                    playlist: pf.playlist,
                });
            }
            row.pickedForYou = null;
        }

        const rng = seededRng(hashString(`prefs:${dayKey}:${username}`));
        let matches = filterTracksByPreferredGenres(preferredGenres);
        if (matches.length === 0 && musicIndex.length > 0) matches = musicIndex.slice();
        const local = matches.slice();
        shuffleInPlace(local, rng);
        const tracks = local.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);
        const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
        const coverMosaic = pickMosaic(tracks, 4);

        const payload = {
            date: dayKey,
            preferredGenres,
            playlist: tracks.length === 0 ? null : {
                id: `prefs:${dayKey}:${username}`,
                kind: 'preferences',
                name: 'گلچین برای شما',
                description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
                coverPath: coverTrack?.hasCover ? coverTrack.path : null,
                coverMosaic,
                trackCount: tracks.length,
                tracks,
            },
        };
        row.pickedForYou = { date: dayKey, preferredGenres: [...preferredGenres], playlist: payload.playlist };
        try {
            await store.saveUserRow(row);
        } catch (e) {
            console.error('[PrefsPlaylist] Failed to persist pickedForYou:', e);
        }
        res.json(payload);
    });

    // ---------- /api/suggestions/genres -----------------------------------
    // Returns the list of genres available in the catalog (with track counts)
    // so the client can render a clean genre picker in the profile.
    app.get('/api/suggestions/genres', async (_req, res) => {
        await reloadMusicIndexFromCacheIfStale();
        const counts: Record<string, number> = {};
        for (const track of musicIndex) {
            if (Array.isArray(track.genres)) {
                for (const g of track.genres) {
                    if (!g) continue;
                    counts[g] = (counts[g] || 0) + 1;
                }
            }
        }
        const registry = await loadCatalogGenreRegistry(store);
        const genres = enrichGenreRowsWithCoverMosaic(
            buildGenreRowsFromRegistry(registry, counts),
            musicIndex,
            pickMosaic,
        );
        res.json({ genres });
    });

    // ---------- /api/suggestions/radio ------------------------------------
    // Smart endless similar-track radio seeded from any track path.
    app.get('/api/suggestions/radio', async (req, res) => {
        await reloadMusicIndexFromCacheIfStale();
        const seedPath = String(req.query.path || '').trim();
        const excludeRaw = String(req.query.exclude || '').trim();
        const excludePaths = excludeRaw
            ? excludeRaw.split('||').map((s) => s.trim()).filter(Boolean).slice(0, 80)
            : [];
        const limit = Math.max(4, Math.min(40, Number(req.query.limit) || 18));
        const radio = buildSimilarTracksRadio(musicIndex, seedPath, { excludePaths, limit });
        res.setHeader('Cache-Control', 'no-store');
        res.json(radio);
    });

    // ---------- /api/user/preferences -------------------------------------
    app.get('/api/user/preferences', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const merged = mergeUserPreferences(row);
        if (JSON.stringify(row.preferences?.genres || []) !== JSON.stringify(merged.genres || [])) {
            row.preferences = merged;
            await store.saveUserRow(row);
        }
        res.json({ preferences: merged });
    });

    app.put('/api/user/preferences', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });

        const rawGenres = req.body?.genres;
        if (rawGenres !== undefined && !Array.isArray(rawGenres)) {
            return res.status(400).json({ error: 'genres must be an array of strings' });
        }
        const genres = Array.isArray(rawGenres)
            ? Array.from(new Set(rawGenres.filter((g: any) => typeof g === 'string' && g.trim()))).slice(0, 12)
            : (row.preferences?.genres || []);

        const prevSig = prefsGenreSignature(Array.isArray(row.preferences?.genres) ? row.preferences!.genres! : []);
        const nextSig = prefsGenreSignature(genres);

        // Merge allowed preference fields
        const allowedFields = ['genres', 'lastReadNotificationTime', 'theme', 'language'];
        const updates: any = {};
        for (const key of allowedFields) {
            if (req.body[key] !== undefined) {
                updates[key] = req.body[key];
            }
        }

        row.preferences = { ...(row.preferences || {}), ...updates, genres };

        if (prevSig !== nextSig) {
            delete row.pickedForYou;
            await logActivity(req, 'Update Preferences', { type: 'genres', count: genres.length });
        } else if (Object.keys(updates).length > 0) {
            await logActivity(req, 'Update Preferences', { fields: Object.keys(updates) });
        }

        await store.saveUserRow(row);

        // Invalidate the day's preference / for-you caches so the next fetch uses the DB row.
        const dayKey = todayKey();
        delete tasteCache[`foryou:${dayKey}:${username}`];
        for (const k of Object.keys(dailySuggestCache)) {
            if (k.includes(`:u:${username}:`) || k.endsWith(`:u:${username}`)) delete dailySuggestCache[k];
        }

        res.json({ preferences: row.preferences });
    });


    // ---------- /api/music/download ---------------------------------------
    // Streams a music file with Content-Disposition: attachment so the
    // browser saves it instead of streaming it inline. Lives under
    // /api/music/ to avoid clashing with the Fileify file-manager
    // /api/download endpoint which operates on the storage root.
    //
    // We use res.download() so Express picks an appropriate MIME type from
    // the extension and sets headers correctly — previously a custom
    // Content-Disposition header was being silently dropped and browsers fell
    // back to the URL path basename ("download"), saving the response as
    // "download.html" because the SPA fallback was the last responder.
    app.get('/api/music/download', authenticate, (req, res) => {
        const requested = String(req.query.file || '');
        if (!requested) return res.status(400).json({ error: 'file parameter is required' });

        const normalized = resolveInsideStorage(storageDir, requested);
        if (!normalized || !isAllowedPublicFile(requested, normalized, ['audio'])) {
            return res.status(400).json({ error: 'Invalid file path' });
        }
        if (!fs.existsSync(normalized) || !fs.statSync(normalized).isFile()) {
            return res.status(404).json({ error: 'File not found' });
        }

        // Pick a safe ASCII fallback name and a UTF-8 encoded original name so
        // non-ASCII titles (Persian/Arabic etc) are preserved by the browser.
        const downloadName = path.basename(normalized);
        const safeAsciiName = downloadName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
        const ext = path.extname(normalized).toLowerCase();
        const mimeByExt: Record<string, string> = {
            '.mp3':  'audio/mpeg',
            '.m4a':  'audio/mp4',
            '.aac':  'audio/aac',
            '.flac': 'audio/flac',
            '.wav':  'audio/wav',
            '.ogg':  'audio/ogg',
            '.opus': 'audio/ogg',
        };
        res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
        );
        const dlTracker = trackActiveMediaStream({
            kind: 'download',
            filePath: normalized,
            storageDir,
            rangeRequested: false,
        });
        res.once('close', dlTracker.close);
        res.once('finish', dlTracker.close);
        res.download(normalized, downloadName, (err: any) => {
            dlTracker.close();
            if (err && !res.headersSent) {
                res.status(500).json({ error: 'Failed to download file' });
            }
        });
    });

    // ---------------------------------------------------------------------
    // Lyrics
    //
    // Public, user-editable lyrics. Stored on the app_documents['lyrics']
    // bag keyed by the track path so we don't need a new collection. Each
    // entry tracks who last edited it for a tiny audit trail.
    // ---------------------------------------------------------------------
    type LyricsEntry = StoreLyricsEntry;

    type LyricsSyncUsageDoc = { counts: Record<string, number> };

    const lyricsSyncDailyLimit = Math.max(1, Math.min(100, Number(process.env.LYRICS_SYNC_DAILY_LIMIT) || 10));

    const lyricsSyncUtcDay = () => new Date().toISOString().slice(0, 10);

    const loadLyricsSyncUsage = async (): Promise<LyricsSyncUsageDoc> => {
        const d = await store.loadAppDocument<LyricsSyncUsageDoc>('lyrics_sync_usage');
        return d && d.counts ? d : { counts: {} };
    };

    const loadLyricsSettingsDoc = async (): Promise<LyricsSettingsDoc> => {
        const raw = await store.loadAppDocument<Partial<LyricsSettingsDoc>>('lyrics_settings');
        return mergeLyricsSettings(raw);
    };

    const runLyricsProviderFetch = async (opts: {
        settings: LyricsSettingsDoc;
        trackName: string;
        artistName: string;
        username: string;
        source: 'sync' | 'test' | 'ovh';
        providerUrl?: string;
        onPhase?: (message: string) => void;
    }): Promise<{
        vars: ReturnType<typeof buildLyricsTemplateVars>;
        rendered: string;
        result: LyricsFetchExecResult;
        outcome: LyricsRouteFetchOutcome;
    }> => {
        const vars = buildLyricsTemplateVars(
            opts.trackName,
            opts.artistName,
            opts.settings.lyricsProviderBaseUrl,
        );
        if (opts.providerUrl) {
            vars.url = opts.providerUrl;
        }

        if (opts.source === 'ovh') {
            opts.onPhase?.('Source 2: lyrics.ovh…');
        } else if (opts.providerUrl?.includes('/get?')) {
            opts.onPhase?.('LRCLIB get…');
        } else if (opts.providerUrl?.includes('/search?')) {
            opts.onPhase?.('LRCLIB search…');
        } else {
            opts.onPhase?.('LRCLIB…');
        }

        const outcome = await fetchLyricsWithRoutes({
            settings: opts.settings,
            vars,
            onPhase: opts.onPhase,
            responseFormat: opts.source === 'ovh' ? 'ovh' : 'lrclib',
        });

        const chainSummary = outcome.attempts
            .map((a) => `${a.routeLabel}:${a.result.status}`)
            .join(' → ');

        await store.insertLyricsFetchLog({
            userId: opts.username,
            username: opts.username,
            trackName: opts.trackName,
            artistName: opts.artistName,
            url: vars.url,
            commandTemplate: chainSummary || outcome.commandTemplate,
            renderedCommand: outcome.rendered,
            routeLabel: outcome.routeLabel,
            status: outcome.result.status,
            resultCount: outcome.result.resultCount,
            exitCode: outcome.result.exitCode,
            stdoutPreview: outcome.result.stdoutPreview,
            stderrPreview: outcome.result.stderrPreview,
            errorMessage: outcome.result.errorMessage,
            durationMs: outcome.result.durationMs,
            createdAt: Date.now(),
            source: opts.source,
        });

        return { vars, rendered: outcome.rendered, result: outcome.result, outcome };
    };

    const loadLyricsDoc = async (): Promise<LyricsDoc> => loadSharedLyricsDoc(store);
    const invalidateLyricsDocCache = () => {
        invalidateSharedLyricsDocCache();
    };

    const findLyricsStorageKey = (doc: { entries: Record<string, LyricsEntry> }, rawPath: string) => {
        const { storageKey, entry } = findLyricsEntry(doc, rawPath);
        return { storageKey, entry: entry as LyricsEntry | null };
    };

    type MobileSyncedLyricLine = {
        time: number;
        endTime?: number;
        timeMs: number;
        text: string;
        isInstrumental?: boolean;
    };

    const formatMobileSyncedLines = (
        lines: Array<{ time: number; endTime?: number; text: string; isInstrumental?: boolean }>,
    ): MobileSyncedLyricLine[] =>
        lines
            .filter((l) => l && Number.isFinite(Number(l.time)) && typeof l.text === 'string' && l.text.trim().length > 0)
            .map((l) => {
                const sec = Number(Number(l.time).toFixed(3));
                const endRaw = Number(l.endTime);
                const endTime = Number.isFinite(endRaw) && endRaw > sec ? Number(endRaw.toFixed(3)) : undefined;
                return {
                    time: sec,
                    ...(endTime !== undefined ? { endTime } : {}),
                    timeMs: Math.round(sec * 1000),
                    text: l.text.trim(),
                    ...(l.isInstrumental ? { isInstrumental: true } : {}),
                };
            });

    const synthesizeRawLrc = (lines: Array<{ time: number; text: string }>): string | null => {
        if (!lines.length) return null;
        return lines
            .map((l) => {
                const totalSec = Math.max(0, Number(l.time) || 0);
                const mins = Math.floor(totalSec / 60);
                const secs = (totalSec - mins * 60).toFixed(2).padStart(5, '0');
                return `[${String(mins).padStart(2, '0')}:${secs}] ${String(l.text || '').trim()}`;
            })
            .join('\n');
    };

    const extractNormalizedLyricsFields = (entry: LyricsEntry | null | undefined) => {
        if (!entry) {
            return {
                hasLyrics: false,
                text: '',
                kind: 'plain' as const,
                isSynced: false,
                synced: false,
                source: null as LyricsEntry['source'] | null,
                syncedLines: null as MobileSyncedLyricLine[] | null,
                lines: [] as MobileSyncedLyricLine[],
                rawLrc: null as string | null,
                lrclibId: null as number | null,
                updatedBy: null as string | null,
                updatedAt: null as number | null,
            };
        }

        const storedLines = Array.isArray(entry.syncedLines) && entry.syncedLines.length > 0 ? entry.syncedLines : null;
        const lrcSource = String(entry.rawLrc || entry.text || '').trim();
        const parsedFallback = !storedLines && lrcSource ? parseLrcSyncedBody(lrcSource) : [];
        const rawLines = storedLines || (parsedFallback.length >= 2 || (entry.kind === 'synced' && parsedFallback.length > 0) ? parsedFallback : null);
        const formattedLines = rawLines ? formatMobileSyncedLines(rawLines) : [];
        const isSynced = formattedLines.length > 0;
        const kind: 'synced' | 'plain' = isSynced ? 'synced' : 'plain';

        const cleanText = String(entry.text || '').trim()
            || (isSynced ? plainTextFromSynced(formattedLines) : '');
        const rawLrc = isSynced
            ? (typeof entry.rawLrc === 'string' && entry.rawLrc.trim()
                ? entry.rawLrc.trim()
                : /\[(\d+):(\d+(?:\.\d+)?)\]/.test(String(entry.text || ''))
                    ? String(entry.text || '').trim()
                    : synthesizeRawLrc(formattedLines))
            : null;

        return {
            hasLyrics: Boolean(cleanText || isSynced),
            text: cleanText,
            kind,
            isSynced,
            synced: isSynced,
            source: entry.source ?? null,
            syncedLines: isSynced ? formattedLines : null,
            lines: isSynced ? formattedLines : [],
            rawLrc,
            lrclibId: entry.lrclibId ?? null,
            updatedBy: entry.updatedBy ?? null,
            updatedAt: entry.updatedAt ?? null,
        };
    };

    const resolveTrackAndLyricsByInput = async (
        doc: { entries: Record<string, LyricsEntry> },
        input: { path?: string; ref?: string; trackId?: string; mediaAssetId?: string; slug?: string },
    ): Promise<{
        resolvedPath: string;
        storageKey: string;
        entry: LyricsEntry | null;
        track: any | null;
    }> => {
        const candidates = [
            String(input.path || '').trim(),
            String(input.trackId || '').trim(),
            String(input.mediaAssetId || '').trim(),
            String(input.ref || '').trim(),
            String(input.slug || '').trim(),
        ].filter(Boolean);

        let matchedTrack: any | null = null;
        let resolvedPath = '';

        for (const rawCand of candidates) {
            let cand = rawCand;
            try {
                cand = decodeURIComponent(cand);
            } catch {
                /* keep raw */
            }
            if (!cand) continue;

            // 1. Share code (e.g. K7M4P9X2)
            if (isShareCodeFormat(cand)) {
                const map = await loadUniversalShareMap(store).catch(() => ({} as Record<string, any>));
                const hit = map[cand.toUpperCase()];
                if (hit && hit.kind === 'track') {
                    await reloadMusicIndexFromCacheIfStale().catch(() => undefined);
                    const idOrPath = hit.trackId || hit.trackPath || hit.slug || '';
                    matchedTrack = lookupCatalogTrack(idOrPath) || matchTrackBySlugOrRef(musicIndex, idOrPath, { allowRawPath: true });
                    resolvedPath = String(matchedTrack?.path || hit.trackPath || '');
                    if (matchedTrack || resolvedPath) break;
                }
            }

            // 2. Canonical trackId / mediaAssetId / direct path / identity book
            await reloadMusicIndexFromCacheIfStale().catch(() => undefined);
            const byIdentity = lookupCatalogTrack(cand);
            if (byIdentity) {
                matchedTrack = byIdentity;
                resolvedPath = String(byIdentity.path || '');
                break;
            }

            // 3. SEO slug, custom lyricsSlug, track hash, or catalog path
            const bySlug = matchTrackBySlugOrRef(musicIndex, cand, { allowRawPath: true });
            if (bySlug) {
                matchedTrack = bySlug;
                resolvedPath = String(bySlug.path || '');
                break;
            }

            // 4. Raw path fallback (also supports basename lookup in lyrics doc)
            if (!resolvedPath) {
                resolvedPath = cand;
            }
        }

        // Look up stored lyrics entry across canonical path, trackId, or legacy id keys
        const keyCandidates = [
            resolvedPath,
            matchedTrack?.path ? String(matchedTrack.path) : '',
            matchedTrack?.trackId ? String(matchedTrack.trackId) : '',
            matchedTrack?.id ? String(matchedTrack.id) : '',
            ...candidates,
        ].filter(Boolean);

        for (const k of keyCandidates) {
            const found = findLyricsStorageKey(doc, k);
            if (found.entry) {
                return {
                    resolvedPath: resolvedPath || found.storageKey,
                    storageKey: found.storageKey,
                    entry: found.entry,
                    track: matchedTrack,
                };
            }
        }

        const fallbackCanon = resolvedPath ? catalogPathFromLyricsClientInput(resolvedPath) : '';
        return {
            resolvedPath: resolvedPath || fallbackCanon,
            storageKey: fallbackCanon,
            entry: null,
            track: matchedTrack,
        };
    };

    app.get('/api/lyrics', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        const trackPath = String(req.query.path || '').trim();
        const trackIdParam = String(req.query.trackId || '').trim();
        const mediaAssetIdParam = String(req.query.mediaAssetId || '').trim();
        const refParam = String(req.query.ref || '').trim();
        const slugParam = String(req.query.slug || '').trim();

        if (!trackPath && !trackIdParam && !mediaAssetIdParam && !refParam && !slugParam) {
            console.warn('[lyrics] GET 400 missing path or trackId/ref');
            return res.status(400).json({ error: 'path or trackId/ref is required' });
        }

        try {
            const doc = await loadLyricsDoc();
            const resolved = await resolveTrackAndLyricsByInput(doc, {
                path: trackPath,
                trackId: trackIdParam,
                mediaAssetId: mediaAssetIdParam,
                ref: refParam,
                slug: slugParam,
            });
            const normalized = extractNormalizedLyricsFields(resolved.entry);
            const t = resolved.track;
            const trackMeta = t
                ? {
                      ...(isTrackId(t.trackId) ? { trackId: String(t.trackId) } : {}),
                      ...(isMediaAssetId(t.mediaAssetId) ? { mediaAssetId: String(t.mediaAssetId) } : {}),
                      title: String(t.title || t.name || ''),
                      artist: String(t.artist || ''),
                      slug: buildTrackSeoSlug(t),
                  }
                : {};

            if (!resolved.entry) {
                console.log('[lyrics] GET miss', {
                    rawSample: (trackPath || trackIdParam || refParam || slugParam).slice(0, 80),
                    canon: resolved.storageKey,
                });
                return res.json({
                    ...trackMeta,
                    text: '',
                    kind: 'plain',
                    hasLyrics: false,
                    isSynced: false,
                    synced: false,
                    cached: false,
                    source: null,
                    syncedLines: null,
                    lines: [],
                    rawLrc: null,
                    lrclibId: null,
                    updatedBy: null,
                    updatedAt: null,
                });
            }

            return res.json({
                ...resolved.entry,
                ...trackMeta,
                text: normalized.text,
                kind: normalized.kind,
                hasLyrics: normalized.hasLyrics,
                isSynced: normalized.isSynced,
                synced: normalized.synced,
                cached: true,
                source: normalized.source,
                rawLrc: normalized.rawLrc,
                lrclibId: normalized.lrclibId,
                syncedLines: normalized.syncedLines,
                lines: normalized.lines,
            });
        } catch (e) {
            console.error('[lyrics] GET error', { err: String(e) });
            res.status(500).json({ error: 'lyrics_read_failed' });
        }
    });

    // Paginated list of time-synced tracks (and optionally plain-lyrics tracks) for Mobile & Web.
    // Registered BEFORE /api/lyrics/track/:ref and exposes zero raw .mp3 filesystem paths.
    app.get('/api/lyrics/synced-tracks', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
        try {
            await Promise.all([
                reloadMusicIndexFromCacheIfStale().catch(() => undefined),
                ensureLyricsMetaLoaded(),
            ]);

            const rawLimit = Number(req.query.limit ?? 30);
            const rawOffset = Number(req.query.offset ?? 0);
            const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 30;
            const offset = Number.isFinite(rawOffset) ? Math.min(10000, Math.max(0, Math.floor(rawOffset))) : 0;
            const includePlain =
                String(req.query.includePlain || '') === '1' ||
                String(req.query.includePlain || '').toLowerCase() === 'true';
            const q = String(req.query.q || '').trim().slice(0, 120).toLowerCase();
            const artistFilter = String(req.query.artist || '').trim().slice(0, 120).toLowerCase();
            const genreFilter = String(req.query.genre || '').trim().slice(0, 80).toLowerCase();

            let syncedTotalCount = 0;
            const matched: Array<{ track: any; lyricsKind: 'synced' | 'plain' }> = [];

            for (const t of musicIndex as any[]) {
                if (!t || !t.path) continue;
                const lm = lyricsMetaByPath.get(catalogPathFromLyricsClientInput(String(t.path)));
                const hasLyrics = Boolean(lm?.hasLyrics ?? t.hasLyrics);
                if (!hasLyrics) continue;
                const kind: 'synced' | 'plain' = (lm?.lyricsKind ?? t.lyricsKind) === 'synced' ? 'synced' : 'plain';
                if (kind === 'synced') syncedTotalCount += 1;
                if (!includePlain && kind !== 'synced') continue;

                if (artistFilter) {
                    const art = String(t.artist || '').toLowerCase();
                    if (!art.includes(artistFilter)) continue;
                }
                if (genreFilter) {
                    const gs = Array.isArray(t.genres) ? t.genres.map((g: unknown) => String(g || '').toLowerCase()) : [];
                    if (!gs.some((g: string) => g.includes(genreFilter))) continue;
                }
                if (q) {
                    const hay = `${t.title || ''} ${t.titleEn || ''} ${t.artist || ''} ${t.album || ''} ${t.name || ''}`.toLowerCase();
                    if (!hay.includes(q)) continue;
                }

                matched.push({ track: t, lyricsKind: kind });
            }

            matched.sort((a, b) => {
                if (a.lyricsKind !== b.lyricsKind) return a.lyricsKind === 'synced' ? -1 : 1;
                const da = Number(a.track.created_date || a.track.createdAt || a.track.createdDate || a.track.modified || 0);
                const db = Number(b.track.created_date || b.track.createdAt || b.track.createdDate || b.track.modified || 0);
                return db - da;
            });

            const slice = matched.slice(offset, offset + limit);
            const settings = await loadSeoSettings(store).catch(() => null);
            const origin = resolveSiteOrigin(req, settings);
            const allowStreamMint = canMintStreamToken(req, Boolean((req as any).session?.user?.username));

            const tracks = await Promise.all(
                slice.map(async ({ track, lyricsKind }) => {
                    const hydrated = await ensureTrackIdentity(track);
                    const tid = isTrackId(hydrated.trackId) ? String(hydrated.trackId) : undefined;
                    const maid = isMediaAssetId(hydrated.mediaAssetId) ? String(hydrated.mediaAssetId) : undefined;
                    const slug = hydrated.slug || buildTrackSeoSlug(hydrated);
                    const safeRef = tid || slug;
                    const encodedRef = encodeURIComponent(safeRef);
                    const cleanTitle = String(hydrated.title || hydrated.name || 'نوا')
                        .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
                        .trim();
                    return {
                        ...(tid ? { trackId: tid } : {}),
                        ...(maid ? { mediaAssetId: maid } : {}),
                        slug,
                        title: cleanTitle,
                        ...(hydrated.titleEn ? { titleEn: hydrated.titleEn } : {}),
                        artist: String(hydrated.artist || ''),
                        ...(hydrated.artistEn ? { artistEn: hydrated.artistEn } : {}),
                        album: String(hydrated.album || ''),
                        ...(hydrated.albumEn ? { albumEn: hydrated.albumEn } : {}),
                        duration: Number(hydrated.duration || 0),
                        genres: Array.isArray(hydrated.genres) ? hydrated.genres : [],
                        hasCover: Boolean(hydrated.hasCover),
                        coverUrl: hydrated.hasCover ? `${origin}/api/share/cover/${encodedRef}` : null,
                        ...(allowStreamMint ? { streamUrl: `${origin}/api/share/stream/${encodedRef}?st=${encodeURIComponent(signStreamToken(safeRef, undefined, req))}` } : {}),
                        hasLyrics: true,
                        lyricsKind,
                        isSynced: lyricsKind === 'synced',
                        lyricsUrl: `${origin}/api/lyrics/track/${encodedRef}`,
                        coupletsUrl: `${origin}/api/share/couplets/${encodedRef}`,
                        quoteCardUrl: `${origin}/api/share/story/${encodedRef}.png?style=quote&lyric=1&v=4`,
                    };
                }),
            );

            return res.json({
                success: true,
                total: matched.length,
                syncedCount: syncedTotalCount,
                offset,
                limit,
                hasMore: offset + tracks.length < matched.length,
                tracks,
            });
        } catch (err) {
            console.error('[GET /api/lyrics/synced-tracks]', err);
            return res.status(500).json({ error: 'synced_tracks_failed' });
        }
    });

    // Mobile-friendly lyrics endpoint by trackId (trk_...), shareCode, slug, or mediaAssetId (med_...)
    app.get('/api/lyrics/track/:ref', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30');
        const ref = String(req.params.ref || '').trim();
        if (!ref) {
            return res.status(400).json({ error: 'track_ref_required' });
        }
        try {
            const doc = await loadLyricsDoc();
            const resolved = await resolveTrackAndLyricsByInput(doc, { ref });
            if (!resolved.track && !resolved.entry) {
                return res.status(404).json({ error: 'track_not_found' });
            }
            const t = resolved.track ? await ensureTrackIdentity(resolved.track) : null;
            const normalized = extractNormalizedLyricsFields(resolved.entry);
            return res.json({
                success: true,
                ...(t && isTrackId(t.trackId) ? { trackId: String(t.trackId) } : {}),
                ...(t && isMediaAssetId(t.mediaAssetId) ? { mediaAssetId: String(t.mediaAssetId) } : {}),
                ...(t ? { slug: buildTrackSeoSlug(t) } : {}),
                title: t ? String(t.title || t.name || '') : '',
                artist: t ? String(t.artist || '') : '',
                hasLyrics: normalized.hasLyrics,
                kind: normalized.kind,
                isSynced: normalized.isSynced,
                synced: normalized.synced,
                cached: Boolean(resolved.entry),
                source: normalized.source,
                text: normalized.text,
                rawLrc: normalized.rawLrc,
                syncedLines: normalized.syncedLines,
                lines: normalized.lines,
                lrclibId: normalized.lrclibId,
                updatedAt: normalized.updatedAt,
            });
        } catch (e) {
            console.error('[lyrics/track/:ref] error', { ref: ref.slice(0, 80), err: String(e) });
            return res.status(500).json({ error: 'lyrics_read_failed' });
        }
    });

    app.get('/api/lyrics/by-path', async (req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=30');
        const rawPath = String(req.query.path || '').trim();
        const trackIdParam = String(req.query.trackId || '').trim();
        const mediaAssetIdParam = String(req.query.mediaAssetId || '').trim();
        const refParam = String(req.query.ref || '').trim();
        const slugParam = String(req.query.slug || '').trim();
        const name = String(req.query.name || '').trim().toLowerCase();
        if (!rawPath && !trackIdParam && !mediaAssetIdParam && !refParam && !slugParam) {
            return res.status(400).json({ error: 'path_required' });
        }
        try {
            const doc = await loadLyricsDoc();

            const resolveTrackMeta = (p: string, matchedTrack?: any) => {
                const t = matchedTrack || (musicIndex as any[]).find((x: any) => String(x.path || '') === p) as any;
                return t
                    ? {
                          ...(isTrackId(t.trackId) ? { trackId: String(t.trackId) } : {}),
                          title: String(t.title || t.name || ''),
                          artist: String(t.artist || ''),
                      }
                    : { title: '', artist: '' };
            };

            const buildResponse = (resolvedPath: string, entry: LyricsEntry, matchedTrack?: any) => {
                const normalized = extractNormalizedLyricsFields(entry);
                const meta = resolveTrackMeta(resolvedPath, matchedTrack);
                return {
                    path: resolvedPath,
                    ...meta,
                    text: normalized.text,
                    kind: normalized.kind,
                    isSynced: normalized.isSynced,
                    synced: normalized.synced,
                    source: normalized.source,
                    rawLrc: normalized.rawLrc,
                    lrclibId: normalized.lrclibId,
                    syncedLines: normalized.syncedLines,
                    lines: normalized.lines,
                };
            };

            // Primary lookup by path / trackId / ref / slug
            const primary = await resolveTrackAndLyricsByInput(doc, {
                path: rawPath,
                trackId: trackIdParam,
                mediaAssetId: mediaAssetIdParam,
                ref: refParam,
                slug: slugParam,
            });
            if (primary.entry) {
                return res.json(buildResponse(primary.storageKey || primary.resolvedPath || rawPath, primary.entry, primary.track));
            }

            // Fallback: search music index by name
            if (name) {
                const hit = (musicIndex as any[]).find((t: any) => {
                    const title = String(t.title || t.name || '').trim().toLowerCase();
                    return title === name || title.includes(name);
                }) as any;
                if (hit) {
                    const { storageKey: sk2, entry: e2 } = findLyricsStorageKey(doc, String(hit.path || ''));
                    if (e2) {
                        return res.json(buildResponse(sk2 || String(hit.path || ''), e2, hit));
                    }
                }
            }

            return res.status(404).json({ error: 'lyrics_not_found' });
        } catch (e) {
            console.error('[lyrics/by-path] error', { path: rawPath || trackIdParam || refParam, err: String(e) });
            res.status(500).json({ error: 'lyrics_read_failed' });
        }
    });

    app.put('/api/lyrics', adminCsrfMiddleware, requireAdminSession, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        const username = getRequestAdmin(req)?.username || getRequestUser(req)?.username || 'admin';
        const rawPath = String(req.body?.path || '');
        const rawText = String(req.body?.text ?? '').trim();
        const rawSource = String(req.body?.source || '').trim();
        const allowedSource: LyricsEntry['source'] =
            rawSource === 'lrclib' ||
            rawSource === 'lyrics.ovh' ||
            rawSource === 'import' ||
            rawSource === 'manual' ||
            rawSource === 'gemini_ai'
                ? rawSource
                : 'manual';
        const lrclibIdRaw = Number(req.body?.lrclibId);
        const lrclibId = Number.isFinite(lrclibIdRaw) && lrclibIdRaw > 0 ? Math.floor(lrclibIdRaw) : undefined;
        const bodyKeys = req.body && typeof req.body === 'object' ? Object.keys(req.body as object) : [];
        if (!rawPath) {
            console.warn('[lyrics] PUT 400 missing path', { user: username, bodyKeys });
            return res.status(400).json({ error: 'path is required' });
        }
        if (rawText.length > 35000) {
            console.warn('[lyrics] PUT 400 too long', { user: username, textLen: rawText.length });
            return res.status(400).json({ error: 'Lyrics are too long (max 35000 chars)' });
        }

        const storageKey = catalogPathFromLyricsClientInput(rawPath);
        if (!storageKey) {
            console.warn('[lyrics] PUT 400 empty storage key after normalize', { user: username, rawSample: rawPath.slice(0, 120) });
            return res.status(400).json({ error: 'path is required' });
        }

        try {
            // Explicit empty text clears lyrics cleanly
            if (!rawText) {
                await mutateSharedLyricsDoc(store, (doc) => {
                    const { storageKey: legacyKey } = findLyricsStorageKey(doc, rawPath);
                    if (legacyKey && legacyKey !== storageKey) {
                        console.log('[lyrics] PUT migrate key', { legacyKey, storageKey });
                        delete doc.entries[legacyKey];
                    }
                    delete doc.entries[storageKey];
                    return {
                        doc,
                        result: null,
                        verify: [{ key: storageKey, expectedUpdatedAt: null }],
                    };
                });
                updateSingleLyricsMeta(storageKey, false, null);
                invalidateSitemapCache();
                return res.json({
                    text: '',
                    kind: 'plain',
                    source: null,
                    syncedLines: null,
                    rawLrc: null,
                    lrclibId: null,
                    updatedBy: username,
                    updatedAt: Date.now(),
                    history: [],
                });
            }

            // Auto-detect and parse LRC synced timestamps ([mm:ss.xx] ...) when present
            const explicitRawLrc = typeof req.body?.rawLrc === 'string' && req.body.rawLrc.trim()
                ? req.body.rawLrc.trim()
                : '';
            const lrcCandidate = explicitRawLrc || rawText;
            const parsedSynced = parseLrcSyncedBody(lrcCandidate);
            const isSynced = parsedSynced.length >= 2;
            const plainText = isSynced ? plainTextFromSynced(parsedSynced) : rawText;

            const savedOut = await mutateSharedLyricsDoc(store, (doc) => {
                const { storageKey: legacyKey, entry: prev } = findLyricsStorageKey(doc, rawPath);
                if (legacyKey && legacyKey !== storageKey) {
                    console.log('[lyrics] PUT migrate key', { legacyKey, storageKey });
                    delete doc.entries[legacyKey];
                }
                const now = Math.max(Date.now(), (prev?.updatedAt || 0) + 1);
                const history = (prev?.history || []).slice(-9);
                history.push({ username, at: now });
                const entry: LyricsEntry = {
                    text: plainText,
                    kind: isSynced ? 'synced' : 'plain',
                    source: allowedSource,
                    syncedLines: isSynced ? parsedSynced : undefined,
                    rawLrc: isSynced ? lrcCandidate : null,
                    lrclibId,
                    updatedBy: username,
                    updatedAt: now,
                    history,
                };
                doc.entries[storageKey] = entry;
                return {
                    doc,
                    result: { entry, totalKeys: Object.keys(doc.entries).length },
                    verify: [{ key: storageKey, expectedUpdatedAt: now }],
                };
            });

            updateSingleLyricsMeta(storageKey, true, isSynced ? 'synced' : 'plain');
            invalidateSitemapCache();
            generateLyricsPage(storageKey).catch(err => console.error('lyrics page gen failed:', err));
            console.log('[lyrics] PUT saved', {
                user: username,
                storageKey,
                kind: isSynced ? 'synced' : 'plain',
                source: allowedSource,
                textLen: plainText.length,
                syncedCount: parsedSynced.length,
                totalKeys: savedOut.totalKeys,
            });
            res.json(savedOut.entry);
        } catch (e) {
            console.error('[lyrics] PUT failed', { user: username, storageKey, err: String(e) });
            res.status(500).json({ error: 'lyrics_save_failed' });
        }
    });

    app.post('/api/lyrics/sync', express.json(), adminCsrfMiddleware, requireAdminSession, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const username = getRequestAdmin(req)?.username || getRequestUser(req)?.username || 'admin';
        const rawPath = String(req.body?.path || '');
        const storageKey = catalogPathFromLyricsClientInput(rawPath);
        if (!storageKey) {
            return res.status(400).json({ ok: false, error: 'bad_path' });
        }

        const indexedTrack = lookupMusicIndexByRelativePath(storageKey);
        // Prefer English title metadata (`titleEn`) for LRCLIB lookup per user requirement
        const titleEn = String(req.body?.titleEn || indexedTrack?.titleEn || '').trim();
        const fallbackTitle =
            String(req.body?.title || req.body?.name || indexedTrack?.title || '').trim() ||
            path.basename(storageKey, path.extname(storageKey));
        const title = titleEn || fallbackTitle;
        const artist = String(req.body?.artist || indexedTrack?.artist || '').trim();
        const albumName = String(
            req.body?.albumEn || indexedTrack?.albumEn || req.body?.album || indexedTrack?.album || '',
        ).trim();
        const durationSec = Number(req.body?.duration ?? indexedTrack?.duration);
        const durOk = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined;

        const isLyricsSyncExempt = Boolean(getRequestAdmin(req));
        const uKey = `${username}:${lyricsSyncUtcDay()}`;
        const usageBefore = await loadLyricsSyncUsage();
        const usedBefore = usageBefore.counts[uKey] || 0;

        if (!isLyricsSyncExempt && usedBefore >= lyricsSyncDailyLimit) {
            return res.status(429).json({
                ok: false,
                error: 'lyrics_sync_limit',
                message: `You've reached today's limit of ${lyricsSyncDailyLimit} lyric syncs. Try again tomorrow.`,
                remaining: 0,
            });
        }

        const bumpUsageAfterSuccessfulSave = async (): Promise<number | null> => {
            if (isLyricsSyncExempt) return null;
            const d = await loadLyricsSyncUsage();
            const next = (d.counts[uKey] || 0) + 1;
            d.counts[uKey] = next;
            await store.saveAppDocument('lyrics_sync_usage', d);
            return Math.max(0, lyricsSyncDailyLimit - next);
        };

        const persistEntry = async (payload: {
            text: string;
            kind: 'plain' | 'synced';
            source: 'lrclib' | 'lyrics.ovh';
            syncedLines?: SyncedLyricLine[];
            rawLrc?: string | null;
            lrclibId?: number | null;
        }) => {
            const savedEntry = await mutateSharedLyricsDoc(store, (doc) => {
                const { storageKey: legacyKey, entry: prev } = findLyricsStorageKey(doc, rawPath);
                if (legacyKey && legacyKey !== storageKey) {
                    delete doc.entries[legacyKey];
                }
                const now = Math.max(Date.now(), (prev?.updatedAt || 0) + 1);
                const history = (prev?.history || []).slice(-9);
                history.push({ username, at: now });
                const nextEntry: LyricsEntry = {
                    text: payload.text,
                    kind: payload.kind,
                    source: payload.source,
                    syncedLines: payload.syncedLines && payload.syncedLines.length ? payload.syncedLines : undefined,
                    rawLrc: payload.rawLrc ?? null,
                    lrclibId: payload.lrclibId ?? undefined,
                    updatedBy: username,
                    updatedAt: now,
                    history,
                };
                doc.entries[storageKey] = nextEntry;
                return {
                    doc,
                    result: nextEntry,
                    verify: [{ key: storageKey, expectedUpdatedAt: now }],
                };
            });
            updateSingleLyricsMeta(storageKey, true, payload.kind);
            invalidateSitemapCache();
            generateLyricsPage(storageKey).catch(err => console.error('lyrics page gen failed:', err));
            const remaining = await bumpUsageAfterSuccessfulSave();
            return { entry: savedEntry, remaining };
        };

        const remainingIfNoSave = () =>
            isLyricsSyncExempt ? null : Math.max(0, lyricsSyncDailyLimit - usedBefore);

        const useStream =
            req.query.stream === '1' || String(req.headers.accept || '').includes('application/x-ndjson');
        const phases: string[] = [];
        const emitPhase = (message: string) => {
            phases.push(message);
            if (useStream) {
                if (!res.headersSent) {
                    res.setHeader('Content-Type', 'application/x-ndjson');
                }
                res.write(`${JSON.stringify({ type: 'phase', message })}\n`);
            }
        };
        const finish = (payload: Record<string, unknown>, status = 200) => {
            const body = { ...payload, phases };
            if (useStream) {
                res.write(`${JSON.stringify({ type: 'done', ...body })}\n`);
                return res.end();
            }
            return res.status(status).json(body);
        };

        const forceRefresh = req.body?.forceRefresh === true;

        // Permanent DB cache check: once synced lyrics (or any saved lyrics) are fetched and stored
        // in MongoDB, serve them from cache for all users instead of re-fetching upstream.
        // Admins can bypass this explicitly with { forceRefresh: true }.
        if (!forceRefresh) {
            try {
                const existingDoc = await loadLyricsDoc();
                const { entry: existing } = findLyricsStorageKey(existingDoc, rawPath);
                const existingHasSynced =
                    Boolean(existing && (existing.kind === 'synced' || (Array.isArray(existing.syncedLines) && existing.syncedLines.length > 0)));
                const existingHasPlain = Boolean(existing && String(existing.text || '').trim().length > 0);
                if (existing && (existingHasSynced || existingHasPlain)) {
                    emitPhase(
                        existingHasSynced
                            ? 'متن همگام‌شده از کش دیتابیس بارگذاری شد.'
                            : 'متن ذخیره‌شده از کش دیتابیس بارگذاری شد.',
                    );
                    return finish({
                        ok: true,
                        cached: true,
                        kind: existingHasSynced ? 'synced' : 'plain',
                        source: existing.source ?? null,
                        text: existing.text || '',
                        syncedLines: existingHasSynced ? existing.syncedLines || null : null,
                        rawLrc: existing.rawLrc ?? null,
                        lrclibId: existing.lrclibId ?? null,
                        remaining: remainingIfNoSave(),
                        message: existingHasSynced
                            ? 'متن همگام‌شده از کش دیتابیس خوانده شد (بدون درخواست مجدد به LRCLIB).'
                            : 'متن از کش دیتابیس خوانده شد.',
                    });
                }
            } catch {
                /* fall through to upstream fetch if cache lookup fails */
            }
        }

        try {
            const settings = await loadLyricsSettingsDoc();
            if (!settings.lyricsFetcherEnabled) {
                emitPhase('Lyrics fetcher is disabled in admin settings.');
                return finish({
                    ok: false,
                    error: 'lyrics_fetcher_disabled',
                    message: 'Lyrics sync is turned off. Ask an admin to enable it.',
                    remaining: remainingIfNoSave(),
                });
            }

            const lrclibOrder: LrclibLookupMode[] =
                settings.lyricsLrclibOrder?.length > 0
                    ? settings.lyricsLrclibOrder
                    : ['get', 'search'];

            const saveBestLrclibHit = async (
                items: ReturnType<typeof normalizeLrclibResponse>,
                via: LrclibLookupMode,
            ): Promise<boolean> => {
                const best = pickBestLrclibHit(items, { title, artist, durationSec: durOk });
                if (!best) return false;

                emitPhase(via === 'get' ? 'Matched LRCLIB direct lookup…' : 'Matching LRCLIB result…');
                const syncRaw = String(best.syncedLyrics ?? '').trim();
                const plainRaw = String(best.plainLyrics ?? '').trim();
                let syncedLines = syncRaw ? parseLrcSyncedBody(syncRaw) : [];
                let kind: 'plain' | 'synced' = 'plain';
                let text = '';
                if (syncedLines.length > 0) {
                    kind = 'synced';
                    text = plainTextFromSynced(syncedLines);
                } else if (plainRaw) {
                    kind = 'plain';
                    text = plainRaw;
                } else if (syncRaw) {
                    kind = 'plain';
                    text = syncRaw;
                }
                if (!text.trim() && syncedLines.length === 0) return false;

                const { entry, remaining } = await persistEntry({
                    text: text.trim() || plainTextFromSynced(syncedLines),
                    kind: syncedLines.length > 0 ? 'synced' : kind,
                    source: 'lrclib',
                    syncedLines: syncedLines.length > 0 ? syncedLines : undefined,
                    rawLrc: syncedLines.length > 0 ? syncRaw : null,
                    lrclibId: typeof best.id === 'number' ? best.id : null,
                });
                emitPhase(via === 'get' ? 'متن از LRCLIB (دریافت مستقیم) ذخیره شد.' : 'متن از LRCLIB ذخیره شد.');
                finish({
                    ok: true,
                    kind: entry.kind,
                    source: entry.source,
                    text: entry.text,
                    syncedLines: entry.syncedLines || null,
                    rawLrc: entry.rawLrc || null,
                    lrclibId: entry.lrclibId ?? null,
                    remaining,
                    message:
                        entry.kind === 'synced'
                            ? 'متن همگام‌شده (Synced) از LRCLIB ذخیره شد.'
                            : 'متن ساده از LRCLIB ذخیره شد.',
                });
                return true;
            };

            const trySaveFromLrclibResult = async (
                result: LyricsFetchExecResult,
                via: LrclibLookupMode,
            ): Promise<boolean> => {
                if (
                    result.status === 'timeout' ||
                    result.status === 'error' ||
                    result.status === 'parse_error'
                ) {
                    return false;
                }
                return saveBestLrclibHit(normalizeLrclibResponse(result.parsedJson), via);
            };

            let lrResult: LyricsFetchExecResult | null = null;
            for (let step = 0; step < lrclibOrder.length; step++) {
                const mode = lrclibOrder[step]!;
                const stepLabel = mode === 'get' ? 'LRCLIB get' : 'LRCLIB search';
                emitPhase(
                    step === 0
                        ? `در حال بررسی ${stepLabel}…`
                        : `بررسی ${stepLabel} (مرحله ${step + 1}/${lrclibOrder.length})…`,
                );
                const lookupUrl = lrclibUrlForMode(
                    mode,
                    settings.lyricsProviderBaseUrl,
                    title,
                    artist,
                    { albumName: albumName || undefined, durationSec: durOk },
                );
                const { result } = await runLyricsProviderFetch({
                    settings,
                    trackName: title,
                    artistName: artist,
                    username,
                    source: 'sync',
                    providerUrl: lookupUrl,
                    onPhase: emitPhase,
                });
                lrResult = result;
                if (await trySaveFromLrclibResult(result, mode)) {
                    return;
                }
            }

            // Fallback keyword search (?q=<titleEn>) when artist metadata is Persian or mismatched
            if (title) {
                emitPhase('جستجوی تکمیلی در LRCLIB بر اساس عنوان…');
                const queryUrl = buildLrclibQuerySearchUrl(settings.lyricsProviderBaseUrl, title);
                const { result: qResult } = await runLyricsProviderFetch({
                    settings,
                    trackName: title,
                    artistName: artist,
                    username,
                    source: 'sync',
                    providerUrl: queryUrl,
                    onPhase: emitPhase,
                });
                if (!lrResult || lrResult.status === 'not_found') lrResult = qResult;
                if (await trySaveFromLrclibResult(qResult, 'search')) {
                    return;
                }
            }

            if (!lrResult || lrResult.status === 'not_found') {
                emitPhase('No match on LRCLIB — trying source 2…');
            } else if (
                lrResult &&
                (lrResult.status === 'timeout' ||
                    lrResult.status === 'error' ||
                    lrResult.status === 'parse_error')
            ) {
                emitPhase('LRCLIB unavailable — trying source 2 (lyrics.ovh)…');
            }

            if (settings.lyricsFallbackOvhEnabled) {
                const ovhUrl = buildLyricsOvhUrl(title, artist, settings.lyricsOvhBaseUrl);
                const { result: ovhResult } = await runLyricsProviderFetch({
                    settings,
                    trackName: title,
                    artistName: artist,
                    username,
                    source: 'ovh',
                    providerUrl: ovhUrl,
                    onPhase: emitPhase,
                });
                const ovhLyrics = extractOvhLyricsText(ovhResult.parsedJson);
                if (ovhLyrics) {
                    const { entry, remaining } = await persistEntry({
                        text: ovhLyrics,
                        kind: 'plain',
                        source: 'lyrics.ovh',
                    });
                    emitPhase('Lyrics saved from lyrics.ovh.');
                    return finish({
                        ok: true,
                        kind: entry.kind,
                        source: entry.source,
                        text: entry.text,
                        syncedLines: null,
                        remaining,
                        message: 'Plain lyrics saved from lyrics.ovh.',
                    });
                }
                if (ovhResult.status === 'not_found') {
                    emitPhase('No lyrics on lyrics.ovh either.');
                } else if (
                    ovhResult.status === 'timeout' ||
                    ovhResult.status === 'error' ||
                    ovhResult.status === 'parse_error'
                ) {
                    emitPhase(ovhResult.errorMessage || 'lyrics.ovh request failed.');
                }
            }

            if (
                lrResult &&
                (lrResult.status === 'timeout' ||
                    lrResult.status === 'error' ||
                    lrResult.status === 'parse_error')
            ) {
                const msg =
                    lrResult.status === 'timeout'
                        ? 'Could not reach LRCLIB or lyrics.ovh. Check network or proxy routes in admin.'
                        : lrResult.errorMessage ||
                          'Lyrics services unreachable. Check admin lyrics routes.';
                return finish({
                    ok: false,
                    error: lrResult.status === 'timeout' ? 'lyrics_sync_timeout' : 'lyrics_sync_upstream',
                    message: msg,
                    remaining: remainingIfNoSave(),
                });
            }

            return finish({
                ok: false,
                notFound: true,
                message: 'No lyrics found on LRCLIB or lyrics.ovh. Existing lyrics were left unchanged.',
                remaining: remainingIfNoSave(),
            });
        } catch (e) {
            console.error('[lyrics/sync]', e);
            return finish(
                {
                    ok: false,
                    error: 'lyrics_sync_upstream',
                    message: 'Could not reach lyrics services. Try again later.',
                    remaining: remainingIfNoSave(),
                },
                502,
            );
        }
    });

    // ---------------------------------------------------------------------
    // Storage info
    //
    // Surfaces the storage usage of the Playlists / Users-Musics tree so the
    // upload modal can explain why per-user quotas exist.
    // ---------------------------------------------------------------------
    const dirSizeBytes = (root: string): number => {
        let total = 0;
        try {
            const stack = [root];
            while (stack.length) {
                const cur = stack.pop()!;
                if (!fs.existsSync(cur)) continue;
                const st = fs.statSync(cur);
                if (st.isFile()) { total += st.size; continue; }
                if (st.isDirectory()) {
                    for (const name of fs.readdirSync(cur)) stack.push(path.join(cur, name));
                }
            }
        } catch { /* ignore */ }
        return total;
    };

    app.get('/api/storage/info', (_req, res) => {
        const usedPlaylists = dirSizeBytes(playlistsDir);
        const usersMusicsDir = path.join(playlistsDir, 'Users-Musics');
        const usedUploads = dirSizeBytes(usersMusicsDir);
        // Soft cap surfaced to users — env override for ops.
        const softCapBytes = Number(process.env.UPLOAD_SOFT_CAP_BYTES || (50 * 1024 * 1024 * 1024)); // 50 GB default
        const perUserDailyMb = Number(process.env.UPLOAD_PER_USER_DAILY_MB || 200);
        const perFileMb = Number(process.env.UPLOAD_PER_FILE_MAX_MB || 20);
        res.json({
            usedBytes: usedPlaylists,
            uploadsUsedBytes: usedUploads,
            softCapBytes,
            usedFraction: softCapBytes > 0 ? Math.min(1, usedPlaylists / softCapBytes) : 0,
            uploadsFraction: softCapBytes > 0 ? Math.min(1, usedUploads / softCapBytes) : 0,
            limits: {
                perUserDailyMb,
                perFileMb,
            },
        });
    });

    // ---------------------------------------------------------------------
    // Feedback inbox
    //
    // Authenticated users can send a small piece of text feedback. Admins can
    // list/clear it from the admin panel. Stored in app_documents['feedback']
    // so it works in both Mongo and filesystem backends without a schema
    // migration.
    // ---------------------------------------------------------------------
    type FeedbackEntry = {
        id: string;
        username: string;
        displayName?: string;
        message: string;
        category?: string;
        reasonCode?: string;
        reasonLabel?: string;
        language?: string;
        platform?: string;
        appVersion?: string;
        userAgent?: string;
        createdAt: number;
        seen?: boolean;
    };

    const loadFeedbackDoc = async (): Promise<{ entries: FeedbackEntry[] }> => {
        const doc = await store.loadAppDocument<{ entries: FeedbackEntry[] }>('feedback');
        return doc && Array.isArray(doc.entries) ? doc : { entries: [] };
    };

    app.post('/api/feedback', authenticate, async (req, res) => {
        const reqUser = getRequestUser(req);
        const username = reqUser?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const displayName = reqUser?.displayName || username;
        const message = String(req.body?.message || '').trim();
        if (!message) return res.status(400).json({ error: 'Message is required' });
        if (message.length > 4000) return res.status(400).json({ error: 'Message is too long (max 4000 chars)' });

        const forensics = extractReportForensics(req);
        const { reasonCode, reasonLabel } = resolveReportReason(
            'technical',
            req.body?.reasonCode || req.body?.category,
            undefined,
        );

        const doc = await loadFeedbackDoc();
        const entry: FeedbackEntry = {
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            username,
            displayName,
            message,
            category: reasonCode,
            reasonCode,
            reasonLabel,
            ...(forensics.language ? { language: forensics.language } : {}),
            platform: forensics.platform,
            ...(forensics.appVersion ? { appVersion: forensics.appVersion } : {}),
            userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
            createdAt: Date.now(),
            seen: false,
        };
        doc.entries.unshift(entry);
        if (doc.entries.length > 1000) doc.entries.length = 1000; // hard cap
        await store.saveAppDocument('feedback', doc);

        await reportAppEntity(store, {
            kind: 'technical',
            targetId: 'app',
            targetTitle: reasonLabel || 'بازخورد و گزارش فنی',
            targetSubtitle: forensics.appVersion || forensics.platform || 'خیمه',
            username,
            reasonCode,
            reasonLabel,
            reason: `${reasonLabel} — ${message}`.slice(0, 2000),
            details: message.slice(0, 2000),
            ...forensics,
        }).catch(() => undefined);

        res.json({ success: true, id: entry.id, reasonCode, reasonLabel });
    });

    app.get('/api/admin/feedback', adminAuthenticate, async (req, res) => {
        const doc = await loadFeedbackDoc();
        const query = parseListQuery(req, { defaultLimit: 30, maxLimit: 100 });
        const sorted = [...doc.entries].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const page = paginateArray(sorted, query);
        res.json({
            entries: page.items,
            total: page.total,
            page: page.page,
            limit: page.limit,
            offset: page.offset,
            hasMore: page.hasMore,
        });
    });

    app.post('/api/admin/feedback/:id/seen', adminAuthenticate, async (req, res) => {
        const doc = await loadFeedbackDoc();
        const target = doc.entries.find(e => e.id === req.params.id);
        if (!target) return res.status(404).json({ error: 'Not found' });
        target.seen = true;
        await store.saveAppDocument('feedback', doc);
        res.json({ success: true });
    });

    app.delete('/api/admin/feedback/:id', adminAuthenticate, async (req, res) => {
        const doc = await loadFeedbackDoc();
        const idx = doc.entries.findIndex(e => e.id === req.params.id);
        if (idx === -1) return res.status(404).json({ error: 'Not found' });
        doc.entries.splice(idx, 1);
        await store.saveAppDocument('feedback', doc);
        res.json({ success: true });
    });

    // ---------------------------------------------------------------------
    // Share — lightweight resolver endpoint used by deep-link URLs like
    //   /share/track/<base64url(path)>     → play a single track
    //   /share/playlist/public/<name>      → open a public playlist
    //   /share/playlist/album/<name>       → open a public album
    //
    // The frontend handles the routing; this endpoint just resolves the
    // metadata so the client knows what to do with the URL (especially when
    // the user is logged out and we want to show a clean preview).
    // ---------------------------------------------------------------------
    type PlaylistShareMap = Record<string, import('./lib/services/playlistShare').PlaylistShareRecord>;

    const loadPlaylistShareMap = async (): Promise<PlaylistShareMap> => {
        const doc = (await store.loadAppDocument<PlaylistShareMap>('playlist_share_codes')) || {};
        return doc && typeof doc === 'object' ? doc : {};
    };

    const savePlaylistShareMap = async (map: PlaylistShareMap) => {
        const keys = Object.keys(map);
        if (keys.length > 5000) {
            const sorted = keys.sort((a, b) => (map[b]?.createdAt || 0) - (map[a]?.createdAt || 0));
            for (const k of sorted.slice(5000)) delete map[k];
        }
        await store.saveAppDocument('playlist_share_codes', map);
    };

    type ResolvedTrackArtistCredit = {
        name: string;
        username: string | null;
        stageName: string;
        verified: boolean;
        profilePic: string | null;
    };

    const resolveSafeTrackArtistCredits = async (track: any): Promise<{
        artistUsername: string | null;
        artistStageName: string | null;
        artistsMeta: ResolvedTrackArtistCredit[];
    }> => {
        try {
            const rawNames = [
                ...(Array.isArray(track?.artists)
                    ? track.artists.flatMap((a: unknown) => splitArtistCredits(String(a || '')))
                    : []),
                ...splitArtistCredits(String(track?.artist || '')),
            ];
            const uniqueNames: string[] = [];
            const seen = new Set<string>();
            for (const n of rawNames) {
                const clean = String(n || '').trim();
                if (!clean) continue;
                const low = clean.toLowerCase();
                if (seen.has(low)) continue;
                seen.add(low);
                uniqueNames.push(clean);
            }
            if (uniqueNames.length === 0) {
                return { artistUsername: null, artistStageName: null, artistsMeta: [] };
            }
            const artistsMeta: ResolvedTrackArtistCredit[] = await Promise.all(
                uniqueNames.map(async (aName) => {
                    const resolvedUname = await resolveArtistUsername(store, aName).catch(() => null);
                    if (!resolvedUname) {
                        return {
                            name: aName,
                            username: null,
                            stageName: aName,
                            verified: false,
                            profilePic: null,
                        };
                    }
                    const row = await resolveUserRowByIdentifier(store, resolvedUname).catch(() => null);
                    const prof = (row?.profile || {}) as Record<string, unknown>;
                    const canonical = row?.username || resolvedUname;
                    const safeHandle = safeSeoHandle(safePublicUsername(prof, canonical)) || safePublicUsername(prof, canonical);
                    return {
                        name: aName,
                        username: safeHandle || null,
                        stageName: row ? publicStageName(prof, aName) : aName,
                        verified: isVerifiedArtist(prof, canonical),
                        profilePic: typeof prof.profilePic === 'string' && prof.profilePic ? prof.profilePic : null,
                    };
                }),
            );
            const first = artistsMeta[0];
            return {
                artistUsername: first?.username || null,
                artistStageName: first?.stageName || uniqueNames[0] || null,
                artistsMeta,
            };
        } catch {
            return { artistUsername: null, artistStageName: null, artistsMeta: [] };
        }
    };

    const pickRelatedPublicTracks = (target: any, limit = 12) => {
        const targetPath = String(target?.path || '');
        const targetArtists = new Set<string>(
            [
                ...(Array.isArray(target?.artists) ? target.artists : []),
                ...splitArtistCredits(String(target?.artist || '')),
            ]
                .map((a) => String(a || '').trim().toLowerCase())
                .filter(Boolean),
        );
        const targetGenres = new Set<string>(
            (Array.isArray(target?.genres) ? target.genres : [])
                .map((g: unknown) => String(g || '').trim().toLowerCase())
                .filter(Boolean),
        );
        const scored: Array<{ score: number; track: any }> = [];
        for (const t of musicIndex) {
            if (!t || !t.path || String(t.path) === targetPath) continue;
            let score = 0;
            const tArtists = [
                ...(Array.isArray(t.artists) ? t.artists : []),
                ...splitArtistCredits(String(t.artist || '')),
            ]
                .map((a) => String(a || '').trim().toLowerCase())
                .filter(Boolean);
            if (tArtists.some((a) => targetArtists.has(a))) score += 5;
            const tGenres = Array.isArray(t.genres) ? t.genres.map((g: unknown) => String(g || '').trim().toLowerCase()) : [];
            if (tGenres.some((g) => targetGenres.has(g))) score += 2;
            if (target?.album && t.album && String(t.album) === String(target.album)) score += 3;
            if (t.hasCover) score += 0.5;
            scored.push({ score, track: t });
        }
        scored.sort((a, b) => b.score - a.score || Number(b.track.createdDate || b.track.modified || 0) - Number(a.track.createdDate || a.track.modified || 0));
        return scored.slice(0, limit).map(({ track }) => ({
            name: track.name,
            path: track.path,
            ...(isTrackId(track.trackId) ? { trackId: track.trackId } : {}),
            ...(isMediaAssetId(track.mediaAssetId) ? { mediaAssetId: track.mediaAssetId } : {}),
            title: track.title || track.name,
            artist: track.artist,
            artists: track.artists,
            album: track.album,
            duration: track.duration,
            hasCover: Boolean(track.hasCover),
            coverBust: track.coverBust,
            genres: track.genres,
            slug: buildTrackSeoSlug(track),
        }));
    };

    const buildPublicTrackPayload = async (matched: any) => {
        const canonicalSlug = buildTrackSeoSlug(matched);
        const artistMeta = await resolveSafeTrackArtistCredits(matched);
        const lyricsDoc = await loadLyricsDoc().catch(() => ({ entries: {} as Record<string, any> }));
        const lyricsLookup =
            findLyricsStorageKey(lyricsDoc, String(matched.path || '')).entry ||
            (matched.trackId ? findLyricsStorageKey(lyricsDoc, String(matched.trackId)).entry : null) ||
            (matched.id ? findLyricsStorageKey(lyricsDoc, String(matched.id)).entry : null);
        const normalizedLyrics = extractNormalizedLyricsFields(lyricsLookup);
        const lyricsText = normalizedLyrics.text;
        const syncedLines = normalizedLyrics.syncedLines;
        const lyricsKind: 'synced' | 'plain' | null = normalizedLyrics.hasLyrics ? normalizedLyrics.kind : null;
        const relatedTracks = pickRelatedPublicTracks(matched, 12);

        const latestRaw = buildNewReleasesPlaylistPayload(musicIndex);
        const latestTracks = (latestRaw.tracks || [])
            .filter((t: any) => t && t.path !== matched.path)
            .slice(0, 10)
            .map((t: any) => {
                const lm = lyricsMetaByPath.get(catalogPathFromLyricsClientInput(String(t.path || '')));
                return {
                    name: t.name,
                    path: t.path,
                    ...(isTrackId(t.trackId) ? { trackId: t.trackId } : {}),
                    ...(isMediaAssetId(t.mediaAssetId) ? { mediaAssetId: t.mediaAssetId } : {}),
                    title: t.title,
                    artist: t.artist,
                    artists: t.artists,
                    album: t.album,
                    albumEn: t.albumEn,
                    duration: t.duration,
                    hasCover: Boolean(t.hasCover),
                    hasLyrics: Boolean(lm?.hasLyrics ?? t.hasLyrics),
                    lyricsKind: lm?.lyricsKind ?? t.lyricsKind ?? null,
                    coverBust: t.coverBust,
                    genres: t.genres,
                    slug: buildTrackSeoSlug(t),
                };
            });

        const genreCounts = new Map<string, number>();
        for (const t of musicIndex) {
            const gs = Array.isArray(t?.genres) ? t.genres : [];
            for (const g of gs) {
                const name = String(g || '').trim();
                if (!name) continue;
                genreCounts.set(name, (genreCounts.get(name) || 0) + 1);
            }
        }
        const genres = [...genreCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 12)
            .map(([name, trackCount]) => ({ name, trackCount }));

        const suggestionsCfg = await loadSuggestionsConfig().catch(() => null);
        const rawPlaylists = Array.isArray(suggestionsCfg?.customDailyPlaylists)
            ? suggestionsCfg.customDailyPlaylists
                  .filter((p: any) => p && p.visible !== false && p.name)
                  .slice(0, 8)
            : [];
        const curatedPlaylists = await Promise.all(
            rawPlaylists.map(async (p: any) => {
                const resolvedRes = await resolveDailyPlaylistTracks(
                    store,
                    () => musicIndex,
                    String(p.id || p.name),
                ).catch(() => ({ tracks: [] as any[] }));
                const resolvedTracks = Array.isArray(resolvedRes?.tracks) ? resolvedRes.tracks : [];
                return {
                    id: String(p.id || p.name),
                    name: String(p.name),
                    description: String(p.description || ''),
                    coverPath: p.coverPath || null,
                    coverMosaic: resolvedTracks.slice(0, 4).map((x: any) => x.path),
                    trackCount: resolvedTracks.length,
                    kind: p.kind || 'daily',
                    genre: p.genres?.[0] || undefined,
                };
            }),
        );

        return {
            slug: canonicalSlug,
            track: {
                name: matched.name,
                path: matched.path,
                ...(isTrackId(matched.trackId) ? { trackId: matched.trackId } : {}),
                ...(isMediaAssetId(matched.mediaAssetId) ? { mediaAssetId: matched.mediaAssetId } : {}),
                title: matched.title,
                artist: matched.artist,
                artists: matched.artists,
                album: matched.album,
                duration: matched.duration,
                hasCover: Boolean(matched.hasCover),
                coverBust: matched.coverBust,
                genres: matched.genres,
                lyricsSlug: matched.lyricsSlug,
                seoDescription: matched.seoDescription,
            },
            artistUsername: artistMeta.artistUsername,
            artistStageName: artistMeta.artistStageName,
            artistsMeta: artistMeta.artistsMeta,
            lyricsSnippet: lyricsText ? buildLyricsSnippet(lyricsText, 180) : null,
            lyricsText: lyricsText || null,
            lyricsKind,
            isSyncedLyrics: lyricsKind === 'synced',
            rawLrc: normalizedLyrics.rawLrc,
            syncedLines,
            lyricsLines: normalizedLyrics.lines,
            hasLyrics: Boolean(lyricsKind),
            relatedTracks,
            latestTracks,
            genres,
            curatedPlaylists,
        };
    };

    app.get('/api/track/by-slug/:slug', async (req, res) => {
        try {
            const slugParam = String(req.params.slug || '').trim();
            if (!slugParam) return res.status(400).json({ error: 'slug_required' });
            await reloadMusicIndexFromCacheIfStale();
            const matched = matchTrackBySlugOrRef(musicIndex, slugParam);
            if (!matched) return res.status(404).json({ error: 'track_not_found' });
            const hydrated = await ensureTrackIdentity(matched);
            const payload = await buildPublicTrackPayload(hydrated);
            const allowStream = canMintStreamToken(req, Boolean((req as any).session?.user?.username));
            const stripPath = (t: any) => {
                if (!t || typeof t !== 'object') return t;
                const { path: _omit, streamUrl: _omitS, ...rest } = t as Record<string, unknown>;
                return rest;
            };
            res.setHeader('Vary', 'Origin, Sec-Fetch-Site, Cookie');
            res.setHeader('Cache-Control', allowStream ? 'private, max-age=60' : 'no-store');
            res.json(
                allowStream
                    ? payload
                    : {
                          ...payload,
                          track: stripPath(payload.track),
                          relatedTracks: Array.isArray(payload.relatedTracks)
                              ? payload.relatedTracks.map(stripPath)
                              : undefined,
                          latestTracks: Array.isArray(payload.latestTracks)
                              ? payload.latestTracks.map(stripPath)
                              : undefined,
                      },
            );
        } catch (err) {
            console.error('[track/by-slug]', err);
            res.status(500).json({ error: 'track_resolve_failed' });
        }
    });

    const resolvePlaylistForShare = async (params: {
        scope?: string;
        owner?: string;
        playlistId?: string;
        name?: string;
        viewerUsername?: string;
        isAdmin?: boolean;
        allowPrivateUnlisted?: boolean;
    }): Promise<
        | { status: 'not_found' | 'forbidden' }
        | {
              status: 'ok';
              scope: 'public' | 'album' | 'user';
              owner: string;
              playlistId: string;
              name: string;
              description?: string;
              curatorId?: string;
              cover?: string | null;
              isPublic: boolean;
              tracks: any[];
          }
    > => {
        const rawScope = String(params.scope || '').trim().toLowerCase();
        const rawOwner = String(params.owner || '').trim();
        const rawPid = String(params.playlistId || params.name || '').trim();
        const rawName = String(params.name || '').trim();
        const musicExts = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma']);

        const readFolderTracks = async (baseDir: string, prefix: 'Playlists' | 'Albums', folderName: string) => {
            const safeFolder = path.basename(folderName);
            const targetDir = resolveInsideStorage(baseDir, safeFolder);
            if (!targetDir || !fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
                return null;
            }
            const files =
                prefix === 'Albums'
                    ? await sortedMusicFilesInAlbumFolder(targetDir)
                    : fs
                          .readdirSync(targetDir)
                          .filter((f) => musicExts.has(path.extname(f).toLowerCase()));
            const rawList = await Promise.all(
                files.map(async (file) => {
                    const relPath = `${prefix}/${safeFolder}/${file}`;
                    const indexed = lookupMusicIndexByRelativePath(relPath);
                    if (indexed) return indexed;
                    const fullPath = path.join(targetDir, file);
                    const stats = fs.statSync(fullPath);
                    let metadata: any = {};
                    try {
                        const m = await parseFile(fullPath);
                        metadata = {
                            artist: m.common.artist || (prefix === 'Albums' ? 'Unknown Artist' : undefined),
                            album: m.common.album || (prefix === 'Albums' ? safeFolder : undefined),
                            title: m.common.title || file,
                            duration: m.format.duration,
                            hasCover: Boolean(m.common.picture?.[0]),
                        };
                    } catch {
                        // ignore parse error
                    }
                    return enrichTrackDuration({
                        name: file,
                        path: relPath,
                        size: stats.size,
                        modified: stats.mtime.getTime(),
                        ...metadata,
                    });
                }),
            );
            return hydratePlaylistTracks(rawList);
        };

        // 1. System new releases playlist
        if (
            rawPid === 'latest-new-uploads' ||
            rawOwner === 'khime-system'
        ) {
            const cfg = await loadSuggestionsConfig().catch(() => null);
            const latestCfg = cfg?.customDailyPlaylists?.find((c: any) => c.id === 'latest-new-uploads');
            const payload = buildNewReleasesPlaylistPayload(musicIndex);
            const hydrated = await hydratePlaylistTracks(Array.isArray(payload.tracks) ? payload.tracks : []);
            return {
                status: 'ok',
                scope: 'public',
                owner: 'khime-system',
                playlistId: 'latest-new-uploads',
                name: latestCfg?.name || payload.playlist?.name || '۵۰ نوای اخیراً منتشر شده',
                cover: latestCfg?.coverPath ? `/api/cover?file=${encodeURIComponent(latestCfg.coverPath)}` : null,
                isPublic: true,
                tracks: hydrated,
            };
        }

        // 2. Curated daily playlists (owner khime-daily / montify-daily / khime OR daily:... OR matching customDailyPlaylists curatorId)
        const isDailyOwner =
            rawOwner === 'khime-daily' ||
            rawOwner === 'montify-daily' ||
            rawOwner === 'khime';
        if (isDailyOwner || rawPid.startsWith('daily:')) {
            const personalize = params.viewerUsername
                ? {
                      username: params.viewerUsername,
                      preferredGenres: extractUserPreferredGenres(
                          await store.getUserRow(params.viewerUsername).catch(() => null),
                      ),
                  }
                : undefined;
            const resolved = await resolveDailyPlaylistTracks(store, () => musicIndex, rawPid || rawName, personalize);
            if (resolved) {
                const plMeta = resolved.playlist as Record<string, any>;
                const curatorId = String(plMeta.curatorId || '').trim() || undefined;
                const pid = curatorId || String(plMeta.id || rawPid);
                const hydrated = await hydratePlaylistTracks(resolved.tracks || []);
                const cover = curatorId
                    ? `/api/playlist/cover/curated/${encodeURIComponent(curatorId)}`
                    : plMeta.coverPath
                      ? `/api/cover?file=${encodeURIComponent(String(plMeta.coverPath))}`
                      : null;
                return {
                    status: 'ok',
                    scope: 'public',
                    owner: 'khime-daily',
                    playlistId: pid,
                    curatorId,
                    name: String(plMeta.name || rawName || pid),
                    description: typeof plMeta.description === 'string' ? plMeta.description : undefined,
                    cover,
                    isPublic: true,
                    tracks: hydrated,
                };
            }
            if (isDailyOwner) return { status: 'not_found' };
        }

        // 3. Public albums (scope album OR owner public-album OR Albums/... prefix)
        if (rawScope === 'album' || rawOwner === 'public-album' || rawPid.startsWith('Albums/')) {
            const cfg = await loadSuggestionsConfig().catch(() => null);
            let folderCandidate = rawPid.replace(/^Albums\//, '');
            const configHit = (cfg?.customDailyPlaylists || []).find(
                (c: any) =>
                    String(c.id || '').startsWith('Albums/') &&
                    (c.id === rawPid || c.id === `Albums/${folderCandidate}` || c.name === rawPid || c.name === rawName),
            );
            if (configHit) {
                folderCandidate = String(configHit.id).replace(/^Albums\//, '');
            }
            const folderTracks = await readFolderTracks(albumsDir, 'Albums', folderCandidate);
            if (folderTracks !== null) {
                const cover = configHit?.coverPath
                    ? `/api/cover?file=${encodeURIComponent(configHit.coverPath)}`
                    : `/api/playlist/cover/public-album/${encodeURIComponent(folderCandidate)}`;
                return {
                    status: 'ok',
                    scope: 'album',
                    owner: 'public-album',
                    playlistId: folderCandidate,
                    name: String(configHit?.name || rawName || folderCandidate),
                    cover,
                    isPublic: true,
                    tracks: folderTracks,
                };
            }
            // Fallback: album tag from musicIndex (for ID3-only albums)
            await reloadMusicIndexFromCacheIfStale().catch(() => undefined);
            const albumMatchKey = (rawName || folderCandidate).toLowerCase();
            const matchedByTag = musicIndex.filter(
                (t: any) => String(t?.album || '').trim().toLowerCase() === albumMatchKey,
            );
            if (matchedByTag.length > 0) {
                const hydrated = await hydratePlaylistTracks(matchedByTag);
                return {
                    status: 'ok',
                    scope: 'album',
                    owner: 'public-album',
                    playlistId: rawName || folderCandidate,
                    name: rawName || folderCandidate,
                    cover: hydrated[0]?.hasCover && hydrated[0]?.trackId
                        ? `/api/share/cover/${encodeURIComponent(hydrated[0].trackId)}`
                        : null,
                    isPublic: true,
                    tracks: hydrated,
                };
            }
            return { status: 'not_found' };
        }

        // 4. Public folder playlists (owner public / montify / empty OR Playlists/... prefix)
        const isPublicOwner = !rawOwner || rawOwner === 'public' || rawOwner === 'montify' || rawPid.startsWith('Playlists/');
        if (rawScope === 'public' || (rawScope !== 'user' && isPublicOwner)) {
            const cfg = await loadSuggestionsConfig().catch(() => null);
            let folderCandidate = rawPid.replace(/^Playlists\//, '');
            const configHit = (cfg?.customDailyPlaylists || []).find(
                (c: any) =>
                    String(c.id || '').startsWith('Playlists/') &&
                    (c.id === rawPid || c.id === `Playlists/${folderCandidate}` || c.name === rawPid || c.name === rawName),
            );
            if (configHit) {
                folderCandidate = String(configHit.id).replace(/^Playlists\//, '');
            }
            const folderTracks = await readFolderTracks(playlistsDir, 'Playlists', folderCandidate);
            if (folderTracks !== null) {
                const cover = configHit?.coverPath
                    ? `/api/cover?file=${encodeURIComponent(configHit.coverPath)}`
                    : `/api/playlist/cover/public/${encodeURIComponent(folderCandidate)}`;
                return {
                    status: 'ok',
                    scope: 'public',
                    owner: 'public',
                    playlistId: folderCandidate,
                    name: String(configHit?.name || rawName || folderCandidate),
                    cover,
                    isPublic: true,
                    tracks: folderTracks,
                };
            }
            // Fallback to curated daily playlist if matched by curatorId / id / name
            const dailyHit = await resolveDailyPlaylistTracks(store, () => musicIndex, rawPid || rawName).catch(() => null);
            if (dailyHit) {
                const plMeta = dailyHit.playlist as Record<string, any>;
                const curatorId = String(plMeta.curatorId || '').trim() || undefined;
                const pid = curatorId || String(plMeta.id || rawPid);
                const hydrated = await hydratePlaylistTracks(dailyHit.tracks || []);
                return {
                    status: 'ok',
                    scope: 'public',
                    owner: 'khime-daily',
                    playlistId: pid,
                    curatorId,
                    name: String(plMeta.name || rawName || pid),
                    description: typeof plMeta.description === 'string' ? plMeta.description : undefined,
                    cover: curatorId
                        ? `/api/playlist/cover/curated/${encodeURIComponent(curatorId)}`
                        : plMeta.coverPath
                          ? `/api/cover?file=${encodeURIComponent(String(plMeta.coverPath))}`
                          : null,
                    isPublic: true,
                    tracks: hydrated,
                };
            }
            return { status: 'not_found' };
        }

        // 5. User-owned playlists
        if (rawOwner) {
            const ownerRow = await resolveUserRowByIdentifier(store, rawOwner).catch(() => null);
            if (!ownerRow) return { status: 'not_found' };
            const playlists = Array.isArray(ownerRow.playlists) ? (ownerRow.playlists as Record<string, any>[]) : [];
            const foundPl = playlists.find(
                (p) =>
                    String(p?.id || '') === rawPid ||
                    String(p?.name || '') === rawPid ||
                    (rawName && String(p?.name || '') === rawName),
            );
            if (!foundPl) return { status: 'not_found' };

            const isOwnerOrAdmin =
                Boolean(params.isAdmin) ||
                (Boolean(params.viewerUsername) &&
                    String(params.viewerUsername).toLowerCase() === String(ownerRow.username || '').toLowerCase());
            if (!foundPl.isPublic && !isOwnerOrAdmin && !params.allowPrivateUnlisted) {
                return { status: 'forbidden' };
            }

            const publicOwner = safePublicUsername(ownerRow.profile as Record<string, unknown>, ownerRow.username);
            const pid = String(foundPl.id || foundPl.name || rawPid);
            const hydrated = await hydratePlaylistTracks(Array.isArray(foundPl.tracks) ? foundPl.tracks : []);
            const cover = foundPl.cover
                ? String(foundPl.cover)
                : `/api/playlist/cover/${encodeURIComponent(publicOwner)}/${encodeURIComponent(pid)}`;

            return {
                status: 'ok',
                scope: 'user',
                owner: publicOwner,
                playlistId: pid,
                name: String(foundPl.name || pid),
                cover,
                isPublic: Boolean(foundPl.isPublic),
                tracks: hydrated,
            };
        }

        return { status: 'not_found' };
    };

    registerShareRoutes(app, {
        store,
        storageDir,
        authenticate,
        getAuthUser: (req) => getRequestUser(req),
        getMusicIndex: () => musicIndex,
        reloadMusicIndexFromCacheIfStale,
        lookupCatalogTrack,
        ensureTrackIdentity,
        buildPublicTrackPayload,
        resolvePlaylistForShare,
        resolvePlaylistShortCode: async (code: string) => {
            const { resolvePlaylistShortLink } = await import('./lib/services/playlistShortLinks');
            return resolvePlaylistShortLink(store, code);
        },
        resolveUserRowByIdentifier,
        resolveArtistUsername,
        safePublicUsername,
        publicStageName,
        isArtistUser,
        isProfilePublic,
        getArtistVerification,
        loadNamayehCatalog,
        loadPlaylistShareMap,
        savePlaylistShareMap,
    });

    // ---------------------------------------------------------------------
    // User track uploads — surfaced inside Khime as the "Users-Musics"
    // public playlist. The endpoint enforces a daily upload limit per user
    // and writes the file into Playlists/Users-Musics so the existing public
    // playlists endpoint picks it up automatically. Filify is intentionally
    // not exposed in the UI — users only see this clean upload flow.
    // ---------------------------------------------------------------------
    const DAILY_UPLOAD_LIMIT = Number(process.env.UPLOAD_DAILY_LIMIT || 5);
    const MAX_UPLOAD_BYTES = Number(process.env.UPLOAD_MAX_BYTES || 50 * 1024 * 1024);
    const USERS_MUSICS_DIR_NAME = 'Users-Musics';
    const usersMusicsDir = path.join(playlistsDir, USERS_MUSICS_DIR_NAME);
    fs.mkdirSync(usersMusicsDir, { recursive: true });

    const allowedAudioExts = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];
    const sanitizeFileName = (raw: string): string =>
        raw
            .replace(/[\\/]/g, '_')
            .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF\u0750-\u077F\s]/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);

    const trackUploadTempDir = path.join(__dirname, 'uploads', 'tracks-temp');
    fs.mkdirSync(trackUploadTempDir, { recursive: true });
    const trackUpload = multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => cb(null, trackUploadTempDir),
            filename: (_req, file, cb) => cb(null, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(file.originalname)}`),
        }),
        limits: { fileSize: MAX_UPLOAD_BYTES },
    });

    type UploadLogEntry = {
        username: string;
        displayName: string;
        fileName: string;
        originalName: string;
        title: string;
        artist: string;
        album: string;
        duration: number;
        sizeBytes: number;
        path: string;
        uploadedAt: number;
    };
    type UploadLogShape = {
        uploads: UploadLogEntry[];
        byDate: Record<string, Record<string, number>>;
    };

    const emptyUploadLog = (): UploadLogShape => ({ uploads: [], byDate: {} });

    const pruneByDate = (byDate: UploadLogShape['byDate']) => {
        const keep = new Set<string>();
        const today = new Date();
        for (let i = 0; i < 35; i++) {
            const d = new Date(today);
            d.setUTCDate(today.getUTCDate() - i);
            keep.add(d.toISOString().slice(0, 10));
        }
        Object.keys(byDate).forEach((k) => { if (!keep.has(k)) delete byDate[k]; });
    };

    const loadUploadLog = async (): Promise<UploadLogShape> => {
        const log = (await store.loadAppDocument<UploadLogShape>('upload_log')) || emptyUploadLog();
        if (!log.uploads) log.uploads = [];
        if (!log.byDate) log.byDate = {};
        return log;
    };
    const saveUploadLog = async (log: UploadLogShape): Promise<void> => {
        log.uploads = log.uploads.slice(0, 500);
        pruneByDate(log.byDate);
        await store.saveAppDocument('upload_log', log);
    };

    app.get('/api/uploads/quota', authenticate, async (req, res) => {
        try {
            const username = getRequestUser(req)?.username || '';
            if (!username) return res.status(401).json({ error: 'unauthorized' });
            const log = await loadUploadLog();
            const today = todayKey();
            const used = log.byDate?.[today]?.[username] || 0;
            res.json({
                used,
                limit: DAILY_UPLOAD_LIMIT,
                remaining: Math.max(0, DAILY_UPLOAD_LIMIT - used),
                resetsAt: new Date(`${today}T23:59:59Z`).toISOString(),
                maxBytes: MAX_UPLOAD_BYTES,
            });
        } catch (err: any) {
            console.error('[uploads/quota]', err);
            res.status(500).json({ error: 'Failed to read quota' });
        }
    });

    app.post('/api/uploads/track', authenticate, trackUpload.single('file'), async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const file = req.file as Express.Multer.File | undefined;

        if (!file) return res.status(400).json({ error: 'no_file' });

        const uploadRow = await store.getUserRow(username);
        const uploadProfile = (uploadRow?.profile || {}) as Record<string, unknown>;
        if (!isArtistUser(uploadProfile) && !getRequestAdmin(req)) {
            fs.existsSync(file.path) && fs.unlinkSync(file.path);
            return res.status(403).json({ error: 'artist_required' });
        }

        try {
            const ext = path.extname(file.originalname).toLowerCase();
            if (!allowedAudioExts.includes(ext)) {
                fs.existsSync(file.path) && fs.unlinkSync(file.path);
                return res.status(400).json({ error: 'invalid_format', allowed: allowedAudioExts });
            }

            const log = await loadUploadLog();
            const today = todayKey();
            const currentCount = log.byDate?.[today]?.[username] || 0;

            if (currentCount >= DAILY_UPLOAD_LIMIT) {
                fs.existsSync(file.path) && fs.unlinkSync(file.path);
                return res.status(429).json({
                    error: 'daily_limit_reached',
                    used: currentCount,
                    limit: DAILY_UPLOAD_LIMIT,
                });
            }

            // Move file to Users-Musics playlist directory
            const baseName = sanitizeFileName(path.basename(file.originalname, ext)) || 'track';
            const stamp = Date.now().toString(36);
            const finalName = `${stamp}_${username}_${baseName}${ext}`;
            const destPath = path.join(usersMusicsDir, finalName);
            safeRenameSync(file.path, destPath);

            // Pull metadata from the file & extract compressed .cover.webp sidecar if embedded art exists
            const extractedSidecar = await ensureOptimizedTrackSidecarFromAudio(destPath).catch(() => false);
            let title = baseName;
            let artist = 'Unknown Artist';
            let album = 'Users Musics';
            let duration = 0;
            let hasCover = extractedSidecar;
            try {
                const m = await parseFile(destPath);
                title = m.common.title || baseName;
                artist = m.common.artist || 'Unknown Artist';
                album = m.common.album || 'Users Musics';
                duration = m.format.duration || 0;
                hasCover = extractedSidecar || !!m.common.picture?.[0];
            } catch (e) {
                // Metadata read may fail for some formats; carry on with defaults.
            }

            const stats = fs.statSync(destPath);
            const relativePath = `Playlists/${USERS_MUSICS_DIR_NAME}/${finalName}`;

            // Add the track to the in-memory music index so it surfaces in search,
            // public playlists, and Telpat sessions without a full rescan.
            const trackEntry: any = {
                name: finalName,
                path: relativePath,
                title,
                artist,
                album,
                duration,
                hasCover,
                genres: ['Users Musics'],
                category: 'User Upload',
                modified: stats.mtimeMs,
                size: stats.size,
                uploadedBy: username,
            };
            await syncArtistsForSingleTrack(store, trackEntry);
            musicIndex.push(trackEntry);
            rebuildMusicIndexPathMap();

            // Update upload log + per-day counter
            log.byDate[today] = log.byDate[today] || {};
            log.byDate[today][username] = currentCount + 1;
            const displayName = (await store.getUserRow(username))?.profile?.displayName as string || username;
            log.uploads.unshift({
                username,
                displayName,
                fileName: finalName,
                originalName: file.originalname,
                title,
                artist,
                album,
                duration,
                sizeBytes: stats.size,
                path: relativePath,
                uploadedAt: Date.now(),
            });
            await saveUploadLog(log);

            const userRow = await store.getUserRow(username);
            if (userRow) {
                const playlists = userRow.playlists as any[];
                appendTrackToUploadedPlaylist(playlists, username, trackEntry);
                userRow.playlists = playlists;
                await store.saveUserRow(userRow);
            }

            void logActivity(req, 'upload_track', {
                fileName: finalName,
                originalName: file.originalname,
                title,
                artist,
                sizeBytes: stats.size,
            });

            void notifyFollowersOfNewRelease({
                store,
                getMusicIndex: () => musicIndex as unknown as TrackMeta[],
                uploaderUsername: username,
                track: trackEntry,
                emitSync: (event) => {
                    if (Array.isArray(event.usernames)) {
                        for (const uname of event.usernames) {
                            io.to(`user-playback:${uname}`).emit('notification:new', { notification: event.notification });
                            io.to(`user-playback:${uname}`).emit('notifications:sync', { at: Date.now() });
                        }
                    }
                },
            }).catch((err) => console.warn('[artist-release-notify]', err));

            res.json({
                success: true,
                track: trackEntry,
                uploadedPlaylistId: UPLOADED_MUSICS_PLAYLIST_ID,
                used: currentCount + 1,
                remaining: Math.max(0, DAILY_UPLOAD_LIMIT - (currentCount + 1)),
                limit: DAILY_UPLOAD_LIMIT,
                maxBytes: MAX_UPLOAD_BYTES,
            });
        } catch (err: any) {
            try { file && fs.existsSync(file.path) && fs.unlinkSync(file.path); } catch {}
            console.error('[uploads/track]', err);
            res.status(500).json({ error: 'upload_failed', message: err.message });
        }
    });

    app.get('/api/admin/uploads', adminAuthenticate, async (_req, res) => {
        try {
            const log = await loadUploadLog();
            res.json({
                uploads: log.uploads,
                byDate: log.byDate,
                dailyLimit: DAILY_UPLOAD_LIMIT,
                maxBytes: MAX_UPLOAD_BYTES,
            });
        } catch (err: any) {
            console.error('[admin/uploads]', err);
            res.status(500).json({ error: 'Failed to read upload log' });
        }
    });

    const adminUploadedCoverUpload = multer({ dest: path.join(os.tmpdir(), 'khime-uploaded-covers') });

    app.post(
        '/api/admin/uploads/:fileName/cover',
        adminAuthenticate,
        adminUploadedCoverUpload.single('file'),
        async (req, res) => {
            const fileName = path.basename(String(req.params.fileName || ''));
            const file = req.file;
            if (!fileName || !file) return res.status(400).json({ error: 'file_required' });

            const ext = path.extname(String(file.originalname || '')).toLowerCase();
            const ok = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext);
            if (!ok) {
                try { if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
                return res.status(400).json({ error: 'invalid_image' });
            }

            const audioPath = path.join(usersMusicsDir, fileName);
            if (!fs.existsSync(audioPath) || fs.statSync(audioPath).isDirectory()) {
                try { if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
                return res.status(404).json({ error: 'not_found' });
            }

            try {
                const opt = await writeOptimizedTrackSidecar(audioPath, file.path);
                try { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch { /* ignore */ }
                if (canEmbedMetadataInFile(audioPath)) {
                    try {
                        await embedTrackCoverInFile(audioPath, opt.result.embedJpegBuffer, '.jpg');
                    } catch (embedErr) {
                        console.warn('[admin/uploads/cover] non-fatal embed cover failed, sidecar active:', embedErr);
                    }
                }
                const relativePath = `Playlists/${USERS_MUSICS_DIR_NAME}/${fileName}`;
                const coverBust = Date.now();
                await setTrackOverride(store, relativePath, { hasCover: true, coverBust });
                const track = await indexSingleTrackFromFile(audioPath, relativePath);
                (track as Record<string, unknown>).hasCover = true;
                (track as Record<string, unknown>).coverBust = coverBust;
                const cache = await loadMusicIndexCache();
                const st = fs.statSync(audioPath);
                cache.tracks[relativePath] = { size: st.size, modified: st.mtimeMs, track };
                cache.updatedAt = Date.now();
                saveMusicIndexCache(cache);
                const idx = musicIndex.findIndex((t: any) => t.path === relativePath);
                if (idx >= 0) musicIndex[idx] = track;
                else musicIndex.push(track);
                rebuildMusicIndexPathMap();
                void logActivity(req, 'admin_upload_set_cover', { fileName });
                res.json({ success: true, track, hasCover: true, coverBust });
            } catch (err: any) {
                console.error('[admin/uploads/cover]', err);
                try { if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
                res.status(500).json({ error: 'cover_upload_failed' });
            }
        },
    );

    app.delete('/api/admin/uploads/:fileName', adminAuthenticate, async (req, res) => {
        try {
            const fileName = path.basename(req.params.fileName);
            const filePath = path.join(usersMusicsDir, fileName);
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

            const log = await loadUploadLog();
            const removed = log.uploads.find((u) => u.fileName === fileName);
            log.uploads = log.uploads.filter((u) => u.fileName !== fileName);
            await saveUploadLog(log);

            const relativePath = `Playlists/${USERS_MUSICS_DIR_NAME}/${fileName}`;
            await purgeDeletedTrackFromSystem(store, relativePath, musicIndexPurgeDeps);

            void logActivity(req, 'admin_upload_delete', { fileName });
            res.json({ success: true });
        } catch (err: any) {
            console.error('[admin/uploads/delete]', err);
            res.status(500).json({ error: 'delete_failed' });
        }
    });

    // Admin API
    const isAdmin = (req: express.Request) => {
        return !!getRequestAdmin(req);
    };
    
    const isOwner = (req: express.Request) => {
        return getRequestAdmin(req)?.role === 'owner';
    };

    app.get('/api/admin/lyrics-count', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const doc = await loadLyricsDoc();
            res.json({ totalEntries: Object.keys(doc.entries || {}).length });
        } catch (e) {
            console.error('[admin/lyrics-count]', e);
            res.status(500).json({ error: 'lyrics_count_failed' });
        }
    });

    app.get('/api/admin/lyrics-settings', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const settings = await loadLyricsSettingsDoc();
            const stats = await store.loadLyricsFetchStats();
            const recentLogs = await store.listLyricsFetchLogs(20);
            const doc = await loadLyricsDoc();
            res.json({
                settings,
                stats,
                recentLogs,
                storedLyricsCount: Object.keys(doc.entries || {}).length,
                defaults: DEFAULT_LYRICS_SETTINGS(),
            });
        } catch (e) {
            console.error('[admin/lyrics-settings GET]', e);
            res.status(500).json({ error: 'lyrics_settings_load_failed' });
        }
    });

    app.put('/api/admin/lyrics-settings', express.json(), async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const body = (req.body || {}) as Partial<LyricsSettingsDoc>;
        try {
            const current = await loadLyricsSettingsDoc();
            const merged = mergeLyricsSettings({ ...current, ...body });
            const validationErr = validateLyricsRoutes(merged.lyricsRoutes);
            if (validationErr) return res.status(400).json({ error: validationErr });
            await store.saveAppDocument('lyrics_settings', merged);
            res.json({ success: true, settings: merged });
        } catch (e) {
            console.error('[admin/lyrics-settings PUT]', e);
            res.status(500).json({ error: 'lyrics_settings_save_failed' });
        }
    });

    app.post('/api/admin/lyrics-settings/reset', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        try {
            const settings = DEFAULT_LYRICS_SETTINGS();
            await store.saveAppDocument('lyrics_settings', settings);
            res.json({ success: true, settings });
        } catch (e) {
            console.error('[admin/lyrics-settings reset]', e);
            res.status(500).json({ error: 'lyrics_settings_reset_failed' });
        }
    });

    app.post('/api/admin/lyrics-settings/test', express.json(), async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const trackName = String(req.body?.trackName || '').trim();
        const artistName = String(req.body?.artistName || '').trim();
        if (!trackName) return res.status(400).json({ error: 'trackName is required' });
        const adminUser = getRequestAdmin(req)?.username || 'unknown';
        try {
            const settings = await loadLyricsSettingsDoc();
            if (!settings.lyricsFetcherEnabled) {
                return res.status(400).json({
                    success: false,
                    error: 'Lyrics fetcher is disabled.',
                });
            }
            const validationErr = validateLyricsRoutes(settings.lyricsRoutes);
            if (validationErr) return res.status(400).json({ error: validationErr });

            const { vars, rendered, result, outcome } = await runLyricsProviderFetch({
                settings,
                trackName,
                artistName,
                username: adminUser,
                source: 'test',
            });

            res.json({
                success: result.status === 'success',
                status: result.status,
                routeLabel: outcome.routeLabel,
                durationMs: result.durationMs,
                exitCode: result.exitCode,
                resultCount: result.resultCount,
                stdoutPreview: result.stdoutPreview,
                stderrPreview: result.stderrPreview,
                errorMessage: result.errorMessage,
                url: vars.url,
                renderedCommand: maskSecretsInCommand(rendered),
                attempts: outcome.attempts.map((a) => ({
                    routeLabel: a.routeLabel,
                    attempt: a.attempt,
                    status: a.result.status,
                    durationMs: a.result.durationMs,
                    exitCode: a.result.exitCode,
                    resultCount: a.result.resultCount,
                    errorMessage: a.result.errorMessage,
                    renderedCommand: maskSecretsInCommand(a.renderedCommand),
                })),
            });
        } catch (e) {
            console.error('[admin/lyrics-settings test]', e);
            res.status(500).json({ error: 'lyrics_test_failed', message: String(e) });
        }
    });

    app.post('/api/admin/lyrics/generate-static', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        try {
            const { exec } = await import('child_process');
            exec('node scripts/generate-all-lyrics-pages.mjs', { cwd: process.cwd() }, (error, stdout, stderr) => {
                if (error) {
                    console.error('[generate-static] Error:', error);
                    return res.status(500).json({ success: false, error: error.message, stderr });
                }
                res.json({ success: true, stdout });
            });
        } catch (e) {
            console.error('[admin/lyrics/generate-static]', e);
            res.status(500).json({ success: false, error: 'Internal Server Error' });
        }
    });

    const clearDailySuggestionsCache = () => {
        for (const k of Object.keys(dailySuggestCache)) delete dailySuggestCache[k];
    };

    app.get('/api/admin/suggestions-config', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            if (musicIndex.length === 0) {
                await reloadMusicIndexFromCacheIfStale().catch(() => undefined);
            }
            const cfg = await loadSuggestionsConfig();
            const genreCounts: Record<string, number> = {};
            for (const t of musicIndex) {
                if (Array.isArray(t.genres)) {
                    for (const g of t.genres) {
                        const clean = String(g || '').trim();
                        if (clean) genreCounts[clean] = (genreCounts[clean] || 0) + 1;
                    }
                }
                const singleGenre = String((t as Record<string, unknown>).genre || '').trim();
                if (singleGenre) {
                    genreCounts[singleGenre] = (genreCounts[singleGenre] || 0) + 1;
                }
            }
            const regDoc = await store.loadAppDocument<{ names?: string[] } | null>('catalog_genre_registry').catch(() => null);
            if (Array.isArray(regDoc?.names)) {
                for (const name of regDoc.names) {
                    const clean = String(name || '').trim();
                    if (clean && !(clean in genreCounts)) genreCounts[clean] = 0;
                }
            }
            const catalogGenres = Object.entries(genreCounts)
                .map(([genre, count]) => ({ genre, count }))
                .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, 'fa'));
            const preview = await buildDailySuggestionsPayload(cfg);
            res.json({
                config: cfg,
                catalogGenres,
                preview,
                suggestionsMode: cfg.customDailyPlaylists.length > 0 ? 'custom' : 'auto',
                musicCatalogTracks: musicIndex.length,
            });
        } catch (e) {
            console.error('[admin/suggestions-config GET]', e);
            res.status(500).json({ error: 'Failed to load suggestions config' });
        }
    });

    const handleSaveSuggestionsConfig = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
        const body = (req.body || {}) as SuggestionsConfigDoc;
        try {
            const rawCfg = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            // Always bump so every API worker gets a new cache key after any admin save (cluster-safe).
            const nextBust = (Number(rawCfg.cacheBustNonce) || 0) + 1;
            const dailyTracksMin = Math.max(1, Math.min(200, Number(body.dailyTracksMin) || SUGGEST_TRACKS_MIN));
            let dailyTracksMax = Math.max(1, Math.min(200, Number(body.dailyTracksMax) || SUGGEST_TRACKS_MAX));
            if (dailyTracksMax < dailyTracksMin) dailyTracksMax = dailyTracksMin;
            const toSave: SuggestionsConfigDoc = {
                cacheBustNonce: nextBust,
                dailyRefreshMinutes: Math.max(5, Math.min(7 * 24 * 60, Number(body.dailyRefreshMinutes) || 24 * 60)),
                dailyPlaylistCount: Math.max(1, Math.min(50, Number(body.dailyPlaylistCount) || SUGGEST_PLAYLIST_COUNT)),
                dailyTracksMin,
                dailyTracksMax,
                dailyMinGenreTracks: Math.max(1, Math.min(500, Number(body.dailyMinGenreTracks) || SUGGEST_MIN_GENRE_TRACKS)),
                customDailyPlaylists: Array.isArray(body.customDailyPlaylists)
                    ? body.customDailyPlaylists
                          .filter((x) => x && String((x as CustomDailyPlaylistConfig).id || '').trim())
                          .map((x) => {
                              const pl = x as CustomDailyPlaylistConfig;
                              const id = String(pl.id || '').trim();
                              const name = String(pl.name || '').trim() || 'Playlist';
                              const genres = Array.isArray(pl.genres)
                                  ? pl.genres.map((g) => String(g).trim()).filter(Boolean)
                                  : [];
                              const paths = Array.isArray(pl.paths)
                                  ? pl.paths.map((p) => String(p).trim()).filter(Boolean)
                                  : undefined;
                              let trackCount: number | undefined;
                              if (pl.trackCount !== undefined && pl.trackCount !== null && Number.isFinite(Number(pl.trackCount))) {
                                  trackCount = Math.max(1, Math.min(200, Math.floor(Number(pl.trackCount))));
                              }
                              const trackMin =
                                  pl.trackMin !== undefined && pl.trackMin !== null
                                      ? Math.max(1, Math.min(200, Number(pl.trackMin)))
                                      : undefined;
                              const trackMax =
                                  pl.trackMax !== undefined && pl.trackMax !== null
                                      ? Math.max(1, Math.min(200, Number(pl.trackMax)))
                                      : undefined;
                              if (trackCount === undefined && trackMin !== undefined && trackMax !== undefined && trackMin === trackMax) {
                                  trackCount = trackMin;
                              }
                              const showOnHome = pl.showOnHome !== false;
                              const visible = pl.visible !== false;
                              const coverPath = pl.coverPath ? String(pl.coverPath).trim() : null;
                              const sortMode: CustomDailyPlaylistConfig['sortMode'] =
                                  pl.sortMode === 'newest' || pl.sortMode === 'oldest' || pl.sortMode === 'title' ? pl.sortMode : 'manual';
                              return { id, name, genres, paths, trackCount, trackMin, trackMax, sortMode, showOnHome, visible, coverPath };
                          })
                    : [],
            };
            await store.saveAppDocument('suggestions_config', toSave);
            clearDailySuggestionsCache();
            void syncAllUsersCuratedLibraryPlaylists().catch((err) =>
                console.error('[admin/suggestions-config] sync user libraries:', err),
            );
            void logActivity(req, 'Suggestions config', 'Admin updated daily suggestions configuration');
            res.json({ ok: true, config: await loadSuggestionsConfig() });
        } catch (e) {
            console.error('[admin/suggestions-config save]', e);
            res.status(500).json({ error: 'Failed to save suggestions config' });
        }
    };

    app.put('/api/admin/suggestions-config', handleSaveSuggestionsConfig);
    app.post('/api/admin/suggestions-config', handleSaveSuggestionsConfig);
    app.post('/api/admin/suggestions-config/save', handleSaveSuggestionsConfig);

    app.post('/api/admin/suggestions-config/refresh', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        try {
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const next: SuggestionsConfigDoc = {
                ...raw,
                cacheBustNonce: (Number(raw.cacheBustNonce) || 0) + 1,
            };
            await store.saveAppDocument('suggestions_config', next);
            clearDailySuggestionsCache();
            void logActivity(req, 'Suggestions refresh', 'Admin forced daily suggestions cache refresh');
            res.json({ ok: true, config: await loadSuggestionsConfig() });
        } catch (e) {
            console.error('[admin/suggestions-config/refresh]', e);
            res.status(500).json({ error: 'Failed to refresh suggestions' });
        }
    });

    const curatedCoversDir = path.join(storageDir, 'CuratedCovers');
    if (!fs.existsSync(curatedCoversDir)) fs.mkdirSync(curatedCoversDir, { recursive: true });

    const handlePlaylistCoverUpload = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const curatorId = String(req.params.id || req.query.id || req.body?.id || '').trim();
        console.log('[playlist-cover POST] curatorId:', curatorId, '| file:', req.file?.originalname, '| size:', req.file?.size);
        if (!curatorId || !req.file) { console.log('[playlist-cover POST] missing curatorId or file'); return res.status(400).json({ error: 'Missing data' }); }
        try {
            const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
            if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
                try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
                return res.status(400).json({ error: 'Invalid image type' });
            }
            const safe = String(curatorId).replace(/[^a-zA-Z0-9_-]/g, '_');
            const safeRe = safe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const oldRe = new RegExp(`^${safeRe}(-\\d+)?\\.(jpg|jpeg|png|webp)$`, 'i');
            try {
                for (const f of fs.readdirSync(curatedCoversDir)) {
                    if (oldRe.test(f)) {
                        try { fs.unlinkSync(path.join(curatedCoversDir, f)); } catch { /* ignore */ }
                    }
                }
            } catch { /* dir may not exist yet */ }
            const rel = `CuratedCovers/${safe}-${Date.now()}.webp`;
            const dest = path.join(storageDir, rel);
            const opt = await optimizeCollectionCover(req.file.path);
            await fs.promises.writeFile(dest, opt.buffer);
            try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch { /* ignore */ }
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const custom = Array.isArray(raw.customDailyPlaylists) ? raw.customDailyPlaylists : [];
            const idx = custom.findIndex((p) => String((p as CustomDailyPlaylistConfig).id) === curatorId);
            if (idx === -1) {
                console.log('[playlist-cover POST] draft/pendingSave cover stored, coverPath:', rel);
                return res.json({ ok: true, coverPath: rel, pendingSave: true });
            }
            const pl = custom[idx] as CustomDailyPlaylistConfig;
            custom[idx] = { ...pl, coverPath: rel };
            const nextBust = (Number(raw.cacheBustNonce) || 0) + 1;
            await store.saveAppDocument('suggestions_config', {
                ...raw,
                cacheBustNonce: nextBust,
                customDailyPlaylists: custom,
            });
            clearDailySuggestionsCache();
            console.log('[playlist-cover POST] done, coverPath:', rel);
            res.json({ ok: true, coverPath: rel });
        } catch (e) {
            try { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch { /* ignore */ }
            console.error('[admin/suggestions-cover POST]', e);
            res.status(500).json({ error: 'upload_failed' });
        }
    };

    app.post('/api/admin/suggestions-config/playlist-cover', upload.single('cover'), handlePlaylistCoverUpload);

    const handlePlaylistCoverDelete = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
        const curatorId = String(req.query.id || req.params.id || req.body?.id || '').trim();
        if (!curatorId) return res.status(400).json({ error: 'Missing id' });
        try {
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const custom = Array.isArray(raw.customDailyPlaylists) ? raw.customDailyPlaylists : [];
            const idx = custom.findIndex((p) => String((p as CustomDailyPlaylistConfig).id) === curatorId);
            if (idx === -1) {
                return res.json({ ok: true, pendingSave: true });
            }
            const pl = custom[idx] as CustomDailyPlaylistConfig;
            if (pl.coverPath) {
                const full = resolveInsideStorage(storageDir, pl.coverPath);
                if (full && fs.existsSync(full)) fs.unlinkSync(full);
            }
            custom[idx] = { ...pl, coverPath: null };
            const nextBust = (Number(raw.cacheBustNonce) || 0) + 1;
            await store.saveAppDocument('suggestions_config', {
                ...raw,
                cacheBustNonce: nextBust,
                customDailyPlaylists: custom,
            });
            clearDailySuggestionsCache();
            res.json({ ok: true });
        } catch (e) {
            console.error('[admin/suggestions-cover DELETE]', e);
            res.status(500).json({ error: 'delete_failed' });
        }
    };

    app.delete('/api/admin/suggestions-config/playlist-cover', handlePlaylistCoverDelete);
    app.delete('/api/admin/suggestions-config/playlist-cover/:id', handlePlaylistCoverDelete);
    app.post('/api/admin/suggestions-config/playlist-cover/delete', handlePlaylistCoverDelete);
    app.post('/api/admin/suggestions-config/playlist-cover/:id', upload.single('cover'), handlePlaylistCoverUpload);

    const handlePlaylistTrackMutation = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
        const playlistId = String(req.body?.playlistId || '').trim();
        const trackPath = String(req.body?.trackPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        const action = String(req.body?.action || '') as 'add' | 'remove';
        if (!playlistId || !trackPath || !['add', 'remove'].includes(action)) {
            return res.status(400).json({ error: 'playlistId, trackPath and action required' });
        }
        try {
            console.log('[playlist-track] action:', action, 'playlistId:', playlistId, 'trackPath:', trackPath);
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const playlists: CustomDailyPlaylistConfig[] = Array.isArray(raw.customDailyPlaylists)
                ? raw.customDailyPlaylists.map((p) => ({ ...(p as CustomDailyPlaylistConfig) }))
                : [];
            // Match by id; fall back to case-insensitive name
            let idx = playlists.findIndex((p) => String(p.id || '') === playlistId);
            if (idx === -1) {
                idx = playlists.findIndex(
                    (p) => String(p.name || '').toLowerCase() === playlistId.toLowerCase(),
                );
            }
            // Playlist exists on disk but not yet in DB — auto-create entry
            if (idx === -1) {
                const defaultName = playlistId.replace(/^(?:Playlists|Albums)\//, '');
                playlists.push({ id: playlistId, name: defaultName, paths: [], genres: [], visible: true, showOnHome: false } as any);
                idx = playlists.length - 1;
                console.log('[playlist-track] auto-created entry for:', playlistId);
            }
            const pl = playlists[idx] as any;
            const paths: string[] = Array.isArray(pl.paths) ? [...pl.paths] : [];
            if (action === 'add') {
                if (!paths.includes(trackPath)) paths.push(trackPath);
            } else {
                const i = paths.indexOf(trackPath);
                if (i !== -1) paths.splice(i, 1);
            }
            pl.paths = paths;
            playlists[idx] = pl;
            const nextBust = (Number(raw.cacheBustNonce) || 0) + 1;
            await store.saveAppDocument('suggestions_config', {
                ...raw,
                cacheBustNonce: nextBust,
                customDailyPlaylists: playlists,
            });
            clearDailySuggestionsCache();
            console.log('[playlist-track] saved, trackCount:', paths.length);
            res.json({ success: true, playlistId, trackCount: paths.length, action });
        } catch (e) {
            console.error('[playlist-track]', e);
            res.status(500).json({ error: 'toggle_failed' });
        }
    };
    app.patch('/api/admin/suggestions-config/playlist-track', handlePlaylistTrackMutation);
    app.post('/api/admin/suggestions-config/playlist-track', handlePlaylistTrackMutation);

    // Set the track ordering mode for a curated playlist: 'manual' | 'newest' | 'oldest'.
    const handlePlaylistSortMutation = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
        const playlistId = String(req.body?.playlistId || '').trim();
        const sortMode = String(req.body?.sortMode || '') as 'manual' | 'newest' | 'oldest' | 'title';
        if (!playlistId || !['manual', 'newest', 'oldest', 'title'].includes(sortMode)) {
            return res.status(400).json({ error: 'playlistId and sortMode (manual|newest|oldest|title) required' });
        }
        try {
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const playlists: CustomDailyPlaylistConfig[] = Array.isArray(raw.customDailyPlaylists)
                ? raw.customDailyPlaylists.map((p) => ({ ...(p as CustomDailyPlaylistConfig) }))
                : [];
            let idx = playlists.findIndex((p) => String(p.id || '') === playlistId);
            if (idx === -1) idx = playlists.findIndex((p) => String(p.name || '').toLowerCase() === playlistId.toLowerCase());
            if (idx === -1) {
                const defaultName = playlistId.replace(/^(?:Playlists|Albums)\//, '');
                playlists.push({ id: playlistId, name: defaultName, paths: [], genres: [], visible: true, showOnHome: false } as any);
                idx = playlists.length - 1;
            }
            (playlists[idx] as any).sortMode = sortMode;
            const nextBust = (Number(raw.cacheBustNonce) || 0) + 1;
            await store.saveAppDocument('suggestions_config', { ...raw, cacheBustNonce: nextBust, customDailyPlaylists: playlists });
            clearDailySuggestionsCache();
            res.json({ success: true, playlistId, sortMode });
        } catch (e) {
            console.error('[playlist-sort]', e);
            res.status(500).json({ error: 'sort_failed' });
        }
    };
    app.patch('/api/admin/suggestions-config/playlist-sort', handlePlaylistSortMutation);
    app.post('/api/admin/suggestions-config/playlist-sort', handlePlaylistSortMutation);

    // Replace the manual track order for a curated playlist. `paths` must be a permutation of
    // the playlist's existing tracks (any unknown paths are ignored, any missing are appended
    // so no track is silently dropped). Also forces sortMode to 'manual'.
    const handlePlaylistReorderMutation = async (req: express.Request, res: express.Response) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
        const playlistId = String(req.body?.playlistId || '').trim();
        const incoming = Array.isArray(req.body?.paths) ? req.body.paths : null;
        if (!playlistId || !incoming) {
            return res.status(400).json({ error: 'playlistId and paths[] required' });
        }
        const normalize = (p: unknown) => String(p || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        try {
            const raw = (await store.loadAppDocument<SuggestionsConfigDoc>('suggestions_config')) || {};
            const playlists: CustomDailyPlaylistConfig[] = Array.isArray(raw.customDailyPlaylists)
                ? raw.customDailyPlaylists.map((p) => ({ ...(p as CustomDailyPlaylistConfig) }))
                : [];
            let idx = playlists.findIndex((p) => String(p.id || '') === playlistId);
            if (idx === -1) idx = playlists.findIndex((p) => String(p.name || '').toLowerCase() === playlistId.toLowerCase());
            if (idx === -1) return res.status(404).json({ error: 'playlist_not_found' });
            const pl = playlists[idx] as any;
            const existing: string[] = Array.isArray(pl.paths) ? pl.paths.map(normalize) : [];
            const existingSet = new Set(existing);
            // Keep only paths that are genuinely in the playlist, preserving the new order...
            const seen = new Set<string>();
            const ordered = incoming.map(normalize).filter((p: string) => p && existingSet.has(p) && !seen.has(p) && seen.add(p));
            // ...then append any existing tracks the client omitted, so none are lost.
            for (const p of existing) if (!seen.has(p)) { ordered.push(p); seen.add(p); }
            pl.paths = ordered;
            pl.sortMode = 'manual';
            playlists[idx] = pl;
            const nextBust = (Number(raw.cacheBustNonce) || 0) + 1;
            await store.saveAppDocument('suggestions_config', { ...raw, cacheBustNonce: nextBust, customDailyPlaylists: playlists });
            clearDailySuggestionsCache();
            res.json({ success: true, playlistId, trackCount: ordered.length, sortMode: 'manual' });
        } catch (e) {
            console.error('[playlist-reorder]', e);
            res.status(500).json({ error: 'reorder_failed' });
        }
    };
    app.patch('/api/admin/suggestions-config/playlist-reorder', handlePlaylistReorderMutation);
    app.post('/api/admin/suggestions-config/playlist-reorder', handlePlaylistReorderMutation);

    app.get('/api/admin/system-stats', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const snap = await collectServerTelemetrySnapshot();
            res.json({
                memory: {
                    total: snap.mem.total,
                    free: snap.mem.free,
                    available: snap.mem.available,
                    used: snap.mem.processRss,
                    activeUsed: snap.mem.used,
                    usagePercent: snap.mem.usedPercent,
                },
                cpu: {
                    model: snap.cpu.model,
                    cores: snap.cpu.cores,
                    usagePercent: snap.cpu.currentLoad,
                },
                uptime: snap.uptimeSeconds,
                platform: os.platform(),
                release: os.release(),
            });
        } catch (err) {
            console.error('System stats error:', err);
            res.status(500).json({ error: 'Failed to fetch system stats' });
        }
    });

    app.get('/api/admin/monitoring', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const snapshot = await collectServerTelemetrySnapshot();
            res.json(snapshot);
        } catch (err) {
            console.error('Monitoring error:', err);
            res.status(500).json({ error: 'Failed to fetch monitoring stats' });
        }
    });

    app.post('/api/admin/monitoring/disk-rescan', adminAuthenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            await triggerDiskBreakdownScan(true);
            const snapshot = await collectServerTelemetrySnapshot();
            io.to('admin:monitoring').emit('admin:monitoring:snapshot', snapshot);
            res.json(snapshot);
        } catch (err) {
            console.error('Disk rescan error:', err);
            res.status(500).json({ error: 'Failed to rescan disk' });
        }
    });

    app.get('/api/admin/monitoring/stream', adminAuthenticate, async (req, res) => {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof (res as any).flushHeaders === 'function') {
            (res as any).flushHeaders();
        }

        let closed = false;
        let inFlight = false;
        const pushFrame = async () => {
            if (closed || inFlight) return;
            inFlight = true;
            try {
                const snap = await collectServerTelemetrySnapshot();
                if (!closed) {
                    res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
                }
            } catch {
                /* ignore frame failure */
            } finally {
                inFlight = false;
            }
        };

        await pushFrame();
        const timer = setInterval(() => {
            void pushFrame();
        }, 1000);
        const unsub = onActiveStreamsChanged(() => {
            void pushFrame();
        });

        req.on('close', () => {
            closed = true;
            clearInterval(timer);
            unsub();
            try {
                res.end();
            } catch {
                /* ignore */
            }
        });
    });

    app.get('/api/admin/online-users', (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        const device = String(req.query.device || 'all');
        void getActiveNow(store, {
            device: (['web', 'ios', 'android', 'unknown', 'all'].includes(device)
                ? device
                : 'all') as any,
        })
            .then((data) => {
                res.json({
                    users: data.users.map((u) => ({
                        username: u.username,
                        id: u.username,
                        lastSeenAt: u.lastSeenAt,
                        device: u.device,
                        isPlaying: u.isPlaying,
                        trackPath: u.trackPath,
                        trackTitle: u.trackTitle,
                        trackArtist: u.trackArtist,
                    })),
                    playing: data.playing,
                    count: data.count,
                    playingCount: data.playingCount,
                    byDevice: data.byDevice,
                    note: `فعال در ${Math.round(data.windowMs / 60000)} دقیقهٔ اخیر`,
                });
            })
            .catch((e) => {
                console.error('[admin/online-users]', e);
                res.json({ users: [], count: 0, note: 'presence_unavailable' });
            });
    });

    // Public: file manager no longer exposes the FM password (use POST /api/file-manager/unlock with session).
    app.get('/api/public/config', (_req, res) => {
        res.json({
            fileManagerRequiresUnlock: true,
        });
    });

    // Admin: Get Config
    app.get('/api/admin/config', adminAuthenticate, (req, res) => {
        res.json({ 
            fmPasswordConfigured: !!String(store.appConfig.fmPassword || '').trim(),
            referralCodes: store.appConfig.referralCodes,
            expiredReferralCodes: store.appConfig.expiredReferralCodes,
        });
    });


    // Admin: Update FM Password
    app.post('/api/admin/update-fm-password', ownerAuthenticate, async (req, res) => {
        const { newPassword } = req.body;
        if (!newPassword || typeof newPassword !== 'string') {
            return res.status(400).json({ error: 'New password required' });
        }
        if (!hasStrongPassword(newPassword)) {
            return res.status(400).json({
                error: `Weak password. Use at least ${PASSWORD_MIN_LEN} chars including upper/lowercase and number.`,
            });
        }
        store.appConfig.fmPassword = await hashFmPassword(newPassword);
        await store.saveAppConfigAsync();
        void logActivity(req, 'Update FM Password', 'Admin updated file manager password');
        res.json({ success: true });
    });


    app.post('/api/admin/music-reindex', (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        if (API_SCOPE !== 'all' && API_SCOPE !== 'montify') {
            return res.status(400).json({ error: 'Music index not available in this process scope' });
        }
        if (process.env.MONTIBOX_SKIP_MUSIC_INDEX === '1') {
            return res.status(400).json({ error: 'Music indexing disabled (MONTIBOX_SKIP_MUSIC_INDEX=1)' });
        }
        if (musicIndexer.isIndexing) {
            return res.status(409).json({ error: 'Index already running' });
        }
        void indexMusic({ quiet: false }).catch((e) => console.error('[MusicIndex] Admin reindex crashed:', e));
        void logActivity(req, 'music_reindex_requested', {});
        res.json({ success: true, started: true });
    });

    const catalogSanitizeFileName = (raw: string): string =>
        raw
            .replace(/[\\/]/g, '_')
            .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF\u0750-\u077F\s]/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);

    app.post('/api/user/listen-duration', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const body = (req.body || {}) as {
            songId?: string;
            duration?: number;
            eventId?: string;
            eventType?: 'heartbeat' | 'play' | 'complete' | 'skip';
            trackDurationSec?: number;
            positionSec?: number;
            dataSaver?: boolean;
            artist?: string;
        };
        const songId = String(body.songId || '').trim();
        const duration = Number(body.duration);
        const validTypes = new Set(['heartbeat', 'play', 'complete', 'skip']);
        const eventType = body.eventType && validTypes.has(body.eventType) ? body.eventType : 'heartbeat';
        if (!songId) return res.status(400).json({ error: 'songId required' });
        if (eventType === 'heartbeat' && (!Number.isFinite(duration) || duration <= 0)) {
            return res.status(400).json({ error: 'invalid duration' });
        }
        const safeDelta = Number.isFinite(duration) && duration > 0 ? duration : 0;
        const safeTrackDur = Number.isFinite(Number(body.trackDurationSec)) ? Number(body.trackDurationSec) : undefined;
        await updateListeningDuration(username, songId, safeDelta, {
            eventId: typeof body.eventId === 'string' ? body.eventId : undefined,
            eventType,
            trackDurationSec: safeTrackDur,
            artist: typeof body.artist === 'string' ? body.artist : undefined,
        });
        const detected = detectClientDevice(req);
        const clientHdr = String(req.get('X-Khime-Client') || '').toLowerCase();
        const deepDevice: 'mobile' | 'desktop' | 'pwa' =
            clientHdr === 'pwa' ? 'pwa'
            : detected === 'ios' || detected === 'android' ? 'mobile'
            : 'desktop';
        void recordDeepListenEvent(store, {
            songId,
            artist: typeof body.artist === 'string' ? body.artist : undefined,
            eventType,
            deltaSeconds: safeDelta,
            positionSec: Number.isFinite(Number(body.positionSec)) ? Number(body.positionSec) : undefined,
            durationSec: safeTrackDur,
            device: deepDevice,
            dataSaver: body.dataSaver === true,
        }).catch(() => undefined);
        res.json({ success: true });
    });

    app.get('/api/user/playback-progress', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const username = getRequestUser(req)?.username || '';
            if (!username) return res.status(401).json({ error: 'unauthorized' });
            const doc = await loadLongTrackProgressDoc(store, username);
            res.json({ entries: doc.entries, updatedAt: doc.updatedAt });
        } catch (err) {
            console.error('[playback-progress GET]', err);
            res.status(500).json({ error: 'playback_progress_load_failed' });
        }
    });

    app.put('/api/user/playback-progress', authenticate, async (req, res) => {
        try {
            const username = getRequestUser(req)?.username || '';
            if (!username) return res.status(401).json({ error: 'unauthorized' });
            const result = await upsertLongTrackProgress(store, username, req.body);
            if (result.entry) {
                void recordDeepListenEvent(store, {
                    songId: result.entry.path,
                    artist: result.entry.artist,
                    eventType: 'heartbeat',
                    positionSec: result.entry.positionSec,
                    durationSec: result.entry.durationSec,
                }).catch(() => undefined);
            }
            res.json({ success: true, ...result });
        } catch (err) {
            console.error('[playback-progress PUT]', err);
            res.status(500).json({ error: 'playback_progress_save_failed' });
        }
    });

    app.delete('/api/user/playback-progress/:key', authenticate, async (req, res) => {
        try {
            const username = getRequestUser(req)?.username || '';
            if (!username) return res.status(401).json({ error: 'unauthorized' });
            const key = String(req.params.key || '').trim();
            if (!key) return res.status(400).json({ error: 'key_required' });
            const deleted = await deleteLongTrackProgress(store, username, key);
            res.json({ success: true, deleted });
        } catch (err) {
            console.error('[playback-progress DELETE]', err);
            res.status(500).json({ error: 'playback_progress_delete_failed' });
        }
    });

    app.get('/api/admin/request-metrics', adminAuthenticate, async (req, res) => {
        const days = Math.max(1, Math.min(90, Number(req.query.days) || 14));
        const summary = await summarizeRequestMetrics(store, days);
        res.json(summary);
    });

    let eitaaBotService: EitaaBotConfigService | undefined;

    registerCatalogAdminRoutes(app, {
        store,
        storageDir,
        playlistsDir,
        albumsDir,
        usersMusicsDirName: 'Users-Musics',
        allowedAudioExts: ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'],
        sanitizeFileName: catalogSanitizeFileName,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        setMusicIndex: (tracks) => {
            musicIndex = tracks;
        },
        rebuildMusicIndexPathMap,
        loadMusicIndexCache,
        saveMusicIndexCache,
        lookupTrackByPath: (p) => lookupMusicIndexByRelativePath(p),
        scheduleMusicIndexSoon,
        indexSingleTrackFromFile,
        getEitaaBot: () => eitaaBotService,
        onCatalogPublished: () => {
            browseInitCache = null;
        },
        emitSync: (event) => {
            if (event.type === 'sync') {
                io.emit('notifications:sync', { at: Date.now() });
                return;
            }
            if (Array.isArray(event.usernames)) {
                for (const uname of event.usernames) {
                    io.to(`user-playback:${uname}`).emit('notification:new', { notification: event.notification });
                    io.to(`user-playback:${uname}`).emit('notifications:sync', { at: Date.now() });
                }
                return;
            }
            io.emit('notifications:sync', { at: Date.now() });
        },
    });

    registerNamayehRoutes(app, {
        store,
        storageDir,
        allowedAudioExts: ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'],
        usersMusicsDirName: 'Users-Musics',
        sanitizeFileName: catalogSanitizeFileName,
        authenticate,
        getMusicIndex: () => musicIndex,
        rebuildMusicIndexPathMap,
        appendTrackToUploadedPlaylist,
        ensureUploadedMusicsPlaylist,
        onArtistTrackPublished: (uploaderUsername, trackEntry) => {
            void notifyFollowersOfNewRelease({
                store,
                getMusicIndex: () => musicIndex as unknown as TrackMeta[],
                uploaderUsername,
                track: {
                    path: String(trackEntry.path || ''),
                    title: typeof trackEntry.title === 'string' ? trackEntry.title : undefined,
                    name: typeof trackEntry.name === 'string' ? trackEntry.name : undefined,
                    artist: typeof trackEntry.artist === 'string' ? trackEntry.artist : undefined,
                    hasCover: Boolean(trackEntry.hasCover),
                    slug: typeof trackEntry.slug === 'string' ? trackEntry.slug : undefined,
                },
                emitSync: (event) => {
                    if (Array.isArray(event.usernames)) {
                        for (const uname of event.usernames) {
                            io.to(`user-playback:${uname}`).emit('notification:new', { notification: event.notification });
                            io.to(`user-playback:${uname}`).emit('notifications:sync', { at: Date.now() });
                        }
                    }
                },
            }).catch((err) => console.warn('[artist-release-notify]', err));
        },
    });

    registerAdminArtistRoutes(app, {
        store,
        adminAuthenticate,
        adminUsername: (req) => getRequestAdmin(req)?.username || 'unknown',
        platformAdminUsernames: async () => (await getAdminUsers()).map((a) => a.username),
        storageDir,
        usersMusicsDirName: 'Users-Musics',
        allowedAudioExts: ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'],
        sanitizeFileName: catalogSanitizeFileName,
        getMusicIndex: () => musicIndex,
        setMusicIndex: (tracks) => {
            musicIndex = tracks;
        },
        rebuildMusicIndexPathMap,
        loadMusicIndexCache,
        saveMusicIndexCache,
        indexSingleTrackFromFile,
        scheduleMusicIndexSoon,
        loadLyricsDoc,
    });

    registerManagerRoutes(app, {
        store,
        storageDir,
        getMusicIndex: () => musicIndex,
        setMusicIndex: (tracks) => {
            musicIndex = tracks;
        },
        rebuildMusicIndexPathMap,
        loadMusicIndexCache,
        saveMusicIndexCache,
        scheduleMusicIndexSoon,
        loadLyricsDoc,
        mutateLyricsDoc: ((mutator: any) => mutateSharedLyricsDoc(store, mutator)) as any,
        invalidateLyricsDocCache,
    });

    registerAdminManagerRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        scheduleMusicIndexSoon,
    });

    registerAdminNamayehRoutes(app, {
        store,
        storageDir,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
    });

    registerUserReportRoutes(app, { store, authenticate });

    registerAdminUserReportsRoutes(app, {
        store,
        adminAuthenticate,
    });

    registerAdminBackupRoutes(app, {
        adminAuthenticate,
        ownerAuthenticate,
        logActivity,
    });
    startMongoBackupScheduler();

    const backupPlatform = new BackupPlatformService({
        store,
        storageDir,
    });
    backupPlatform.startScheduler();
    const verifyOwnerPassword = async (candidate: string): Promise<boolean> => {
        const raw = String(candidate || '');
        if (!raw) return false;
        const envPass = String(process.env.ADMIN_PASSWORD || '');
        if (envPass) {
            const a = Buffer.from(raw, 'utf8');
            const b = Buffer.from(envPass, 'utf8');
            if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
        }
        const admins = await getAdminUsers();
        const owners = admins.filter((a) => a.role === 'owner');
        for (const owner of owners) {
            if (await bcrypt.compare(raw, owner.passwordHash)) return true;
        }
        return false;
    };
    registerBackupPlatformRoutes(app, {
        backupPlatform,
        ownerAuthenticate,
        verifyOwnerPassword,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });
    registerBehaviorAnalyticsRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
    });

    let khimebanRef: KhimebanService | null = null;
    const telegramBot = new TelegramBotService({
        store,
        storageDir,
        backupPlatform,
        getMusicIndex: () => musicIndex,
        indexSingleTrackFromFile,
        getKhimebanDigest: async () => (khimebanRef ? khimebanRef.getQuickDigestText() : 'خیمه‌بان در حال راه‌اندازی است.'),
        runKhimebanAudit: async (role) => {
            if (!khimebanRef) return 'خیمه‌بان در حال راه‌اندازی است.';
            const res = await khimebanRef.runAudit(role, true);
            const lines = [
                `🧠 <b>گزارش هوشمند خیمه‌بان</b>`,
                '━━━━━━━━━━━━━━━━━━',
                res.summary,
            ];
            for (const rec of res.recommendations.filter((r) => r.status === 'open').slice(0, 4)) {
                lines.push(`\n• <b>${rec.title}</b>\n  ↳ ${rec.actionHint}`);
            }
            return lines.join('\n');
        },
        decideKhimebanAction: async (actionId, decision, actor) => {
            if (!khimebanRef) return { ok: false, text: 'خیمه‌بان در حال راه‌اندازی است.' };
            const res = await khimebanRef.decideAction(actionId, decision, actor);
            const icon = res.ok ? '✅' : '⚠️';
            const title = res.action?.title ? `\n<b>${res.action.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</b>` : '';
            return {
                ok: res.ok,
                text: `${icon} <b>تصمیم ثبت شد</b>${title}\n${res.message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`,
            };
        },
        onTrackIndexed: async (track, relPath) => {
            const existingIdx = musicIndex.findIndex((t) => t?.path === relPath);
            if (existingIdx >= 0) {
                musicIndex[existingIdx] = track;
            } else {
                musicIndex.unshift(track);
            }
            // Keep tracks belonging to the same artist & album ordered by disc/Track number
            const hasAlbum = Boolean(String((track as any)?.album || '').trim() || String((track as any)?.albumEn || '').trim());
            if (hasAlbum) {
                const matchesGroup = (t: any) => Boolean(t && sameArtistAlbumGroup(t, track as any));
                const groupHasTrackNum = musicIndex.some(
                    (t: any) => matchesGroup(t) && parseTrackPosition(t).trackNo != null,
                );
                if (groupHasTrackNum) {
                    sortGroupSlotsInPlace(musicIndex, matchesGroup, compareByTrackOrder);
                }
            }
            rebuildMusicIndexPathMap();
            try {
                const cached = await loadMusicIndexCache();
                if (cached && cached.tracks && typeof cached.tracks === 'object') {
                    cached.tracks[relPath] = {
                        size: Number((track as any).size || 0),
                        modified: Number((track as any).modified || Date.now()),
                        track,
                    } as any;
                    cached.updatedAt = Date.now();
                    saveMusicIndexCache(cached);
                }
            } catch {
                // Best effort cache persistence; musicIndex in memory is already updated.
            }
        },
    });
    void telegramBot.start().catch((err) => {
        console.warn('[TelegramBot] startup warning:', err instanceof Error ? err.message : err);
    });
    registerAdminTelegramBotRoutes(app, {
        telegramBot,
        adminAuthenticate,
        ownerAuthenticate,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    const detectSignupPlatform = (req: any): string => {
        const raw = [
            req.body?.appStore,
            req.body?.store,
            req.body?.source,
            req.body?.platform,
            req.headers?.['x-app-store'],
            req.headers?.['x-client-platform'],
            req.headers?.['x-khime-platform'],
        ]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean)
            .join(' ');
        const ua = String(req.headers?.['user-agent'] || '').toLowerCase();
        if (/bazaar|cafebazaar|کافه‌بازار|کافه بازار/.test(raw) || /cafebazaar/.test(ua)) return 'کافه‌بازار / Android';
        if (/myket|مایکت/.test(raw) || /myket/.test(ua)) return 'مایکت / Android';
        if (/pwa|standalone|installed/.test(raw)) return 'اپلیکیشن وب (PWA)';
        if (/ios|iphone|ipad/.test(raw) || /iphone|ipad|ipod/.test(ua)) return 'iOS';
        if (/android|apk/.test(raw) || /android/.test(ua)) return 'Android';
        if (/macintosh|mac os/.test(ua)) return 'وب (macOS)';
        if (/windows/.test(ua)) return 'وب (Windows)';
        if (/linux/.test(ua)) return 'وب (Linux)';
        return 'وب';
    };

    registerAdminLyricsRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        loadLyricsDoc: loadLyricsDoc as any,
        saveLyricsDoc: async (doc: any) => {
            await saveSharedLyricsDoc(store, doc);
        },
        mutateLyricsDoc: ((mutator: any) => mutateSharedLyricsDoc(store, mutator)) as any,
        invalidateLyricsDocCache,
        onLyricsMetaChanged: updateSingleLyricsMeta,
        adminUsername: (req) => getRequestAdmin(req)?.username || 'unknown',
        uploadsDir,
    });

    registerAiLyricsStudioRoutes(app, {
        store,
        storageDir,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        onLyricsMetaChanged: updateSingleLyricsMeta,
        generateLyricsPage,
        invalidateSitemapCache,
        adminUsername: (req) => getRequestAdmin(req)?.username || 'unknown',
        getAdminPermissions: async (username) => {
            const admins = await getAdminUsers();
            const found = admins.find((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(username));
            if (!found) return null;
            return found.role === 'owner' ? createFullPermissions() : normalizeAdminPermissions(found.permissions);
        },
        logActivity: (req, action, details) => void logActivity(req, action, details),
    });

    registerSubtitleSearchRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        adminUsername: (req) => getRequestAdmin(req)?.username || 'unknown',
    });

    void recoverAiLyricsJobs(store)
        .then((n) => {
            if (n > 0) console.log(`[ai-lyrics-studio] Recovered ${n} interrupted job(s) safely on startup.`);
        })
        .catch(() => {});
    void cleanupOrphanedAudioWorkspaces().catch(() => {});

    const io = new SocketIOServer(server, buildSocketServerOptions(ALLOWED_HOSTS));
    io.engine.use((req: any, res: any, next: any) => sessionMiddleware(req, res, next));
    io.engine.use((req: any, res: any, next: any) => attachAuthUser(req, res, next));
    const telpat = registerSocketHandlers(io, {
        store,
        getMusicIndex: () => musicIndex,
        getLoadingProgress: () => ({ progress: loadingProgress, stage: loadingStage }),
    });
    initServerTelemetry({
        store,
        storageDir,
        uploadsDir,
        backupDir: getPlatformBackupDir(),
        mongoBackupDir: getMongoBackupDir(),
        getMusicIndex: () => musicIndex,
        getMusicIndexStatus: () => ({
            running: musicIndexer.isIndexing,
            totalFiles: musicIndexer.musicIndexStatus.totalFiles,
            processedFiles: musicIndexer.musicIndexStatus.processedFiles,
        }),
        getSocketStats: () => ({
            connections: io.engine?.clientsCount || 0,
            telpatRooms: io.sockets?.adapter?.rooms ? Array.from(io.sockets.adapter.rooms.keys()).filter((k) => k.startsWith('jam:')).length : 0,
        }),
        getExtraWorkloads: () => {
            const tgCfg = telegramBot.getPublicConfigPayload();
            return [
                {
                    id: 'telegram_bot',
                    label: 'ربات تلگرام و پایش کانال',
                    status: tgCfg?.enabled ? 'active' : 'idle',
                    detail: tgCfg?.enabled ? 'پولینگ فعال' : 'غیرفعال',
                },
            ];
        },
    });
    registerTelpatRoutes(app, {
        store,
        adminAuthenticate,
        ownerAuthenticate,
        telpat,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    registerMahfelApiRoutes(app, {
        store,
        io,
        telpat,
        getMusicIndex: () => musicIndex,
    });

    registerAdminIntegrationsRoutes(app, {
        store,
        adminAuthenticate,
        ownerAuthenticate,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    registerAdminVpnRoutes(app, {
        store,
        adminAuthenticate,
        ownerAuthenticate,
        dataDir: path.join(storageDir, '.runtime'),
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    bindGeminiSettingsStore(store);
    registerAdminAiRoutes(app, {
        store,
        adminAuthenticate,
        ownerAuthenticate,
        getMusicIndex: () => musicIndex,
        loadMusicIndexCache,
        saveMusicIndexCache,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    registerAdminBilingualRoutes(app, {
        store,
        adminAuthenticate,
        ownerAuthenticate,
        getMusicIndex: () => musicIndex,
        loadMusicIndexCache,
        saveMusicIndexCache,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    void store.loadAppDocument<any>(MEDIA_CACHE_POLICY_DOC_ID)
        .then((saved) => {
            if (saved && typeof saved === 'object') {
                applyRuntimeMediaCachePolicy(saved);
            }
        })
        .catch(() => undefined);

    const khimeban = new KhimebanService({
        store,
        getMusicIndex: () => musicIndex,
        getActiveStreamsCount: () => io.engine?.clientsCount || 0,
        getPublicSiteUrl: () => String(process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
        onHighSensitivityProposal: (proposal) => telegramBot.notifyKhimebanHighSensitivityAction(proposal),
        applyBilingualSafeItems: async (items) => {
            const res = await applyBilingualAuditItems({
                store,
                itemIds: items.map((i) => i.id),
                actor: 'khimeban_auto',
                musicIndex,
                loadMusicIndexCache,
                saveMusicIndexCache,
            });
            return res.appliedCount;
        },
        fixMissingTrackMetadata: async ({ suggestTitleEn }) => {
            const fixedTitleEn: Array<{ path: string; title: string; titleEn: string }> = [];
            const fixedCovers: Array<{ path: string; title: string; sourceCover: string }> = [];
            const stillMissingCover: Array<{ path: string; title: string; artist: string }> = [];

            const cache = await loadMusicIndexCache();
            let cacheDirty = false;
            const findSidecarCover = (relPath: string): string | null => {
                try {
                    const abs = path.join(storageDir, relPath);
                    const dir = path.dirname(abs);
                    const base = path.basename(abs, path.extname(abs));
                    const candidates = [
                        path.join(dir, `${base}.cover.webp`),
                        path.join(dir, `${base}.cover.jpg`),
                        path.join(dir, `${base}.cover.png`),
                        path.join(dir, 'cover.webp'),
                        path.join(dir, 'cover.jpg'),
                        path.join(dir, 'cover.png'),
                    ];
                    for (const c of candidates) {
                        if (fs.existsSync(c)) return c;
                    }
                } catch {
                    // ignore
                }
                return null;
            };

            for (let i = 0; i < musicIndex.length; i += 1) {
                const t = musicIndex[i];
                if (!t || !t.path) continue;
                const rel = String(t.path);
                const titleFa = String(t.title || t.name || '').trim();
                const artist = String(t.artist || '').trim();
                const album = String(t.album || '').trim();

                const isMissingEn = !String(t.titleEn || '').trim() && !/^[a-z0-9\s\-_.'()]+$/i.test(titleFa);
                if (isMissingEn) {
                    const suggested = await suggestTitleEn(titleFa, artist);
                    if (suggested) {
                        await setTrackOverride(store, rel, { titleEn: suggested });
                        const updatedTrack = applyOverrideToTrack(t, { titleEn: suggested });
                        musicIndex[i] = updatedTrack;
                        if (cache.tracks[rel]?.track) {
                            cache.tracks[rel].track = updatedTrack;
                            cacheDirty = true;
                        }
                        fixedTitleEn.push({ path: rel, title: titleFa, titleEn: suggested });
                    }
                }

                if (!t.hasCover) {
                    // Look for a sibling track with a cover file (same album first, then same artist)
                    const sameAlbum = album
                        ? musicIndex.find((x) => x?.path && x.path !== rel && x.hasCover && String(x.album || '').trim().toLowerCase() === album.toLowerCase() && String(x.artist || '').trim().toLowerCase() === artist.toLowerCase())
                        : null;
                    const sameArtist = artist
                        ? musicIndex.find((x) => x?.path && x.path !== rel && x.hasCover && String(x.artist || '').trim().toLowerCase() === artist.toLowerCase())
                        : null;
                    const donor = sameAlbum || sameArtist;
                    const donorFile = donor ? findSidecarCover(String(donor.path)) : null;

                    if (donorFile) {
                        try {
                            const targetAbs = path.join(storageDir, rel);
                            const targetDir = path.dirname(targetAbs);
                            const targetBase = path.basename(targetAbs, path.extname(targetAbs));
                            const ext = path.extname(donorFile).toLowerCase() || '.webp';
                            const sidecarTarget = path.join(targetDir, `${targetBase}.cover${ext === '.jpeg' ? '.jpg' : ext}`);
                            fs.copyFileSync(donorFile, sidecarTarget);
                            const coverBust = Date.now();
                            await setTrackOverride(store, rel, { hasCover: true, coverBust });
                            const updatedTrack = applyOverrideToTrack(musicIndex[i], { hasCover: true, coverBust });
                            musicIndex[i] = updatedTrack;
                            if (cache.tracks[rel]?.track) {
                                cache.tracks[rel].track = updatedTrack;
                                cacheDirty = true;
                            }
                            fixedCovers.push({ path: rel, title: titleFa, sourceCover: String(donor!.path) });
                        } catch {
                            stillMissingCover.push({ path: rel, title: titleFa, artist });
                        }
                    } else {
                        stillMissingCover.push({ path: rel, title: titleFa, artist });
                    }
                }
            }

            if (cacheDirty) {
                cache.updatedAt = Date.now();
                saveMusicIndexCache(cache);
            }

            return { fixedTitleEn, fixedCovers, stillMissingCover };
        },
    });
    khimebanRef = khimeban;
    registerAdminKhimebanRoutes(app, {
        khimeban,
        adminAuthenticate,
        ownerAuthenticate,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    registerBatchCatalogCompletionRoutes(app, {
        store,
        storageDir,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        loadMusicIndexCache,
        saveMusicIndexCache,
        loadLyricsDoc: loadLyricsDoc as any,
        saveLyricsDoc: async (doc: any) => {
            await saveSharedLyricsDoc(store, doc);
        },
        mutateLyricsDoc: ((mutator: any) => mutateSharedLyricsDoc(store, mutator)) as any,
        updateSingleLyricsMeta,
        suggestTitleEn: (titleFa, artist) => khimeban.suggestTrackTitleEn(titleFa, artist),
        fetchLrclibLyrics: async (track) => {
            const settings = await loadLyricsSettingsDoc();
            if (!settings.lyricsFetcherEnabled) return null;
            const order: LrclibLookupMode[] =
                settings.lyricsLrclibOrder?.length > 0 ? settings.lyricsLrclibOrder : ['get', 'search'];
            for (const mode of order) {
                const url = lrclibUrlForMode(mode, settings.lyricsProviderBaseUrl, track.title, track.artist, {
                    albumName: track.album,
                    durationSec: track.duration,
                });
                const { result } = await runLyricsProviderFetch({
                    settings,
                    trackName: track.title,
                    artistName: track.artist,
                    username: 'admin_batch',
                    source: 'sync',
                    providerUrl: url,
                });
                if (result.status !== 'timeout' && result.status !== 'error' && result.status !== 'parse_error') {
                    const best = pickBestLrclibHit(normalizeLrclibResponse(result.parsedJson), {
                        title: track.title,
                        artist: track.artist,
                        durationSec: track.duration,
                    });
                    if (best) {
                        const syncRaw = String(best.syncedLyrics ?? '').trim();
                        const plainRaw = String(best.plainLyrics ?? '').trim();
                        const syncedLines = syncRaw ? parseLrcSyncedBody(syncRaw) : [];
                        if (syncedLines.length > 0) {
                            return {
                                text: plainTextFromSynced(syncedLines),
                                kind: 'synced',
                                syncedLines,
                                rawLrc: syncRaw,
                                lrclibId: typeof best.id === 'number' ? best.id : null,
                            };
                        }
                        if (plainRaw) {
                            return {
                                text: plainRaw,
                                kind: 'plain',
                                rawLrc: null,
                                lrclibId: typeof best.id === 'number' ? best.id : null,
                            };
                        }
                    }
                }
            }
            return null;
        },
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });

    registerHomeExploreAdminRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        storageDir,
        playlistsDir,
        albumsDir,
    });

    registerHomePromoRoutes(app, {
        store,
        storageDir,
        adminAuthenticate,
        safeRenameSync,
    });

    registerDonateLinkRoutes(app, { store, adminAuthenticate });
    registerSiteLinksRoutes(app, { store, adminAuthenticate });
    const eitaaBot = new EitaaBotConfigService(store);
    eitaaBotService = eitaaBot;
    eitaaBot.bindRuntimeProvider();
    void eitaaBot.loadConfig().catch((err) => {
        console.warn('[EitaaBot] startup config warning:', err instanceof Error ? err.message : err);
    });
    registerAdminEitaaBotRoutes(app, {
        eitaaBot,
        adminAuthenticate,
        ownerAuthenticate,
        logActivity: (req, action, details) => {
            void logActivity(req, action, details);
        },
    });
    registerEitaaRoutes(app, store, eitaaBot);
    registerUserLibraryRoutes(app, { store, authenticate, getMusicIndex: () => musicIndex });

    registerAppVersionRoutes(app, { store, adminAuthenticate });

    registerAppDeepLinksRoutes(app, {
        store,
        adminAuthenticate,
        rootDir: root,
        logActivity,
    });

    registerAdminAnalyticsRoutes(app, {
        store,
        adminAuthenticate,
        authenticate,
        getMusicIndex: () => musicIndex,
    });

    registerProductAnalyticsRoutes(app, {
        store,
        adminAuthenticate,
        getMusicIndex: () => musicIndex,
        loadLyricsDoc: loadLyricsDoc as any,
    });

    registerPlaylistPlayRoutes(app, { store, authenticate });

    registerPlaylistShortLinkRoutes(app, { store, authenticate });

    registerUnifiedMeiliSearchRoutes(app, store, {
        getMusicIndex: () => musicIndex,
        loadLyricsDoc: loadLyricsDoc as any,
    });

    registerPreRegistrationRoutes(app, {
        store,
        profileColors,
        isAdmin,
        ownerAuthenticate,
        logActivity,
        bumpPlatformMetric,
    });

    app.get('/api/catalog/version', authenticate, async (_req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        res.json({ version: await loadCatalogVersion(store) });
    });

    // Admin: Update Referral Codes
    app.post('/api/admin/referral-codes', ownerAuthenticate, async (req, res) => {
        const { referralCodes, expiredReferralCodes } = req.body;
        if (referralCodes && !Array.isArray(referralCodes)) return res.status(400).json({ error: 'Referral codes must be an array' });
        if (expiredReferralCodes && !Array.isArray(expiredReferralCodes)) return res.status(400).json({ error: 'Expired referral codes must be an array' });
        
        if (referralCodes) store.appConfig.referralCodes = referralCodes;
        if (expiredReferralCodes) store.appConfig.expiredReferralCodes = expiredReferralCodes;
        
        await store.saveAppConfigAsync();
        void logActivity(req, 'Update Referral Codes', `Admin updated referral codes`);
        res.json({ success: true, referralCodes: store.appConfig.referralCodes, expiredReferralCodes: store.appConfig.expiredReferralCodes });
    });

    app.get('/api/admin/logs', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const logs = await store.readActivityLogs(1000);
            res.json({ logs });
        } catch (e) {
            console.error('Error reading logs:', e);
            res.json({ logs: [] });
        }
    });

    const defaultPublicTrustPage = () => ({
        version: 1 as const,
        title: 'امنیت و حریم خصوصی',
        updatedAt: Date.now(),
        sections: [
            {
                title: 'اطلاعاتی که خیمه ذخیره می‌کند',
                body:
                    'ما مشخصات حساب کاربری شما (نام کاربری، نام نمایشی، تصویر پروفایل اختیاری)، لیست‌های پخش، نوحه‌های پسندیده شده، تاریخچه پخش، سبک‌های مورد علاقه و داده‌های نشست تلپات که ایجاد یا به آن ملحق می‌شوید را ذخیره می‌کنیم. پخش نوحه از کوکی نشست شما استفاده می‌کند — ما اطلاعات شما را نمی‌فروشیم.',
            },
            {
                title: 'کارهایی که انجام نمی‌دهیم',
                body:
                    'ما هیچ تبلیغاتی در این برنامه نمایش نمی‌دهیم. ما هزینه‌ای برای گوش دادن به نوحه دریافت نمی‌کنیم. شمارش بازدیدکنندگان از هش یک‌طرفه آدرس IP شما در روز استفاده می‌کند تا بتوانیم میزان ترافیک را بدون ذخیره آدرس‌های IP واقعی در تحلیل‌ها تخمین بزنیم.',
            },
            {
                title: 'کوکی‌ها و نشست‌ها',
                body:
                    'یک کوکی نشست امضا شده شما را در سیستم وارد نگه می‌دارد. در محیط واقعی، شما باید سایت را از طریق HTTPS سرویس‌دهی کنید و مقدار SESSION_COOKIE_SECURE=1 را روی سرور تنظیم کنید.',
            },
            {
                title: 'تماس با ما',
                body:
                    'اگر به راهنمایی در مورد حساب کاربری نیاز دارید یا می‌خواهید حساب شما حذف شود، با مدیریت این نمونه تماس بگیرید (به بخش پشتیبانی / برندینگ در برنامه مراجعه کنید).',
            },
        ],
    });

    app.get('/api/public/trust', async (_req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=120');
        try {
            const saved = await store.loadAppDocument<any>('public_trust_page');
            if (saved && saved.version === 1 && Array.isArray(saved.sections) && saved.sections.length > 0) {
                res.json(saved);
                return;
            }
        } catch {
            /* ignore */
        }
        res.json(defaultPublicTrustPage());
    });

    const computeReadiness = async () => {
        const trustDoc = await store.loadAppDocument<any>('public_trust_page');
        const trustOk = !!(trustDoc && trustDoc.version === 1 && Array.isArray(trustDoc.sections) && trustDoc.sections.length >= 2);
        const items = [
            {
                id: 'node_env',
                label: 'محیط NODE_ENV روی production',
                ok: process.env.NODE_ENV === 'production',
                hint: process.env.NODE_ENV === 'production' ? 'production فعال است' : `وضعیت: ${process.env.NODE_ENV || 'تنظیم نشده'}`,
            },
            {
                id: 'session_secure',
                label: 'کوکی نشست فقط روی HTTPS',
                ok: process.env.NODE_ENV === 'production' || process.env.SESSION_COOKIE_SECURE === '1',
                hint: 'در production کوکی با HTTPS خودش Secure می‌شود',
            },
            {
                id: 'session_secret',
                label: 'SESSION_SECRET تنظیم و طولانی',
                ok: Boolean(process.env.SESSION_SECRET && String(process.env.SESSION_SECRET).length >= 24),
                hint: 'در production از secret پیش‌فرض استفاده نکنید',
            },
            {
                id: 'mongo',
                label: 'ذخیره‌سازی کاربران در MongoDB',
                ok: store.mongo,
                hint: store.mongo ? 'MongoDB متصل است' : 'فعلاً users/ روی دیسک (مناسب توسعه)',
            },
            {
                id: 'trust_proxy',
                label: 'اعتماد به پروکسی (IP درست پشت nginx)',
                ok: true,
                hint: 'برای IP واقعی کاربران پشت nginx فعال است',
            },
            {
                id: 'static_dist',
                label: 'سرو فایل‌های build فرانت (اختیاری)',
                ok: process.env.SERVE_STATIC_DIST === '1',
                hint: 'پس از vite build در production توصیه می‌شود',
            },
            {
                id: 'trust_page',
                label: 'صفحه اعتماد / حریم خصوصی در پایگاه داده',
                ok: trustOk,
                hint: trustOk
                    ? 'سند public_trust_page موجود است'
                    : 'تا ذخیره از ادمین، متن پیش‌فرض نمایش داده می‌شود',
            },
        ];
        const passed = items.filter((i) => i.ok).length;
        return { items, score: { passed, total: items.length } };
    };

    app.get('/api/admin/readiness', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        res.json(await computeReadiness());
    });

    app.post('/api/admin/trust-page', ownerAuthenticate, async (req, res) => {
        const body = req.body || {};
        const title = String(body.title || 'Privacy & trust').trim().slice(0, 120);
        const sections = Array.isArray(body.sections) ? body.sections : [];
        const cleaned = sections
            .filter((s: any) => s && typeof s.title === 'string')
            .map((s: any) => ({
                title: String(s.title).trim().slice(0, 160),
                body: String(s.body || '')
                    .trim()
                    .slice(0, 12000),
            }))
            .filter((s: any) => s.title && s.body)
            .slice(0, 24);
        if (cleaned.length < 1) return res.status(400).json({ error: 'At least one section with title and body required' });
        const doc = { version: 1 as const, title, sections: cleaned, updatedAt: Date.now() };
        await store.saveAppDocument('public_trust_page', doc);
        void logActivity(req, 'trust_page_update', { sections: cleaned.length });
        res.json({ ok: true, page: doc });
    });

    // Legacy product analytics moved to registerAdminAnalyticsRoutes
    // (GET /api/admin/analytics + /overview + /series + /active-now)

    app.get('/api/admin/visit-log', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        const limit = Math.min(2000, Math.max(1, Number(req.query.limit) || 400));
        try {
            const entries = await listShellVisitLog(store, limit);
            res.json({
                entries,
                note: 'هر ردیف هنگام بازدید از پوسته خیمه ثبت می‌شود (همان بازه حدود ۷۵ ثانیه‌ای dedupe). ستون کاربر فقط اگر قبلاً وارد شده باشد پر می‌شود.',
            });
        } catch (e) {
            console.error('[admin/visit-log]', e);
            res.status(500).json({ error: 'visit_log_failed' });
        }
    });

    app.get('/api/admin/health-timeline', (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        res.json({
            samples: healthSamples.slice(-180),
            intervalSec: 30,
            thresholds: { warnRssRatio: 0.75, critRssRatio: 0.90 },
        });
    });

    app.get('/api/admin/incidents', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        const doc = await store.loadAppDocument<{ version: 1; items: any[] }>('server_incidents');
        res.json({ items: Array.isArray(doc?.items) ? doc.items : [] });
    });

    const lastCapacityEmit = { warn: 0, critical: 0, admin: 0 };

    app.post('/api/admin/broadcast-capacity', (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const message = String(req.body?.message || '').trim();
        const levelRaw = String(req.body?.level || 'warn').toLowerCase();
        const level = levelRaw === 'critical' ? 'critical' : 'warn';
        if (!message || message.length > 420) return res.status(400).json({ error: 'message required, max 420 chars' });
        const now = Date.now();
        const minGap = 5 * 60 * 1000;
        if (now - lastCapacityEmit.admin < minGap) {
            return res.status(429).json({
                error: 'Too soon before another manual broadcast',
                retryAfterMs: minGap - (now - lastCapacityEmit.admin),
            });
        }
        lastCapacityEmit.admin = now;
        void logActivity(req, 'capacity_broadcast', { message, level });
        res.json({ ok: true });
    });

    const maskPhoneForAdmin = (raw: unknown): string | null => {
        const clean = String(raw || '').trim();
        if (!clean) return null;
        if (clean.length <= 6) return '••••';
        return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
    };

    const summarizeRowListening = (history: unknown[]) => {
        let totalPlays = 0;
        let totalListenSec = 0;
        if (Array.isArray(history)) {
            for (const item of history as Array<{ playCount?: number; totalDuration?: number }>) {
                totalPlays += Number(item?.playCount) || 0;
                totalListenSec += Number(item?.totalDuration) || 0;
            }
        }
        return { totalPlays, totalListenSec };
    };

    const resolvePresenceForRow = (
        presenceUsers: Record<string, { lastSeenAt?: number; device?: string; isPlaying?: boolean; trackTitle?: string | null; trackArtist?: string | null }>,
        row: { username: string; profile: Record<string, unknown> },
    ) => {
        const candidates = new Set<string>();
        const add = (v: unknown) => {
            const s = String(v || '').trim();
            if (s) candidates.add(s);
        };
        add(row.username);
        add(row.profile.username);
        add(row.profile.publicUsername);
        add(row.profile.phone);
        add(row.profile.migratedFromPhone);
        if (Array.isArray(row.profile.legacyUsernames)) {
            for (const l of row.profile.legacyUsernames) add(l);
        }
        let best: { lastSeenAt: number; device: string; isPlaying: boolean; trackTitle: string | null; trackArtist: string | null } | null = null;
        for (const key of candidates) {
            const entry = presenceUsers[key];
            if (!entry) continue;
            const seen = Number(entry.lastSeenAt || 0);
            if (!best || seen > best.lastSeenAt) {
                best = {
                    lastSeenAt: seen,
                    device: String(entry.device || 'unknown'),
                    isPlaying: entry.isPlaying === true,
                    trackTitle: entry.trackTitle ? String(entry.trackTitle) : null,
                    trackArtist: entry.trackArtist ? String(entry.trackArtist) : null,
                };
            }
        }
        return best;
    };

    app.get('/api/admin/users/stats', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const names = (await store.listUsernames()).filter(Boolean);
            const presenceDoc = await store.loadAppDocument<{ users?: Record<string, any> }>('user_presence_v1').catch(() => null);
            const presenceUsers = (presenceDoc?.users && typeof presenceDoc.users === 'object') ? presenceDoc.users : {};
            const now = Date.now();
            const ONLINE_WINDOW_MS = 5 * 60 * 1000;

            let totalUsers = 0;
            let totalArtists = 0;
            let preRegisteredCount = 0;
            let eitaaUsersCount = 0;
            let transitionalEitaaCount = 0;
            let onlineNowCount = 0;
            let suspendedCount = 0;
            let totalPlaylists = 0;
            let totalLikes = 0;
            let totalListenSec = 0;

            for (const username of names) {
                const row = await store.getUserRow(username);
                if (!row) continue;
                const profile = (row.profile || {}) as Record<string, unknown>;
                if (typeof profile.mergedInto === 'string' && profile.mergedInto.trim()) continue;
                // Artists belong to the Artists database/section — never mix them into regular User stats
                if (isArtistUser(profile)) {
                    totalArtists += 1;
                    continue;
                }
                totalUsers += 1;
                if (profile.signupSource === 'pre-registration' && profile.hasCompletedAppLogin !== true) {
                    preRegisteredCount += 1;
                }
                if (profile.transitionalFromEitaa === true) {
                    transitionalEitaaCount += 1;
                } else if (profile.signupSource === SIGNUP_SOURCE_EITAA && profile.hasCompletedAppLogin !== true) {
                    eitaaUsersCount += 1;
                }
                if (profile.isSuspended === true) suspendedCount += 1;
                totalPlaylists += Array.isArray(row.playlists) ? row.playlists.length : 0;
                totalLikes += Array.isArray(row.favorites) ? row.favorites.length : 0;
                totalListenSec += summarizeRowListening(row.listeningHistory).totalListenSec;
                const pres = resolvePresenceForRow(presenceUsers, { username: row.username, profile });
                if (pres && pres.lastSeenAt > 0 && now - pres.lastSeenAt <= ONLINE_WINDOW_MS) {
                    onlineNowCount += 1;
                }
            }
            res.json({
                totalUsers,
                totalArtists,
                preRegisteredCount,
                eitaaUsersCount,
                transitionalEitaaCount,
                onlineNowCount,
                suspendedCount,
                totalPlaylists,
                totalLikes,
                totalListenHours: Math.round((totalListenSec / 3600) * 10) / 10,
            });
        } catch (e) {
            console.error('admin/users/stats', e);
            res.status(500).json({ error: 'Failed to load stats' });
        }
    });

    app.get('/api/admin/users/:username', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        const { username } = req.params;
        const row = await resolveUserRowByIdentifier(store, username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const profile = (row.profile || {}) as Record<string, unknown>;
        const safeUser = safePublicUsername(profile, row.username);
        const rawSource = String(profile.signupSource || 'app');
        const effectiveSource =
            rawSource === 'pre-registration' && profile.hasCompletedAppLogin === true
                ? 'app'
                : rawSource;

        const [presenceDoc, followsDoc] = await Promise.all([
            store.loadAppDocument<{ users?: Record<string, any> }>('user_presence_v1').catch(() => null),
            loadArtistFollows(store).catch(() => ({ version: 1 as const, byArtist: {}, updatedAt: 0 })),
        ]);
        const presenceUsers = (presenceDoc?.users && typeof presenceDoc.users === 'object') ? presenceDoc.users : {};
        const pres = resolvePresenceForRow(presenceUsers, { username: row.username, profile });
        const now = Date.now();
        const isOnlineNow = Boolean(pres && pres.lastSeenAt > 0 && now - pres.lastSeenAt <= 5 * 60 * 1000);
        const { totalPlays, totalListenSec } = summarizeRowListening(row.listeningHistory);

        const followerKeys = new Set<string>([row.username, safeUser]);
        if (Array.isArray(profile.legacyUsernames)) {
            for (const l of profile.legacyUsernames) {
                const s = String(l || '').trim();
                if (s) followerKeys.add(s);
            }
        }
        const followingArtists: string[] = [];
        for (const [artistKey, followers] of Object.entries(followsDoc.byArtist || {})) {
            if (!Array.isArray(followers)) continue;
            if (followers.some((f) => followerKeys.has(String(f)))) {
                followingArtists.push(artistKey);
            }
        }

        const rawPhone = String(profile.phone || '').trim();
        const artistProfileObj = (profile.artistProfile && typeof profile.artistProfile === 'object')
            ? (profile.artistProfile as Record<string, unknown>)
            : null;

        res.json({
            user: {
                id: row.id || null,
                username: safeUser,
                displayName: String(profile.displayName || safeUser),
                stageName: artistProfileObj?.stageName ? String(artistProfileObj.stageName) : null,
                bio: artistProfileObj?.bio ? String(artistProfileObj.bio) : (profile.bio ? String(profile.bio) : null),
                headline: artistProfileObj?.headline ? String(artistProfileObj.headline) : null,
                profilePic: profile.profilePic ?? null,
                profileColor: profile.profileColor ? String(profile.profileColor) : null,
                role: profile.role || 'user',
                isArtist: isArtistUser(profile),
                artistVerified: Boolean(getArtistVerification(profile)),
                signupSource: effectiveSource,
                signupLabel: signupSourceLabel(effectiveSource, { transitionalFromEitaa: profile.transitionalFromEitaa === true }),
                hasCompletedAppLogin: profile.hasCompletedAppLogin === true,
                originSource: typeof profile.originSource === 'string' ? profile.originSource : effectiveSource,
                transitionalFromEitaa: profile.transitionalFromEitaa === true,
                transitionedAt: Number(profile.transitionedAt) || null,
                eitaaUsername: (profile.eitaa && typeof profile.eitaa === 'object' && typeof (profile.eitaa as Record<string, unknown>).username === 'string')
                    ? String((profile.eitaa as Record<string, unknown>).username)
                    : null,
                eitaaWriteAccess: Boolean(profile.eitaa && typeof profile.eitaa === 'object' && (profile.eitaa as Record<string, unknown>).writeAccess === true),
                createdAt: Number(profile.createdAt) || 0,
                firstAppLoginAt: Number(profile.firstAppLoginAt) || null,
                preRegisteredAt: Number(profile.preRegisteredAt) || null,
                referralCode: profile.referralCode || null,
                hasPhone: Boolean(rawPhone),
                phoneMasked: maskPhoneForAdmin(rawPhone),
                hasPassword: Boolean(profile.password),
                isSuspended: profile.isSuspended === true,
                suspendedAt: Number(profile.suspendedAt) || null,
                suspendReason: profile.suspendReason ? String(profile.suspendReason) : null,
                lastSeenAt: pres?.lastSeenAt || null,
                lastDevice: pres?.device || null,
                isOnlineNow,
                isPlayingNow: isOnlineNow && Boolean(pres?.isPlaying),
                currentTrackTitle: isOnlineNow ? pres?.trackTitle || null : null,
                currentTrackArtist: isOnlineNow ? pres?.trackArtist || null : null,
                totalPlays,
                totalListenSec,
                playlistsCount: Array.isArray(row.playlists) ? row.playlists.length : 0,
                favoritesCount: Array.isArray(row.favorites) ? row.favorites.length : 0,
                favoritePlaylistsCount: Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists.length : 0,
                recentlyPlayedCount: Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed.length : 0,
                offlineCount: Array.isArray(row.offlineLibrary) ? row.offlineLibrary.length : 0,
                followingCount: followingArtists.length,
                followingArtists,
                preferredGenres: Array.isArray(row.preferences?.genres) ? row.preferences?.genres : [],
                tasteProfile: row.tasteProfile || null,
                playlists: Array.isArray(row.playlists) ? row.playlists : [],
                favorites: Array.isArray(row.favorites) ? row.favorites : [],
                favoritePlaylists: Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : [],
                recentlyPlayed: Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed.slice(0, 30) : [],
                listeningHistory: Array.isArray(row.listeningHistory) ? row.listeningHistory : [],
                listeningStats: row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} },
            },
        });
    });

    app.get('/api/admin/users', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 200 });
            const filter = String(req.query.filter || 'all').trim().toLowerCase();
            const sort = String(req.query.sort || 'newest').trim().toLowerCase();
            const names = (await store.listUsernames()).filter(Boolean);
            const presenceDoc = await store.loadAppDocument<{ users?: Record<string, any> }>('user_presence_v1').catch(() => null);
            const presenceUsers = (presenceDoc?.users && typeof presenceDoc.users === 'object') ? presenceDoc.users : {};
            const now = Date.now();
            const ONLINE_WINDOW_MS = 5 * 60 * 1000;

            const allSummaries = await Promise.all(
                names.map(async (username) => {
                    const row = await store.getUserRow(username);
                    if (!row) return null;
                    const profile = (row.profile || {}) as Record<string, unknown>;
                    if (typeof profile.mergedInto === 'string' && profile.mergedInto.trim()) return null;
                    const uname = safePublicUsername(profile, row.username);
                    const displayName = String(profile.displayName || uname);
                    const stageName = publicStageName(profile, '');
                    const rawPhone = String(profile.phone || '').trim();
                    const rawSource = String(profile.signupSource || 'app');
                    const transitionalFromEitaa = profile.transitionalFromEitaa === true;
                    const effectiveSource =
                        rawSource === 'pre-registration' && profile.hasCompletedAppLogin === true
                            ? 'app'
                            : rawSource;
                    const eitaaObj = (profile.eitaa && typeof profile.eitaa === 'object')
                        ? (profile.eitaa as Record<string, unknown>)
                        : null;
                    const isArtist = isArtistUser(profile);
                    const isSuspended = profile.isSuspended === true;
                    const pres = resolvePresenceForRow(presenceUsers, { username: row.username, profile });
                    const isOnlineNow = Boolean(pres && pres.lastSeenAt > 0 && now - pres.lastSeenAt <= ONLINE_WINDOW_MS);
                    const { totalPlays, totalListenSec } = summarizeRowListening(row.listeningHistory);

                    return {
                        username: uname,
                        displayName,
                        stageName: stageName || null,
                        profilePic: profile.profilePic ?? null,
                        profileColor: profile.profileColor ? String(profile.profileColor) : null,
                        role: profile.role || 'user',
                        isArtist,
                        artistVerified: Boolean(getArtistVerification(profile)),
                        signupSource: effectiveSource,
                        signupLabel: signupSourceLabel(effectiveSource, { transitionalFromEitaa }),
                        hasCompletedAppLogin: profile.hasCompletedAppLogin === true,
                        originSource: typeof profile.originSource === 'string' ? profile.originSource : effectiveSource,
                        transitionalFromEitaa,
                        transitionedAt: Number(profile.transitionedAt) || null,
                        eitaaUsername: typeof eitaaObj?.username === 'string' ? eitaaObj.username : null,
                        eitaaWriteAccess: eitaaObj?.writeAccess === true,
                        createdAt: Number(profile.createdAt) || 0,
                        firstAppLoginAt: Number(profile.firstAppLoginAt) || null,
                        preRegisteredAt: Number(profile.preRegisteredAt) || null,
                        referralCode: profile.referralCode || null,
                        playlistsCount: Array.isArray(row.playlists) ? row.playlists.length : 0,
                        favoritesCount: Array.isArray(row.favorites) ? row.favorites.length : 0,
                        favoritePlaylistsCount: Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists.length : 0,
                        recentlyPlayedCount: Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed.length : 0,
                        totalPlays,
                        totalListenSec,
                        lastSeenAt: pres?.lastSeenAt || null,
                        lastDevice: pres?.device || null,
                        isOnlineNow,
                        isPlayingNow: isOnlineNow && Boolean(pres?.isPlaying),
                        currentTrackTitle: isOnlineNow ? pres?.trackTitle || null : null,
                        hasPhone: Boolean(rawPhone),
                        phoneMasked: maskPhoneForAdmin(rawPhone),
                        phoneLast4: rawPhone.length >= 4 ? rawPhone.slice(-4) : '',
                        hasPassword: Boolean(profile.password),
                        isSuspended,
                        suspendReason: profile.suspendReason ? String(profile.suspendReason) : null,
                    };
                }),
            );

            const validSummaries = allSummaries.filter((u): u is NonNullable<typeof u> => u !== null);
            // Strictly separate artists from regular users without deleting or modifying any data.
            // Artists live and are managed exclusively in /api/admin/artists.
            const nonArtistSummaries = validSummaries.filter((u) => !u.isArtist);
            const artistCount = validSummaries.length - nonArtistSummaries.length;
            const counts = {
                all: nonArtistSummaries.length,
                artist: artistCount,
                preRegistration: nonArtistSummaries.filter((u) => u.signupSource === 'pre-registration').length,
                eitaa: nonArtistSummaries.filter((u) => u.signupSource === SIGNUP_SOURCE_EITAA && !u.transitionalFromEitaa && !u.hasCompletedAppLogin).length,
                eitaaTransitional: nonArtistSummaries.filter((u) => u.transitionalFromEitaa).length,
                online: nonArtistSummaries.filter((u) => u.isOnlineNow).length,
                suspended: nonArtistSummaries.filter((u) => u.isSuspended).length,
            };

            let filtered = nonArtistSummaries;
            if (filter === 'artist') {
                // Keep endpoint safe: artists are intentionally excluded from User Management lists.
                filtered = [];
            } else if (filter === 'pre-registration') {
                filtered = filtered.filter((u) => u.signupSource === 'pre-registration');
            } else if (filter === 'eitaa') {
                filtered = filtered.filter((u) => u.signupSource === SIGNUP_SOURCE_EITAA && !u.transitionalFromEitaa && !u.hasCompletedAppLogin);
            } else if (filter === 'eitaa-transitional') {
                filtered = filtered.filter((u) => u.transitionalFromEitaa);
            } else if (filter === 'online') {
                filtered = filtered.filter((u) => u.isOnlineNow);
            } else if (filter === 'suspended') {
                filtered = filtered.filter((u) => u.isSuspended);
            }

            if (query.q) {
                const low = query.q.toLowerCase();
                filtered = filtered.filter(
                    (u) =>
                        u.username.toLowerCase().includes(low) ||
                        u.displayName.toLowerCase().includes(low) ||
                        (u.stageName && u.stageName.toLowerCase().includes(low)) ||
                        (u.phoneLast4 && u.phoneLast4 === low),
                );
            }

            filtered = [...filtered].sort((a, b) => {
                switch (sort) {
                    case 'lastSeen':
                        return (b.lastSeenAt || 0) - (a.lastSeenAt || 0) || b.createdAt - a.createdAt;
                    case 'plays':
                        return b.totalPlays - a.totalPlays || b.totalListenSec - a.totalListenSec;
                    case 'listen':
                        return b.totalListenSec - a.totalListenSec || b.totalPlays - a.totalPlays;
                    case 'playlists':
                        return b.playlistsCount - a.playlistsCount || b.favoritesCount - a.favoritesCount;
                    case 'favorites':
                        return b.favoritesCount - a.favoritesCount || b.totalPlays - a.totalPlays;
                    case 'name':
                        return a.displayName.localeCompare(b.displayName, 'fa');
                    case 'newest':
                    default:
                        return (b.createdAt || 0) - (a.createdAt || 0);
                }
            });

            const sanitizedForResponse = filtered.map(({ phoneLast4: _p4, ...rest }) => rest);
            const page = paginateArray(sanitizedForResponse, { ...query, q: '' });
            res.json({
                users: page.items,
                total: page.total,
                counts,
                page: page.page,
                limit: page.limit,
                offset: page.offset,
                hasMore: page.hasMore,
            });
        } catch (e) {
            console.error('Error listing users:', e);
            res.status(500).json({ error: 'Failed to list users' });
        }
    });

    app.post('/api/admin/users/:username/password', async (req, res) => {
        if (!isOwner(req)) return res.status(403).json({ error: 'Forbidden' });
        const { username } = req.params;
        const { newPassword } = req.body;
        if (!newPassword || String(newPassword).trim().length < 4) {
            return res.status(400).json({ error: 'رمز جدید باید حداقل ۴ کاراکتر باشد' });
        }

        const row = await resolveUserRowByIdentifier(store, username);
        if (!row) return res.status(404).json({ error: 'User not found' });

        (row.profile as any).password = await bcrypt.hash(String(newPassword), 10);
        await store.saveUserRow(row);
        void logActivity(req, 'Change Password', { target: row.username });
        res.json({ success: true });
    });

    app.post('/api/admin/users/:username/revoke-sessions', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const row = await resolveUserRowByIdentifier(store, req.params.username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const admins = await getAdminUsers();
        const envOwner = isEnvOwnerEnabled();
        const normTarget = normalizeAdminUsername(row.username);
        const isTargetEnvOwner = envOwner.enabled && normTarget === envOwner.envUser;
        const isTargetAdmin =
            row.username === 'admin' ||
            isTargetEnvOwner ||
            admins.some((a) => normalizeAdminUsername(a.username) === normTarget);
        if (isTargetAdmin && !isOwner(req)) {
            return res.status(403).json({ error: 'Cannot revoke admin sessions' });
        }
        if (row.username === 'admin' || isTargetEnvOwner) {
            return res.status(403).json({ error: 'Cannot revoke super admin sessions' });
        }
        try { await revokeAllAccessTokens(store, row.username); } catch { /* noop */ }
        try { await revokeAllRefreshTokens(store, row.username); } catch { /* noop */ }
        void logActivity(req, 'revoke_user_sessions', { username: row.username });
        res.json({ success: true });
    });

    app.post('/api/admin/users/:username/update', async (req, res) => {
        if (!isAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
        const rawUsername = req.params.username;
        const { displayName, role, username: nextUsernameRaw, isSuspended, suspendReason } = req.body;

        let row = await resolveUserRowByIdentifier(store, rawUsername);
        if (!row) return res.status(404).json({ error: 'User not found' });
        let username = row.username;

        if (nextUsernameRaw !== undefined && String(nextUsernameRaw).trim() !== '') {
            const requested = String(nextUsernameRaw).trim();
            if (requested.toLowerCase() !== username.toLowerCase()) {
                const renamed = await renameUserAccount(store, username, requested, { storageDir });
                if (!('newUsername' in renamed)) {
                    return res.status(renamed.status).json({ error: renamed.code, message: renamed.message });
                }
                row = renamed.row;
                username = renamed.newUsername;
            }
        }

        const profile = row.profile as Record<string, unknown>;
        let nameChanged = false;
        if (displayName && profile.displayName !== displayName) {
            profile.displayName = String(displayName).trim();
            nameChanged = true;
        }
        if (role === 'artist' || role === 'user') {
            profile.role = role;
            delete profile.adminRole;
            if (role === 'user') {
                delete profile.artistVerification;
                delete profile.isArtist;
            } else {
                profile.isArtist = true;
                if (!getArtistVerification(profile)) {
                    profile.artistVerification = {
                        verifiedAt: Date.now(),
                        verifiedBy: getRequestAdmin(req)?.username || 'unknown',
                    };
                }
            }
        }

        if (typeof isSuspended === 'boolean') {
            const admins = await getAdminUsers();
            const envOwner = isEnvOwnerEnabled();
            const normTarget = normalizeAdminUsername(username);
            const isTargetEnvOwner = envOwner.enabled && normTarget === envOwner.envUser;
            const isTargetAdmin =
                username === 'admin' ||
                isTargetEnvOwner ||
                admins.some((a) => normalizeAdminUsername(a.username) === normTarget);
            if (isSuspended && (username === 'admin' || isTargetEnvOwner || (isTargetAdmin && !isOwner(req)))) {
                return res.status(403).json({ error: 'Cannot suspend admin account' });
            }
            if (isSuspended) {
                profile.isSuspended = true;
                profile.suspendedAt = Date.now();
                profile.suspendReason = String(suspendReason || '').trim() || null;
                try { await revokeAllAccessTokens(store, username); } catch { /* noop */ }
                try { await revokeAllRefreshTokens(store, username); } catch { /* noop */ }
            } else {
                delete profile.isSuspended;
                delete profile.suspendedAt;
                delete profile.suspendReason;
            }
        }

        row.profile = profile;
        await store.saveUserRow(row);
        await upsertArtistIndexEntry(store, username, profile);

        if (nameChanged) {
            const catalog = await loadNamayehCatalog(store);
            let updated = false;
            for (const item of catalog.items) {
                if (item.artistUsername === username && item.artistDisplayName !== profile.displayName) {
                    item.artistDisplayName = String(profile.displayName || username);
                    updated = true;
                }
            }
            if (updated) await saveNamayehCatalog(store, catalog);
        }

        res.json({
            success: true,
            username: safePublicUsername(profile, username),
            role: profile.role || 'user',
            isSuspended: profile.isSuspended === true,
        });
    });

    app.delete('/api/admin/users/:username', async (req, res) => {
        if (!isOwner(req)) return res.status(403).json({ error: 'Forbidden' });
        const rawUsername = req.params.username;
        const row = await resolveUserRowByIdentifier(store, rawUsername);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const username = row.username;
        if (username === 'admin') return res.status(403).json({ error: 'Cannot delete super admin' });

        await store.deleteUser(username);
        // Deauthorize immediately: kill any access/refresh tokens and flag the username so a
        // live session cookie stops working at once (auth middleware checks this).
        markUserDeleted(username);
        try { await revokeAllAccessTokens(store, username); } catch (e) { console.error('[delete_user] revoke access tokens failed:', e); }
        try { await revokeAllRefreshTokens(store, username); } catch (e) { console.error('[delete_user] revoke refresh tokens failed:', e); }
        void logActivity(req, 'delete_user', { username });
        res.json({ success: true });
    });

    const adminLoginLimiter = rateLimit({
        windowMs: 10 * 60 * 1000,
        max: 10,
        keyGenerator: trustedRateLimitKeyGenerator,
        validate: { keyGeneratorIpFallback: false },
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Too many login attempts. Try again later.' },
    });

    app.post('/api/admin/login', adminLoginLimiter, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const username = normalizeAdminUsername(req.body?.username);
        const password = String(req.body?.password || '');
        const otpCode = String(req.body?.otpCode || '').trim();
        if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
        
        const envAdminUser = normalizeAdminUsername(process.env.ADMIN_USERNAME || '');
        const envAdminPass = String(process.env.ADMIN_PASSWORD || '');
        const envBypassEnabled = !!(envAdminUser && envAdminPass);
        if (envBypassEnabled && username === envAdminUser && password === envAdminPass) {
            const admins = await getAdminUsers();
            const configured = admins.find((a) => normalizeAdminUsername(a.username) === username);
            if (configured?.twoFactorEnabled) {
                if (!configured.twoFactorSecret || !verifyTotpCode(configured.twoFactorSecret, otpCode)) {
                    return res.status(401).json({ error: 'Invalid 2FA code' });
                }
            }
            let row = await store.getUserRow(username);
            if (!row) {
                row = {
                    username,
                    profile: {
                        username,
                        password: "", // Handled by bypass
                        displayName: "مدیر کل",
                        profilePic: null,
                        createdAt: Date.now(),
                    },
                    playlists: [],
                    favorites: [],
                    favoritePlaylists: [],
                    listeningHistory: [],
                    listeningStats: { daily: {} },
                    profileFiles: {},
                };
                await store.saveUserRow(row);
            }
            const issuedAt = Date.now();
            return req.session.regenerate((regenErr) => {
                if (regenErr) {
                    console.error('[admin/login] session regenerate failed:', regenErr);
                    return res.status(500).json({ error: 'Session initialization failed' });
                }
                req.session.user = { username, displayName: "مدیر کل" };
                req.session.adminRole = 'owner';
                req.session.adminAuthSource = 'env';
                req.session.adminIssuedAt = issuedAt;
                req.session.save((saveErr) => {
                    if (saveErr) {
                        console.error('[admin/login] session save failed:', saveErr);
                        return res.status(500).json({ error: 'Session initialization failed' });
                    }
                    void issueAdminAccessToken(store, {
                        username,
                        displayName: 'مدیر کل',
                        role: 'owner',
                        authSource: 'env',
                        issuedAt,
                    })
                        .then((issuedToken) =>
                            res.json({
                                success: true,
                                user: req.session.user,
                                role: 'owner',
                                permissions: createFullPermissions(),
                                adminToken: issuedToken.token,
                                adminTokenExpiresAt: issuedToken.expiresAt,
                            }),
                        )
                        .catch(() =>
                            res.json({
                                success: true,
                                user: req.session.user,
                                role: 'owner',
                                permissions: createFullPermissions(),
                            }),
                        );
                });
            });
        }

        const admins = await getAdminUsers();
        const adminUser = admins.find((a) => normalizeAdminUsername(a.username) === username);
        
        if (adminUser && await bcrypt.compare(password, adminUser.passwordHash)) {
            if (adminUser.twoFactorEnabled) {
                if (!adminUser.twoFactorSecret || !verifyTotpCode(adminUser.twoFactorSecret, otpCode)) {
                    return res.status(401).json({ error: 'Invalid 2FA code' });
                }
            }
            // Still ensure they have a standard user profile so that display names work nicely
            let row = await store.getUserRow(username);
            if (!row) {
                row = {
                    username,
                    profile: {
                        username,
                        password: adminUser.passwordHash,
                        displayName: adminUser.role === 'owner' ? 'Administrator' : username,
                        profilePic: null,
                        createdAt: Date.now(),
                    },
                    playlists: [],
                    favorites: [],
                    favoritePlaylists: [],
                    listeningHistory: [],
                    listeningStats: { daily: {} },
                    profileFiles: {},
                };
                await store.saveUserRow(row);
            }
            const profile = row.profile as any;
            const issuedAt = Date.now();
            const permissions = adminUser.role === 'owner'
                ? createFullPermissions()
                : normalizeAdminPermissions(adminUser.permissions);
            req.session.regenerate((regenErr) => {
                if (regenErr) {
                    console.error('[admin/login] session regenerate failed:', regenErr);
                    return res.status(500).json({ error: 'Session initialization failed' });
                }
                req.session.user = { username, displayName: profile.displayName };
                req.session.adminRole = adminUser.role;
                req.session.adminAuthSource = 'db';
                req.session.adminIssuedAt = issuedAt;
                req.session.save((saveErr) => {
                    if (saveErr) {
                        console.error('[admin/login] session save failed:', saveErr);
                        return res.status(500).json({ error: 'Session initialization failed' });
                    }
                    void issueAdminAccessToken(store, {
                        username,
                        displayName: String(profile.displayName || username),
                        role: adminUser.role,
                        authSource: 'db',
                        issuedAt,
                    })
                        .then((issuedToken) =>
                            res.json({
                                success: true,
                                user: req.session.user,
                                role: adminUser.role,
                                permissions,
                                adminToken: issuedToken.token,
                                adminTokenExpiresAt: issuedToken.expiresAt,
                            }),
                        )
                        .catch(() =>
                            res.json({
                                success: true,
                                user: req.session.user,
                                role: adminUser.role,
                                permissions,
                            }),
                        );
                });
            });
        } else {
            res.status(401).json({ error: 'Invalid admin credentials' });
        }
    });

    // --- Admin Users Management Endpoints ---
    app.get('/api/admin/admins', ownerAuthenticate, async (req, res) => {
        const admins = await getAdminUsers();
        res.json({
            admins: admins.map(a => ({
                username: a.username,
                displayName: a.displayName || a.username,
                role: a.role,
                telegramUserId: a.telegramUserId || '',
                permissions: a.role === 'owner' ? createFullPermissions() : normalizeAdminPermissions(a.permissions),
                twoFactorEnabled: Boolean(a.twoFactorEnabled),
                createdAt: a.createdAt,
            })),
        });
    });

    app.post('/api/admin/admins', ownerAuthenticate, async (req, res) => {
        const { username, password, role, displayName, telegramUserId, permissions } = req.body || {};
        if (!username || !password || !role) return res.status(400).json({ error: 'Missing fields' });
        if (role !== 'limited') return res.status(400).json({ error: 'Only limited admins can be created' });
        if (!hasStrongPassword(password)) {
            return res.status(400).json({
                error: `Weak password. Use at least ${PASSWORD_MIN_LEN} chars including upper/lowercase and number.`,
            });
        }
        
        const admins = await getAdminUsers();
        const normalized = normalizeAdminUsername(username);
        if (!normalized) return res.status(400).json({ error: 'Invalid username' });
        if (admins.some(a => normalizeAdminUsername(a.username) === normalized)) return res.status(400).json({ error: 'Admin already exists' });
        
        const normalizedPermissions = normalizeAdminPermissions(permissions);
        admins.push({
            username: normalized,
            displayName: String(displayName || '').trim().slice(0, 80) || normalized,
            telegramUserId: String(telegramUserId || '').trim().replace(/[^0-9@a-zA-Z_]/g, '').slice(0, 64),
            permissions: normalizedPermissions,
            passwordHash: await bcrypt.hash(password, 10),
            role: 'limited',
            createdAt: Date.now()
        });
        await saveAdminUsers(admins);
        void logActivity(req, 'admin_created', { username: normalized });
        res.json({ success: true });
    });

    app.put('/api/admin/admins/:username/permissions', ownerAuthenticate, async (req, res) => {
        const normalizedTarget = normalizeAdminUsername(req.params.username);
        const admins = await getAdminUsers();
        const idx = admins.findIndex((a) => normalizeAdminUsername(a.username) === normalizedTarget);
        if (idx === -1) return res.status(404).json({ error: 'Admin not found' });
        if (admins[idx].role === 'owner') return res.status(400).json({ error: 'Cannot modify owner permissions' });

        if (req.body?.displayName !== undefined) {
            admins[idx].displayName = String(req.body.displayName || '').trim().slice(0, 80) || admins[idx].username;
        }
        if (req.body?.telegramUserId !== undefined) {
            admins[idx].telegramUserId = String(req.body.telegramUserId || '').trim().replace(/[^0-9@a-zA-Z_]/g, '').slice(0, 64);
        }
        if (req.body?.permissions !== undefined) {
            admins[idx].permissions = normalizeAdminPermissions(req.body.permissions);
        }
        await saveAdminUsers(admins);
        void logActivity(req, 'admin_permissions_updated', { username: admins[idx].username });
        res.json({
            success: true,
            admin: {
                username: admins[idx].username,
                displayName: admins[idx].displayName || admins[idx].username,
                role: admins[idx].role,
                telegramUserId: admins[idx].telegramUserId || '',
                permissions: normalizeAdminPermissions(admins[idx].permissions),
            },
        });
    });

    app.get('/api/admin/security/anti-scraper', ownerAuthenticate, (_req, res) => {
        res.json({
            config: getAntiScraperConfig(),
            stats: getAntiScraperStats(),
        });
    });

    app.put('/api/admin/security/anti-scraper', ownerAuthenticate, (req, res) => {
        const updated = updateAntiScraperConfig((req.body || {}) as Record<string, unknown>);
        void logActivity(req, 'anti_scraper_updated', updated);
        res.json({
            success: true,
            config: updated,
            stats: getAntiScraperStats(),
        });
    });

    app.delete('/api/admin/admins/:username', ownerAuthenticate, async (req, res) => {
        const normalizedTarget = normalizeAdminUsername(req.params.username);
        const admins = await getAdminUsers();
        const adminIndex = admins.findIndex((a) => normalizeAdminUsername(a.username) === normalizedTarget);
        if (adminIndex === -1) return res.status(404).json({ error: 'Admin not found' });
        if (admins[adminIndex].role === 'owner') return res.status(400).json({ error: 'Cannot delete owner' });
        
        const deletedUsername = admins[adminIndex].username;
        admins.splice(adminIndex, 1);
        await saveAdminUsers(admins);
        purgeAdminFileSessions(deletedUsername);
        await revokeAllAdminAccessTokensForUser(store, deletedUsername).catch(() => 0);
        void logActivity(req, 'admin_deleted', { username: deletedUsername });
        res.json({ success: true });
    });

    app.put('/api/admin/admins/:username/password', ownerAuthenticate, async (req, res) => {
        const { username } = req.params;
        const { password } = req.body;
        if (!password) return res.status(400).json({ error: 'Password required' });
        if (!hasStrongPassword(password)) {
            return res.status(400).json({
                error: `Weak password. Use at least ${PASSWORD_MIN_LEN} chars including upper/lowercase and number.`,
            });
        }
        
        const admins = await getAdminUsers();
        const adminIndex = admins.findIndex(a => normalizeAdminUsername(a.username) === normalizeAdminUsername(username));
        if (adminIndex === -1) return res.status(404).json({ error: 'Admin not found' });
        if (admins[adminIndex].role === 'owner') return res.status(400).json({ error: 'Use owner credentials endpoint' });
        
        admins[adminIndex].passwordHash = await bcrypt.hash(password, 10);
        admins[adminIndex].sessionInvalidatedAfter = Date.now();
        await saveAdminUsers(admins);
        purgeAdminFileSessions(admins[adminIndex].username);
        await revokeAllAdminAccessTokensForUser(store, admins[adminIndex].username).catch(() => 0);
        void logActivity(req, 'admin_password_reset', { username: admins[adminIndex].username });
        res.json({ success: true });
    });

    app.put('/api/admin/owner/credentials', ownerAuthenticate, async (req, res) => {
        const username = normalizeAdminUsername(req.body?.username);
        const password = String(req.body?.password || '');
        if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
        if (!hasStrongPassword(password)) {
            return res.status(400).json({
                error: `Weak password. Use at least ${PASSWORD_MIN_LEN} chars including upper/lowercase and number.`,
            });
        }
        
        const admins = await getAdminUsers();
        const owner = admins.find(a => a.role === 'owner');
        if (!owner) return res.status(500).json({ error: 'Owner not found' });
        
        // Ensure new username doesn't conflict
        if (
            normalizeAdminUsername(username) !== normalizeAdminUsername(owner.username) &&
            admins.some((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(username) && a.role !== 'owner')
        ) {
            return res.status(400).json({ error: 'Username taken by another admin' });
        }
        
        // Also update standard user profile to match new username (for data integrity)
        // This is a bit complex since user records are keyed by username, but for admin, it's ok.
        const oldUsername = owner.username;
        if (oldUsername !== username) {
            let row = await store.getUserRow(oldUsername);
            if (row) {
                await store.deleteUser(oldUsername);
                row.username = username;
                row.profile.username = username;
                row.profile.password = await bcrypt.hash(password, 10);
                await store.saveUserRow(row);
            }
        }
        
        owner.username = username;
        owner.passwordHash = await bcrypt.hash(password, 10);
        
        await saveAdminUsers(admins);
        
        // Update session
        if (req.session.user) {
            req.session.user.username = username;
        }
        
        res.json({ success: true });
    });

    app.get('/api/admin/security/profile', adminAuthenticate, async (req, res) => {
        const activeAdmin = getRequestAdmin(req);
        const username = String(activeAdmin?.username || '');
        const normalized = normalizeAdminUsername(username);
        const admins = await getAdminUsers();
        const admin = admins.find((a) => normalizeAdminUsername(a.username) === normalized);
        if (admin) {
            return res.json({
                username: admin.username,
                role: admin.role,
                twoFactorEnabled: !!admin.twoFactorEnabled,
                source: activeAdmin?.authSource === 'env' ? 'env' : 'db',
            });
        }
        const envOwner = isEnvOwnerEnabled();
        if (
            activeAdmin?.role === 'owner' &&
            envOwner.enabled &&
            normalized === envOwner.envUser
        ) {
            return res.json({
                username: envOwner.envUser,
                role: 'owner',
                twoFactorEnabled: false,
                source: 'env',
            });
        }
        return res.status(404).json({ error: 'Admin not found' });
    });

    app.post('/api/admin/security/change-credentials', adminAuthenticate, async (req, res) => {
        const activeAdmin = getRequestAdmin(req);
        const currentUsername = String(activeAdmin?.username || '').trim();
        const currentPassword = String(req.body?.currentPassword || '');
        const newUsernameRaw = String(req.body?.newUsername || '').trim();
        const newPasswordRaw = String(req.body?.newPassword || '');
        if (!currentUsername) return res.status(401).json({ error: 'Unauthorized' });
        if (!currentPassword) return res.status(400).json({ error: 'Current password is required' });

        const newUsername = newUsernameRaw ? normalizeAdminUsername(newUsernameRaw) : '';
        const newPassword = newPasswordRaw.trim();
        if (!newUsername && !newPassword) {
            return res.status(400).json({ error: 'Provide new username and/or new password' });
        }

        const admins = await getAdminUsers();
        const idx = admins.findIndex((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(currentUsername));
        if (idx === -1) return res.status(404).json({ error: 'Admin not found' });
        const target = admins[idx];

        const ok = await bcrypt.compare(currentPassword, target.passwordHash).catch(() => false);
        if (!ok) return res.status(400).json({ error: 'Current password is incorrect' });

        if (newUsername) {
            if (newUsername.length < 3) return res.status(400).json({ error: 'Username must be at least 3 chars' });
            const conflict = admins.some((a, i) => i !== idx && normalizeAdminUsername(a.username) === newUsername);
            if (conflict) return res.status(400).json({ error: 'Username already taken by another admin' });
            target.username = newUsername;
        }
        if (newPassword) {
            if (!hasStrongPassword(newPassword)) {
                return res.status(400).json({
                    error: `Weak password. Use at least ${PASSWORD_MIN_LEN} chars including upper/lowercase and number.`,
                });
            }
            target.passwordHash = await bcrypt.hash(newPassword, 10);
            target.sessionInvalidatedAfter = Date.now();
        }
        await saveAdminUsers(admins);
        let refreshedAdminToken: { token: string; expiresAt: number } | null = null;
        if (newPassword) {
            const nextIssuedAt = Date.now();
            if (req.session?.adminRole) req.session.adminIssuedAt = nextIssuedAt;
            purgeAdminFileSessions(target.username, String(req.sessionID || ''));
            await revokeAllAdminAccessTokensForUser(store, currentUsername).catch(() => 0);
            if (extractAdminToken(req)) {
                refreshedAdminToken = await issueAdminAccessToken(store, {
                    username: target.username,
                    displayName: String(target.displayName || target.username),
                    role: target.role,
                    authSource: 'db',
                    issuedAt: nextIssuedAt,
                }).catch(() => null);
            }
        }
        if (req.session?.user) req.session.user.username = target.username;
        void logActivity(req, 'admin_change_credentials', { username: target.username });
        res.json({
            success: true,
            username: target.username,
            ...(refreshedAdminToken
                ? { adminToken: refreshedAdminToken.token, adminTokenExpiresAt: refreshedAdminToken.expiresAt }
                : {}),
        });
    });

    const ADMIN_PENDING_2FA_DOC_ID = 'admin_pending_2fa';
    const PENDING_2FA_TTL_MS = 10 * 60_000;
    const loadPending2FAMap = async (): Promise<Record<string, { secret: string; issuedAt: number }>> => {
        const raw = await store.loadAppDocument<Record<string, { secret?: string; issuedAt?: number }>>(ADMIN_PENDING_2FA_DOC_ID).catch(() => null);
        const now = Date.now();
        const out: Record<string, { secret: string; issuedAt: number }> = {};
        if (raw && typeof raw === 'object') {
            for (const [k, v] of Object.entries(raw)) {
                if (!v || typeof v !== 'object') continue;
                const rec = v as { secret?: unknown; issuedAt?: unknown };
                if (typeof rec.secret === 'string' && typeof rec.issuedAt === 'number' && now - rec.issuedAt <= PENDING_2FA_TTL_MS) {
                    out[k] = { secret: rec.secret, issuedAt: rec.issuedAt };
                }
            }
        }
        return out;
    };

    app.post('/api/admin/security/2fa/setup', adminAuthenticate, async (req, res) => {
        const username = String(getRequestAdmin(req)?.username || '').trim();
        if (!username) return res.status(401).json({ error: 'Unauthorized' });
        const normKey = normalizeAdminUsername(username);
        const secret = toBase32(crypto.randomBytes(20));
        const issuedAt = Date.now();
        const pendingMap = await loadPending2FAMap();
        pendingMap[normKey] = { secret, issuedAt };
        await store.saveAppDocument(ADMIN_PENDING_2FA_DOC_ID, pendingMap);
        if (req.session) {
            req.session.adminPending2FASecret = secret;
            req.session.adminPending2FAIssuedAt = issuedAt;
        }
        const issuer = encodeURIComponent('Khime Admin');
        const label = encodeURIComponent(`admin:${username}`);
        const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
        res.json({ success: true, secret, otpauthUri });
    });

    app.post('/api/admin/security/2fa/enable', adminAuthenticate, async (req, res) => {
        const username = String(getRequestAdmin(req)?.username || '').trim();
        const code = String(req.body?.code || '').trim();
        if (!username) return res.status(401).json({ error: 'Unauthorized' });
        const normKey = normalizeAdminUsername(username);
        const pendingMap = await loadPending2FAMap();
        const pendingDoc = pendingMap[normKey];
        const sessionMatchesUser = normalizeAdminUsername(req.session?.user?.username) === normKey;
        const secret = String(pendingDoc?.secret || (sessionMatchesUser ? req.session?.adminPending2FASecret : '') || '').trim();
        const issuedAt = Number(pendingDoc?.issuedAt || (sessionMatchesUser ? req.session?.adminPending2FAIssuedAt : 0) || 0);
        if (!secret || !issuedAt || Date.now() - issuedAt > PENDING_2FA_TTL_MS) {
            return res.status(400).json({ error: '2FA setup expired, generate a new secret' });
        }
        if (!verifyTotpCode(secret, code)) return res.status(400).json({ error: 'Invalid verification code' });

        const admins = await getAdminUsers();
        const idx = admins.findIndex((a) => normalizeAdminUsername(a.username) === normKey);
        if (idx === -1) return res.status(404).json({ error: 'Admin not found' });
        admins[idx].twoFactorEnabled = true;
        admins[idx].twoFactorSecret = secret;
        await saveAdminUsers(admins);
        delete pendingMap[normKey];
        await store.saveAppDocument(ADMIN_PENDING_2FA_DOC_ID, pendingMap).catch(() => undefined);
        if (req.session) {
            delete req.session.adminPending2FASecret;
            delete req.session.adminPending2FAIssuedAt;
        }
        void logActivity(req, 'admin_2fa_enabled', { username });
        res.json({ success: true, twoFactorEnabled: true });
    });

    app.post('/api/admin/security/2fa/disable', adminAuthenticate, async (req, res) => {
        const username = String(getRequestAdmin(req)?.username || '').trim();
        const currentPassword = String(req.body?.currentPassword || '');
        const code = String(req.body?.code || '').trim();
        if (!username) return res.status(401).json({ error: 'Unauthorized' });
        if (!currentPassword) return res.status(400).json({ error: 'Current password required' });

        const admins = await getAdminUsers();
        const idx = admins.findIndex((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(username));
        if (idx === -1) return res.status(404).json({ error: 'Admin not found' });
        const admin = admins[idx];
        const passOk = await bcrypt.compare(currentPassword, admin.passwordHash).catch(() => false);
        if (!passOk) return res.status(400).json({ error: 'Current password is incorrect' });
        if (admin.twoFactorEnabled && admin.twoFactorSecret && !verifyTotpCode(admin.twoFactorSecret, code)) {
            return res.status(400).json({ error: 'Invalid 2FA code' });
        }
        admin.twoFactorEnabled = false;
        delete admin.twoFactorSecret;
        await saveAdminUsers(admins);
        void logActivity(req, 'admin_2fa_disabled', { username });
        res.json({ success: true, twoFactorEnabled: false });
    });

    app.get('/api/admin/security/sessions', adminAuthenticate, async (req, res) => {
        const activeAdmin = getRequestAdmin(req);
        if (store.mongo) {
            return res.json({
                sessions: [
                    {
                        sid: String(req.sessionID || ''),
                        username: String(activeAdmin?.username || ''),
                        role: String(activeAdmin?.role || 'limited'),
                        current: true,
                        lastSeenAt: Date.now(),
                        expiresAt: req.session.cookie?.expires ? Date.parse(String(req.session.cookie.expires)) : null,
                    },
                ],
                storeMode: 'mongo',
            });
        }
        const sessionsDir = path.join(store.usersDir, 'sessions');
        if (!fs.existsSync(sessionsDir)) return res.json({ sessions: [], storeMode: 'file' });
        const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.json'));
        const currentSid = String(req.sessionID || '');
        const viewerUsername = String(activeAdmin?.username || '');
        const viewerRole = String(activeAdmin?.role || 'limited');
        const rows: Array<{
            sid: string;
            username: string;
            role: string;
            current: boolean;
            lastSeenAt: number;
            expiresAt: number | null;
        }> = [];
        for (const file of files) {
            try {
                const sid = decodeURIComponent(file.replace(/\.json$/, ''));
                const full = path.join(sessionsDir, file);
                const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
                if (!raw?.adminRole || !raw?.user?.username) continue;
                if (viewerRole !== 'owner' && String(raw.user.username || '') !== viewerUsername) continue;
                const stat = fs.statSync(full);
                const expiresAt = raw?.cookie?.expires ? Date.parse(String(raw.cookie.expires)) : NaN;
                rows.push({
                    sid,
                    username: String(raw.user.username),
                    role: String(raw.adminRole),
                    current: sid === currentSid,
                    lastSeenAt: Number(stat.mtimeMs || Date.now()),
                    expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
                });
            } catch {
                /* ignore invalid session file */
            }
        }
        rows.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
        res.json({ sessions: rows, storeMode: 'file' });
    });

    app.delete('/api/admin/security/sessions/:sid', adminAuthenticate, async (req, res) => {
        const activeAdmin = getRequestAdmin(req);
        const sid = String(req.params.sid || '').trim();
        if (!sid || sid.includes('..') || sid.includes('/') || sid.includes('\\')) {
            return res.status(400).json({ error: 'invalid_sid' });
        }
        if (store.mongo) {
            if (sid === String(req.sessionID || '')) {
                req.session.destroy(() => undefined);
                void logActivity(req, 'admin_session_revoked', { sid });
                return res.json({ success: true });
            }
            return res.status(501).json({ error: 'targeted_mongo_session_delete_unsupported' });
        }
        const sessionsDir = path.resolve(path.join(store.usersDir, 'sessions'));
        const target = path.resolve(path.join(sessionsDir, `${encodeURIComponent(sid)}.json`));
        if (!target.startsWith(sessionsDir + path.sep) || !fs.existsSync(target)) {
            return res.status(404).json({ error: 'session_not_found' });
        }
        if (activeAdmin?.role !== 'owner') {
            try {
                const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
                if (String(raw?.user?.username || '') !== String(activeAdmin?.username || '')) {
                    return res.status(403).json({ error: 'forbidden' });
                }
            } catch {
                return res.status(403).json({ error: 'forbidden' });
            }
        }
        fs.rmSync(target, { force: true });
        if (sid === String(req.sessionID || '')) req.session.destroy(() => undefined);
        void logActivity(req, 'admin_session_revoked', { sid });
        res.json({ success: true });
    });

    app.post('/api/admin/security/sessions/revoke-others', adminAuthenticate, async (req, res) => {
        const activeAdmin = getRequestAdmin(req);
        const keepAdminToken = extractAdminToken(req);
        if (store.mongo) {
            const admins = await getAdminUsers();
            const username = normalizeAdminUsername(activeAdmin?.username);
            const idx = admins.findIndex((a) => normalizeAdminUsername(a.username) === username);
            if (idx !== -1) {
                const now = Date.now();
                admins[idx].sessionInvalidatedAfter = now;
                await saveAdminUsers(admins);
                if (req.session?.adminRole) req.session.adminIssuedAt = now;
            }
            await revokeAllAdminAccessTokensForUser(store, username, keepAdminToken).catch(() => 0);
            void logActivity(req, 'admin_sessions_revoke_others', { storeMode: 'mongo' });
            return res.json({ success: true, removed: 0, invalidatedBefore: Date.now() });
        }
        const sessionsDir = path.join(store.usersDir, 'sessions');
        const currentSid = String(req.sessionID || '');
        const username = String(activeAdmin?.username || '');
        let removed = 0;
        if (fs.existsSync(sessionsDir)) {
            for (const file of fs.readdirSync(sessionsDir)) {
                if (!file.endsWith('.json')) continue;
                const sid = decodeURIComponent(file.replace(/\.json$/, ''));
                if (!sid || sid === currentSid) continue;
                const full = path.join(sessionsDir, file);
                try {
                    const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
                    if (String(raw?.user?.username || '') !== username) continue;
                    fs.rmSync(full, { force: true });
                    removed += 1;
                } catch {
                    /* ignore parse errors */
                }
            }
        }
        removed += await revokeAllAdminAccessTokensForUser(store, username, keepAdminToken).catch(() => 0);
        void logActivity(req, 'admin_sessions_revoke_others', { removed });
        res.json({ success: true, removed });
    });

    // Unified Cross-Platform Notification Platform Routes (in-app + Android/iOS/Web push)
    const { runSchedulerTick: runNotificationSchedulerTick } = registerNotificationRoutes(app, {
        store,
        authenticate,
        adminAuthenticate,
        getMusicIndex: () => musicIndex as unknown as TrackMeta[],
        parseListQuery,
        paginateArray,
        logActivity,
        emitSync: (event) => {
            if (event.type === 'sync') {
                io.emit('notifications:sync', { at: Date.now() });
                return;
            }
            if (Array.isArray(event.usernames)) {
                for (const uname of event.usernames) {
                    io.to(`user-playback:${uname}`).emit('notification:new', { notification: event.notification });
                    io.to(`user-playback:${uname}`).emit('notifications:sync', { at: Date.now() });
                }
                return;
            }
            // Global announcement: send content-free sync signal so only authenticated sessions fetch /api/notifications
            io.emit('notifications:sync', { at: Date.now() });
        },
    });
    void ensureVapidKeys(store).catch((err) => {
        console.error('[push][vapid] startup check failed:', err instanceof Error ? err.message : 'unknown');
    });
    const notifBootTimer = setTimeout(() => {
        void runNotificationSchedulerTick().catch((err) => console.error('[NotificationScheduler] Boot recovery failed:', err));
    }, 3_000);
    if (typeof notifBootTimer.unref === 'function') notifBootTimer.unref();
    const notifSchedulerTimer = setInterval(() => {
        void runNotificationSchedulerTick().catch((err) => console.error('[NotificationScheduler] Tick failed:', err));
    }, 15_000);
    if (typeof notifSchedulerTimer.unref === 'function') notifSchedulerTimer.unref();

    // Listening Intelligence, Interest Profiles, Audience Segmentation & Recommendation Engagement Routes
    registerListeningIntelligenceRoutes(app, {
        store,
        authenticate,
        adminAuthenticate,
        getMusicIndex: () => musicIndex as unknown as TrackMeta[],
        logActivity,
    });

    // Auth API — Hardened OTP pipeline (zero OTP/PII leakage, atomic rate limits, honest SMS.ir errors)
    app.post('/api/auth/send-otp', otpSendLimiter, async (req, res) => {
        try {
            const purpose = normalizeOtpPurpose(req.body?.purpose, 'auth');
            const result = await handleHardenedOtpSend(req, {
                operation: 'send_otp',
                rawPhone: req.body?.mobile,
                purpose,
                digits: 5,
            });
            if (result.retryAfterSec) {
                res.setHeader('Retry-After', String(result.retryAfterSec));
            }
            res.status(result.httpStatus).json(result.body);
        } catch (err) {
            console.error('[auth/send-otp] unexpected error:', err instanceof Error ? err.message : 'unknown');
            sendApiError(res, 500, 'internal', 'خطایی در ارسال کد تایید رخ داد. لطفا دوباره تلاش کنید.');
        }
    });

    app.post('/api/auth/verify-otp', otpVerifyLimiter, async (req, res) => {
        try {
            const purpose = normalizeOtpPurpose(req.body?.purpose, 'auth');
            const verifyResult = await handleHardenedOtpVerify(req, {
                operation: 'verify_otp',
                rawPhone: req.body?.mobile,
                rawCode: req.body?.code,
                purpose,
            });
            if (!verifyResult.ok) {
                return res.status(verifyResult.httpStatus).json(verifyResult.body);
            }

            const mobile = verifyResult.mobile;

            await waitForPhoneUsernameMigration();

            // Check if user exists by phone number (supports both migrated and legacy records)
            const existingRow = await findUserRowByPhone(store, mobile);
            if (existingRow) {
                // Only `login` or unified `auth` OTP can sign into an existing account
                if (purpose !== 'login' && purpose !== 'auth') {
                    await clearVerifiedMobile(mobile);
                    return sendApiError(res, 400, 'bad_request', 'کد تایید وارد شده نادرست یا منقضی شده است.');
                }
                if ((existingRow.profile as Record<string, unknown> | undefined)?.isSuspended === true) {
                    await clearVerifiedMobile(mobile);
                    return sendApiError(res, 403, 'account_suspended', 'این حساب کاربری توسط مدیریت مسدود شده است.');
                }
                const row = await ensureNonPhoneUsername(store, existingRow, { storageDir });
                markUserActive(row.username);
                await clearVerifiedMobile(mobile);
                delete req.session.verifiedMobile;
                delete req.session.verifiedMobilePurpose;
                return completeOtpLoginResponse(store, row, mobile, req, res, logActivity, bumpPlatformMetric);
            }

            // If user does NOT exist yet:
            // - Strictly reject `login`-only OTP from transitioning to registration
            if (purpose === 'login') {
                await clearVerifiedMobile(mobile);
                return sendApiError(res, 400, 'bad_request', 'کد تایید وارد شده نادرست یا منقضی شده است.');
            }
            // - In unified AuthScreen `auth` flow, promote verified token strictly to single-purpose `register`
            if (purpose === 'auth') {
                await markMobileVerified(mobile, 'register');
                req.session.verifiedMobile = mobile;
                req.session.verifiedMobilePurpose = 'register';
            } else {
                req.session.verifiedMobile = mobile;
                req.session.verifiedMobilePurpose = purpose;
            }

            res.json({ success: true, exists: false });
        } catch (err) {
            console.error('[auth/verify-otp] unexpected error:', err instanceof Error ? err.message : 'unknown');
            sendApiError(res, 500, 'internal', 'خطایی در تایید کد رخ داد.');
        }
    });

    app.post('/api/auth/register-otp', otpVerifyLimiter, async (req, res) => {
        try {
            const mobile = normalizePhone(String(req.body?.mobile || '').trim());
            const displayName = String(req.body?.displayName || '').trim();
            const customUsernameRaw = req.body?.username !== undefined ? String(req.body.username).trim() : '';

            if (!mobile || !displayName || !isValidIranMobile(mobile)) {
                return sendApiError(res, 400, 'bad_request', 'شماره موبایل معتبر و نام و نام خانوادگی الزامی هستند.');
            }

            // STRICT single-purpose consumption (`register` ONLY — no multi-purpose array!)
            const consumedServerFlag = await consumeMobileVerified(mobile, 'register');
            const sessionMatches = req.session.verifiedMobile === mobile && req.session.verifiedMobilePurpose === 'register';
            if (!consumedServerFlag && !sessionMatches) {
                return sendApiError(res, 400, 'bad_request', 'شماره موبایل برای ثبت‌نام تایید نشده است.');
            }
            delete req.session.verifiedMobile;
            delete req.session.verifiedMobilePurpose;

            await waitForPhoneUsernameMigration();
            const existingByPhone = await findUserRowByPhone(store, mobile);
            if (existingByPhone) {
                return sendApiError(res, 409, 'conflict', 'این حساب از قبل ثبت شده است.');
            }

            let chosenCustomUsername: string | undefined;
            if (customUsernameRaw) {
                const check = await isUsernameAvailable(store, customUsernameRaw);
                if (!check.available || !check.validation || 'code' in check.validation) {
                    const code = check.validation && 'code' in check.validation ? check.validation.code : 'username_taken';
                    const message = check.validation && 'message' in check.validation
                        ? check.validation.message
                        : 'این نام کاربری قبلاً انتخاب شده است.';
                    return res.status(check.reason === 'taken' ? 409 : 400).json({ error: code, message });
                }
                chosenCustomUsername = check.validation.username;
            }

            const randomColor = profileColors[Math.floor(Math.random() * profileColors.length)];
            const row = await createOtpUserRow(
                store,
                mobile,
                displayName,
                randomColor,
                SIGNUP_SOURCE_APP,
                chosenCustomUsername,
            );

            // If a manager was pre-assigned to a catalog stub with this display name, merge
            try {
                const normDisplay = displayName.trim().toLowerCase().replace(/\s+/g, ' ');
                if (normDisplay) {
                    const idx = await loadArtistIndex(store);
                    const existingUsername = idx.byName[normDisplay];
                    if (existingUsername && existingUsername !== row.username) {
                        const stubRow = await resolveUserRowByIdentifier(store, existingUsername).catch(() => null);
                        const stubProfile = stubRow?.profile as Record<string, unknown> | undefined;
                        if (stubProfile?.artistVerification) {
                            console.log('[register-otp] merging catalog artist stub', existingUsername, '→', row.username);
                            row.profile = {
                                ...row.profile,
                                isArtist: true,
                                role: 'artist',
                                artistVerification: stubProfile.artistVerification,
                            };
                            idx.byName[normDisplay] = row.username;
                            await saveArtistIndex(store, idx);
                        }
                    }
                }
            } catch (mergeErr) {
                console.error('[register-otp] artist merge check failed:', mergeErr instanceof Error ? mergeErr.message : 'unknown');
            }

            const signupPlatform = detectSignupPlatform(req);
            row.profile = { ...(row.profile as Record<string, unknown>), signupPlatform };
            await store.saveUserRow(row);
            await registerPhoneIndex(store, mobile, row.username).catch(() => undefined);

            const publicHandle = safePublicUsername(row.profile as Record<string, unknown>, row.username);
            await clearVerifiedMobile(mobile);
            req.session.user = { username: row.username, displayName };
            await logActivity(req, 'Register (OTP)', { username: row.username, platform: signupPlatform });
            void telegramBot.notifyNewUserSignup({
                username: publicHandle || row.username,
                displayName,
                platform: signupPlatform,
                method: 'تلفن همراه (OTP)',
            });
            void bumpPlatformMetric(store, 'registrations', 1).catch(() => undefined);
            void bumpCampaignMetric(store, 'registrations', 1).catch(() => undefined);
            const issued = await issueAccessToken(store, row.username);
            const refresh = await issueRefreshToken(store, row.username);
            res.json({
                success: true,
                user: { username: publicHandle, displayName },
                accessToken: issued.token,
                tokenType: 'Bearer',
                expiresAt: issued.expiresAt,
                refreshToken: refresh.token,
                refreshExpiresAt: refresh.expiresAt,
            });
        } catch (err) {
            console.error('[auth/register-otp] unexpected error:', err instanceof Error ? err.message : 'unknown');
            sendApiError(res, 500, 'internal', 'خطایی در ثبت‌نام رخ داد. لطفا مجدداً تلاش کنید.');
        }
    });

    // Admin-only zero-PII OTP security audit & provider health endpoint
    app.get('/api/admin/security/otp-audit', adminAuthenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
        const cfg = getOtpRateLimitConfig();
        const storage = getOtpBackendHealth();
        let circuitBreaker = { open: false, reason: 'none', consecutiveFailures: 0, openedAt: 0, openUntil: 0 };
        if (storage.mode !== 'unavailable') {
            circuitBreaker = await getCircuitBreakerState().catch(() => circuitBreaker);
        }
        res.json({
            smsProvider: getSmsProviderHealth(),
            storage,
            challengeMode: getActiveChallengeMode(),
            budgetConfigIrr: {
                smsCostIrr: cfg.smsCostIrr,
                dailyCostCapIrr: cfg.dailyCostCapIrr,
                currency: 'IRR',
            },
            circuitBreaker,
            alerts: getRecentOtpAlerts(30),
            events: getRecentOtpAuditEvents(limit),
        });
    });
    app.get('/api/auth/check-referral', (req, res) => {
        const code = req.query.code as string;
        if (!code) return res.status(400).json({ error: 'Code required' });
        
        if (store.appConfig.expiredReferralCodes.includes(code)) {
            return res.json({ valid: false, expired: true, message: 'This referral code has expired' });
        }
        
        if (store.appConfig.referralCodes.includes(code)) {
            return res.json({ valid: true, expired: false });
        }
        
        res.json({ valid: false, expired: false, message: 'Invalid referral code' });
    });

    app.post('/api/auth/register', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
        const rawUsername = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        const referralCode = req.body?.referralCode != null ? String(req.body.referralCode).trim() : '';

        if (!rawUsername) {
            return res.status(400).json({ code: 'username_required', error: 'Username is required.' });
        }
        const validation = validateCustomUsername(rawUsername);
        if ('code' in validation) {
            return res.status(400).json({
                code: validation.code,
                error: validation.message,
            });
        }
        const username = validation.username;

        if (!password) {
            return res.status(400).json({ code: 'password_required', error: 'Password is required.' });
        }
        if (password.length < 6) {
            return res.status(400).json({ code: 'password_length', error: 'Password must be at least 6 characters.' });
        }

        // Referral code check
        if (store.appConfig.referralCodes.length > 0 || store.appConfig.expiredReferralCodes.length > 0) {
            if (!referralCode) {
                return res.status(400).json({ code: 'referral_required', error: 'A valid referral code is required to register.' });
            }

            if (store.appConfig.expiredReferralCodes.includes(referralCode)) {
                return res.status(400).json({ code: 'referral_expired', error: 'This referral code has expired. Ask the admin for a new one.' });
            }

            if (!store.appConfig.referralCodes.includes(referralCode)) {
                return res.status(400).json({ code: 'referral_invalid', error: 'That referral code is not valid.' });
            }
        }

        const avail = await isUsernameAvailable(store, username);
        if (!avail.available) {
            return res.status(409).json({ code: 'username_taken', error: 'That username is already taken. Pick another.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const randomColor = profileColors[Math.floor(Math.random() * profileColors.length)];

        const signupPlatform = detectSignupPlatform(req);
        const row = {
            username,
            profile: {
                username,
                password: hashedPassword,
                displayName: username,
                profilePic: null,
                profileColor: randomColor,
                createdAt: Date.now(),
                referralCode: referralCode || null,
                signupPlatform,
                role: 'user',
            },
            playlists: [createUploadedMusicsPlaylist(username)] as any[],
            favorites: [] as any[],
            favoritePlaylists: [] as any[],
            listeningHistory: [] as any[],
            listeningStats: { daily: {} },
            profileFiles: {} as Record<string, Buffer>,
        };
        await store.saveUserRow(row);
        markUserActive(username);

        req.session.user = { username, displayName: username };
        await logActivity(req, 'Register', { username, platform: signupPlatform });
        void telegramBot.notifyNewUserSignup({
            username,
            displayName: username,
            platform: signupPlatform,
            method: 'نام کاربری / رمز عبور',
        });
        void bumpPlatformMetric(store, 'registrations', 1).catch(() => undefined);
            void bumpCampaignMetric(store, 'registrations', 1).catch(() => undefined);
        const issued = await issueAccessToken(store, username);
        const refresh = await issueRefreshToken(store, username);
        res.json({
            success: true,
            user: req.session.user,
            accessToken: issued.token,
            tokenType: 'Bearer',
            expiresAt: issued.expiresAt,
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt,
        });
        } catch (err: any) {
            console.error('[auth/register]', err);
            res.status(500).json({
                code: 'register_failed',
                error: 'Could not create your account right now. Try again or contact support.',
            });
        }
    });

    app.post('/api/auth/login', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
        const username = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        if (!username) {
            return res.status(400).json({ code: 'username_required', error: 'Username is required.' });
        }
        if (!password) {
            return res.status(400).json({ code: 'password_required', error: 'Password is required.' });
        }

        let row = await resolveUserRowByIdentifier(store, username);
        if (!row) {
            return res.status(401).json({ code: 'user_not_found', error: 'No account exists with that username.' });
        }
        row = await ensureNonPhoneUsername(store, row, { storageDir });

        const profile = row.profile as any;
        if (profile?.isSuspended === true) {
            return res.status(403).json({ code: 'account_suspended', error: 'این حساب کاربری توسط مدیریت مسدود شده است.' });
        }
        const match = await bcrypt.compare(password, profile.password);
        if (!match) {
            return res.status(401).json({ code: 'invalid_password', error: 'Wrong password for this account.' });
        }

        markUserActive(row.username);
        req.session.user = { username: row.username, displayName: profile.displayName };
        void logActivity(req, 'Login', { username: row.username });
        void bumpPlatformMetric(store, 'logins', 1).catch(() => undefined);
        void bumpCampaignMetric(store, 'logins', 1).catch(() => undefined);
        void touchCampaignUser(store, row.username).catch(() => undefined);
        const issued = await issueAccessToken(store, row.username);
        const refresh = await issueRefreshToken(store, row.username);
        res.json({
            success: true,
            user: {
                username: safePublicUsername(profile, row.username),
                displayName: profile.displayName,
            },
            accessToken: issued.token,
            tokenType: 'Bearer',
            expiresAt: issued.expiresAt,
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt,
        });
        } catch (err: any) {
            console.error('[auth/login]', err);
            res.status(500).json({
                code: 'login_failed',
                error: 'Could not sign you in right now. Try again or contact support.',
            });
        }
    });

    // Exchange a refresh token for a fresh access token. The refresh token is rotated
    // (old one revoked, a new one issued) so an active mobile client stays signed in well
    // beyond the access-token TTL. When the refresh token itself is invalid or expired we
    // return 401 — the client treats that as "session ended" and routes the user back to
    // the login screen.
    app.post('/api/auth/refresh', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
            const refreshToken = String(req.body?.refreshToken || '').trim()
                || extractBearerToken(req.headers.authorization) || '';
            if (!refreshToken) {
                return sendApiError(res, 400, 'bad_request', 'رفرش توکن الزامی است.');
            }
            const resolved = await resolveRefreshToken(store, refreshToken);
            if (!resolved) {
                return sendApiError(res, 401, 'unauthorized', 'نشست شما منقضی شده است. لطفاً دوباره وارد شوید.');
            }
            let row = await resolveUserRowByIdentifier(store, resolved.username);
            if (!row) {
                // User was deleted — invalidate the token so it can't be reused.
                await revokeRefreshToken(store, refreshToken).catch(() => undefined);
                return sendApiError(res, 401, 'unauthorized', 'این حساب دیگر وجود ندارد.');
            }
            row = await ensureNonPhoneUsername(store, row, { storageDir });
            const profile = row.profile as Record<string, unknown>;
            if (profile.isSuspended === true) {
                await revokeRefreshToken(store, refreshToken).catch(() => undefined);
                return sendApiError(res, 403, 'account_suspended', 'این حساب کاربری توسط مدیریت مسدود شده است.');
            }
            const publicHandle = safePublicUsername(profile, row.username);

            // Rotate: revoke the presented refresh token and issue a fresh pair.
            await revokeRefreshToken(store, refreshToken).catch(() => undefined);
            const issued = await issueAccessToken(store, row.username);
            const refresh = await issueRefreshToken(store, row.username);

            // Keep the cookie session in sync for cookie-based clients.
            req.session.user = {
                username: row.username,
                displayName: String(profile.displayName || publicHandle),
            };

            res.json({
                success: true,
                user: {
                    username: publicHandle,
                    displayName: String(profile.displayName || publicHandle),
                },
                accessToken: issued.token,
                tokenType: 'Bearer',
                expiresAt: issued.expiresAt,
                refreshToken: refresh.token,
                refreshExpiresAt: refresh.expiresAt,
            });
        } catch (err) {
            console.error('[auth/refresh]', err);
            sendApiError(res, 500, 'internal', 'خطایی در تمدید نشست رخ داد.');
        }
    });

    app.post('/api/auth/logout', async (req, res) => {
        const logoutUser = getRequestUser(req)?.username || null;
        const pushEndpoint = typeof req.body?.endpoint === 'string'
            ? req.body.endpoint.trim()
            : typeof req.body?.pushEndpoint === 'string'
                ? req.body.pushEndpoint.trim()
                : '';
        const pushDeviceId = typeof req.body?.deviceId === 'string'
            ? req.body.deviceId.trim()
            : typeof req.body?.pushDeviceId === 'string'
                ? req.body.pushDeviceId.trim()
                : '';
        const pushToken = typeof req.body?.pushToken === 'string' ? req.body.pushToken.trim() : '';
        if (logoutUser && (pushEndpoint || pushDeviceId || pushToken || req.body?.allPushDevices === true)) {
            await deactivatePushDevice(store, logoutUser, {
                ...(pushEndpoint ? { endpoint: pushEndpoint } : {}),
                ...(pushDeviceId ? { deviceId: pushDeviceId } : {}),
                ...(pushToken ? { token: pushToken } : {}),
                ...(req.body?.allPushDevices === true ? { allForUser: true } : {}),
                reason: 'auth_logout',
            }).catch(() => false);
        }

        const token = extractBearerToken(req.headers.authorization);
        if (token) {
            try {
                await revokeAccessToken(store, token);
            } catch (e) {
                console.warn('[auth/logout] revoke token', e);
            }
        }
        const adminToken = extractAdminToken(req);
        if (adminToken) {
            try {
                await revokeAdminAccessToken(store, adminToken);
            } catch (e) {
                console.warn('[auth/logout] revoke admin token', e);
            }
        }
        // Also revoke the refresh token if the client sent one, so it can't be used to
        // silently re-authenticate after an explicit logout.
        const refreshToken = String(req.body?.refreshToken || '').trim();
        if (refreshToken) {
            try {
                await revokeRefreshToken(store, refreshToken);
            } catch (e) {
                console.warn('[auth/logout] revoke refresh token', e);
            }
        }
        const c = req.session?.cookie;
        req.session.destroy((err) => {
            if (err) console.error('[auth] session destroy', err);
            if (c) {
                res.clearCookie((c as any).name || 'connect.sid', {
                    path: c.path,
                    httpOnly: c.httpOnly,
                    secure: Boolean(c.secure),
                    sameSite: c.sameSite as 'strict' | 'lax' | 'none' | undefined,
                });
            } else {
                res.clearCookie('connect.sid', { path: '/', httpOnly: true });
            }
            res.setHeader('Cache-Control', 'no-store');
            res.json({ success: true });
        });
    });

    app.get('/api/auth/session', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        const sid = req.sessionID;
        const rawAdminToken = extractAdminToken(req);
        if (!(req.session?.user?.username && req.session.adminRole) && rawAdminToken) {
            const resolvedAdmin = await resolveAdminAccessToken(store, rawAdminToken).catch(() => null);
            if (resolvedAdmin) {
                const envOwner = isEnvOwnerEnabled();
                const normUser = normalizeAdminUsername(resolvedAdmin.username);
                let tokenValid = false;
                if (resolvedAdmin.authSource === 'env') {
                    tokenValid = Boolean(envOwner.enabled && normUser === envOwner.envUser && resolvedAdmin.role === 'owner');
                } else {
                    const admins = await getAdminUsers();
                    const admin = admins.find((a) => normalizeAdminUsername(a.username) === normUser);
                    const invalidatedAfter = Number(admin?.sessionInvalidatedAfter || 0);
                    if (
                        admin &&
                        admin.role === resolvedAdmin.role &&
                        !(invalidatedAfter > 0 && resolvedAdmin.issuedAt < invalidatedAfter)
                    ) {
                        tokenValid = true;
                    } else if (!admin && envOwner.enabled && normUser === envOwner.envUser && resolvedAdmin.role === 'owner') {
                        tokenValid = true;
                    }
                }
                if (tokenValid) {
                    req.adminAuth = {
                        username: resolvedAdmin.username,
                        displayName: resolvedAdmin.displayName,
                        role: resolvedAdmin.role,
                        authSource: resolvedAdmin.authSource,
                        issuedAt: resolvedAdmin.issuedAt,
                    };
                } else {
                    await revokeAdminAccessToken(store, rawAdminToken).catch(() => undefined);
                }
            }
        }
        const activeAdmin = getRequestAdmin(req);
        const sessionUser = getRequestUser(req);
        if (!sessionUser?.username && activeAdmin?.username) {
            let adminPermissions: AdminPermissions | null = null;
            if (activeAdmin.role === 'owner') {
                adminPermissions = createFullPermissions();
            } else {
                const admins = await getAdminUsers();
                const foundAdmin = admins.find((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(activeAdmin.username));
                if (foundAdmin) {
                    adminPermissions = foundAdmin.role === 'owner'
                        ? createFullPermissions()
                        : normalizeAdminPermissions(foundAdmin.permissions);
                }
            }
            return res.json({
                authenticated: true,
                authMethod: 'admin_token',
                sessionId: sid,
                adminRole: activeAdmin.role,
                adminPermissions,
                user: {
                    username: activeAdmin.username,
                    displayName: activeAdmin.displayName || activeAdmin.username,
                    isAdmin: true,
                    canUseArtistStudio: true,
                },
            });
        }
        if (!sessionUser?.username) {
            return res.json({
                authenticated: false,
                authMethod: null,
                sessionId: sid,
                user: null,
                adminRole: null,
            });
        }
        let row = await resolveUserRowByIdentifier(store, sessionUser.username);
        if (!row) {
            return sendApiError(res, 401, 'unauthorized', 'نشست نامعتبر — دوباره وارد شوید');
        }
        row = await ensureNonPhoneUsername(store, row, { storageDir });
        if (!activeAdmin?.role && (row.profile as Record<string, unknown>)?.isSuspended === true) {
            if (req.session?.user) delete req.session.user;
            return res.json({
                authenticated: false,
                authMethod: null,
                sessionId: sid,
                user: null,
                adminRole: null,
                accountSuspended: true,
            });
        }
        if (req.session.user && req.session.user.username !== row.username) {
            req.session.user.username = row.username;
        }
        const rawProfile = (row.profile || {}) as Record<string, unknown>;
        const shouldResolveKhimeCode = Boolean(
            rawProfile.signupSource === 'eitaa' ||
            rawProfile.transitionalFromEitaa === true ||
            typeof rawProfile.khimeCode === 'string'
        );
        const khimeCodeInfo = shouldResolveKhimeCode
            ? await ensureOwnEitaaKhimeCode(store, row).catch(() => ({ eligible: false, claimed: false, code: null as string | null }))
            : { eligible: false, claimed: false, code: null as string | null };
        const profile = sanitizePublicProfile(rawProfile);
        let isAdmin = Boolean(activeAdmin?.role);
        let adminPermissions: AdminPermissions | null = null;
        if (activeAdmin?.role === 'owner') {
            adminPermissions = createFullPermissions();
        } else if (activeAdmin?.role === 'limited' || !isAdmin) {
            const admins = await getAdminUsers();
            const foundAdmin = admins.find((a) => normalizeAdminUsername(a.username) === normalizeAdminUsername(row.username));
            if (foundAdmin) {
                isAdmin = true;
                adminPermissions = foundAdmin.role === 'owner'
                    ? createFullPermissions()
                    : normalizeAdminPermissions(foundAdmin.permissions);
            }
        }
        res.json({
            authenticated: true,
            authMethod: getRequestAuthMethod(req) || 'session_cookie',
            sessionId: sid,
            adminRole: activeAdmin?.role || null,
            adminPermissions,
            user: {
                id: row.id,
                ...profile,
                ...(khimeCodeInfo.code ? { khimeCode: khimeCodeInfo.code } : {}),
                isAdmin,
                canUseArtistStudio: canUseArtistStudio(profile, isAdmin),
            },
            ...(req.query.issueToken === '1' && getRequestAuthMethod(req) === 'session_cookie'
                ? await (async () => {
                      const issued = await issueAccessToken(store, row.username);
                      return { accessToken: issued.token, tokenType: 'Bearer', expiresAt: issued.expiresAt };
                  })()
                : {}),
        });
    });

    app.get('/api/auth/me', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        const sessionUser = getRequestUser(req);
        if (sessionUser?.username) {
            let row = await resolveUserRowByIdentifier(store, sessionUser.username);
            if (!row) return sendApiError(res, 401, 'unauthorized', 'نشست نامعتبر');
            row = await ensureNonPhoneUsername(store, row, { storageDir });
            if (!getRequestAdmin(req) && (row.profile as Record<string, unknown>)?.isSuspended === true) {
                if (req.session?.user) delete req.session.user;
                return sendApiError(res, 403, 'account_suspended', 'این حساب کاربری توسط مدیریت مسدود شده است.');
            }
            if (req.session.user && req.session.user.username !== row.username) {
                req.session.user.username = row.username;
            }
            const rawProfile = (row.profile || {}) as Record<string, unknown>;
            const shouldResolveKhimeCode = Boolean(
                rawProfile.signupSource === 'eitaa' ||
                rawProfile.transitionalFromEitaa === true ||
                typeof rawProfile.khimeCode === 'string'
            );
            const khimeCodeInfo = shouldResolveKhimeCode
                ? await ensureOwnEitaaKhimeCode(store, row).catch(() => ({ eligible: false, claimed: false, code: null as string | null }))
                : { eligible: false, claimed: false, code: null as string | null };
            const profile = sanitizePublicProfile(rawProfile);
            let isAdmin = Boolean(getRequestAdmin(req));
            if (!isAdmin) {
                const admins = await getAdminUsers();
                isAdmin = admins.some((a) => a.username === row.username);
            }
            res.json({
                user: {
                    id: row.id,
                    ...profile,
                    ...(khimeCodeInfo.code ? { khimeCode: khimeCodeInfo.code } : {}),
                    isAdmin,
                    canUseArtistStudio: canUseArtistStudio(profile, isAdmin),
                },
            });
        } else {
            sendApiError(res, 401, 'unauthorized', 'وارد نشده‌اید');
        }
    });

    // Live check & rename endpoints for custom username
    app.get('/api/user/username/check', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const raw = String(req.query.username || '').trim();
        const sessionUsername = getRequestUser(req)?.username;
        if (!sessionUsername) return res.status(401).json({ error: 'unauthorized' });
        const row = await resolveUserRowByIdentifier(store, sessionUsername);
        const currentUsername = row?.username || sessionUsername;
        const resCheck = await isUsernameAvailable(store, raw, { currentUsername });
        const v = resCheck.validation;
        res.json({
            available: resCheck.available,
            username: v && 'username' in v ? v.username : raw.toLowerCase(),
            reason: resCheck.reason || null,
            code: v && 'code' in v ? v.code : resCheck.available ? 'ok' : 'username_taken',
            message: v && 'message' in v
                ? v.message
                : resCheck.available
                    ? 'این نام کاربری قابل استفاده است.'
                    : 'این نام کاربری قبلاً انتخاب شده است.',
        });
    });

    app.patch('/api/user/username', authenticate, async (req, res) => {
        const sessionUsername = getRequestUser(req)?.username;
        if (!sessionUsername) return res.status(401).json({ error: 'unauthorized' });
        const row = await resolveUserRowByIdentifier(store, sessionUsername);
        if (!row) return res.status(404).json({ error: 'user_not_found', message: 'حساب کاربری یافت نشد.' });

        const requested = String(req.body?.username || '').trim();
        const renamed = await renameUserAccount(store, row.username, requested, { storageDir });
        if (!('newUsername' in renamed)) {
            return res.status(renamed.status).json({ error: renamed.code, message: renamed.message });
        }

        if (req.session.user) {
            req.session.user.username = renamed.newUsername;
        }
        const sanitized = sanitizePublicProfile(renamed.row.profile as Record<string, unknown>);
        void logActivity(req, 'Update Username', { newUsername: renamed.newUsername });
        res.json({
            success: true,
            username: renamed.newUsername,
            user: { id: renamed.row.id, ...sanitized },
        });
    });

    // Profile Update
    app.post('/api/user/profile', authenticate, (req, res, next) => {
        profileUpload.single('photo')(req, res, (err: unknown) => {
            if (err) {
                const msg = err instanceof Error ? err.message : '';
                if (msg === 'invalid_image') {
                    return res.status(400).json({ error: 'invalid_image', message: 'فقط فایل تصویر مجاز است' });
                }
                if ((err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'file_too_large', message: 'حجم تصویر بیش از حد مجاز است' });
                }
                return res.status(400).json({ error: 'upload_failed' });
            }
            next();
        });
    }, async (req, res) => {
        const { displayName, bio, publicProfileEnabled, username: requestedUsername } = req.body;
        const sessionUsername = getRequestUser(req)?.username;
        if (!sessionUsername) return res.status(401).json({ error: 'unauthorized' });
        let row = await resolveUserRowByIdentifier(store, sessionUsername);
        if (!row) return res.status(404).json({ error: 'User not found' });
        let username = row.username;

        if (requestedUsername !== undefined && String(requestedUsername).trim() !== '') {
            const cleanReq = String(requestedUsername).trim();
            if (cleanReq.toLowerCase() !== username.toLowerCase()) {
                const renamed = await renameUserAccount(store, username, cleanReq, { storageDir });
                if (!('newUsername' in renamed)) {
                    if (req.file?.path) {
                        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
                    }
                    return res.status(renamed.status).json({ error: renamed.code, message: renamed.message });
                }
                row = renamed.row;
                username = renamed.newUsername;
                if (req.session.user) {
                    req.session.user.username = username;
                }
            }
        }

        const profile = row.profile as any;

        if (displayName !== undefined) profile.displayName = String(displayName);
        if (bio !== undefined) profile.bio = bio;
        if (publicProfileEnabled !== undefined) {
            const v = String(publicProfileEnabled).trim().toLowerCase();
            profile.publicProfileEnabled = v === '1' || v === 'true' || v === 'yes' || v === 'on';
        }

        if (req.file) {
            if (req.file.size < PROFILE_PHOTO_MIN_BYTES) {
                try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
                return res.status(400).json({
                    error: 'file_too_small',
                    message: 'حجم تصویر کمتر از حد مجاز است',
                });
            }
            try {
                const { full, thumb } = await processProfilePhotoFromTemp(req.file.path);
                await store.writeProfilePhotoVariants(username, full, thumb);
                const v = Date.now();
                const photoKey = row.id || username;
                profile.profilePic = profilePhotoApiPath(photoKey, PROFILE_PHOTO_THUMB_NAME, v);
                profile.profilePhotoUrl = profilePhotoApiPath(photoKey, PROFILE_PHOTO_FULL_NAME, v);
            } catch (e) {
                console.error('[user/profile photo]', e);
                return res.status(500).json({ error: 'photo_process_failed', message: 'پردازش تصویر ناموفق بود' });
            }
        }

        row.profile = profile;
        delete row.profileFiles;
        await store.saveUserRow(row);
        if (req.session.user) {
            req.session.user.username = username;
            req.session.user.displayName = profile.displayName;
            if (profile.profilePic) {
                (req.session.user as { profilePic?: string | null }).profilePic = profile.profilePic;
            }
        }
        void logActivity(req, 'Update Profile', 'User updated their profile information');
        res.json({ success: true, user: { id: row.id, ...sanitizePublicProfile(profile) } });
    });

    // User banner upload (applies to both normal users and artists)
    const userBannerDir = path.join(storageDir, 'UserBanners');
    fs.mkdirSync(userBannerDir, { recursive: true });

    app.get('/api/user/banner/:userId', async (req, res) => {
        let userId = String(req.params.userId || '').trim();
        try {
            userId = decodeURIComponent(userId);
        } catch {
            /* keep raw */
        }
        const row = await resolveUserRowByIdentifier(store, userId);
        if (!row) return res.status(404).end();
        const full = path.join(userBannerDir, `${path.basename(row.username)}.webp`);
        if (!full.startsWith(userBannerDir) || !fs.existsSync(full)) return res.status(404).end();
        applyImageCdnCacheHeaders(req, res, 'mutable');
        res.type('image/webp');
        res.sendFile(full);
    });

    app.post('/api/user/profile/banner', authenticate, multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => cb(null, path.join(storageDir, 'uploads')),
            filename: (_req, file, cb) => cb(null, `user_banner_${Date.now()}_${file.originalname}`),
        }),
        limits: { fileSize: 8 * 1024 * 1024 },
    }).single('banner'), async (req, res) => {
        const sessionUsername = getRequestUser(req)?.username;
        if (!sessionUsername) return res.status(401).json({ error: 'unauthorized' });
        const resolved = await resolveUserRowByIdentifier(store, sessionUsername);
        const username = resolved?.username || sessionUsername;
        const file = req.file;
        if (!file) return res.status(400).json({ error: 'no_file', message: 'فایلی انتخاب نشده است' });
        if (!file.mimetype?.startsWith('image/')) {
            try { fs.unlinkSync(file.path); } catch { /* ignore */ }
            return res.status(400).json({ error: 'invalid_image', message: 'فقط فایل تصویر مجاز است' });
        }
        const BANNER_MIN_BYTES = 8 * 1024;
        if (file.size < BANNER_MIN_BYTES) {
            try { fs.unlinkSync(file.path); } catch { /* ignore */ }
            return res.status(400).json({ error: 'file_too_small', message: 'حجم بنر کمتر از حد مجاز است' });
        }
        try {
            const dest = path.join(userBannerDir, `${path.basename(username)}.webp`);
            const bannerOpt = await optimizeBannerImage(file.path, 'profile_banner');
            await fs.promises.writeFile(dest, bannerOpt.buffer);
            try { fs.unlinkSync(file.path); } catch { /* ignore */ }
            const row = await store.getUserRow(username);
            if (!row || !row.id) return res.status(404).json({ error: 'not_found' });
            const bannerUrl = `/api/user/banner/${encodeURIComponent(row.id)}?v=${Date.now()}`;
            const profile = row.profile as any;
            profile.bannerUrl = bannerUrl;
            row.profile = profile;
            await store.saveUserRow(row);
            res.json({ success: true, bannerUrl });
        } catch (e) {
            console.error('[user/banner]', e);
            try { if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
            res.status(500).json({ error: 'banner_upload_failed' });
        }
    });

    app.get('/api/user/photo/:userId/:file', async (req, res) => {
        let userId = String(req.params.userId || '').trim();
        try {
            userId = decodeURIComponent(userId);
        } catch {
            /* keep raw */
        }
        const file = path.basename(String(req.params.file || '').trim());
        if (!userId || !file || file.includes('..')) return res.status(400).end();

        const row = await resolveUserRowByIdentifier(store, userId);
        if (!row) return res.status(404).end();

        const ph = await store.readProfilePhoto(row.username, file);
        if (ph?.path) {
            if (file.endsWith('.webp')) {
                res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000, immutable');
            }
            res.type('image/webp');
            res.sendFile(path.resolve(ph.path));
            return;
        }
        if (ph?.buffer) {
            if (file.endsWith('.webp')) {
                res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000, immutable');
            }
            res.type('image/webp').send(ph.buffer);
            return;
        }
        res.status(404).end();
    });

    // User Playlists
    app.get('/api/user/playlists', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.json({ playlists: [] });
        const profile = row.profile as Record<string, unknown>;
        const canSeeUploaded = canSeeUploadedMusicsPlaylist({
            role: String(profile?.role || ''),
            isArtist: profile?.isArtist === true,
        });
        const playlists = Array.isArray(row.playlists) ? [...(row.playlists as any[])] : [];
        const before = JSON.stringify(playlists);
        if (canSeeUploaded) {
            const uploadedPl = ensureUploadedMusicsPlaylist(playlists, username);
            if ((uploadedPl.tracks?.length ?? 0) === 0) {
                try {
                    const log = await loadUploadLog();
                    for (const u of log.uploads) {
                        if (u.username !== username || !u.path) continue;
                        appendTrackToUploadedPlaylist(playlists, username, {
                            path: u.path,
                            name: u.fileName,
                            title: u.title,
                            artist: u.artist,
                            album: u.album,
                            duration: u.duration,
                            uploadedAt: u.uploadedAt,
                        });
                    }
                } catch (e) {
                    console.warn('[user/playlists] upload log backfill skipped', e);
                }
            }
        }
        row.playlists = playlists;
        const missingPrune = pruneUserRowMissingTracks(row, storageDir);
        if (JSON.stringify(playlists) !== before || missingPrune.changed) {
            await store.saveUserRow(row);
        }
        const outPlaylists = Array.isArray(row.playlists) ? (row.playlists as any[]) : playlists;
        const visible = canSeeUploaded
            ? outPlaylists
            : outPlaylists.filter((p) => !isUploadedMusicsPlaylist(p));
        res.json({ playlists: visible });
    });

    app.post('/api/user/playlists', authenticate, async (req, res) => {
        const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!rawName) return res.status(400).json({ error: 'invalid_name', message: 'نام پلی‌لیست الزامی است.' });
        if (rawName.length > 120) return res.status(400).json({ error: 'name_too_long', message: 'نام پلی‌لیست نباید بیش از ۱۲۰ کاراکتر باشد.' });
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const playlists = Array.isArray(row.playlists) ? row.playlists as any[] : [];

        const now = Date.now();
        const newPlaylist = {
            id: `${now}-${crypto.randomBytes(4).toString('hex')}`,
            name: rawName,
            cover: null,
            tracks: [],
            owner: username,
            isPublic: Boolean(req.body?.isPublic),
            createdAt: now,
            updatedAt: now,
        };
        playlists.push(newPlaylist);
        row.playlists = playlists;
        await store.saveUserRow(row);
        invalidateCommunityPlaylistsCache();
        void bumpPlatformMetric(store, 'playlistsCreated', 1).catch(() => undefined);
        void bumpCampaignMetric(store, 'playlistsCreated', 1).catch(() => undefined);
        res.json({ success: true, playlist: newPlaylist });
    });

    app.post('/api/user/playlists/:id/add', authenticate, async (req, res) => {
        const track = req.body?.track;
        if (!track || typeof track !== 'object' || typeof track.path !== 'string' || !track.path.trim() || track.path.length > 1024 || track.path.includes('\0') || track.path.includes('..')) {
            return res.status(400).json({ error: 'invalid_track', message: 'اطلاعات ترک نامعتبر است.' });
        }
        const { id } = req.params;
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const playlists = Array.isArray(row.playlists) ? row.playlists as any[] : [];

        const playlist = playlists.find((p: any) => p.id === id);
        if (playlist) {
            if (!Array.isArray(playlist.tracks)) playlist.tracks = [];
            if (!playlist.tracks.some((t: any) => t && t.path === track.path)) {
                playlist.tracks.push(track);
                playlist.updatedAt = Date.now();
                await store.saveUserRow(row);
                invalidateCommunityPlaylistsCache();
            }
            res.json({ success: true });
        } else {
            res.status(404).json({ error: 'Playlist not found' });
        }
    });

    app.post('/api/user/playlists/:id/remove', authenticate, async (req, res) => {
        const trackPath = typeof req.body?.trackPath === 'string' ? req.body.trackPath : '';
        if (!trackPath) return res.status(400).json({ error: 'invalid_track_path', message: 'مسیر ترک الزامی است.' });
        const { id } = req.params;
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const playlists = Array.isArray(row.playlists) ? row.playlists as any[] : [];

        const playlist = playlists.find((p: any) => p.id === id);
        if (playlist) {
            playlist.tracks = (Array.isArray(playlist.tracks) ? playlist.tracks : []).filter((t: any) => t?.path !== trackPath);
            playlist.updatedAt = Date.now();
            await store.saveUserRow(row);
            invalidateCommunityPlaylistsCache();
            res.json({ success: true });
        } else {
            res.status(404).json({ error: 'Playlist not found' });
        }
    });

    app.post('/api/user/playlists/:id/visibility', authenticate, async (req, res) => {
        const { isPublic } = req.body || {};
        const { id } = req.params;
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const playlists = Array.isArray(row.playlists) ? row.playlists as any[] : [];

        const playlist = playlists.find((p: any) => p.id === id);
        if (playlist) {
            playlist.isPublic = Boolean(isPublic);
            playlist.updatedAt = Date.now();
            await store.saveUserRow(row);
            invalidateCommunityPlaylistsCache();
            res.json({ success: true, playlist });
        } else {
            res.status(404).json({ error: 'Playlist not found' });
        }
    });

    // Favorites
    app.get('/api/user/favorites', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.json({ favorites: [], favoritePlaylists: [] });
        const before = Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : [];
        const favoritePlaylists = await normalizeUserFavoritePlaylists(username, before);
        if (JSON.stringify(before) !== JSON.stringify(favoritePlaylists)) {
            row.favoritePlaylists = favoritePlaylists;
            await store.saveUserRow(row);
        }
        const pruned = pruneUserRowMissingTracks(row, storageDir);
        if (pruned.changed) await store.saveUserRow(row);
        res.json({
            favorites: row.favorites,
            favoritePlaylists: row.favoritePlaylists ?? favoritePlaylists,
        });
    });

    app.get('/api/user/library-playlist', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const catalogRef = String(req.query.catalogRef || '').trim();
        if (!catalogRef) return res.status(400).json({ error: 'catalogRef required' });
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const resolved = await resolveLibraryPlaylistWithTracks(catalogRef, username);
        if (!resolved) return res.status(404).json({ error: 'Playlist not found' });
        res.json({ playlist: resolved });
    });

    app.post('/api/user/favorites/playlists/toggle', authenticate, async (req, res) => {
        const { playlist: raw } = req.body || {};
        if (!raw || typeof raw !== 'object') return res.status(400).json({ error: 'playlist required' });
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });

        const incoming = preparePlaylistForLibrarySave(raw as Record<string, unknown>);
        let favorites = Array.isArray(row.favoritePlaylists) ? [...row.favoritePlaylists] : [];
        const index = favorites.findIndex((p: any) => sameLibraryPlaylist(p, incoming));

        if (index > -1) {
            favorites.splice(index, 1);
            row.favoritePlaylists = favorites;
            await store.saveUserRow(row);
            return res.json({ success: true, isFavorite: false });
        }

        if (!canSavePlaylistToLibrary(incoming, username)) {
            return res.status(400).json({ error: 'This playlist cannot be saved to your library' });
        }

        const ref = playlistLibraryRef(incoming);
        let toSave: Record<string, unknown> = incoming;
        if (ref?.startsWith(CURATED_DAILY_PREFIX)) {
            const curatorId = parseCuratorIdFromCatalogRef(ref);
            if (curatorId) {
                const snap = await buildCuratedDailySnapshotForLibrary(curatorId, username);
                if (snap) toSave = snap as Record<string, unknown>;
            }
        } else if (ref?.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
            const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
            const name = folderPath.replace(/^Playlists\//, '');
            toSave = snapshotFromPublicPlaylist({
                name: String(incoming.name || name),
                path: folderPath,
                cover: (incoming.cover as string | null | undefined) ?? null,
            }) as Record<string, unknown>;
        } else if (ref?.startsWith(PUBLIC_ALBUM_PREFIX)) {
            const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
            const name = folderPath.replace(/^Albums\//, '');
            toSave = snapshotFromPublicAlbum({
                name: String(incoming.name || name),
                path: folderPath,
                cover: (incoming.cover as string | null | undefined) ?? null,
            }) as Record<string, unknown>;
        }

        favorites.push(toSave);
        row.favoritePlaylists = favorites;
        await store.saveUserRow(row);
        res.json({ success: true, isFavorite: true });
    });

    // ─── Album favorites ────────────────────────────────────────────────────
    app.get('/api/user/favorites/albums', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        const savedAlbums = Array.isArray((row as any)?.savedAlbums) ? (row as any).savedAlbums : [];
        res.json({ savedAlbums });
    });

    app.post('/api/user/favorites/albums/toggle', authenticate, async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const { albumName, artistName } = req.body || {};
        if (!albumName || typeof albumName !== 'string') return res.status(400).json({ error: 'albumName required' });
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'not_found' });
        let savedAlbums: Array<{ name: string; artistName: string; savedAt: number }> =
            Array.isArray((row as any).savedAlbums) ? [...(row as any).savedAlbums] : [];
        const idx = savedAlbums.findIndex((a) => a.name === albumName && a.artistName === String(artistName || ''));
        if (idx > -1) {
            savedAlbums.splice(idx, 1);
            (row as any).savedAlbums = savedAlbums;
            await store.saveUserRow(row);
            return res.json({ success: true, saved: false, albumName });
        }
        savedAlbums.push({ name: albumName, artistName: String(artistName || ''), savedAt: Date.now() });
        (row as any).savedAlbums = savedAlbums;
        await store.saveUserRow(row);
        res.json({ success: true, saved: true, albumName });
    });
    // ────────────────────────────────────────────────────────────────────────

    app.post('/api/user/favorites/toggle', authenticate, async (req, res) => {
        const track = req.body?.track;
        if (!track || typeof track !== 'object' || typeof track.path !== 'string' || !track.path.trim() || track.path.length > 1024 || track.path.includes('\0') || track.path.includes('..')) {
            return res.status(400).json({ error: 'invalid_track', message: 'اطلاعات ترک نامعتبر است.' });
        }
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        let favorites = Array.isArray(row.favorites) ? [...row.favorites] : [];

        const index = favorites.findIndex((t: any) => t && t.path === track.path);
        if (index > -1) {
            favorites.splice(index, 1);
        } else {
            favorites.push(track);
            const device = detectClientDevice(req, (req.body as any)?.device);
            void bumpPlatformMetric(store, 'likesAdded', 1).catch(() => undefined);
            void bumpCampaignMetric(store, 'likesAdded', 1, {
                device,
                username,
            }).catch(() => undefined);
            void touchCampaignUser(store, username, { device, kind: 'like' }).catch(() => undefined);
        }
        row.favorites = favorites;
        await store.saveUserRow(row);
        res.json({ success: true, isFavorite: index === -1 });
    });

    // Recently Played
    app.get('/api/user/recently-played', authenticate, async (req, res) => {
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.json({ recentlyPlayed: [] });
        const pruned = pruneUserRowMissingTracks(row, storageDir);
        if (pruned.changed) await store.saveUserRow(row);
        res.json({ recentlyPlayed: row.recentlyPlayed || [] });
    });

    app.get('/api/tracks/exists', (req, res) => {
        const trackPath = normalizeTrackPath(String(req.query.path || ''));
        if (!trackPath) return res.status(400).json({ exists: false });
        res.json({ exists: trackFileExists(storageDir, trackPath) });
    });

    app.post('/api/tracks/purge-missing', authenticate, async (req, res) => {
        const trackPath = normalizeTrackPath(String(req.body?.path || ''));
        if (!trackPath) return res.status(400).json({ error: 'path required' });
        if (trackFileExists(storageDir, trackPath)) {
            return res.json({ ok: true, path: trackPath, exists: true });
        }
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const result = await purgeTrackReferencesForUser(store, username, trackPath);
        res.json({
            ok: true,
            path: trackPath,
            exists: false,
            removed: result?.removed,
        });
    });

    app.post('/api/user/recently-played', authenticate, async (req, res) => {
        const { item } = req.body || {};
        if (!item || !item.id || !item.type) return res.status(400).json({ error: 'Invalid item' });
        const username = getRequestUser(req)?.username || '';
        if (!username) return res.status(401).json({ error: 'unauthorized' });
        const row = await store.getUserRow(username);
        if (!row) return res.status(404).json({ error: 'User not found' });
        
        let recent = Array.isArray(row.recentlyPlayed) ? [...row.recentlyPlayed] : [];
        recent = recent.filter((r: any) => !(r.id === item.id && r.type === item.type));
        recent.unshift({ ...item, addedAt: Date.now() });
        if (recent.length > 20) recent = recent.slice(0, 20);
        
        row.recentlyPlayed = recent;
        await store.saveUserRow(row);
        res.json({ success: true, recentlyPlayed: recent });
    });

    // Discovery
    app.get('/api/users/list', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
            const names = (await store.listUsernames()).filter(Boolean);
            const users = await Promise.all(
                names.map(async (name) => {
                    const row = await store.getUserRow(name);
                    if (!row) return null;
                    const profile = row.profile as Record<string, unknown>;
                    const username = safePublicUsername(profile, row.username);
                    const displayName = String(profile.displayName || username);
                    const publicEnabled = isProfilePublic(profile, row.username);
                    const viewer = getRequestUser(req)?.username || null;
                    const viewerIsAdmin = Boolean(getRequestAdmin(req));
                    if (!publicEnabled && !viewerIsAdmin && viewer !== row.username) {
                        return null;
                    }
                    if (query.q) {
                        const low = query.q.toLowerCase();
                        if (
                            !username.toLowerCase().includes(low) &&
                            !displayName.toLowerCase().includes(low)
                        ) {
                            return null;
                        }
                    }
                    return {
                        username,
                        displayName,
                        profilePic: profile.profilePic,
                        publicProfileEnabled: publicEnabled,
                        role: String(profile.role || 'user'),
                        isArtist: isArtistUser(profile),
                    };
                }),
            );
            const filtered = users.filter(Boolean) as Record<string, unknown>[];
            const page = paginateArray(filtered, { ...query, q: '' });
            res.json({
                users: page.items,
                total: page.total,
                page: page.page,
                limit: page.limit,
                offset: page.offset,
                hasMore: page.hasMore,
            });
        } catch (e) {
            console.error('users/list', e);
            res.json({ users: [], total: 0, page: 1, limit: 50, offset: 0, hasMore: false });
        }
    });

    app.get('/api/users/:userId', async (req, res) => {
        const { userId } = req.params;
        const row = await resolveUserRowByIdentifier(store, userId);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const username = row.username;
        const profile = row.profile as any;
        const publicHandle = safePublicUsername(profile, username);
        const viewer = getRequestUser(req)?.username || null;
        const viewerIsAdmin = Boolean(getRequestAdmin(req));
        const publicEnabled = isProfilePublic(profile, username);
        if (!publicEnabled && !viewerIsAdmin && viewer !== username) {
            // Hide existence
            return res.status(404).json({ error: 'User not found' });
        }
        res.json({ 
            user: {
                id: row.id,
                username: publicHandle,
                displayName: profile.displayName || publicHandle,
                profilePic: profile.profilePic,
                bio: profile.bio || '',
                bannerUrl: profile.bannerUrl || null,
                publicProfileEnabled: publicEnabled,
            } 
        });
    });

    app.get('/api/users/:userId/playlists', async (req, res) => {
        const { userId } = req.params;
        const row = await resolveUserRowByIdentifier(store, userId);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const username = row.username;
        const profile = row.profile as any;
        const publicHandle = safePublicUsername(profile, username);
        const viewer = getRequestUser(req)?.username || null;
        const viewerIsAdmin = Boolean(getRequestAdmin(req));
        const publicEnabled = isProfilePublic(profile, username);
        if (!publicEnabled && !viewerIsAdmin && viewer !== username) {
            return res.status(404).json({ error: 'User not found' });
        }
        const publicPlaylists = (row.playlists as Record<string, unknown>[])
            .filter((p) => p.isPublic)
            .map((p) => ({ ...p, owner: publicHandle }));
        const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
        const page = paginateArray(publicPlaylists, query);
        res.json({
            playlists: page.items,
            total: page.total,
            page: page.page,
            limit: page.limit,
            offset: page.offset,
            hasMore: page.hasMore,
        });
    });

    app.get('/api/users/:userId/playlists/:playlistId', async (req, res) => {
        const userId = String(req.params.userId || '').trim();
        const playlistId = String(req.params.playlistId || '').trim();
        if (!userId || !playlistId) {
            return res.status(400).json({ error: 'userId_and_playlistId_required' });
        }
        const row = await resolveUserRowByIdentifier(store, userId);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const username = row.username;
        const profile = row.profile as Record<string, unknown>;
        const publicHandle = safePublicUsername(profile, username);
        const viewer = getRequestUser(req)?.username || null;
        const viewerIsAdmin = Boolean(getRequestAdmin(req));
        const isOwner = viewer === username;
        const playlists = Array.isArray(row.playlists) ? (row.playlists as Record<string, unknown>[]) : [];
        const playlist = playlists.find(
            (p) => String(p.id || '') === playlistId || String(p.name || '') === playlistId,
        );
        if (!playlist) return res.status(404).json({ error: 'Playlist not found' });
        if (!playlist.isPublic && !isOwner && !viewerIsAdmin) {
            return res.status(404).json({ error: 'Playlist not found' });
        }
        const tracks = await hydratePlaylistTracks(Array.isArray(playlist.tracks) ? playlist.tracks : []);
        res.json({
            playlist: {
                id: playlist.id,
                name: playlist.name,
                cover: playlist.cover ?? null,
                owner: publicHandle,
                ownerDisplayName: String(profile.displayName || publicHandle),
                isPublic: Boolean(playlist.isPublic),
                trackCount: tracks.length,
            },
            tracks,
        });
    });

    let communityPlaylistsCache: { items: any[]; at: number } | null = null;
    function invalidateCommunityPlaylistsCache() {
        communityPlaylistsCache = null;
    }

    app.get('/api/public/community-playlists', async (req, res) => {
        const limit = Math.min(Math.max(Number(req.query.limit) || 16, 1), 40);
        const now = Date.now();
        if (communityPlaylistsCache && now - communityPlaylistsCache.at < 30_000) {
            return res.json({ playlists: communityPlaylistsCache.items.slice(0, limit) });
        }
        try {
            const usernames = await store.listUsernames();
            const collected: any[] = [];
            for (const username of usernames) {
                if (username === 'khime-system') continue;
                const row = await store.getUserRow(username).catch(() => null);
                if (!row || !Array.isArray(row.playlists)) continue;
                const profile = (row.profile || {}) as Record<string, unknown>;
                const publicHandle = safePublicUsername(profile, row.username);
                const ownerDisplayName = String(profile.displayName || publicHandle);
                for (const rawPl of row.playlists as Record<string, any>[]) {
                    if (!rawPl || rawPl.isPublic !== true) continue;
                    const plTracks = Array.isArray(rawPl.tracks) ? rawPl.tracks : [];
                    if (plTracks.length === 0) continue;
                    const pid = String(rawPl.id || rawPl.name || '').trim();
                    const pname = String(rawPl.name || '').trim();
                    if (!pid || !pname) continue;
                    const coverMosaic = plTracks
                        .slice(0, 4)
                        .map((t: any) => String(t?.path || '').trim())
                        .filter(Boolean);
                    collected.push({
                        id: pid,
                        name: pname,
                        owner: publicHandle,
                        ownerDisplayName,
                        ownerPic: profile.profilePic ?? null,
                        ownerColor: (profile.profileColor as string) || null,
                        isPublic: true,
                        trackCount: plTracks.length,
                        cover: rawPl.cover ?? null,
                        coverMosaic,
                        tracks: plTracks.slice(0, 6),
                        updatedAt: Number(rawPl.updatedAt || rawPl.createdAt || 0),
                    });
                }
            }
            collected.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            communityPlaylistsCache = { items: collected, at: now };
            res.json({ playlists: collected.slice(0, limit) });
        } catch (err) {
            console.error('[public/community-playlists]', err);
            res.json({ playlists: [] });
        }
    });

    // Admin Playlist Cover Upload (strictly authenticated + path confined)
    app.post('/api/playlists/playlists/cover', adminCsrfMiddleware, adminAuthenticate, upload.single('cover'), async (req, res) => {
        const rawPlaylist = String(req.body?.playlist || '').trim();
        if (!req.file || !rawPlaylist) {
            if (req.file?.path && fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            return res.status(400).json({ error: 'Missing data' });
        }
        const safePlaylist = path.basename(rawPlaylist);
        if (!safePlaylist || safePlaylist === '.' || safePlaylist === '..' || safePlaylist === 'Users-Musics') {
            if (fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            return res.status(400).json({ error: 'Invalid playlist name' });
        }
        const playlistPath = containInsideStorage(playlistsDir, safePlaylist);
        if (!playlistPath || !fs.existsSync(playlistPath) || !fs.statSync(playlistPath).isDirectory()) {
            if (fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            return res.status(404).json({ error: 'Playlist not found' });
        }
        const ext = path.extname(req.file.originalname || '').toLowerCase();
        if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
            if (fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            return res.status(400).json({ error: 'Unsupported image format' });
        }
        const dest = path.join(playlistPath, 'cover.webp');
        try {
            const opt = await optimizeCollectionCover(req.file.path);
            ['.jpg', '.jpeg', '.png', '.webp'].forEach(e => {
                const old = path.join(playlistPath, 'cover' + e);
                if (fs.existsSync(old)) fs.unlinkSync(old);
            });
            await fs.promises.writeFile(dest, opt.buffer);
            if (fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            res.json({ success: true });
        } catch (err) {
            if (req.file?.path && fs.existsSync(req.file.path)) fs.rmSync(req.file.path, { force: true });
            console.error('[playlists/cover]', err);
            res.status(500).json({ error: 'cover_process_failed' });
        }
    });

    app.get('/api/playlists/playlists', async (req, res) => {
        try {
            const cfg = await loadSuggestionsConfig();
            const items = fs.readdirSync(playlistsDir, { withFileTypes: true });
            const folderNames = new Set(items.filter(item => item.isDirectory()).map(item => item.name));

            const playlistsMap = new Map<string, any>();
            
            // Add disk playlists
            folderNames.forEach(name => {
                if (name === 'Users-Musics') return;
                const id = `Playlists/${name}`;
                const configItem = cfg.customDailyPlaylists.find(c => c.id === id);
                let cover = null;
                const playlistPath = path.join(playlistsDir, name);
                const exts = ['.webp', '.jpg', '.jpeg', '.png'];
                for (const ext of exts) {
                    if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
                        cover = `/api/stream?file=Playlists/${name}/cover${ext}`;
                        break;
                    }
                }
                playlistsMap.set(id, {
                    id,
                    name: configItem?.name || name,
                    ...(configItem?.nameEn ? { nameEn: configItem.nameEn } : {}),
                    path: "Playlists/" + name,
                    cover: configItem?.coverPath || cover,
                    visible: configItem?.visible !== false,
                    showOnHome: configItem?.showOnHome !== false,
                });
            });

            // Add latest-new-uploads if visible
            const latestConfig = cfg.customDailyPlaylists.find(c => c.id === 'latest-new-uploads');
            const showLatest = latestConfig ? latestConfig.visible !== false : true;
            if (showLatest) {
                playlistsMap.set('latest-new-uploads', {
                    id: 'latest-new-uploads',
                    name: latestConfig?.name || '۵۰ نوای اخیراً منتشر شده',
                    nameEn: latestConfig?.nameEn || '50 New Releases',
                    path: 'latest-new-uploads',
                    cover: latestConfig?.coverPath || null,
                    isNewReleasesSystem: true,
                    isSystemPlaylist: true,
                    owner: 'khime-system',
                    visible: true,
                    showOnHome: latestConfig?.showOnHome !== false,
                });
            }

            // Order based on customDailyPlaylists
            const orderedPlaylists: any[] = [];
            cfg.customDailyPlaylists.forEach(c => {
                if (playlistsMap.has(c.id)) {
                    const pl = playlistsMap.get(c.id);
                    if (pl.visible) {
                        orderedPlaylists.push(pl);
                    }
                    playlistsMap.delete(c.id);
                }
            });
            // Append remaining ones
            playlistsMap.forEach(pl => {
                if (pl.visible) {
                    orderedPlaylists.push(pl);
                }
            });

            res.json({ playlists: orderedPlaylists });
        } catch (err) {
            console.error('[GET /api/playlists/playlists] Error:', err);
            res.status(500).json({ error: 'Failed to read playlists' });
        }
    });

    app.get('/api/albums/albums', async (_req, res) => {
        try {
            const cfg = await loadSuggestionsConfig();
            const items = fs.readdirSync(albumsDir, { withFileTypes: true });
            const folderNames = new Set(items.filter(item => item.isDirectory()).map(item => item.name));

            const albumsMap = new Map<string, any>();
            for (const name of folderNames) {
                const id = `Albums/${name}`;
                const configItem = cfg.customDailyPlaylists.find(c => c.id === id);
                const albumPath = path.join(albumsDir, name);
                const sorted = await sortedMusicFilesInAlbumFolder(albumPath);
                const first = sorted[0];
                const cover = first ? `/api/cover?file=${encodeURIComponent(`Albums/${name}/${first}`)}` : null;

                albumsMap.set(id, {
                    name: configItem?.name || name,
                    ...(configItem?.nameEn ? { nameEn: configItem.nameEn } : {}),
                    path: `Albums/${name}`,
                    cover: configItem?.coverPath || cover,
                    visible: configItem?.visible !== false,
                });
            }

            const orderedAlbums: any[] = [];
            cfg.customDailyPlaylists.forEach(c => {
                if (albumsMap.has(c.id)) {
                    const alb = albumsMap.get(c.id);
                    if (alb.visible) {
                        orderedAlbums.push(alb);
                    }
                    albumsMap.delete(c.id);
                }
            });
            albumsMap.forEach(alb => {
                if (alb.visible) {
                    orderedAlbums.push(alb);
                }
            });

            res.json({ albums: orderedAlbums });
        } catch (err) {
            console.error('[GET /api/albums/albums] Error:', err);
            res.status(500).json({ error: 'Failed to read albums' });
        }
    });

    app.get('/api/albums/tracks', async (req, res) => {
        const safeAlbum = path.basename(String(req.query.album || '').trim());
        if (!safeAlbum || safeAlbum === '.' || safeAlbum === '..') {
            return res.status(400).json({ error: 'Album name required' });
        }
        const albumPath = containInsideStorage(albumsDir, safeAlbum);
        if (!albumPath || !fs.existsSync(albumPath) || !fs.statSync(albumPath).isDirectory()) {
            return res.status(404).json({ error: 'Album not found' });
        }
        const album = safeAlbum;

        try {
            const files = fs.readdirSync(albumPath);
            const musicFiles = files.filter(file => ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(path.extname(file).toLowerCase()));
            
            const tracks = await Promise.all(
                musicFiles.map(async file => {
                    const fullPath = path.join(albumPath, file);
                    const stats = fs.statSync(fullPath);
                    let metadata: any = {};
                    try {
                        const m = await parseFile(fullPath);
                        metadata = {
                            artist: m.common.artist || 'Unknown Artist',
                            album: m.common.album || album,
                            title: m.common.title || file,
                            duration: m.format.duration,
                            hasCover: !!m.common.picture?.[0],
                            trackNo: m.common.track?.no ?? null,
                            discNo: m.common.disk?.no ?? null,
                        };
                    } catch (e) {}
                    
                    return enrichTrackDuration({
                        name: file,
                        path: `Albums/${album}/${file}`,
                        size: stats.size,
                        modified: stats.mtime.getTime(),
                        ...metadata
                    });
                })
            );
            tracks.sort((a: any, b: any) => {
                const da = a.discNo != null ? Number(a.discNo) : 0;
                const db = b.discNo != null ? Number(b.discNo) : 0;
                if (da !== db) return da - db;
                const ta = a.trackNo != null ? Number(a.trackNo) : 9999;
                const tb = b.trackNo != null ? Number(b.trackNo) : 9999;
                if (ta !== tb) return ta - tb;
                return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
            });
            res.json({ tracks: await hydratePlaylistTracks(tracks) });
        } catch (err) {
            res.status(500).json({ error: 'Failed to read tracks' });
        }
    });

    app.get('/api/playlists/tracks', async (req, res) => {
        const playlist = String(req.query.playlist || '').trim();
        if (!playlist) return res.status(400).json({ error: 'Playlist name required' });

        const username = getRequestUser(req)?.username;
        let personalize: { username: string; preferredGenres: string[] } | undefined;
        if (username) {
            const row = await store.getUserRow(username);
            personalize = { username, preferredGenres: extractUserPreferredGenres(row) };
        }

        if (playlist.startsWith('daily:')) {
            const resolved = await resolveDailyPlaylistTracks(store, () => musicIndex, playlist, personalize);
            if (!resolved) return res.status(404).json({ error: 'Daily playlist not found', id: playlist });
            return res.json({ ...resolved, tracks: await hydratePlaylistTracks(resolved.tracks || []) });
        }

        const safePlaylist = path.basename(playlist);
        const playlistPath = safePlaylist && safePlaylist !== '.' && safePlaylist !== '..'
            ? containInsideStorage(playlistsDir, safePlaylist)
            : null;
        if (!playlistPath || !fs.existsSync(playlistPath)) {
            const resolved = await resolveDailyPlaylistTracks(store, () => musicIndex, playlist, personalize);
            if (resolved) return res.json({ ...resolved, tracks: await hydratePlaylistTracks(resolved.tracks || []) });
            return res.status(404).json({ error: 'Playlist not found' });
        }

        try {
            const files = fs.readdirSync(playlistPath);
            const musicExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];
            const tracks = await Promise.all(
                files
                .filter(file => musicExtensions.includes(path.extname(file).toLowerCase()))
                .map(async file => {
                    const filePath = path.join(playlistPath, file);
                    const stats = fs.statSync(filePath);
                    let metadata: any = {};
                    try {
                        const m = await parseFile(filePath);
                        metadata = {
                            artist: m.common.artist,
                            album: m.common.album,
                            title: m.common.title,
                            duration: m.format.duration,
                            hasCover: !!m.common.picture?.[0]
                        };
                    } catch (e) {
                        console.error(`Metadata error for ${file}:`, e);
                    }
                    
                    return enrichTrackDuration({
                        name: file,
                        path: `Playlists/${safePlaylist}/${file}`,
                        size: stats.size,
                        modified: stats.mtime.getTime(),
                        ...metadata
                    });
                })
            );
            res.json({ tracks: await hydratePlaylistTracks(tracks) });
        } catch (err) {
            res.status(500).json({ error: 'Failed to read tracks' });
        }
    });
    app.get('/api/storage-info', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const fmUnlockedAt = req.session?.fileManagerUnlockedAt;
        const isFmUnlocked =
            typeof fmUnlockedAt === 'number' && Date.now() - fmUnlockedAt < 12 * 60 * 60 * 1000;
        if (!getRequestUser(req)?.username && !getRequestAdmin(req) && !isFmUnlocked) {
            return res.status(401).json({ error: 'unauthorized' });
        }
        try {
            const appUsage = await getDirectorySize(storageDir);
            let total = 0, free = 0;
            
            try {
                const { execSync } = await import('child_process');
                if (process.platform !== 'win32') {
                    const output = execSync('df -B1 /').toString().split('\n')[1].split(/\s+/);
                    // df -B1 output: Filesystem 1-blocks Used Available Use% Mounted on
                    total = parseInt(output[1]);
                    free = parseInt(output[3]);
                } else {
                    // Fallback for Windows or if df fails
                    total = 100 * 1024 * 1024 * 1024; // 100GB mock
                    free = total - appUsage;
                }
            } catch (e) {
                console.error('Failed to get disk usage:', e);
                // Fallback
                total = 10 * 1024 * 1024 * 1024; // 10GB mock
                free = total - appUsage;
            }
            
            res.json({
                appUsage,
                total,
                free,
                used: total - free
            });
        } catch (err) {
            res.status(500).json({ error: 'Failed to get storage info' });
        }
    });

    registerFileManagerRoutes(app, {
        store,
        storageDir,
        thumbnailsDir,
        albumsDir,
        playlistsDir,
        upload,
        logActivity,
        safeRenameSync,
        scheduleMusicIndexSoon,
        reloadMusicIndexFromCacheIfStale,
        lookupMusicIndexByRelativePath,
        musicIndexPurgeDeps,
        sortedMusicFilesInAlbumFolder,
        todayKey,
        buildCustomDailyPlaylist,
        loadSuggestionsConfig,
    });

    registerAdminSeoRoutes(app, {
        store,
        adminAuthenticate: requireAdminSession,
        getMusicIndex: () => musicIndex,
        setMusicIndex: (tracks: any[]) => {
            musicIndex = tracks;
        },
        rebuildMusicIndexPathMap,
        loadLyricsDoc,
    });

    // SEO Lyrics Landing Pages (static fast-path + live SSR fallback) & Sitemaps / robots.txt
    const publicLyricsDir = path.join(process.cwd(), 'public', 'lyrics');
    if (!fs.existsSync(publicLyricsDir)) {
        try { fs.mkdirSync(publicLyricsDir, { recursive: true }); } catch { /* ignore */ }
    }
    // Unified URL architecture: 301 redirect legacy /track/*, /music/*, and /share/track/* to /s/<shareCode>[/<lyricPhrase>]
    app.get(['/track/:slug', '/track/:slug/:lyric', '/music/:slug', '/music/:slug/:lyric', '/share/track/:slug'], async (req, res, next) => {
        try {
            const rawSlug = String(req.params.slug || '').trim();
            const rawLyric = String(req.params.lyric || '').trim();
            const matched = matchTrackBySlugOrRef(musicIndex, rawSlug);
            if (!matched) return next();
            await warmUniversalShareCache(store).catch(() => null);
            const code =
                getTrackShareCodeSync(matched) ||
                (await ensureTrackShareCode(store, matched).catch(() => String(matched.trackId || rawSlug)));
            const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
            const target = rawLyric
                ? `/s/${encodeURIComponent(code)}/${encodeURIComponent(rawLyric)}${qs}`
                : `/s/${encodeURIComponent(code)}${qs}`;
            return res.redirect(301, target);
        } catch {
            return next();
        }
    });

    app.get('/lyrics/:slug.html', (req, res) => {
        res.redirect(301, `/lyrics/${encodeURIComponent(req.params.slug)}`);
    });
    app.get('/lyrics/:slug/:lyric', async (req, res, next) => {
        try {
            const rawSlug = String(req.params.slug || '').replace(/-lyrics$/i, '').trim();
            const rawLyric = String(req.params.lyric || '').trim();
            const matched = matchTrackBySlugOrRef(musicIndex, rawSlug);
            if (!matched) return next();
            await warmUniversalShareCache(store).catch(() => null);
            const code =
                getTrackShareCodeSync(matched) ||
                (await ensureTrackShareCode(store, matched).catch(() => String(matched.trackId || rawSlug)));
            const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
            return res.redirect(301, `/s/${encodeURIComponent(code)}/${encodeURIComponent(rawLyric)}${qs}`);
        } catch {
            return next();
        }
    });
    app.get('/lyrics/:slug', async (req, res) => {
        try {
            const rawSlug = String(req.params.slug || '').replace(/\.html$/i, '').trim();
            if (!rawSlug || /[\\/]/.test(rawSlug)) {
                return res.status(404).type('text/html').send('<!doctype html><html lang="fa" dir="rtl"><body style="background:#0f0f0f;color:#fff;font-family:sans-serif;text-align:center;padding:64px"><h1>صفحه متن نوای مورد نظر یافت نشد</h1><p><a href="/" style="color:#00d4aa">بازگشت به خیمه</a></p></body></html>');
            }
            const cleanRef = rawSlug.replace(/-lyrics$/i, '').trim();
            const matched = matchTrackBySlugOrRef(musicIndex, cleanRef) || matchTrackBySlugOrRef(musicIndex, rawSlug);
            if (matched) {
                await warmUniversalShareCache(store).catch(() => null);
                const code =
                    getTrackShareCodeSync(matched) ||
                    (await ensureTrackShareCode(store, matched).catch(() => String(matched.trackId || cleanRef)));
                if (code) {
                    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
                    return res.redirect(301, `/s/${encodeURIComponent(code)}${qs}`);
                }
            }
            const safeBase = path.basename(rawSlug);
            const staticCandidate = path.join(publicLyricsDir, `${safeBase}.html`);
            if (fs.existsSync(staticCandidate)) {
                res.setHeader('Cache-Control', 'public, max-age=1800');
                return res.sendFile(staticCandidate);
            }

            return res
                .status(404)
                .type('text/html; charset=utf-8')
                .send('<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>متن نوا یافت نشد | خیمه</title></head><body style="background:#0f0f0f;color:#fff;font-family:sans-serif;text-align:center;padding:64px"><h1>متن این نوا هنوز ثبت نشده است</h1><p style="margin-top:20px"><a href="/explore" style="color:#00d4aa">مشاهده نواها در خیمه</a></p></body></html>');
        } catch (err) {
            console.error('[lyrics/:slug]', err);
            return res.status(500).send('Error rendering lyrics page');
        }
    });

    registerSitemapRoutes(app, {
        store,
        getMusicIndex: () => musicIndex,
        loadLyricsDoc,
    });

    // Frontend delivery
    const distPath = path.resolve(root, 'dist');
    const shouldServeStaticDist = process.env.SERVE_STATIC_DIST === '1' && fs.existsSync(distPath);

    if (!SERVE_WEB) {
        app.get('*', (_req, res) => {
            res.status(404).json({
                error: 'Web frontend is disabled for this backend process',
                scope: API_SCOPE,
            });
        });
    } else if (!shouldServeStaticDist) {
        console.log('[Frontend] Serving app through Vite middleware');
        emitLoadingProgress(40, 'درحال آماده‌سازی Vite...');
        
        const disableHmr = process.env.DISABLE_HMR === 'true';
        const vite = await createViteServer({
            root,
            server: { 
                middlewareMode: true,
                allowedHosts: ALLOWED_HOSTS,
                hmr: disableHmr ? false : undefined,
                ws: disableHmr ? false : undefined,
                watch: {
                    usePolling: false,
                    ignored: [
                        '**/users/**',
                        '**/storage/**',
                        '**/node_modules/**',
                        '**/.git/**',
                        '**/.vite/**',
                    ],
                },
                fs: {
                    cachedChecks: false,
                } as any,
            },
            appType: 'custom',
            cacheDir: '.vite',
        });
        app.use(vite.middlewares);

        app.get('*', async (req, res, next) => {
            const url = req.originalUrl;
            if (url.startsWith('/api')) return next();
            
            try {
                let template = fs.readFileSync(path.resolve(root, 'index.html'), 'utf-8');
                template = await vite.transformIndexHtml(url, template);
                const seoMeta = await resolveSsrSeoMeta(req, {
                    store,
                    getMusicIndex: () => musicIndex,
                    loadLyricsDoc,
                }).catch(() => null);
                if (seoMeta) {
                    template = injectSeoIntoHtml(template, seoMeta);
                }
                if (isEitaaRequestPath(req.path)) {
                    template = injectEitaaIntoHtml(template);
                }
                res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(template);
            } catch (e: any) {
                vite.ssrFixStacktrace(e);
                next(e);
            }
        });
    } else {
        console.log('[Frontend] Serving app from dist bundle');
        app.use(express.static(distPath, {
            index: false,
            maxAge: '1h',
            etag: true,
            lastModified: true,
            setHeaders: (res, filePath) => {
                const base = path.basename(filePath);
                if (base === 'sw.js' || base === 'push-sw.js' || /^workbox-.*\.js$/.test(base)) {
                    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
                    res.setHeader('Pragma', 'no-cache');
                    res.setHeader('Service-Worker-Allowed', '/');
                    return;
                }
                if (base === 'manifest.webmanifest') {
                    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
                    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
                    return;
                }
                if (base === 'index.html') {
                    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
                    return;
                }
                if (filePath.includes('/assets/') || filePath.includes('\\assets\\')) {
                    res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000, immutable');
                    return;
                }
                if (isCdnCacheableImagePath(filePath)) {
                    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000');
                }
            },
        }));
        const distIndexPath = path.resolve(distPath, 'index.html');
        app.get('*', async (req, res) => {
            // Never let the SPA HTML fallback handle a missed /api/* request —
            // otherwise downloads and other binary endpoints silently turn
            // into "download.html" if a route is misregistered.
            if (req.path.startsWith('/api/')) {
                res.status(404).json({ error: 'API route not found', path: req.originalUrl });
                return;
            }
            // Never return index.html (200 text/html) for missing hashed JS/CSS/media assets —
            // doing so causes "error loading dynamically imported module" after deployments.
            if (
                req.path.startsWith('/assets/') ||
                /\.(?:js|mjs|cjs|css|map|wasm|woff2?|ttf|eot|otf|svg|png|jpe?g|gif|webp|avif|ico)$/i.test(req.path)
            ) {
                res.status(404)
                    .set({
                        'Content-Type': 'text/plain; charset=utf-8',
                        'Cache-Control': 'no-store, no-cache, must-revalidate',
                    })
                    .send('Asset not found');
                return;
            }
            const isEitaaHtml = isEitaaRequestPath(req.path);
            try {
                let html = fs.readFileSync(distIndexPath, 'utf-8');
                const seoMeta = await resolveSsrSeoMeta(req, {
                    store,
                    getMusicIndex: () => musicIndex,
                    loadLyricsDoc,
                }).catch(() => null);
                if (seoMeta) {
                    html = injectSeoIntoHtml(html, seoMeta);
                }
                if (isEitaaHtml) {
                    html = injectEitaaIntoHtml(html);
                }
                res.status(200).set({
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': isEitaaHtml
                        ? 'no-store, no-cache, must-revalidate, proxy-revalidate'
                        : 'no-cache, must-revalidate',
                    ...(isEitaaHtml ? { Pragma: 'no-cache', Expires: '0' } : {}),
                }).send(html);
            } catch {
                res.sendFile(distIndexPath);
            }
        });
    }

    process.once('uncaughtException', (err: Error) => {
        console.error('[uncaughtException]', err);
        void appendServerIncident({
            kind: 'uncaughtException',
            message: err?.message || String(err),
            stack: err?.stack?.slice(0, 6000),
        });
        setTimeout(() => process.exit(1), 2000);
    });
    process.on('unhandledRejection', (reason: unknown) => {
        const msg = reason instanceof Error ? reason.message : String(reason);
        const stack = reason instanceof Error ? reason.stack : undefined;
        console.error('[unhandledRejection]', reason);
        void appendServerIncident({
            kind: 'unhandledRejection',
            message: msg.slice(0, 2500),
            stack: stack?.slice(0, 6000),
        });
    });

    // Event-loop lag monitor. The "everything failed to load, but pm2 shows no log
    // and no restart" symptom is almost always the event loop being blocked by heavy
    // synchronous work (a full re-index, a large catalog/library sweep, a big JSON
    // (de)serialize). While blocked, the HTTP server can't answer, so every in-flight
    // admin request times out at once — then it recovers with nothing logged. This
    // surfaces those windows: a console line + a persisted incident with the duration.
    {
        const TICK_MS = 1000;
        const LAG_THRESHOLD_MS = 2000;
        let lastTick = Date.now();
        const lagTimer = setInterval(() => {
            const now = Date.now();
            const drift = now - lastTick - TICK_MS;
            lastTick = now;
            if (drift > LAG_THRESHOLD_MS) {
                const seconds = (drift / 1000).toFixed(1);
                const msg = `Event loop blocked ~${seconds}s — all requests in this window fail with no error. Likely heavy sync work (music re-index, all-user library sweep, or a large Mongo doc serialize).`;
                console.error('[EventLoopLag]', msg);
                void appendServerIncident({ kind: 'eventLoopLag', message: msg });
            }
        }, TICK_MS);
        if (typeof lagTimer.unref === 'function') lagTimer.unref();
    }

    process.on('SIGTERM', () => {
        console.log('[server] SIGTERM received — closing gracefully');
        void telegramBot.stop();
        telpat.cleanupTimers();
        io.close();
        void closeTelpatStore();
        server.close(() => {
            console.log('[server] All connections closed');
            process.exit(0);
        });
        setTimeout(() => {
            console.error('[server] Forced shutdown after timeout');
            process.exit(1);
        }, 10_000).unref();
    });

    server.listen(PORT, '0.0.0.0', () => {
        emitLoadingProgress(100, 'سرور آماده است!');
        console.log('');
        console.log(`\x1b[1m\x1b[36m  ▶ Khime\x1b[0m ready on \x1b[4mhttp://localhost:${PORT}\x1b[0m  \x1b[2m· scope=${API_SCOPE} · web=${SERVE_WEB ? 'on' : 'off'}\x1b[0m`);
        console.log('');
        // Log server start
        try {
            const startLog = {
                timestamp: Date.now(),
                username: 'System',
                ip: '127.0.0.1',
                userAgent: 'Server',
                action: 'Server Start',
                details: 'The system has been initialized'
            };
            void store.appendActivity(startLog);
        } catch (e) {
            console.error('Failed to log server start:', e);
        }
    });
}

assertProductionSessionSecret();

startServer();
