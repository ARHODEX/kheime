import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isAllowedScannerUrl,
  defaultRefererForUrl,
  parseSarallahMediaApiPayload,
  parseExternalSiteAudioItems,
  SARALLAH_REFERER,
} from '../lib/services/externalSiteScanner';
import {
  findCanonicalArtistSuggestions,
  findStrictDuplicateTracks,
} from '../lib/services/telegramTrackDedup';
import { TelegramBotService, type TelegramTransport } from '../lib/services/telegramBot';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

function createMemoryStore(initialDocs: Record<string, unknown> = {}) {
  const docs = new Map<string, unknown>(Object.entries(initialDocs));
  const store = {
    async loadAppDocument<T>(id: string): Promise<T | null> {
      return (docs.has(id) ? JSON.parse(JSON.stringify(docs.get(id))) : null) as T | null;
    },
    async saveAppDocument(id: string, value: unknown): Promise<void> {
      docs.set(id, JSON.parse(JSON.stringify(value)));
    },
    async deleteAppDocument(id: string): Promise<void> {
      docs.delete(id);
    },
    async listUsernames(): Promise<string[]> {
      return [];
    },
    async getUserRow() {
      return null;
    },
    async saveUserRow() {},
    _docs: docs,
  };
  return store as unknown as MontiboxDataStore & { _docs: Map<string, unknown> };
}

class MockTransport implements TelegramTransport {
  calls: Array<{ method: string; body?: Record<string, unknown> }> = [];
  nextMsgId = 100;
  downloadBytes: Record<string, Buffer> = {};

  async callJson<T = unknown>(_token: string, method: string, body?: Record<string, unknown>): Promise<T> {
    this.calls.push({ method, body });
    if (method === 'sendMessage') {
      this.nextMsgId += 1;
      return { message_id: this.nextMsgId } as T;
    }
    if (method === 'getMe') {
      return { id: 1, username: 'khime_test_bot' } as T;
    }
    return { ok: true } as T;
  }

  async sendDocument(): Promise<unknown> {
    return { ok: true };
  }

  async downloadFile(_token: string, fileId: string, destPath: string): Promise<string> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const data = this.downloadBytes[fileId] || Buffer.from('FAKE_MEDIA_DATA');
    fs.writeFileSync(destPath, data);
    return destPath;
  }

  lastMessage() {
    for (let i = this.calls.length - 1; i >= 0; i -= 1) {
      const c = this.calls[i];
      if (c.method === 'sendMessage' || c.method === 'editMessageText') {
        return c.body || {};
      }
    }
    return {};
  }

  allCallbackData(body: Record<string, unknown>): string[] {
    const markup = body.reply_markup as { inline_keyboard?: Array<Array<{ callback_data?: string }>> } | undefined;
    const rows = markup?.inline_keyboard || [];
    return rows.flat().map((b) => String(b.callback_data || '')).filter(Boolean);
  }
}

async function run() {
  // 1. SSRF Allowlist & Referer checks
  assert.equal(isAllowedScannerUrl('https://sarallah-zn.com/media'), true);
  assert.equal(isAllowedScannerUrl('https://media.tekye.net/2026/12/2/35a2f3d0.mp3'), true);
  assert.equal(isAllowedScannerUrl('http://sarallah-zn.com/media'), false, 'HTTP must be blocked');
  assert.equal(isAllowedScannerUrl('https://127.0.0.1/media'), false, 'IP literal must be blocked');
  assert.equal(isAllowedScannerUrl('https://localhost/media'), false, 'localhost must be blocked');
  assert.equal(isAllowedScannerUrl('https://evil.example.com/a.mp3'), false, 'unknown host must be blocked');
  assert.equal(isAllowedScannerUrl('https://user:pass@sarallah-zn.com/media'), false, 'credentials must be blocked');
  assert.equal(defaultRefererForUrl('https://media.tekye.net/2026/12/2/x.mp3'), SARALLAH_REFERER);
  console.log('✓ 1. SSRF allowlist & Referer verified');

  // 2. Sarallah JSON API parser
  const apiParsed = parseSarallahMediaApiPayload({
    media: {
      current_page: 1,
      total: 100,
      data: [
        {
          id: 1188,
          title: 'شور | حسین ای اوج تکامل',
          title_url: 'شور-حسین',
          type: 'music',
          status_publish: 'active',
          created_at: '2026-12-19T10:54:16.000000Z',
          download_file: {
            address: 'https://media.tekye.net/2026/12/2/35a2f3d0-c43a-421d-887b-5e17498089fd.mp3',
          },
          image_file: 'https://media.tekye.net/2026/12/2/66b02e1b-64ad-4787-a3b2-f2491eb54e94.jpg',
          artist: { fullname: 'حاج مهدی رسولی' },
          category: { title: 'هفته دوم', date: '2026-12-03 00:00:00' },
        },
        {
          id: 999,
          title: 'ویدیو',
          type: 'video',
          status_publish: 'active',
          download_file: { address: 'https://media.tekye.net/2026/12/2/video.mp4' },
        },
        {
          id: 888,
          title: 'دامنه غیرمجاز',
          type: 'music',
          status_publish: 'active',
          download_file: { address: 'https://evil.example.com/bad.mp3' },
        },
      ],
    },
  });
  assert.equal(apiParsed.items.length, 1);
  assert.equal(apiParsed.items[0].title, 'حسین ای اوج تکامل');
  assert.equal(apiParsed.items[0].genreHint, 'شور');
  assert.equal(apiParsed.items[0].artist, 'حاج مهدی رسولی');
  assert.equal(apiParsed.items[0].coverUrl, 'https://media.tekye.net/2026/12/2/66b02e1b-64ad-4787-a3b2-f2491eb54e94.jpg');
  console.log('✓ 2. Sarallah API parser verified');

  // 3. Generic HTML extractor
  const htmlParsed = parseExternalSiteAudioItems(
    `<div class="card" data-title="روضه شب عاشورا" data-artist="میثم مطیعی">
       <img src="https://media.tekye.net/2026/12/cover.jpg" />
       <audio controls><source src="https://media.tekye.net/2026/12/rowze.mp3" type="audio/mpeg" /></audio>
       <a href="https://evil.example.com/skip.mp3">skip</a>
     </div>`,
    'https://sarallah-zn.com/media',
  );
  assert.equal(htmlParsed.length, 1);
  assert.equal(htmlParsed[0].audioUrl, 'https://media.tekye.net/2026/12/rowze.mp3');
  assert.equal(htmlParsed[0].coverUrl, 'https://media.tekye.net/2026/12/cover.jpg');
  console.log('✓ 3. Generic HTML audio extractor verified');

  // 4. Artist matching & STRICT duplicate blocking
  const catalog = [
    { path: 'Singles/a.mp3', title: 'ای شاه کرم', artist: 'مجید بنی‌فاطمه', artists: ['مجید بنی‌فاطمه'] },
    { path: 'Singles/b.mp3', title: 'حسین ای اوج تکامل', artist: 'حاج مهدی رسولی', artists: ['حاج مهدی رسولی'] },
    { path: 'Singles/c.mp3', title: 'شب جمعه', artist: 'حاج مهدی رسولی', artists: ['حاج مهدی رسولی'] },
  ];
  const sug = findCanonicalArtistSuggestions('سید مجید بنی فاطمه', catalog);
  assert.ok(sug.includes('مجید بنی‌فاطمه'), `Expected مجید بنی‌فاطمه in ${JSON.stringify(sug)}`);

  // Same artist (even with honorific difference) + same title -> BLOCKED
  const dupBlocked = findStrictDuplicateTracks('حسين اي اوج تكامل', 'مهدی رسولی', catalog);
  assert.equal(dupBlocked.length, 1, 'Same artist + normalized title MUST be hard-blocked');

  // Different artist + same title -> ALLOWED
  const dupAllowed = findStrictDuplicateTracks('ای شاه کرم', 'میثم مطیعی', catalog);
  assert.equal(dupAllowed.length, 0, 'Different artist + same title MUST be allowed');
  console.log('✓ 4. Artist matching & strict duplicate blocking verified');

  // 5. Full Telegram bot flow: /admin/suggestion playlists + cover prompt + photo upload + multi-select playlists + hard-block dedup + batch mode
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-tg-v3-'));
  const prevStorageEnv = process.env.STORAGE_DIR;
  process.env.STORAGE_DIR = tmpStorage;
  fs.mkdirSync(path.join(tmpStorage, 'Playlists', 'محرم'), { recursive: true });

  const indexedTracks: Array<Record<string, unknown>> = [...catalog];
  const store = createMemoryStore({
    telegram_bot_config: {
      version: 1,
      enabled: true,
      ownerIds: ['555'],
      adminIds: [],
      uploadEnabled: true,
      channelWatchEnabled: true,
      channelWatchIntervalMinutes: 2,
      watchedChannels: ['namahang1446'],
      defaultLanguage: 'fa',
    },
    suggestions_config: {
      cacheBustNonce: 1,
      customDailyPlaylists: [
        { id: 'latest-new-uploads', name: '۵۰ نوای جدید', genres: [], visible: true },
        { id: 'cur-ashura', name: 'گلچین عاشورا', genres: ['شور'], paths: [], visible: true },
        { id: 'cur-hidden', name: 'ویژه اربعین', genres: ['زمینه'], paths: [], visible: false },
        { id: 'Playlists/محرم', name: 'محرم', genres: [], visible: true },
      ],
    },
  });

  const transport = new MockTransport();
  process.env.TELEGRAM_BOT_TOKEN = 'test-token-123';

  try {
    const bot = new TelegramBotService({
      store,
      storageDir: tmpStorage,
      backupPlatform: {
        listBackups: () => [],
        resolveDownloadPath: () => null,
        createBackup: async () => { throw new Error('unused'); },
      } as any,
      getMusicIndex: () => indexedTracks,
      indexSingleTrackFromFile: async (fullPath, relPath) => ({
        path: relPath,
        name: path.basename(fullPath),
        title: path.basename(fullPath, path.extname(fullPath)),
        artist: 'Unknown Artist',
        hasCover: false,
      }),
      onTrackIndexed: async (track) => {
        indexedTracks.push(track);
      },
      transport,
    });
    await bot.loadConfig();

    // Verify exact /admin/suggestion playlists (including visible:false curated!) and excluding latest-new-uploads
    const pls = await bot.listAllPlaylistsMerged();
    const plNames = pls.map((p) => p.name);
    assert.ok(plNames.includes('گلچین عاشورا'), 'missing curated playlist گلچین عاشورا');
    assert.ok(plNames.includes('ویژه اربعین'), 'missing hidden studio playlist ویژه اربعین');
    assert.ok(plNames.includes('محرم'), 'missing folder playlist محرم');
    assert.ok(!plNames.includes('۵۰ نوای جدید'), 'latest-new-uploads must be excluded');
    console.log('✓ 5a. Exact /admin/suggestion playlist sync verified');

    // Send audio with NO cover -> bot MUST prompt for cover!
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        audio: {
          file_id: 'aud_1',
          file_name: 'new_track.mp3',
          title: 'سلام بر حسین',
          performer: 'حاج محمود کریمی',
        },
      },
    });
    let last = transport.lastMessage();
    assert.match(String(last.text || ''), /کاور/, 'Bot MUST prompt for missing cover!');

    // Send cover photo!
    transport.downloadBytes['photo_big'] = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        photo: [
          { file_id: 'photo_small', width: 90, height: 90 },
          { file_id: 'photo_big', width: 800, height: 800 },
        ],
      },
    });

    // Now bot should be on MULTI-SELECT playlists step!
    last = transport.lastMessage();
    const plCbs = transport.allCallbackData(last);
    assert.ok(plCbs.includes('up:pldone'), 'Multi-select playlist picker must have up:pldone button');
    assert.ok(plCbs.some((c) => c.startsWith('up:pltog:')), 'Multi-select picker must have up:pltog:* checkboxes');

    // Pick TWO playlists: index 0 and index 1!
    for (const idx of [0, 1]) {
      await bot.handleUpdate({
        update_id: 10 + idx,
        callback_query: {
          id: `cb_pl_${idx}`,
          from: { id: 555, username: 'owner' },
          message: { message_id: 101, chat: { id: 555 } },
          data: `up:pltog:${idx}`,
        },
      });
    }
    await bot.handleUpdate({
      update_id: 12,
      callback_query: {
        id: 'cb_pldone',
        from: { id: 555, username: 'owner' },
        message: { message_id: 101, chat: { id: 555 } },
        data: 'up:pldone',
      },
    });

    // Finish genres step (skip) -> preview card
    await bot.handleUpdate({
      update_id: 13,
      callback_query: {
        id: 'cb_gnone',
        from: { id: 555, username: 'owner' },
        message: { message_id: 101, chat: { id: 555 } },
        data: 'up:gnone',
      },
    });
    last = transport.lastMessage();
    assert.ok(transport.allCallbackData(last).includes('up:confirm'), 'Non-duplicate preview must have up:confirm');
    assert.ok(transport.allCallbackData(last).includes('up:edit:cover'), 'Preview must have up:edit:cover');

    // Confirm publish!
    await bot.handleUpdate({
      update_id: 14,
      callback_query: {
        id: 'cb_confirm',
        from: { id: 555, username: 'owner' },
        message: { message_id: 101, chat: { id: 555 } },
        data: 'up:confirm',
      },
    });

    // Assert cover sidecar exists & override has hasCover:true & BOTH playlists received the track!
    const published = indexedTracks[indexedTracks.length - 1];
    assert.equal(published.hasCover, true, 'Published track must have hasCover: true');
    assert.equal(published.album, '', 'Published track album must be cleared');
    const sugDoc = (await store.loadAppDocument<any>('suggestions_config')) || {};
    const playlistsWithTrack = (sugDoc.customDailyPlaylists || []).filter(
      (p: any) => Array.isArray(p.paths) && p.paths.includes(published.path),
    );
    assert.ok(
      playlistsWithTrack.length >= 2,
      `Expected track attached to 2 playlists simultaneously, got ${playlistsWithTrack.length}`,
    );
    const audioFullPath = path.join(tmpStorage, String(published.path));
    const sidecarCover = audioFullPath.replace(/\.mp3$/i, '.cover.jpg');
    assert.equal(fs.existsSync(sidecarCover), true, 'Cover sidecar file must exist next to audio');
    console.log('✓ 5b. Cover prompt + photo upload + multi-select (2 playlists) + sidecar verified');

    // Try uploading a STRICT DUPLICATE (same artist w/ honorific + same title) -> HARD BLOCK!
    await bot.handleUpdate({
      update_id: 20,
      message: {
        message_id: 20,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        audio: {
          file_id: 'aud_dup',
          file_name: 'dup.mp3',
          title: 'حسين اي اوج تكامل',
          performer: 'مهدی رسولی',
        },
      },
    });
    // Skip cover, plnone, gnone
    for (const [uid, data] of [[21, 'up:skip'], [22, 'up:plnone'], [23, 'up:gnone']] as const) {
      await bot.handleUpdate({
        update_id: uid,
        callback_query: {
          id: `cb_${uid}`,
          from: { id: 555, username: 'owner' },
          message: { message_id: 102, chat: { id: 555 } },
          data,
        },
      });
    }
    last = transport.lastMessage();
    assert.ok(
      !transport.allCallbackData(last).includes('up:confirm'),
      'STRICT DUPLICATE preview MUST hide up:confirm button!',
    );
    assert.match(String(last.text || ''), /مسدود|تکراری/);
    console.log('✓ 5c. Strict duplicate hard-block in Telegram preview verified');

    // Batch upload mode: /batch + 2 tracks (1 incomplete, 1 duplicate)
    await bot.handleUpdate({
      update_id: 30,
      message: {
        message_id: 30,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        text: '/batch',
      },
    });
    await bot.handleUpdate({
      update_id: 31,
      message: {
        message_id: 31,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        audio: { file_id: 'bt1', file_name: 'b1.mp3', title: 'نوای گروهی ۱', performer: 'حاج مهدی رسولی' },
      },
    });
    await bot.handleUpdate({
      update_id: 32,
      message: {
        message_id: 32,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        audio: { file_id: 'bt2', file_name: 'b2.mp3', title: 'شب جمعه', performer: 'مهدی رسولی' },
      },
    });
    last = transport.lastMessage();
    assert.match(String(last.text || ''), /داشبورد آپلود گروهی/);
    assert.match(String(last.text || ''), /تکراری: \*1\*/);
    assert.match(String(last.text || ''), /ناقص: \*1\*/);
    console.log('✓ 5d. Batch upload dashboard (incomplete + duplicate auto-excluded) verified');

    // Check watch menu mentions public scanning without admin role
    await bot.handleUpdate({
      update_id: 40,
      message: {
        message_id: 40,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        text: '/watch',
      },
    });
    last = transport.lastMessage();
    assert.match(String(last.text || ''), /بدون نیاز به ادمین/);
    console.log('✓ 5e. Public channel watcher menu verified');

    // Check /scan rejects non-allowlisted host safely
    await bot.handleUpdate({
      update_id: 41,
      message: {
        message_id: 41,
        from: { id: 555, username: 'owner' },
        chat: { id: 555, type: 'private' },
        text: '/scan http://127.0.0.1:8080/secret',
      },
    });
    last = transport.lastMessage();
    assert.match(String(last.text || ''), /مجاز/);
    console.log('✓ 5f. /scan SSRF rejection verified');

    console.log('\nALL V3 TESTS PASSED');
  } finally {
    process.env.STORAGE_DIR = prevStorageEnv;
    delete process.env.TELEGRAM_BOT_TOKEN;
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
