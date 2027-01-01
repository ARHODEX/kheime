import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket } from 'socket.io-client';
import {
  TELEGRAM_BOT_DOC_ID,
  TelegramBotService,
  buildTelegramChatIdCandidates,
  maskBotToken,
  matchHashtagsAndCaption,
  normalizeTelegramChatId,
  type TelegramTransport,
} from '../lib/services/telegramBot';
import {
  decryptTelegramBotToken,
  encryptTelegramBotToken,
  isEncryptedTokenEnvelope,
  redactTelegramSecrets,
} from '../lib/services/telegramTokenCrypto';
import { registerAdminTelegramBotRoutes } from '../lib/routes/registerAdminTelegramBotRoutes';
import { buildPublicPromoPayload } from '../lib/services/homePromoSlides';
import { injectSeoIntoHtml } from '../lib/services/seoService';
import { buildSocketServerOptions, isAllowedSocketOrigin } from '../lib/realtime/socketConfig';
import { resetTelpatMemoryStore } from '../lib/persistence/telpatStore';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import {
  comparePlaybackOwnership,
  isRemotePlaybackFresh,
  serializePlaybackSnapshot,
  TAB_PLAYBACK_STALE_MS,
} from '../src/lib/tabPlaybackSync';

function createMockStore() {
  const docs = new Map<string, any>();
  const appConfig: Record<string, any> = {
    telpatMaxOpenRooms: 10,
    publicTelpatDiscoveryEnabled: true,
  };
  return {
    docs,
    appConfig,
    loadAppDocument: async (id: string) => docs.get(id) ?? null,
    saveAppDocument: async (id: string, data: any) => {
      docs.set(id, structuredClone(data));
    },
    getAppDocument: async (id: string) => docs.get(id) ?? null,
    saveAppConfig: async () => {},
    saveAppConfigAsync: async () => {},
    incrementListeningDuration: async () => {},
    listUsernames: async () => [],
    userExists: async () => false,
    getUser: async () => null,
    loadUser: async () => null,
    saveUser: async () => {},
    saveUserRow: async () => {},
    exportDatabaseSnapshot: async () => ({
      generatedAt: Date.now(),
      appConfig,
      users: [],
    }),
  } as any;
}

function createMockTransport() {
  const sentMessages: Array<{ chat_id: any; text: string; reply_markup?: any }> = [];
  const sentDocs: Array<{ chatId: any; filename: string; caption?: string }> = [];
  const transport: TelegramTransport = {
    async callJson(token, method, body) {
      assert.ok(token.length > 5, 'Token should be passed to Telegram transport');
      if (method === 'getUpdates') {
        await new Promise((r) => setTimeout(r, 30));
        return [] as any;
      }
      if (method === 'getMe') {
        return { id: 123456, is_bot: true, username: 'khime_test_bot', first_name: 'Khime Bot' } as any;
      }
      if (method === 'sendMessage') {
        sentMessages.push({
          chat_id: body?.chat_id,
          text: String(body?.text || ''),
          reply_markup: body?.reply_markup,
        });
        return { message_id: sentMessages.length } as any;
      }
      if (method === 'answerCallbackQuery') {
        return true as any;
      }
      return {} as any;
    },
    async sendDocument(_token, chatId, filePath, filename, caption) {
      assert.ok(fs.existsSync(filePath), 'Backup document file must exist before upload');
      sentDocs.push({ chatId, filename, caption });
      return { message_id: sentDocs.length };
    },
    async downloadFile(_token, _fileId, destPath) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, Buffer.from('FAKE_MP3_CONTENT_FOR_TEST'));
      return destPath;
    },
  };
  return { transport, sentMessages, sentDocs };
}

async function emitAck<T = any>(socket: Socket, event: string, payload?: any): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout ack for "${event}"`)), 4000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

async function testTelegramTokenCryptoAndRotation() {
  console.log('1) Testing Telegram token AES-256-GCM encryption, rotation & redaction...');
  const keyV1 = crypto.randomBytes(32).toString('hex');
  const keyV2 = crypto.randomBytes(32).toString('hex');
  const secretToken = '987654321:AAH_SUPER_SECRET_TEST_TOKEN_VALUE_XYZ';

  // Fail closed when no encryption key is present
  assert.throws(
    () => encryptTelegramBotToken(secretToken, {} as NodeJS.ProcessEnv),
    /کلید رمزنگاری/,
    'Encryption must fail closed when encryption key is missing',
  );

  // Encrypt under key v1
  const encV1 = encryptTelegramBotToken(secretToken, {
    TELEGRAM_TOKEN_ENCRYPTION_KEY: keyV1,
    TELEGRAM_TOKEN_ENCRYPTION_KEY_ID: 'k1',
  } as NodeJS.ProcessEnv);
  assert.ok(isEncryptedTokenEnvelope(encV1.envelope), 'Encrypted output must use KHTG1 envelope');
  assert.ok(!encV1.envelope.includes(secretToken), 'Ciphertext must never contain plaintext token');

  // Decrypt under rotated key v2 with v1 in previous keys -> needsReencrypt = true
  const decRotated = decryptTelegramBotToken(encV1.envelope, {
    TELEGRAM_TOKEN_ENCRYPTION_KEY: keyV2,
    TELEGRAM_TOKEN_ENCRYPTION_KEY_ID: 'k2',
    TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS: `k1:${keyV1}`,
  } as NodeJS.ProcessEnv);
  assert.equal(decRotated.token, secretToken);
  assert.equal(decRotated.keyId, 'k1');
  assert.equal(decRotated.needsReencrypt, true);

  // Redact secret from errors/logs
  const redacted = redactTelegramSecrets(
    `Request failed for https://api.telegram.org/bot${secretToken}/getMe`,
    secretToken,
  );
  assert.ok(!redacted.includes(secretToken), 'Redaction must strip exact token');
  assert.ok(redacted.includes('[REDACTED_BOT_TOKEN]'));
  console.log('   Telegram token crypto & rotation OK');
}

async function testTelegramBot(tmpDir: string) {
  console.log('2) Testing TelegramBotService security, RBAC, incremental backup, uploader gate & monitoring...');
  const prevEncKey = process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
  const prevEncKeyId = process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID;
  const prevEncPrev = process.env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS;
  const prevAppUrl = process.env.APP_URL;

  const keyV1 = crypto.randomBytes(32).toString('hex');
  const keyV2 = crypto.randomBytes(32).toString('hex');
  delete process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
  delete process.env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS;
  process.env.APP_URL = 'https://khime.example.test';

  try {
    const store = createMockStore();
    const { transport, sentMessages, sentDocs } = createMockTransport();
    const indexedTracks: Array<{ rel: string; title: string }> = [];
    const createdBackupKinds: string[] = [];

    const mockBackupFile = path.join(tmpDir, 'mock-backup.json.gz');
    fs.writeFileSync(mockBackupFile, Buffer.from('mock-backup-bytes'));

    const mockBackupPlatform = {
      createBackup: async (opts: { kind?: string; type?: string }) => {
        const k = String(opts.kind || opts.type || 'database');
        createdBackupKinds.push(k);
        return {
          id: 'bkp_test_1',
          kind: k,
          status: 'completed',
          filename: `khime-${k}-test.json.gz`,
          sizeBytes: 17,
          filePath: mockBackupFile,
          createdAt: Date.now(),
        };
      },
      getBackupFilePath: () => mockBackupFile,
      resolveDownloadPath: () => ({ path: mockBackupFile, filename: 'khime-db-test.json.gz' }),
    } as any;

    const existingCatalog = [
      {
        path: 'Playlists/محرم و عاشورا/ya-hossain.mp3',
        title: 'یا حسین غریب مادر',
        artist: 'سید مجید بنی‌فاطمه',
        genres: ['شور'],
      },
    ];

    const storageDir = path.join(tmpDir, 'storage');
    fs.mkdirSync(path.join(storageDir, 'Playlists', 'محرم و عاشورا'), { recursive: true });
    fs.mkdirSync(path.join(storageDir, 'Playlists', 'مدح امام علی'), { recursive: true });
    fs.mkdirSync(path.join(storageDir, 'Playlists', 'مناجات و دعا'), { recursive: true });

    const indexedFullTracks: Array<Record<string, unknown>> = [];
    const bot = new TelegramBotService({
      store,
      storageDir,
      backupPlatform: mockBackupPlatform,
      getMusicIndex: () => existingCatalog,
      indexSingleTrackFromFile: async (_fullPath, rel) => ({
        path: rel,
        title: path.basename(rel, path.extname(rel)),
        name: path.basename(rel),
        artist: '',
        album: 'Embedded Album Should Be Cleared',
        genres: [],
      }),
      onTrackIndexed: (track, rel) => {
        indexedTracks.push({ rel, title: String(track.title || '') });
        indexedFullTracks.push(track);
      },
      transport,
    });

    await bot.loadConfig();

    const secretTok = '123456789:ABCDEF1234567890SECRETTOKEN';

    // Fail-closed: saving token without encryption key must throw and NOT persist plaintext
    await assert.rejects(
      () => bot.updateConfig({ botToken: secretTok }, { isOwner: true, actor: 'owner_test' }),
      /کلید رمزنگاری/,
      'TelegramBotService.updateConfig must refuse storing plaintext token when encryption key is unset',
    );
    assert.equal(store.docs.get(TELEGRAM_BOT_DOC_ID)?.botToken, undefined);

    // Enable encryption key v1 and save
    process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = keyV1;
    process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID = 'v1';

    await bot.updateConfig(
      {
        enabled: true,
        botToken: secretTok,
        ownerIds: ['1001'],
        adminIds: ['2002'],
        channelId: '@khime_backups',
        backupEnabled: true,
        backupIntervalHours: 6,
        backupType: 'incremental',
        uploadEnabled: true,
        periodicReportEnabled: true,
        periodicReportIntervalHours: 12,
      },
      { isOwner: true, actor: 'owner_test' },
    );

    const savedRaw = store.docs.get(TELEGRAM_BOT_DOC_ID);
    assert.equal(savedRaw.botToken, undefined, 'Plaintext botToken must never be stored in DB');
    assert.ok(isEncryptedTokenEnvelope(savedRaw.botTokenEncrypted), 'DB must store AES-256-GCM envelope');
    assert.ok(!JSON.stringify(savedRaw).includes(secretTok), 'Persisted DB doc must never contain plaintext token');

    // Simulate key rotation v1 -> v2 and verify automatic re-encryption on next save
    process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = keyV2;
    process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID = 'v2';
    process.env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS = `v1:${keyV1}`;
    await bot.loadConfig();
    assert.equal(bot.getEffectiveToken(), secretTok);

    // Non-owner must NOT be able to override token / owners / admins
    await bot.updateConfig(
      {
        botToken: 'HACKED_TOKEN_SHOULD_BE_IGNORED',
        ownerIds: ['9999'],
        adminIds: ['8888'],
        backupIntervalHours: 12,
      },
      { isOwner: false, actor: 'admin_test' },
    );

    const rotatedDoc = store.docs.get(TELEGRAM_BOT_DOC_ID);
    assert.ok(rotatedDoc.botTokenEncrypted.startsWith('KHTG1:v2:'), 'Token should auto-re-encrypt under active key v2');
    assert.equal(bot.getEffectiveToken(), secretTok);

    const pubCfg = bot.getPublicConfigPayload();
    assert.equal(pubCfg.botTokenConfigured, true);
    assert.equal(pubCfg.tokenStorageState, 'encrypted');
    assert.ok(!JSON.stringify(pubCfg).includes(secretTok), 'Public config payload must never contain raw token');
    assert.ok(!JSON.stringify(pubCfg).includes('KHTG1:'), 'Public config payload must never leak ciphertext');
    assert.ok(!maskBotToken(secretTok).includes('ABCDEF'));
    assert.deepEqual(pubCfg.ownerIds, ['1001']);
    assert.deepEqual(pubCfg.adminIds, ['2002']);
    assert.equal(pubCfg.backupIntervalHours, 12);
    assert.equal(pubCfg.backupType, 'incremental');

    // Verify Owner-only REST RBAC on /test and /backup-now
    const app = express();
    app.use(express.json());
    const authAs = (role: 'owner' | 'admin') => (req: any, res: any, next: any) => {
      const hdr = String(req.headers['x-role'] || '');
      if (!hdr) return res.status(401).json({ error: 'unauth' });
      req.user = { username: hdr, role: hdr };
      req.isOwner = hdr === 'owner';
      if (role === 'owner' && hdr !== 'owner') return res.status(403).json({ error: 'owner_required' });
      next();
    };
    registerAdminTelegramBotRoutes(app, {
      telegramBot: bot,
      adminAuthenticate: authAs('admin'),
      ownerAuthenticate: authAs('owner'),
      logActivity: () => {},
    });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    try {
      const adminTest = await fetch(`http://127.0.0.1:${port}/api/admin/telegram-bot/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'admin' },
        body: JSON.stringify({}),
      });
      assert.equal(adminTest.status, 403, 'Limited admin must get 403 on /test');
      const adminBk = await fetch(`http://127.0.0.1:${port}/api/admin/telegram-bot/backup-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'admin' },
        body: JSON.stringify({ kind: 'incremental' }),
      });
      assert.equal(adminBk.status, 403, 'Limited admin must get 403 on /backup-now');
      const ownerBk = await fetch(`http://127.0.0.1:${port}/api/admin/telegram-bot/backup-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'owner' },
        body: JSON.stringify({ kind: 'incremental' }),
      });
      assert.equal(ownerBk.status, 200, 'Owner must be allowed to trigger /backup-now');
      assert.ok(
        createdBackupKinds.includes('media_incremental'),
        `Incremental backup kind must map to media_incremental; got ${JSON.stringify(createdBackupKinds)}`,
      );
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }

    // Unauthorized Telegram user rejected
    sentMessages.length = 0;
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: 7777, username: 'intruder' },
        chat: { id: 7777, type: 'private' },
        text: '/start',
      },
    });
    assert.ok(
      sentMessages.some((m) => String(m.chat_id) === '7777' && /دسترسی|مجاز/i.test(m.text)),
      'Unauthorized Telegram user must receive rejection notice',
    );

    // Authorized backup dispatch to channel
    sentDocs.length = 0;
    const bkpRes = await bot.runBackupToChannel({ kind: 'incremental', actor: 'owner_test', reason: 'test' });
    assert.equal(bkpRes.ok, true, `Backup dispatch failed: ${bkpRes.error}`);
    assert.equal(sentDocs.length, 1);
    assert.equal(sentDocs[0].chatId, '@khime_backups');

    // Smart uploader with #محرم #شور caption -> collects missing fields -> shows duplicate warning + preview confirmation -> ONLY publishes after up:confirm
    sentMessages.length = 0;
    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        from: { id: 2002, username: 'uploader_admin' },
        chat: { id: 2002, type: 'private' },
        audio: {
          file_id: 'file_abc_1',
          file_name: 'nohe-01.mp3',
          mime_type: 'audio/mpeg',
          file_size: 1200,
        },
        caption: '#محرم #شور',
      },
    });

    // Provide title + artist matching existingCatalog to trigger duplicate warning
    await bot.handleUpdate({
      update_id: 3,
      message: {
        message_id: 3,
        from: { id: 2002, username: 'uploader_admin' },
        chat: { id: 2002, type: 'private' },
        text: 'یا حسین غریب مادر',
      },
    });
    await bot.handleUpdate({
      update_id: 4,
      message: {
        message_id: 4,
        from: { id: 2002, username: 'uploader_admin' },
        chat: { id: 2002, type: 'private' },
        text: 'سید مجید بنی‌فاطمه',
      },
    });

    assert.equal(indexedTracks.length, 0, 'Uploader must NOT publish before explicit up:confirm');
    const previewMsg = sentMessages.find((m) => m.text.includes('پیش‌نمایش') && m.reply_markup);
    assert.ok(previewMsg, 'Uploader must send preview confirmation message with inline keyboard');
    assert.ok(previewMsg!.text.includes('تکراری'), 'Preview must include duplicate warning for matching catalog track');

    // Confirm publish via callback query
    await bot.handleUpdate({
      update_id: 5,
      callback_query: {
        id: 'cb_confirm_1',
        from: { id: 2002, username: 'uploader_admin' },
        message: { message_id: 10, chat: { id: 2002 } },
        data: 'up:confirm',
      },
    });

    assert.equal(indexedTracks.length, 1, 'Uploader must publish and index track after up:confirm');
    assert.equal(
      indexedFullTracks[0]?.album,
      '',
      'Uploader must ALWAYS clear album metadata even when file tags contain one',
    );
    const metaOverrides = store.docs.get('music-metadata-overrides') || {};
    const savedOverride =
      metaOverrides[indexedTracks[0].rel] ||
      metaOverrides?.overrides?.[indexedTracks[0].rel] ||
      Object.values(metaOverrides?.overrides || {})[0];
    if (savedOverride) {
      assert.equal(savedOverride.album, '', 'Persisted metadata override must explicitly clear album to empty string');
    }
    const publishedMsg = sentMessages.find((m) => m.text.includes('منتشر شد'));
    assert.ok(publishedMsg, 'Uploader must confirm publication');
    assert.ok(
      /https:\/\/khime\.example\.test\/s\/[A-Z2-9]{6,12}/i.test(publishedMsg!.text) && !publishedMsg!.text.includes('/track/') && !publishedMsg!.text.includes('/track?path='),
      `Published share link must use unified /s/<shareCode> format; got: ${publishedMsg!.text}`,
    );

    // Non-existent playlist typed by user must be rejected without creating a directory
    const playlistsBefore = fs.readdirSync(path.join(storageDir, 'Playlists'));
    sentMessages.length = 0;
    await bot.handleUpdate({
      update_id: 6,
      message: {
        message_id: 6,
        from: { id: 2002, username: 'uploader_admin' },
        chat: { id: 2002, type: 'private' },
        audio: {
          file_id: 'file_abc_2',
          file_name: 'nohe-02.mp3',
          mime_type: 'audio/mpeg',
          file_size: 1200,
          title: 'اثر تستی',
          performer: 'مداح تست',
        },
        caption: '#سبک_ناشناخته_تست',
      },
    });
    await bot.handleUpdate({
      update_id: 7,
      message: {
        message_id: 7,
        from: { id: 2002, username: 'uploader_admin' },
        chat: { id: 2002, type: 'private' },
        text: 'پلی_لیست_جعلی_نباید_ساخته_شود',
      },
    });
    const playlistsAfter = fs.readdirSync(path.join(storageDir, 'Playlists'));
    assert.deepEqual(playlistsAfter, playlistsBefore, 'Bot must NEVER create a brand-new playlist directory');
    assert.ok(
      sentMessages.some((m) => m.text.includes('وجود ندارد') || m.text.includes('پلی‌لیست جدید نمی‌سازد')),
      'Bot must inform admin that only existing playlists are allowed',
    );
    await bot.handleUpdate({
      update_id: 8,
      callback_query: {
        id: 'cb_cancel_2',
        from: { id: 2002, username: 'uploader_admin' },
        message: { message_id: 11, chat: { id: 2002 } },
        data: 'up:cancel',
      },
    });

    // Server metrics snapshot (CPU, RAM, disk, network, load, services)
    const metrics = await bot.getServerMetricsSnapshot();
    assert.ok(metrics.ramTotalBytes > 0, 'RAM total bytes should be positive');
    assert.ok(Array.isArray(metrics.loadAvg) && metrics.loadAvg.length === 3, 'loadAvg must have 3 elements');
    assert.ok(Number.isFinite(metrics.networkRxBytesPerSec), 'networkRxBytesPerSec must be finite');
    assert.ok(metrics.services && typeof metrics.services.botPolling === 'boolean', 'services health must exist');

    // Periodic report fires when due
    sentMessages.length = 0;
    const reportSent = await bot.checkPeriodicReport(Date.now());
    assert.equal(reportSent, true, 'Periodic report should send when enabled and due');
    assert.ok(sentMessages.some((m) => m.text.includes('گزارش دوره‌ای') && m.text.includes('شبکه')));

    await bot.stop();
    console.log('   TelegramBotService OK');
  } finally {
    if (prevEncKey === undefined) delete process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
    else process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = prevEncKey;
    if (prevEncKeyId === undefined) delete process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID;
    else process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY_ID = prevEncKeyId;
    if (prevEncPrev === undefined) delete process.env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS;
    else process.env.TELEGRAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS = prevEncPrev;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
}

function testPromoSlides() {
  console.log('3) Testing promo slides payload & startAt/endAt date-window filtering...');
  const now = 1_750_000_000_000;
  const payload = buildPublicPromoPayload(
    {
      version: 1,
      updatedAt: now,
      autoplayEnabled: true,
      autoplayIntervalMs: 6000,
      promoSlotCount: 6,
      slides: [
        { id: 's1', title: 'بنر قدیمی بدون تاریخ و لینک', imagePath: 'promo/s1.jpg', redirectUrl: '', enabled: true, order: 0 },
        {
          id: 's2',
          title: 'بنر فعال در بازه',
          imagePath: 'promo/s2.jpg',
          redirectUrl: '/explore',
          enabled: true,
          order: 1,
          startAt: now - 10_000,
          endAt: now + 10_000,
        },
        {
          id: 's3',
          title: 'بنر آینده',
          imagePath: 'promo/s3.jpg',
          redirectUrl: '',
          enabled: true,
          order: 2,
          startAt: now + 60_000,
        },
        {
          id: 's4',
          title: 'بنر منقضی‌شده',
          imagePath: 'promo/s4.jpg',
          redirectUrl: '',
          enabled: true,
          order: 3,
          endAt: now - 1_000,
        },
        { id: 's5', title: 'بنر غیرفعال', imagePath: 'promo/s5.jpg', redirectUrl: '', enabled: false, order: 4 },
      ],
    } as any,
    now,
  );
  assert.deepEqual(
    payload.slides.map((s) => s.id),
    ['s1', 's2'],
    'Only legacy undated and currently-active enabled slides must be returned',
  );
  console.log('   Promo slides OK');
}

function testSeoDeduplication() {
  console.log('4) Testing SEO meta & JSON-LD deduplication against index.html...');
  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  const injected = injectSeoIntoHtml(indexHtml, {
    title: 'تست سئو | خیمه',
    description: 'توضیحات تست یکتا',
    keywords: 'خیمه, نوحه',
    canonicalUrl: 'https://khime.ir/s/TESTCODE',
    robots: 'index, follow',
    ogType: 'music.song',
    ogImage: 'https://khime.ir/og.jpg',
    siteName: 'خیمه',
    jsonLd: [{ '@context': 'https://schema.org', '@type': 'MusicRecording', name: 'تست' }],
  });
  const count = (re: RegExp) => (injected.match(re) || []).length;
  assert.equal(count(/<title>/gi), 1, 'Must emit exactly 1 <title>');
  assert.equal(count(/<meta[^>]*name="description"/gi), 1, 'Must emit exactly 1 description meta');
  assert.equal(count(/<link[^>]*rel="canonical"/gi), 1, 'Must emit exactly 1 canonical link');
  assert.equal(count(/<meta[^>]*property="og:title"/gi), 1, 'Must emit exactly 1 og:title');
  assert.equal(count(/<meta[^>]*property="og:description"/gi), 1, 'Must emit exactly 1 og:description');
  assert.equal(count(/<meta[^>]*name="twitter:title"/gi), 1, 'Must emit exactly 1 twitter:title');
  assert.equal(count(/<script[^>]*application\/ld\+json/gi), 1, 'Must emit exactly 1 JSON-LD script');
  console.log('   SEO deduplication OK');
}

function testSocketConfig() {
  console.log('5) Testing Socket.IO config & reverse-proxy origin check...');
  const opts = buildSocketServerOptions(['khime.ir']);
  assert.deepEqual(opts.transports, ['polling', 'websocket']);
  assert.equal(isAllowedSocketOrigin('https://proxy.example.com', [], 'proxy.example.com'), true);
  assert.equal(isAllowedSocketOrigin('https://evil.example.com', ['khime.ir'], 'proxy.example.com'), false);

  let proxyAllowed = false;
  opts.allowRequest!(
    {
      headers: {
        origin: 'https://khime-app.example.org',
        'x-forwarded-host': 'khime-app.example.org',
        host: '127.0.0.1:3000',
      },
    } as any,
    (_err, ok) => {
      proxyAllowed = Boolean(ok);
    },
  );
  assert.equal(proxyAllowed, true, 'x-forwarded-host matching origin must be allowed');

  let evilAllowed = true;
  opts.allowRequest!(
    {
      headers: {
        origin: 'https://evil.attacker.org',
        'x-forwarded-host': 'khime-app.example.org',
        host: '127.0.0.1:3000',
      },
    } as any,
    (_err, ok) => {
      evilAllowed = Boolean(ok);
    },
  );
  assert.equal(evilAllowed, false, 'Mismatched evil origin must be rejected');
  console.log('   Socket.IO config OK');
}

async function testTelpatSingleRoomRule() {
  console.log('6) Testing Telpat 1-room-per-user rule & host jam:close...');
  process.env.TELPAT_STORE = 'memory';
  resetTelpatMemoryStore();

  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, buildSocketServerOptions([]));
  const store = createMockStore();

  io.engine.use((req: any, _res: any, next: any) => {
    const u = String(req.headers['x-test-user'] || '').trim();
    if (u) {
      req.session = { user: { username: u, displayName: u, role: 'user' } };
    }
    next();
  });

  const controller = registerSocketHandlers(io, {
    store,
    allowUnverifiedSessionForTests: true,
    getMusicIndex: () => [],
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const connectAs = (username: string) =>
    new Promise<Socket>((resolve, reject) => {
      const sock = ioClient(baseUrl, {
        path: '/socket.io',
        transports: ['polling', 'websocket'],
        extraHeaders: { 'x-test-user': username },
      });
      const timer = setTimeout(() => reject(new Error(`Connect timeout for ${username}`)), 4000);
      sock.once('connect', () => {
        clearTimeout(timer);
        resolve(sock);
      });
      sock.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

  const alice = await connectAs('alice');
  const bob = await connectAs('bob');

  try {
    const create1 = await emitAck<{ ok: boolean; session?: { id: string } }>(alice, 'jam:create', { isPublic: true });
    assert.equal(create1.ok, true, 'Alice first room creation should succeed');
    const aliceRoomId = create1.session!.id;

    const foundAlice = await controller.findActiveRoomForUsername('alice');
    assert.equal(foundAlice?.id, aliceRoomId, 'findActiveRoomForUsername should return Alice room id');
    assert.equal(foundAlice?.isHost, true, 'Alice should be host of her room');

    await new Promise((r) => setTimeout(r, 320));
    const create2 = await emitAck<{ ok: boolean; code?: string; error?: string; activeRoomId?: string }>(alice, 'jam:create', {
      isPublic: false,
    });
    assert.equal(create2.ok, false, 'Alice must NOT create a second active room');
    assert.equal(create2.code, 'ALREADY_IN_ROOM');
    assert.equal(create2.activeRoomId, aliceRoomId);

    const bobCreate = await emitAck<{ ok: boolean; session?: { id: string } }>(bob, 'jam:create', { isPublic: true });
    assert.equal(bobCreate.ok, true, 'Bob should create his own room');

    const aliceJoinBob = await emitAck<{ ok: boolean; code?: string; error?: string; activeRoomId?: string }>(alice, 'jam:join', {
      jamId: bobCreate.session!.id,
    });
    assert.equal(aliceJoinBob.ok, false, 'Alice must NOT join Bob room while already in an active room');
    assert.equal(aliceJoinBob.code, 'ALREADY_IN_ROOM');
    assert.equal(aliceJoinBob.activeRoomId, aliceRoomId);

    const closeRes = await emitAck<{ ok: boolean }>(alice, 'jam:close', { jamId: aliceRoomId });
    assert.equal(closeRes.ok, true, 'Host must be able to close active room');

    const afterClose = await controller.findActiveRoomForUsername('alice');
    assert.equal(afterClose, null, 'Alice should have no active room after jam:close');

    await new Promise((r) => setTimeout(r, 320));
    const create3 = await emitAck<{ ok: boolean; session?: { id: string } }>(alice, 'jam:create', { isPublic: false });
    assert.equal(create3.ok, true, 'Alice should be able to create a room again after closing the first one');
    console.log('   Telpat single-room & close OK');
  } finally {
    alice.disconnect();
    bob.disconnect();
    controller.cleanupTimers();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function testCrossTabSync() {
  console.log('7) Testing cross-tab playback sync & leaseEpoch conflict resolution...');
  const now = Date.now();
  const snap = serializePlaybackSnapshot({
    tabId: 'tab_a',
    leaseEpoch: 2,
    isPlaying: true,
    currentTime: 42,
    duration: 210,
    track: { path: 'moharam/test.mp3', title: 'تست', artist: 'مداح' },
    queue: [{ path: 'moharam/next.mp3', title: 'بعدی' }],
    contextQueue: [{ path: 'moharam/test.mp3' }, { path: 'moharam/next.mp3' }],
    updatedAt: now,
  });
  assert.ok(snap, 'Snapshot should serialize cleanly');
  assert.equal(snap!.leaseEpoch, 2);
  assert.equal(isRemotePlaybackFresh(snap, 'tab_a', now + 500), false, 'Same tab must be ignored');
  assert.equal(isRemotePlaybackFresh(snap, 'tab_b', now + 500), true, 'Fresh playing remote tab must be detected');
  assert.equal(
    isRemotePlaybackFresh(snap, 'tab_b', now + TAB_PLAYBACK_STALE_MS + 100),
    false,
    'Stale remote heartbeat must expire',
  );
  assert.equal(
    isRemotePlaybackFresh({ ...snap!, isPlaying: false }, 'tab_b', now + 500),
    false,
    'Paused remote tab must be ignored',
  );

  // Deterministic epoch > updatedAt > tabId tie-breaking
  assert.ok(
    comparePlaybackOwnership(
      { leaseEpoch: 3, updatedAt: now - 500, tabId: 'tab_a' },
      { leaseEpoch: 2, updatedAt: now + 500, tabId: 'tab_z' },
    ) > 0,
    'Higher leaseEpoch must win regardless of clock skew',
  );
  assert.ok(
    comparePlaybackOwnership(
      { leaseEpoch: 2, updatedAt: now + 100, tabId: 'tab_a' },
      { leaseEpoch: 2, updatedAt: now, tabId: 'tab_z' },
    ) > 0,
    'Newer updatedAt must win when epochs tie',
  );
  assert.ok(
    comparePlaybackOwnership(
      { leaseEpoch: 2, updatedAt: now, tabId: 'tab_z' },
      { leaseEpoch: 2, updatedAt: now, tabId: 'tab_a' },
    ) > 0,
    'Lexicographically higher tabId must break exact ties deterministically',
  );
  console.log('   Cross-tab sync & epochs OK');
}

async function testTelegramPeerIdAndExistingPlaylists(tmpDir: string) {
  console.log('8) Testing Telegram private channel peer ID normalization, -100 fallback & Persian hashtag matcher...');
  assert.equal(normalizeTelegramChatId('۱۲۳۴۵۶۷۸۹۰'), '1234567890');
  assert.equal(normalizeTelegramChatId('https://t.me/c/1234567890/5'), '-1001234567890');
  assert.equal(normalizeTelegramChatId('https://t.me/khime_backups'), '@khime_backups');
  assert.equal(normalizeTelegramChatId(' -100 1234567890 '), '-1001234567890');

  const bareCandidates = buildTelegramChatIdCandidates('1234567890');
  assert.ok(bareCandidates.includes('-1001234567890'), 'Bare private channel ID must try -100 prefix first');
  const negCandidates = buildTelegramChatIdCandidates('-1234567890');
  assert.ok(negCandidates.includes('-1001234567890'), 'Negative ID without -100 must include -100 fallback');

  // Verify Persian thematic scoring matches ONLY existing playlists
  const existing = ['محرم و عاشورا', 'مدح امام علی', 'مناجات و دعا'];
  const husseinMatch = matchHashtagsAndCaption({
    hashtags: ['امام_حسین', 'محرم', 'عاشورا'],
    caption: 'نوحه شب عاشورا کربلا #امام_حسین #محرم #عاشورا',
    availablePlaylists: existing,
    knownGenres: ['شور', 'روضه'],
    hashtagMap: {},
  });
  assert.equal(husseinMatch.playlist, 'محرم و عاشورا');

  const aliMatch = matchHashtagsAndCaption({
    hashtags: ['امام_علی', 'غدیر', 'حضرت_علی'],
    caption: 'مدح امیرالمومنین حیدر کرار #امام_علی #غدیر #حضرت_علی',
    availablePlaylists: existing,
    knownGenres: ['مولودی'],
    hashtagMap: {},
  });
  assert.equal(aliMatch.playlist, 'مدح امام علی');

  const unknownMapped = matchHashtagsAndCaption({
    hashtags: ['روضه'],
    caption: '#روضه',
    availablePlaylists: existing,
    knownGenres: ['روضه'],
    hashtagMap: { روضه: 'پلی_لیست_ناموجود' },
  });
  assert.equal(
    unknownMapped.playlist,
    '',
    'hashtagMap pointing to a non-existent playlist must NEVER return that non-existent playlist',
  );

  // Verify testConnection retries -100<id> on chat not found and auto-saves resolved ID
  const prevKey = process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
  process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  try {
    const store = createMockStore();
    const seenChatIds: string[] = [];
    const transport: TelegramTransport = {
      async callJson(_token, method, body) {
        if (method === 'getMe') return { id: 1, username: 'khime_bot', first_name: 'Khime' } as any;
        if (method === 'getChat') {
          const cid = String(body?.chat_id || '');
          seenChatIds.push(`getChat:${cid}`);
          if (cid !== '-1001234567890') throw new Error('Bad Request: chat not found');
          return { id: -1001234567890, title: 'کانال بکاپ خصوصی', type: 'channel' } as any;
        }
        if (method === 'sendMessage') {
          const cid = String(body?.chat_id || '');
          seenChatIds.push(`sendMessage:${cid}`);
          if (cid !== '-1001234567890') throw new Error('Bad Request: chat not found');
          return { message_id: 99 } as any;
        }
        return {} as any;
      },
      async sendDocument() {
        return {};
      },
      async downloadFile(_t, _f, dest) {
        return dest;
      },
    };
    const bot = new TelegramBotService({
      store,
      storageDir: path.join(tmpDir, 'peer-test'),
      backupPlatform: {} as any,
      getMusicIndex: () => [],
      indexSingleTrackFromFile: async (_f, rel) => ({ path: rel }),
      transport,
    });
    await bot.loadConfig();
    await bot.updateConfig(
      {
        enabled: true,
        botToken: '111222333:AAH_TEST_TOKEN_PEER_ID_CHECK',
        channelId: '-1234567890',
        ownerIds: ['1001'],
      },
      { isOwner: true, actor: 'owner' },
    );
    const res = await bot.testConnection({ sendTestToChannel: true });
    assert.equal(res.ok, true, `Expected -100 fallback to succeed; got error: ${res.error}`);
    assert.equal(res.resolvedChannelId, '-1001234567890');
    assert.equal(res.channelTitle, 'کانال بکاپ خصوصی');
    assert.equal(bot.getPublicConfigPayload().channelId, '-1001234567890', 'Resolved -100 ID must be auto-saved');
    assert.ok(seenChatIds.includes('getChat:-1001234567890'));
    await bot.stop();
  } finally {
    if (prevKey === undefined) delete process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
    else process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = prevKey;
  }
  console.log('   Telegram peer ID & existing-playlist matcher OK');
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-upgrade-test-'));
  try {
    await testTelegramTokenCryptoAndRotation();
    await testTelegramBot(tmpDir);
    testPromoSlides();
    testSeoDeduplication();
    testSocketConfig();
    await testTelpatSingleRoomRule();
    testCrossTabSync();
    await testTelegramPeerIdAndExistingPlaylists(tmpDir);
    console.log('\nALL PLATFORM UPGRADE TESTS PASSED (8/8)');
    process.exit(0);
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

void run();
