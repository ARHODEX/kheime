# Khime Backup & Disaster Recovery Runbook

## 1. Architecture Overview
The Backup & Recovery Platform (`lib/services/backupPlatform.ts`, `lib/services/backupCrypto.ts`, `lib/routes/registerBackupPlatformRoutes.ts`) provides Owner-only, encrypted, integrity-verified backups and controlled restores for Khime.

### Components & Dependency Map
- **Database** (`users/`, MongoDB `users`, `app_documents`, `activity_events`): backed up via `mongodump --gzip --archive=...` when `MONGO_URI` and `mongodump` are available; otherwise sanitized JSON snapshot (`store-snapshot.json`) excluding password hashes, TOTP secrets, and environment secrets.
- **Media Storage** (`storage/`): full archive (`media`) or SHA-256 delta + tracked deletions (`media_incremental`). Excludes transient cache folders (`thumbnails`, `.thumbnails`, `temp`, `.tmp`).
- **Configuration** (`appConfig`): non-sensitive snapshot only (`config-snapshot.json`). Environment secrets (`MONGO_URI`, `SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, `SMS_IR_API_KEY`, OAuth secrets, `fmPassword`) are never stored inside backups or manifests.

## 2. Backup Types
| Type | Contents | Requires Parent |
|------|----------|-----------------|
| `full` | Database + Media + Non-sensitive Config | No |
| `database` | Database only | No |
| `media` | Full media tree + SHA-256 inventory | No |
| `media_incremental` | Changed/new media files + deletion manifest | Yes (`full` or `media`, verified) |
| `config` | Non-sensitive `appConfig` snapshot | No |

## 3. Encryption & Key Rotation (`KHMBK001`)
- Algorithm: **AES-256-GCM** streaming envelope (`magic: KHMBK001`, version `1`, key fingerprint, random salt, random 12-byte IV, ciphertext, 16-byte GCM authentication tag with header AAD).
- Fails closed: creating backups is blocked if `BACKUP_ENCRYPTION_KEY` is unset.
- Never stores, logs, or returns encryption keys in API responses, manifests, or archives.

### Environment Variables (Server-side only)
- `BACKUP_ENCRYPTION_KEY` — Primary 32-byte base64/hex key or strong passphrase.
- `BACKUP_ENCRYPTION_KEY_ID` — Optional human label (e.g. `key-2026-01`).
- `BACKUP_ENCRYPTION_PREVIOUS_KEYS` — Comma-separated list of rotated previous keys used solely for decrypting older archives.
- `BACKUP_STORAGE_DIR` — Protected local backup directory outside `dist/`, `public/`, `src/`, `node_modules/`.
- `BACKUP_EXTERNAL_DIR` — Optional secondary local mount for best-effort copy after verification.
- `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` — Detected for status display only; remote S3 upload adapter is not enabled in this version.

### Key Rotation Procedure
1. Generate a new 32-byte key: `openssl rand -base64 32`.
2. Move the old `BACKUP_ENCRYPTION_KEY` into `BACKUP_ENCRYPTION_PREVIOUS_KEYS` (comma-separated).
3. Set the new key in `BACKUP_ENCRYPTION_KEY` and update `BACKUP_ENCRYPTION_KEY_ID`.
4. Restart the server; existing archives decrypt via `BACKUP_ENCRYPTION_PREVIOUS_KEYS`, new backups encrypt with the active key.

## 4. Verification, Scheduling & Retention
- Automatic post-backup verification validates: GCM auth tag, `encryptedSha256`, `tar -tzf` readability, and `manifest.json` structure.
- Scheduling supports `off`, `daily`, `weekly`, `monthly` at a configurable UTC hour (`hourUtc`).
- Retention policy (`retainCount`, `retainDays`, `autoDeleteExpired`): **opt-in deletion only**. Parent backups referenced by any incremental backup are protected from deletion or expiration cleanup.
- Interrupted jobs and stale maintenance locks recover automatically on server restart.

## 5. Restore & Disaster Recovery Runbook
1. Authenticate as **Owner** (Limited Admins receive `403` on all `/api/admin/backup-platform/*` routes).
2. Open **Admin → سیستم و عملیات → بکاپ و بازیابی → تاریخچه / مرکز بازیابی**.
3. Click **پیش‌نمایش و بازیابی** to validate archive integrity, key availability, incremental parent chain, and compatibility warnings.
4. Keep **ایجاد خودکار نقطه بازیابی (Pre-Restore Snapshot)** enabled for live restores.
5. Type `RESTORE` explicitly to confirm execution.
6. After restore completes, inspect Audit History and verify core listener/admin routes.

## 6. Known Environment Limitations
- `mongodump` / `mongorestore` and `mongod` are **not installed** in the current development container; live MongoDB archive dump/restore is implemented in code but marked **BLOCKED** for automated verification in this environment until run on a host with MongoDB Database Tools installed.
- S3 cloud destination upload adapter is not implemented in this version (status check only).
