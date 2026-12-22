import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BackupPlatformService } from '../lib/services/backupPlatform';
import { encryptFileAesGcm } from '../lib/services/backupCrypto';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

async function main() {
  const key = crypto.randomBytes(32).toString('hex');
  process.env.BACKUP_ENCRYPTION_KEY = key;
  process.env.BACKUP_ENCRYPTION_KEY_ID = 'disk-test';

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-disc-'));
  const backupDir = path.join(root, 'backups');
  const storageDir = path.join(root, 'media');
  const workDir = path.join(root, 'work');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  // Create a minimal valid tar.gz containing manifest.json
  const manifest = {
    version: 2,
    kind: 'full',
    createdAt: Date.now() - 60_000,
    appVersion: '0.4.6',
    dbMode: 'filesystem',
    dbDumpFormat: 'store_json',
    components: { database: true, media: true, config: true, incrementalMedia: false },
    mediaFileCount: 3,
    mediaTotalBytes: 1024,
    parentBackupId: null,
  };
  fs.writeFileSync(path.join(workDir, 'manifest.json'), JSON.stringify(manifest));
  const tarPath = path.join(root, 'payload.tar.gz');
  execFileSync('tar', ['-czf', tarPath, '-C', workDir, 'manifest.json']);

  const droppedName = 'khime-bk-full-2026-12-22T10-00-00-abcd12.tar.gz.enc';
  const droppedPath = path.join(backupDir, droppedName);
  await encryptFileAesGcm(tarPath, droppedPath, key);

  // Add decoy files that must be ignored
  fs.writeFileSync(path.join(backupDir, '.hidden.tar.gz.enc'), 'x');
  fs.writeFileSync(path.join(backupDir, 'partial.tar.gz.enc.tmp'), 'x');
  fs.writeFileSync(path.join(backupDir, 'empty.tar.gz.enc'), Buffer.alloc(0));
  fs.symlinkSync(droppedPath, path.join(backupDir, 'symlink.tar.gz.enc'));

  const mockStore = { mongo: null } as unknown as MontiboxDataStore;
  const svc = new BackupPlatformService({
    store: mockStore,
    storageDir,
    backupDir,
  });

  const rows = svc.listBackups();
  assert.equal(rows.length, 1, `Expected 1 discovered backup, got ${rows.length}`);
  assert.equal(rows[0].filename, droppedName);
  assert.equal(rows[0].reason, 'discovered_on_disk');
  assert.equal(rows[0].keyAvailable, true);
  assert.equal(rows[0].archiveState, 'encrypted');

  const verify = await svc.verifyBackup(rows[0].id, 'owner');
  assert.equal(verify.ok, true, `Verify failed: ${verify.note}`);
  assert.equal(verify.record.status, 'verified');
  assert.equal(verify.record.mediaFileCount, 3);
  assert.ok(verify.record.encryptedSha256 && verify.record.payloadSha256);

  fs.rmSync(root, { recursive: true, force: true });
  console.log('BACKUP_DISK_DISCOVERY_TEST: ALL PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
