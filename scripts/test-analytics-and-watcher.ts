import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AnalyticsResponseCache,
  invalidateAnalyticsUserCache,
  loadAllUserRowsCached,
} from '../lib/services/analyticsCache';
import {
  TelegramBotService,
  isAllowedTelegramMediaUrl,
  normalizeWatchedChannelUsername,
  parsePublicChannelAudioPosts,
  type TelegramTransport,
} from '../lib/services/telegramBot';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import type { BackupPlatformService } from '../lib/services/backupPlatform';

function createMemoryStore(initialDocs: Record<string, unknown> = {}) {
  const docs = new Map<string, unknown>(Object.entries(initialDocs));
  const users = new Map<string, any>([
    ['u1', { username: 'u1', profile: { displayName: 'کاربر ۱' }, listeningHistory: [], favorites: [] }],
    ['u2', { username: 'u2', profile: { displayName: 'کاربر ۲' }, listeningHistory: [], favorites: [] }],
    ['u3', { username: 'u3', profile: { displayName: 'کاربر ۳' }, listeningHistory: [], favorites: [] }],
  ]);
  let getUserRowCalls = 0;

  const store = {
    async loadAppDocument<T = unknown>(id: string): Promise<T | null> {
      return (docs.get(id) as T) ?? null;
    },
    async saveAppDocument(id: string, data: unknown): Promise<void> {
      docs.set(id, data);
    },
    async listUsernames(): Promise<string[]> {
      return [...users.keys()];
    },
    async getUserRow(username: string): Promise<any | null> {
      getUserRowCalls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return users.get(username) ?? null;
    },
    async upsertUserRow(row: any): Promise<void> {
      users.set(row.username, row);
    },
  } as unknown as MontiboxDataStore;

  return { store, docs, getGetUserRowCalls: () => getUserRowCalls };
}

async function testAnalyticsCache() {
  const { store, getGetUserRowCalls } = createMemoryStore();
  invalidateAnalyticsUserCache(store);

  const [a, b, c] = await Promise.all([
    loadAllUserRowsCached(store),
    loadAllUserRowsCached(store),
    loadAllUserRowsCached(store),
  ]);
  assert.equal(a.length, 3);
  assert.equal(b.length, 3);
  assert.equal(c.length, 3);
  assert.equal(getGetUserRowCalls(), 3, 'concurrent callers must share one single user scan');

  // Cached hit
  await loadAllUserRowsCached(store);
  assert.equal(getGetUserRowCalls(), 3, 'subsequent call within TTL must reuse cached snapshot');

  // Response cache dedup
  const rc = new AnalyticsResponseCache<number>(4);
  let runs = 0;
  const [r1, r2] = await Promise.all([
    rc.getOrCompute('k', 5000, async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 10));
      return 42;
    }),
    rc.getOrCompute('k', 5000, async () => {
      runs += 1;
      return 99;
    }),
  ]);
  assert.equal(r1, 42);
  assert.equal(r2, 42);
  assert.equal(runs, 1, 'in-flight response cache must deduplicate concurrent requests');
  console.log('PASS: AnalyticsCache TTL + dedup + single-scan loader');
}

async function testChannelWatcherHelpers() {
  assert.equal(normalizeWatchedChannelUsername('https://t.me/namahang1446'), 'namahang1446');
  assert.equal(normalizeWatchedChannelUsername('https://t.me/s/namahang1446/123'), 'namahang1446');
  assert.equal(normalizeWatchedChannelUsername('@Namahang1446'), 'namahang1446');
  assert.equal(normalizeWatchedChannelUsername('https://evil.com/namahang1446'), null);
  assert.equal(normalizeWatchedChannelUsername('../admin'), null);
  assert.equal(normalizeWatchedChannelUsername('127.0.0.1'), null);

  assert.equal(isAllowedTelegramMediaUrl('https://cdn4.telesco.pe/file/abc.mp3'), true);
  assert.equal(isAllowedTelegramMediaUrl('https://api.telegram.org/file/bot/a.mp3'), true);
  assert.equal(isAllowedTelegramMediaUrl('http://cdn4.telesco.pe/file/abc.mp3'), false);
  assert.equal(isAllowedTelegramMediaUrl('https://127.0.0.1/file.mp3'), false);
  assert.equal(isAllowedTelegramMediaUrl('https://evil.example/a.mp3'), false);

  const sampleHtml = `
    <div class="tgme_widget_message" data-post="namahang1446/101">
      <div class="tgme_widget_message_text">اطلاعیه متنی عادی</div>
    </div>
    <div class="tgme_widget_message" data-post="namahang1446/102">
      <div class="tgme_widget_message_document_title">حاج محمود کریمی - شب سوم محرم.mp3</div>
      <div class="tgme_widget_message_document_extra">12.4 MB</div>
      <audio src="https://cdn4.telesco.pe/file/test102.mp3"></audio>
      <div class="tgme_widget_message_text">نوای جدید شب سوم</div>
    </div>
    <div class="tgme_widget_message" data-post="otherchan/103">
      <audio src="https://cdn4.telesco.pe/file/other.mp3"></audio>
    </div>
    <div class="tgme_widget_message" data-post="namahang1446/104">
      <div class="tgme_widget_message_document_title">نوای بدون لینک مستقیم.mp3</div>
      <div class="tgme_widget_message_text">پست جدید</div>
    </div>
  `;
  const parsed = parsePublicChannelAudioPosts(sampleHtml, 'namahang1446');
  assert.equal(parsed.length, 2, 'must extract only audio posts from target channel');
  assert.equal(parsed[0].postId, 102);
  assert.equal(parsed[0].performer, 'حاج محمود کریمی');
  assert.equal(parsed[0].title, 'شب سوم محرم');
  assert.equal(parsed[0].audioUrl, 'https://cdn4.telesco.pe/file/test102.mp3');
  assert.equal(parsed[1].postId, 104);
  assert.equal(parsed[1].audioUrl, undefined);
  console.log('PASS: Channel watcher SSRF validation & HTML parser');
}

async function testMergedPlaylistsAndWatcherBotFlow() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bot-merged-'));
  fs.mkdirSync(path.join(tmpRoot, 'Playlists', 'محرم'), { recursive: true });
  fs.mkdirSync(path.join(tmpRoot, 'Singles'), { recursive: true });

  const { store, docs } = createMemoryStore({
    suggestions_config: {
      cacheBustNonce: 1,
      customDailyPlaylists: [
        { id: 'latest-new-uploads', name: '۵۰ نوای اخیراً منتشر شده', paths: [] },
        { id: 'Playlists/محرم', name: 'محرم', paths: [] },
        { id: 'curated-special-1', name: 'منتخب ادمین شب قدر', paths: [] },
      ],
    },
    telegram_bot_config: {
      version: 1,
      enabled: true,
      ownerIds: ['111'],
      adminIds: [],
      watchedChannels: ['namahang1446'],
      channelWatchEnabled: true,
      channelWatchIntervalMinutes: 5,
      channelWatchLastPostIds: {},
      activityLog: [],
    },
  });

  const sent: Array<{ method: string; body: any }> = [];
  let nextMsgId = 1;
  const fakeTransport: TelegramTransport = {
    async callJson(_tok, method, body) {
      sent.push({ method, body });
      if (method === 'sendMessage' || method === 'editMessageText') {
        return { message_id: body?.message_id ?? nextMsgId++ } as any;
      }
      return true as any;
    },
    async sendDocument() {
      return {};
    },
    async downloadFile(_tok, _fileId, destPath) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, Buffer.from('FAKE_MP3_CONTENT'));
      return destPath;
    },
  };

  const bot = new TelegramBotService({
    store,
    storageDir: tmpRoot,
    backupPlatform: {} as BackupPlatformService,
    getMusicIndex: () => [],
    indexSingleTrackFromFile: async (_full, rel) => ({ path: rel, title: 'T', artist: 'A', album: 'Old' }),
    transport: fakeTransport,
  });

  process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_FOR_UNIT_TESTS_ONLY';
  await bot.loadConfig();

  // 1. Merged playlists must contain BOTH disk folder ('محرم') AND admin curated ('منتخب ادمین شب قدر')
  const merged = await bot.listAllPlaylistsMerged();
  assert.ok(merged.some((p) => p.name === 'محرم' && p.kind === 'folder'), 'must include disk playlist');
  assert.ok(
    merged.some((p) => p.name === 'منتخب ادمین شب قدر' && p.kind === 'curated'),
    'must include admin panel curated playlist',
  );
  assert.ok(!merged.some((p) => p.id === 'latest-new-uploads'), 'must exclude system auto playlist');

  // 2. Incoming channel_post triggers owner alert with cw:start & cw:ignore buttons
  await bot.handleUpdate({
    update_id: 1,
    channel_post: {
      message_id: 500,
      chat: { id: -100123, type: 'channel', username: 'namahang1446', title: 'Namahang 1446' },
      audio: {
        file_id: 'FILE_500',
        file_name: 'track500.mp3',
        title: 'نوای اولیه',
        performer: 'مداح اولیه',
      },
      caption: 'پست جدید کانال',
    },
  });

  const alertCall = sent.find((c) => c.method === 'sendMessage' && String(c.body?.text || '').includes('namahang1446'));
  assert.ok(alertCall, 'owner must receive notification about new channel audio post');
  const startBtn = alertCall.body.reply_markup.inline_keyboard[0][0];
  assert.ok(String(startBtn.callback_data).startsWith('cw:start:'));

  // 3. Clicking Yes starts wizard showing BOTH disk + admin curated playlists
  sent.length = 0;
  await bot.handleUpdate({
    update_id: 2,
    callback_query: {
      id: 'cb1',
      from: { id: 111, username: 'owner' },
      message: { message_id: alertCall.body.message_id || 1, chat: { id: 111 } },
      data: startBtn.callback_data,
    },
  });

  // Skip the new missing-cover prompt to reach the multi-select playlist picker
  await bot.handleUpdate({
    update_id: 201,
    callback_query: { id: 'cb_skip_cov', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: 'up:skip' },
  });

  const plStep = [...sent].reverse().find((c) => c.body?.reply_markup?.inline_keyboard?.some((r: any[]) => r.some((b: any) => String(b.callback_data).startsWith('up:pltog:'))));
  assert.ok(plStep, 'wizard must show playlist picker');
  const btnTexts = plStep.body.reply_markup.inline_keyboard.flat().map((b: any) => b.text);
  assert.ok(btnTexts.some((t: string) => t.includes('منتخب ادمین شب قدر')), 'picker must list curated admin playlist');
  const curatedBtn = plStep.body.reply_markup.inline_keyboard.flat().find((b: any) => b.text.includes('منتخب ادمین شب قدر'));

  // 4. Toggle curated admin playlist -> tap Done -> skip genres -> preview card -> edit title -> confirm!
  await bot.handleUpdate({
    update_id: 3,
    callback_query: { id: 'cb2', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: curatedBtn.callback_data },
  });
  await bot.handleUpdate({
    update_id: 301,
    callback_query: { id: 'cb2done', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: 'up:pldone' },
  });
  await bot.handleUpdate({
    update_id: 4,
    callback_query: { id: 'cb3', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: 'up:gnone' },
  });
  await bot.handleUpdate({
    update_id: 5,
    callback_query: { id: 'cb4', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: 'up:edit:title' },
  });
  await bot.handleUpdate({
    update_id: 6,
    message: { message_id: 3, from: { id: 111 }, chat: { id: 111, type: 'private' }, text: 'عنوان ویرایش‌شده' },
  });

  const previewMsg = [...sent].reverse().find((c) => String(c.body?.text || '').includes('پیش‌نمایش'));
  assert.ok(previewMsg && String(previewMsg.body.text).includes('عنوان ویرایش‌شده'), 'preview must show edited title');

  await bot.handleUpdate({
    update_id: 7,
    callback_query: { id: 'cb5', from: { id: 111 }, message: { message_id: 2, chat: { id: 111 } }, data: 'up:confirm' },
  });

  const savedCfg = docs.get('suggestions_config') as any;
  const curated = savedCfg.customDailyPlaylists.find((p: any) => p.id === 'curated-special-1');
  assert.equal(curated.paths.length, 1, 'uploaded track must be attached to selected admin curated playlist');
  assert.ok(curated.paths[0].startsWith('Singles/'), 'curated-only playlist audio must be stored safely in Singles/');

  fs.rmSync(tmpRoot, { recursive: true, force: true });
  delete process.env.TELEGRAM_BOT_TOKEN;
  console.log('PASS: Merged playlists + channel_post alert + metadata edit + curated attach');
}

(async () => {
  await testAnalyticsCache();
  await testChannelWatcherHelpers();
  await testMergedPlaylistsAndWatcherBotFlow();
  console.log('ALL NEW TESTS PASSED');
})();
