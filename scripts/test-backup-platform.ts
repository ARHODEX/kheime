/**
 * Automated end-to-end verification for the Encrypted Backup & Recovery Platform.
 * Runs exclusively against an isolated temp directory — NEVER touches production data.
 */
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import {
  BackupPlatformService,
  isSafeBackupDestination,
} from '../lib/services/backupPlatform';
import {
  inspectEncryptedEnvelope,
  sha256File,
} from '../lib/services/backupCrypto';
import { registerBackupPlatformRoutes } from '../lib/routes/registerBackupPlatformRoutes';

let passed = 0;
function ok(name: string) {
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

async function main() {
  const prevKey = process.env.BACKUP_ENCRYPTION_KEY;
  const prevKeyId = process.env.BACKUP_ENCRYPTION_KEY_ID;
  const prevPrevKeys = process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS;
  const prevMongo = process.env.MONGO_URI;

  delete process.env.MONGO_URI;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-test-'));
  const storageDir = path.join(tmpRoot, 'storage');
  const backupDir = path.join(tmpRoot, 'backups');
  const restoreDir = path.join(tmpRoot, 'restored');
  fs.mkdirSync(path.join(storageDir, 'audio'), { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(restoreDir, { recursive: true });

  const key1 = crypto.randomBytes(32).toString('base64');
  const key2 = crypto.randomBytes(32).toString('base64');

  try {
    // Seed isolated store and media files
    const store = new MontiboxDataStore(tmpRoot);
    await store.init();
    await store.saveUserRow({
      username: 'alice',
      profile: { displayName: 'Alice', password: 'SUPER_SECRET_HASH_VALUE', twoFactorSecret: 'TOTP_SECRET' },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
    });
    store.appConfig.telpatMaxOpenRooms = 17;
    await store.saveAppConfigAsync();

    fs.writeFileSync(path.join(storageDir, 'audio', 'track1.mp3'), 'audio-payload-1');
    fs.writeFileSync(path.join(storageDir, 'audio', 'track2.mp3'), 'audio-payload-2');
    const track1Hash = await sha256File(path.join(storageDir, 'audio', 'track1.mp3'));

    // 1. Safe destination check rejects public/dist/src/node_modules
    assert.strictEqual(isSafeBackupDestination(path.resolve(process.cwd(), 'dist')), false);
    assert.strictEqual(isSafeBackupDestination(path.resolve(process.cwd(), 'public', 'bk')), false);
    assert.strictEqual(isSafeBackupDestination(backupDir), true);
    ok('Safe destination guard rejects dist/public and accepts isolated backup dir');

    // 2. Backup fails closed when BACKUP_ENCRYPTION_KEY is missing
    delete process.env.BACKUP_ENCRYPTION_KEY;
    const svc = new BackupPlatformService({ store, storageDir, backupDir });
    let missingKeyErr = false;
    try {
      await svc.createBackup({ kind: 'config', actor: 'owner' });
    } catch {
      missingKeyErr = true;
    }
    assert.strictEqual(missingKeyErr, true);
    ok('Backup fails closed when BACKUP_ENCRYPTION_KEY is not configured');

    // 3. Configure Key 1 and create FULL encrypted backup
    process.env.BACKUP_ENCRYPTION_KEY = key1;
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'key-2026-01';
    const fullBk = await svc.createBackup({ kind: 'full', reason: 'initial-full', actor: 'owner' });
    assert.strictEqual(fullBk.encrypted, true);
    assert.strictEqual(fullBk.status, 'verified');
    assert.strictEqual(fullBk.mediaFileCount, 2);
    assert.strictEqual(fullBk.encryptionKeyId, 'key-2026-01');
    const envMeta = inspectEncryptedEnvelope(path.join(backupDir, fullBk.filename));
    assert.strictEqual(envMeta.isEncryptedEnvelope, true);
    assert.strictEqual(envMeta.version, 1);
    ok('Full encrypted AES-256-GCM backup created and auto-verified with KHMBK001 envelope');

    // 4. Verify secrets/passwords excluded from config & sanitized user snapshot
    const fullCheck = await svc.verifyBackup(fullBk.id, 'owner');
    assert.strictEqual(fullCheck.ok, true);
    const sidecarRaw = fs.readFileSync(path.join(backupDir, 'manifests', `${fullBk.id}.manifest.json`), 'utf8');
    assert.ok(!sidecarRaw.includes(key1), 'Encryption key must never appear in manifest');
    assert.ok(!sidecarRaw.includes('SUPER_SECRET_HASH_VALUE'), 'Password hash must never appear in manifest');
    ok('Manifest verification confirms zero secret/key leakage');

    // 5. Mutate media (modify track1, add track3, delete track2) and create INCREMENTAL backup
    fs.writeFileSync(path.join(storageDir, 'audio', 'track1.mp3'), 'audio-payload-1-MODIFIED');
    fs.writeFileSync(path.join(storageDir, 'audio', 'track3.mp3'), 'audio-payload-3-NEW');
    fs.unlinkSync(path.join(storageDir, 'audio', 'track2.mp3'));
    const track3Hash = await sha256File(path.join(storageDir, 'audio', 'track3.mp3'));
    const track1ModHash = await sha256File(path.join(storageDir, 'audio', 'track1.mp3'));

    const incBk = await svc.createBackup({
      kind: 'media_incremental',
      parentBackupId: fullBk.id,
      reason: 'delta-1',
      actor: 'owner',
    });
    assert.strictEqual(incBk.parentBackupId, fullBk.id);
    assert.strictEqual(incBk.deletedMediaCount, 1);
    assert.strictEqual(incBk.status, 'verified');
    ok('Incremental media backup tracks added, modified, and deleted files');

    // 6. Parent backup cannot be deleted while incremental depends on it
    let deleteBlocked = false;
    try {
      svc.deleteBackup(fullBk.id, 'owner');
    } catch {
      deleteBlocked = true;
    }
    assert.strictEqual(deleteBlocked, true);
    ok('Deleting parent backup is blocked while incremental backup depends on it');

    // 7. Restore preview & wrong confirmation rejection
    const preview = await svc.previewRestore(incBk.id);
    assert.strictEqual(preview.canRestore, true);
    assert.deepStrictEqual(preview.chain.chain, [fullBk.id, incBk.id]);
    let badConfirmRejected = false;
    try {
      await svc.executeRestore({
        backupId: incBk.id,
        mode: 'full',
        confirmText: 'YES',
        actor: 'owner',
        isolatedTargetDir: restoreDir,
      });
    } catch {
      badConfirmRejected = true;
    }
    assert.strictEqual(badConfirmRejected, true);
    ok('Restore rejects missing/invalid RESTORE confirmation text');

    // 8. Isolated restore applies base + incremental delta + deletion cleanly
    const restored = await svc.executeRestore({
      backupId: incBk.id,
      mode: 'full',
      confirmText: 'RESTORE',
      actor: 'owner',
      isolatedTargetDir: restoreDir,
    });
    assert.strictEqual(restored.success, true);
    assert.strictEqual(restored.isolated, true);
    assert.strictEqual((await sha256File(path.join(restoreDir, 'storage', 'audio', 'track1.mp3'))).sha256, track1ModHash.sha256);
    assert.strictEqual((await sha256File(path.join(restoreDir, 'storage', 'audio', 'track3.mp3'))).sha256, track3Hash.sha256);
    assert.strictEqual(fs.existsSync(path.join(restoreDir, 'storage', 'audio', 'track2.mp3')), false);
    const restoredSnap = JSON.parse(fs.readFileSync(path.join(restoreDir, 'users', 'store-snapshot.restored.json'), 'utf8'));
    assert.ok(!JSON.stringify(restoredSnap).includes('SUPER_SECRET_HASH_VALUE'));
    assert.ok(!JSON.stringify(restoredSnap).includes('TOTP_SECRET'));
    ok('Isolated restore reconstructs exact media delta, removes deleted file, and strips user secrets');

    // 9. Key rotation: switch active key to key2 with key1 in BACKUP_ENCRYPTION_PREVIOUS_KEYS
    process.env.BACKUP_ENCRYPTION_KEY = key2;
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'key-2026-02';
    process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS = key1;
    const rotatedVerify = await svc.verifyBackup(fullBk.id, 'owner');
    assert.strictEqual(rotatedVerify.ok, true);
    const cfgBk = await svc.createBackup({ kind: 'config', actor: 'owner' });
    assert.strictEqual(cfgBk.encryptionKeyId, 'key-2026-02');
    ok('Key rotation decrypts old backup via previousKeys and encrypts new backup with active key');

    // 10. Missing key detection
    delete process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS;
    const listedMissingKey = svc.listBackups().find((b) => b.id === fullBk.id);
    assert.strictEqual(listedMissingKey?.archiveState, 'key_unavailable');
    const missingVerify = await svc.verifyBackup(fullBk.id, 'owner');
    assert.strictEqual(missingVerify.ok, false);
    ok('Missing decryption key is accurately flagged as key_unavailable');

    // 11. Restore previous key & test corruption detection (flip 1 byte)
    process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS = key1;
    const cfgPath = path.join(backupDir, cfgBk.filename);
    const buf = fs.readFileSync(cfgPath);
    buf[buf.length - 1] ^= 0xff;
    fs.writeFileSync(cfgPath, buf);
    const corruptCheck = await svc.verifyBackup(cfgBk.id, 'owner');
    assert.strictEqual(corruptCheck.ok, false);
    ok('Corrupted ciphertext/GCM auth tag is detected and rejected');

    // 12. Interrupted-job recovery on service restart
    const regPath = path.join(backupDir, 'platform-registry.json');
    const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
    reg.maintenanceState = { active: true, reason: 'crash-test', startedAt: Date.now() };
    reg.backups.push({
      id: 'khime-bk-full-interrupted-test',
      kind: 'full',
      filename: 'missing.tar.gz.enc',
      destinationId: 'local',
      status: 'created',
      reason: 'crash-test',
      createdAt: Date.now(),
      completedAt: null,
      durationMs: null,
      sizeBytes: 0,
      payloadSizeBytes: 0,
      payloadSha256: null,
      encryptedSha256: null,
      encrypted: true,
      encryptionKeyId: null,
      encryptionKeyFingerprint: null,
      parentBackupId: null,
      components: { database: true, media: true, config: true, incrementalMedia: false },
      dbMode: 'filesystem',
      dbDumpFormat: 'store_json_snapshot',
      appVersion: '0.0.0',
      mediaFileCount: 0,
      mediaTotalBytes: 0,
      deletedMediaCount: 0,
      verifiedAt: null,
      verificationNote: null,
      error: null,
      lastRestoredAt: null,
      expiredAt: null,
      actor: 'owner',
    });
    fs.writeFileSync(regPath, JSON.stringify(reg, null, 2));
    const recoveredSvc = new BackupPlatformService({ store, storageDir, backupDir });
    assert.strictEqual(recoveredSvc.getMaintenanceState().active, false);
    const interRow = recoveredSvc.listBackups().find((b) => b.id === 'khime-bk-full-interrupted-test');
    assert.strictEqual(interRow?.status, 'interrupted');
    ok('Interrupted backup jobs and maintenance lock recover cleanly on restart');

    // 13. Retention policy marks expired without deleting unless autoDeleteExpired=true
    recoveredSvc.updatePolicy({ retainCount: 1, retainDays: 30, autoDeleteExpired: false }, 'owner');
    const retOutcome = recoveredSvc.applyRetentionPolicy('owner');
    assert.ok(Array.isArray(retOutcome.expired));
    assert.strictEqual(retOutcome.deleted.length, 0);
    ok('Retention policy respects opt-in autoDeleteExpired=false');

    // 14. RBAC check on HTTP routes (Owner allowed, Limited Admin gets 403)
    const app = express();
    app.use(express.json());
    registerBackupPlatformRoutes(app, {
      backupPlatform: recoveredSvc,
      ownerAuthenticate: (req: any, res: any, next: any) => {
        if (req.headers['x-test-role'] === 'owner') return next();
        res.status(403).json({ message: 'Forbidden' });
      },
    });
    const srv = await new Promise<any>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = srv.address().port;
    try {
      const limitedResp = await fetch(`http://127.0.0.1:${port}/api/admin/backup-platform/overview`, {
        headers: { 'x-test-role': 'limited' },
      });
      assert.strictEqual(limitedResp.status, 403);
      const ownerResp = await fetch(`http://127.0.0.1:${port}/api/admin/backup-platform/overview`, {
        headers: { 'x-test-role': 'owner' },
      });
      assert.strictEqual(ownerResp.status, 200);
      const body = await ownerResp.json();
      assert.ok(body.encryption.configured === true);
      assert.ok(!JSON.stringify(body).includes(key2), 'API must never leak encryption key');
      // Also confirm restore route rejects invalid confirmText
      const badRestore = await fetch(`http://127.0.0.1:${port}/api/admin/backup-platform/backups/${encodeURIComponent(fullBk.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
        body: JSON.stringify({ mode: 'full', confirmText: 'NOPE' }),
      });
      assert.strictEqual(badRestore.status, 400);
    } finally {
      srv.close();
    }
    ok('Backup HTTP routes enforce Owner-only RBAC (403 for Limited Admin) and never leak keys');

    // Keep track1Hash reference explicit
    assert.ok(track1Hash !== track1ModHash);

    console.log(`\nALL BACKUP PLATFORM TESTS PASSED: ${passed}/${passed}`);
  } finally {
    if (prevKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = prevKey;
    if (prevKeyId === undefined) delete process.env.BACKUP_ENCRYPTION_KEY_ID;
    else process.env.BACKUP_ENCRYPTION_KEY_ID = prevKeyId;
    if (prevPrevKeys === undefined) delete process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS;
    else process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS = prevPrevKeys;
    if (prevMongo === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = prevMongo;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('BACKUP TEST FAILED:', err);
  process.exit(1);
});
