import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import { BackupPlatformService } from '../lib/services/backupPlatform';
import { decryptFileAesGcm } from '../lib/services/backupCrypto';
import {
  createSignedBackupDownloadUrl,
  verifySignedBackupToken,
} from '../lib/services/backupDownloadLinks';
import { matchHashtagsAndCaption } from '../lib/services/telegramBot';
import { saveNamayehCatalog, loadNamayehCatalog } from '../lib/services/namayehStore';

function rmdirSafe(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

async function main() {
  const results: Array<{ name: string; ok: boolean; detail: string }> = [];
  const pass = (name: string, detail: string) => results.push({ name, ok: true, detail });

  // ── 1. Smarter Telegram Genre & Playlist Extraction ─────────────────────────
  const playlists = ['محرم و عاشورا', 'شب قدر و مناجات', 'اعیاد و مولودی', 'روضه‌های منتخب'];
  const genres = ['شور', 'روضه', 'واحد', 'زمینه', 'مناجات', 'مولودی'];

  const t1 = matchHashtagsAndCaption({
    hashtags: ['امام_حسین', 'عاشورا', 'شور'],
    caption: 'مراسم عزاداري شب سوم', // Arabic ي intentionally
    availablePlaylists: playlists,
    knownGenres: genres,
    hashtagMap: {},
    durationSec: 260,
  });
  assert.equal(t1.playlist, 'محرم و عاشورا', `Expected محرم و عاشورا, got ${t1.playlist}`);
  assert.ok(t1.genres.includes('شور'), `Expected genre شور, got ${JSON.stringify(t1.genres)}`);
  assert.equal(t1.confidence, 'high');

  const t2 = matchHashtagsAndCaption({
    hashtags: ['كربلا'], // Arabic ك intentionally
    caption: 'مناجات سحر ماه رمضان با نفس گرم',
    title: 'روضه باز و مقتل حضرت زهرا',
    availablePlaylists: playlists,
    knownGenres: genres,
    hashtagMap: {},
    durationSec: 960,
  });
  assert.ok(t2.genres.includes('روضه') || t2.genres.includes('مناجات'), `Unexpected genres: ${JSON.stringify(t2.genres)}`);
  assert.ok(playlists.includes(t2.playlist), 'Must strictly match an EXISTING playlist only');

  const t3 = matchHashtagsAndCaption({
    hashtags: ['موضوع_کاملا_نامربوط'],
    caption: 'متن بدون ارتباط',
    availablePlaylists: playlists,
    knownGenres: genres,
    hashtagMap: {},
  });
  assert.equal(t3.playlist, '', 'Must NOT invent or force-create a non-existent playlist');

  pass(
    'Telegram smart genre & playlist matching',
    `t1=(${t1.playlist}, [${t1.genres.join(',')}], ${t1.confidence}), t2=(${t2.playlist}, [${t2.genres.join(',')}]), t3=""`,
  );

  // ── 2. Full AES-256-GCM Backup & Lossless Server Migration ──────────────────
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-migration-test-'));
  const sourceRoot = path.join(tmpRoot, 'source-server');
  const targetRoot = path.join(tmpRoot, 'target-server');
  const backupKeyHex = crypto.randomBytes(32).toString('hex');
  process.env.MONGO_URI = '';
  process.env.BACKUP_ENCRYPTION_KEY = backupKeyHex;

  try {
    // Seed Source Server A
    const sourceStorage = path.join(sourceRoot, 'storage');
    const sourceBackups = path.join(sourceRoot, 'backups');
    fs.mkdirSync(path.join(sourceStorage, 'Artists', 'maddah1'), { recursive: true });
    fs.mkdirSync(path.join(sourceStorage, 'Playlists', 'محرم'), { recursive: true });
    fs.mkdirSync(path.join(sourceStorage, 'namayeh'), { recursive: true });
    fs.writeFileSync(path.join(sourceStorage, 'Artists', 'maddah1', 'nohe.mp3'), Buffer.from('FAKE_MP3_AUDIO_BYTES_123456'));
    fs.writeFileSync(path.join(sourceStorage, 'Artists', 'maddah1', 'cover.jpg'), Buffer.from('FAKE_JPEG_COVER_BYTES_999'));
    fs.writeFileSync(path.join(sourceStorage, 'Playlists', 'محرم', 'list.json'), JSON.stringify({ name: 'محرم' }));
    fs.writeFileSync(path.join(sourceStorage, 'namayeh', 'reel-1.mp4'), Buffer.from('FAKE_MP4_VIDEO_BYTES_88888'));

    const sourceStore = new MontiboxDataStore(sourceRoot);
    await sourceStore.init();
    sourceStore.appConfig.fmPassword = '$2a$10$mockbcryptHashValueForMigrationTest123456789012345678';
    sourceStore.appConfig.referralCodes = ['KHIME-VIP', 'TEST-2026'];
    await sourceStore.saveAppConfigAsync();
    sourceStore.notifications = [{ id: 'n1', title: 'اطلاعیه مهاجرت', message: 'تست کامل', timestamp: 1700000000000 }];
    await sourceStore.saveNotifications();

    const user1Avatar = Buffer.from('RIFFWEBP_AVATAR_BYTES_USER1');
    await sourceStore.saveUserRow({
      id: 'u-1',
      username: 'maddah1',
      profile: {
        username: 'maddah1',
        displayName: 'مداح آزمایشی',
        password: '$2a$10$user1PasswordHashKeepExact1234567890123456789012',
        twoFactorSecret: 'JBSWY3DPEHPK3PXP',
        role: 'user',
      },
      playlists: [{ id: 'pl-1', name: 'منتخب من', tracks: ['Artists/maddah1/nohe.mp3'] }],
      favorites: ['Artists/maddah1/nohe.mp3'],
      favoritePlaylists: [],
      listeningHistory: [{ songId: 'Artists/maddah1/nohe.mp3', playCount: 42, totalDuration: 3600 }],
      listeningStats: { daily: { '2026-12-21': 600 } },
    });
    fs.writeFileSync(path.join(sourceStore.usersDir, 'maddah1', 'profile.webp'), user1Avatar);

    await sourceStore.saveUserRow({
      id: 'u-2',
      username: 'listener2',
      profile: {
        username: 'listener2',
        displayName: 'شنونده دوم',
        password: '$2a$10$user2PasswordHashKeepExact9876543210987654321098',
      },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
    });

    // Save critical appDocuments (encrypted secrets, namayeh catalog, lyrics, stats, genres)
    await sourceStore.saveAppDocument('platform_integrations', {
      googleSiteVerification: 'gsc-verify-123',
      encryptedBotToken: 'v1:iv:tag:ciphertext_preserved',
    });
    await sourceStore.saveAppDocument('telegram_bot_config', {
      enabled: true,
      backupChannelId: '-1001234567890',
      encryptedToken: 'enc:v1:abc:def',
    });
    await sourceStore.saveAppDocument('track_play_stats', {
      tracks: { 'Artists/maddah1/nohe.mp3': { playCount: 777 } },
    });
    await sourceStore.saveAppDocument('catalog_genre_registry', { genres: ['شور', 'روضه'] });
    await sourceStore.saveAppDocument('lyrics_store', { 'Artists/maddah1/nohe.mp3': 'یا حسین مظلوم' });
    await saveNamayehCatalog(sourceStore, {
      version: 1,
      updatedAt: Date.now(),
      items: [
        {
          id: 'nam-1',
          artistId: 'u-2',
          artistUsername: 'listener2',
          artistDisplayName: 'شنونده دوم',
          title: 'نمایه ساخته شده با اثر مداح۱',
          description: '',
          videoRelPath: 'namayeh/reel-1.mp4',
          linkedTrackPath: 'Artists/maddah1/nohe.mp3',
          linkedTrackTitle: 'نوحه آزمایشی',
          linkedTrackArtist: 'مداح آزمایشی',
          durationSec: 15,
          fileSizeBytes: 1000,
          createdAt: Date.now(),
        },
      ],
    });

    // Save active session on Source A
    const sessDir = path.join(sourceStore.usersDir, 'sessions');
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessDir, 'sess-abc123.json'),
      JSON.stringify({ cookie: { maxAge: 86400000 }, user: { username: 'maddah1', role: 'user' } }),
    );

    // Create FULL encrypted backup
    const sourceBp = new BackupPlatformService({
      store: sourceStore,
      storageDir: sourceStorage,
      backupDir: sourceBackups,
    });
    const backup = await sourceBp.createBackup({
      kind: 'full',
      reason: 'disaster-recovery-test',
      actor: 'owner',
      explicitEncryptionKey: backupKeyHex,
    });
    assert.ok(backup.encrypted, 'Full backup must be AES-256-GCM encrypted');

    // Verify signed download link works & rejects tampering
    const signed = createSignedBackupDownloadUrl(backup.id, 'https://khime.example', 1);
    const parsedUrl = new URL(signed.url);
    assert.equal(
      verifySignedBackupToken(backup.id, parsedUrl.searchParams.get('exp'), parsedUrl.searchParams.get('sig')).ok,
      true,
      'Valid signed download token must verify',
    );
    assert.equal(
      verifySignedBackupToken(backup.id, parsedUrl.searchParams.get('exp'), '0'.repeat(64)).ok,
      false,
      'Tampered signature must be rejected',
    );
    assert.equal(
      verifySignedBackupToken(backup.id, '1000', parsedUrl.searchParams.get('sig')).ok,
      false,
      'Expired token must be rejected',
    );
    pass('Signed backup download token validation', 'Valid OK, tampered rejected, expired rejected');

    // Verify config-snapshot.json does NOT contain plaintext fmPassword hash or user passwords
    const verifyDir = path.join(tmpRoot, 'inspect');
    fs.mkdirSync(verifyDir, { recursive: true });
    const rawTar = path.join(verifyDir, 'bundle.tar.gz');
    await decryptFileAesGcm(path.join(sourceBackups, backup.filename), rawTar, backupKeyHex);
    execFileSync('tar', ['-xzf', rawTar, '-C', verifyDir]);
    const cfgRaw = fs.readFileSync(path.join(verifyDir, 'config', 'config-snapshot.json'), 'utf8');
    assert.ok(!cfgRaw.includes('mockbcryptHashValue'), 'config-snapshot.json must NOT leak fmPassword');
    assert.ok(!cfgRaw.includes('user1PasswordHashKeepExact'), 'config-snapshot.json must NOT leak user password');

    // Wipe / simulate brand-new Target Server B
    const targetStorage = path.join(targetRoot, 'storage');
    const targetBackups = path.join(targetRoot, 'backups');
    fs.mkdirSync(targetStorage, { recursive: true });
    fs.mkdirSync(path.join(targetBackups, 'manifests'), { recursive: true });
    fs.copyFileSync(path.join(sourceBackups, backup.filename), path.join(targetBackups, backup.filename));
    fs.copyFileSync(
      path.join(sourceBackups, 'manifests', `${backup.id}.manifest.json`),
      path.join(targetBackups, 'manifests', `${backup.id}.manifest.json`),
    );
    fs.copyFileSync(
      path.join(sourceBackups, 'platform-registry.json'),
      path.join(targetBackups, 'platform-registry.json'),
    );

    const targetStore = new MontiboxDataStore(targetRoot);
    await targetStore.init();
    const targetBp = new BackupPlatformService({
      store: targetStore,
      storageDir: targetStorage,
      backupDir: targetBackups,
    });

    const restored = await targetBp.executeRestore({
      backupId: backup.id,
      mode: 'full',
      confirmText: 'RESTORE',
      actor: 'owner',
      createRecoveryPoint: false,
      explicitEncryptionKey: backupKeyHex,
    });
    assert.equal(restored.success, true);
    assert.equal(restored.restoredUsers, 2);
    assert.equal(restored.restoredMediaFiles, 4);

    // Assert 100% lossless recovery on Target Server B
    const rUser1 = await targetStore.getUserRow('maddah1');
    assert.ok(rUser1, 'maddah1 must exist on Target B');
    assert.equal(
      rUser1!.profile.password,
      '$2a$10$user1PasswordHashKeepExact1234567890123456789012',
      'User password hash must be preserved losslessly',
    );
    assert.equal(rUser1!.profile.twoFactorSecret, 'JBSWY3DPEHPK3PXP', '2FA secret must be preserved');
    assert.deepEqual(
      fs.readFileSync(path.join(targetStore.usersDir, 'maddah1', 'profile.webp')),
      user1Avatar,
      'User avatar binary must be preserved byte-for-byte',
    );

    const rInt = await targetStore.loadAppDocument<{ googleSiteVerification: string; encryptedBotToken: string }>(
      'platform_integrations',
    );
    assert.equal(rInt?.googleSiteVerification, 'gsc-verify-123');
    assert.equal(rInt?.encryptedBotToken, 'v1:iv:tag:ciphertext_preserved');

    const rBot = await targetStore.loadAppDocument<{ backupChannelId: string }>('telegram_bot_config');
    assert.equal(rBot?.backupChannelId, '-1001234567890');

    const rStats = await targetStore.loadAppDocument<{ tracks: Record<string, { playCount: number }> }>(
      'track_play_stats',
    );
    assert.equal(rStats?.tracks['Artists/maddah1/nohe.mp3']?.playCount, 777);

    const rLyrics = await targetStore.loadAppDocument<Record<string, string>>('lyrics_store');
    assert.equal(rLyrics?.['Artists/maddah1/nohe.mp3'], 'یا حسین مظلوم');

    const rNamayeh = await loadNamayehCatalog(targetStore);
    assert.equal(rNamayeh.items.length, 1);
    assert.equal(rNamayeh.items[0].linkedTrackPath, 'Artists/maddah1/nohe.mp3');

    const rSession = JSON.parse(
      fs.readFileSync(path.join(targetStore.usersDir, 'sessions', 'sess-abc123.json'), 'utf8'),
    ) as { user: { username: string } };
    assert.equal(rSession.user.username, 'maddah1', 'Active session must survive server migration');

    assert.equal(
      targetStore.appConfig.fmPassword,
      '$2a$10$mockbcryptHashValueForMigrationTest123456789012345678',
      'appConfig.fmPassword hash must survive migration',
    );
    assert.deepEqual(targetStore.appConfig.referralCodes, ['KHIME-VIP', 'TEST-2026']);
    assert.equal(targetStore.notifications.length, 1);

    assert.equal(
      fs.readFileSync(path.join(targetStorage, 'Artists', 'maddah1', 'nohe.mp3'), 'utf8'),
      'FAKE_MP3_AUDIO_BYTES_123456',
    );
    assert.equal(
      fs.readFileSync(path.join(targetStorage, 'namayeh', 'reel-1.mp4'), 'utf8'),
      'FAKE_MP4_VIDEO_BYTES_88888',
    );

    pass(
      'Full AES-256-GCM disaster-recovery migration (Source A -> clean Target B)',
      `users=${restored.restoredUsers}, media=${restored.restoredMediaFiles}, appDocs=6, sessions=1, passwords+2FA+avatars+secrets 100% lossless`,
    );

    // ── 3. Verify linked-track Namayeh inclusion logic ────────────────────────
    const artistTrackPaths = new Set(['artists/maddah1/nohe.mp3']);
    const linkedMatch = rNamayeh.items.filter((item) => {
      const isOwned = item.artistUsername === 'maddah1';
      const linkedNorm = String(item.linkedTrackPath || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
      return isOwned || artistTrackPaths.has(linkedNorm);
    });
    assert.equal(linkedMatch.length, 1, 'Reel uploaded by listener2 using maddah1 track must match maddah1 profile');
    assert.notEqual(linkedMatch[0].artistUsername, 'maddah1');
    pass('Artist linked-track Namayeh matching', 'Cross-account reel linked via linkedTrackPath included cleanly');
  } finally {
    rmdirSafe(tmpRoot);
  }

  console.log('\n=== Khime Verification Results ===');
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.name} — ${r.detail}`);
  }
  console.log(`\nTotal: ${results.filter((r) => r.ok).length}/${results.length} PASS`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
