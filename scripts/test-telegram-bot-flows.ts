import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TelegramBotService, type TelegramTransport } from '../lib/services/telegramBot';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

async function main() {
  process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_FAKE_TOKEN_FOR_UNIT_TEST';
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-tg-test-'));
  const storageDir = path.join(tmpRoot, 'media');
  fs.mkdirSync(path.join(storageDir, 'Playlists', 'محرم و عاشورا'), { recursive: true });
  fs.mkdirSync(path.join(storageDir, 'Playlists', 'مولودی بسیار طولانی برای تست محدودیت بایت تلگرام'), {
    recursive: true,
  });

  const docs = new Map<string, unknown>();
  const store = {
    loadAppDocument: async <T,>(id: string): Promise<T | null> => (docs.get(id) as T) ?? null,
    saveAppDocument: async (id: string, doc: unknown) => {
      docs.set(id, structuredClone(doc));
    },
    deleteAppDocument: async (id: string) => {
      docs.delete(id);
    },
    listUsernames: async () => [],
    loadUser: async () => null,
    saveUser: async () => {},
    userExists: async () => false,
    saveUserRow: async () => {},
  } as unknown as MontiboxDataStore;

  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  let nextMsgId = 100;
  const transport: TelegramTransport = {
    async callJson<T>(_token: string, method: string, body?: Record<string, unknown>): Promise<T> {
      calls.push({ method, body: body ? structuredClone(body) : {} });
      if (method === 'sendMessage') {
        nextMsgId += 1;
        return { message_id: nextMsgId } as T;
      }
      if (method === 'getMe') return { username: 'khime_test_bot' } as T;
      return true as T;
    },
    async sendDocument() {
      return true;
    },
    async downloadFile(_token: string, _fileId: string, destPath: string) {
      fs.writeFileSync(destPath, Buffer.from('FAKE_MP3_BYTES'));
      return destPath;
    },
  };

  const indexedTracks: Array<{ rel: string; track: Record<string, unknown> }> = [];
  const bot = new TelegramBotService({
    store,
    storageDir,
    backupPlatform: {} as never,
    getMusicIndex: () => [],
    indexSingleTrackFromFile: async (_fullPath, relativePath) => ({
      path: relativePath,
      title: 'ID3 Title',
      artist: 'ID3 Artist',
      album: 'SHOULD_BE_CLEARED',
      genres: ['ID3_GENRE_MUST_BE_IGNORED'],
    }),
    onTrackIndexed: async (track, relativePath) => {
      indexedTracks.push({ rel: relativePath, track });
    },
    transport,
  });

  await bot.loadConfig();
  // Seed owner ID & enabled in memory via direct doc + reload
  await store.saveAppDocument('telegram_bot_config', {
    version: 1,
    updatedAt: Date.now(),
    enabled: true,
    ownerIds: ['999'],
    adminIds: [],
    channelId: '',
    uploadEnabled: true,
    defaultLanguage: 'fa',
    userLanguages: {},
    activityLog: [],
  });
  await bot.loadConfig();

  const handleUpdate = (upd: unknown) =>
    (bot as unknown as { handleUpdate: (u: unknown) => Promise<void> }).handleUpdate(upd);

  // 1) Test bilingual main menu & /lang en switch
  await handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      from: { id: 999, username: 'owner' },
      chat: { id: 999, type: 'private' },
      text: '/start',
    },
  });
  const startMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.ok(String(startMsg?.body.text || '').includes('داشبورد مدیریت خیمه'), 'FA main menu expected');

  await handleUpdate({
    update_id: 2,
    message: {
      message_id: 2,
      from: { id: 999, username: 'owner' },
      chat: { id: 999, type: 'private' },
      text: '/lang en',
    },
  });
  const enMenu = calls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.ok(String(enMenu?.body.text || '').includes('Khime Admin Dashboard'), 'EN main menu expected');

  // Switch back to FA
  await handleUpdate({
    update_id: 3,
    message: {
      message_id: 3,
      from: { id: 999, username: 'owner' },
      chat: { id: 999, type: 'private' },
      text: '/lang fa',
    },
  });

  // 2) Test audio upload: MUST ignore caption hashtags/metadata for playlist & genres,
  //    MUST show playlist picker with byte-safe callback_data (<64 bytes), then multi-select genres,
  //    then confirm -> deleteMessage preview -> send clean message without inline keyboard!
  calls.length = 0;
  await handleUpdate({
    update_id: 4,
    message: {
      message_id: 4,
      from: { id: 999, username: 'owner' },
      chat: { id: 999, type: 'private' },
      caption: '#محرم #شور',
      audio: {
        file_id: 'f1',
        file_name: 'test.mp3',
        title: 'نوحه تست',
        performer: 'مداح تست',
      },
    },
  });

  const coverPrompt = calls.filter((c) => c.method === 'editMessageText' || c.method === 'sendMessage').at(-1);
  assert.ok(String(coverPrompt?.body.text || '').includes('کاور'), 'Must prompt missing cover first');
  const plMsgId = Number(coverPrompt?.body.message_id || nextMsgId);
  await handleUpdate({
    update_id: 401,
    callback_query: {
      id: 'cb_skip_cov',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:skip',
    },
  });

  const plPrompt = calls.filter((c) => c.method === 'editMessageText' || c.method === 'sendMessage').at(-1);
  assert.ok(String(plPrompt?.body.text || '').includes('انتخاب پلی‌لیست'), 'Must prompt playlist even with #محرم');
  const plMarkup = plPrompt?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
  for (const row of plMarkup.inline_keyboard) {
    for (const btn of row) {
      assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64, `callback_data too long: ${btn.callback_data}`);
    }
  }

  // Choose "No playlist" (up:pl:none) -> should advance to multi-select genre picker
  await handleUpdate({
    update_id: 5,
    callback_query: {
      id: 'cb1',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:pl:none',
    },
  });
  const gPrompt = calls.filter((c) => c.method === 'editMessageText').at(-1);
  assert.ok(String(gPrompt?.body.text || '').includes('انتخاب سبک‌ها'), 'Must prompt multi-select genres');

  // Toggle two genres (index 0 and 1) and verify checkmarks update in-place
  await handleUpdate({
    update_id: 6,
    callback_query: {
      id: 'cb2',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:gtog:0',
    },
  });
  await handleUpdate({
    update_id: 7,
    callback_query: {
      id: 'cb3',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:gtog:1',
    },
  });
  const gAfterToggle = calls.filter((c) => c.method === 'editMessageText').at(-1);
  assert.ok(String(gAfterToggle?.body.text || '').includes('روضه'), 'Toggled genre 0 should appear');
  assert.ok(String(gAfterToggle?.body.text || '').includes('شور'), 'Toggled genre 1 should appear');

  // Finish genres -> should show preview card
  await handleUpdate({
    update_id: 8,
    callback_query: {
      id: 'cb4',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:gdone',
    },
  });
  const preview = calls.filter((c) => c.method === 'editMessageText').at(-1);
  assert.ok(String(preview?.body.text || '').includes('بدون پلی‌لیست'), 'Preview must show no playlist');
  assert.ok(String(preview?.body.text || '').includes('حذف‌شده'), 'Preview must show album cleared');

  // Confirm -> MUST call deleteMessage on preview AND send a clean new message with NO inline keyboard
  calls.length = 0;
  await handleUpdate({
    update_id: 9,
    callback_query: {
      id: 'cb5',
      from: { id: 999, username: 'owner' },
      message: { message_id: plMsgId, chat: { id: 999 } },
      data: 'up:confirm',
    },
  });
  assert.ok(
    calls.some((c) => c.method === 'deleteMessage' && c.body.message_id === plMsgId),
    'Preview message must be deleted on confirm',
  );
  const confirmResult = calls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.ok(String(confirmResult?.body.text || '').includes('منتشر و تأیید شد'), 'Clean confirm status expected');
  assert.equal(confirmResult?.body.reply_markup, undefined, 'Confirm status must have NO inline keyboard');
  assert.equal(indexedTracks.length, 1);
  assert.ok(indexedTracks[0].rel.startsWith('Singles/'), `Expected Singles/ path, got ${indexedTracks[0].rel}`);
  assert.equal(indexedTracks[0].track.album, '');
  assert.equal(indexedTracks[0].track.category, '');
  assert.deepEqual(indexedTracks[0].track.genres, ['روضه', 'شور']);

  // 3) Test cancel flow -> deletes inline message and sends clean cancelled status
  calls.length = 0;
  await handleUpdate({
    update_id: 10,
    message: {
      message_id: 10,
      from: { id: 999, username: 'owner' },
      chat: { id: 999, type: 'private' },
      audio: { file_id: 'f2', file_name: 'cancel.mp3', title: 'لغو', performer: 'تست' },
    },
  });
  const cancelTargetId = Number(calls.filter((c) => c.method === 'sendMessage').at(-1)?.body.message_id || nextMsgId);
  calls.length = 0;
  await handleUpdate({
    update_id: 11,
    callback_query: {
      id: 'cb6',
      from: { id: 999, username: 'owner' },
      message: { message_id: cancelTargetId, chat: { id: 999 } },
      data: 'up:cancel',
    },
  });
  assert.ok(
    calls.some((c) => c.method === 'deleteMessage' && c.body.message_id === cancelTargetId),
    'Inline message must be deleted on cancel',
  );
  const cancelMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.ok(String(cancelMsg?.body.text || '').includes('لغو گردید'), 'Clean cancel status expected');
  assert.equal(cancelMsg?.body.reply_markup, undefined, 'Cancel status must have NO inline keyboard');

  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('TELEGRAM_BOT_FLOW_TEST: ALL PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
