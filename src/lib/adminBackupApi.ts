export type BackupKind = 'full' | 'database' | 'media' | 'media_incremental' | 'config';
export type RestoreMode = 'full' | 'database' | 'media' | 'config';
export type ScheduleCadence = 'off' | 'daily' | 'weekly' | 'monthly';

export type BackupEncryptionStatus = {
  configured: boolean;
  keyId: string | null;
  fingerprint: string | null;
  previousKeysCount: number;
  algorithm: string;
  keySource: 'env_key' | 'none';
};

export type BackupDestinationInfo = {
  id: string;
  label: string;
  kind: 'local' | 'external_mount' | 's3';
  path: string | null;
  configured: boolean;
  writable: boolean;
  safeOutsideWebRoot: boolean;
  freeBytes: number | null;
  note: string;
};

export type BackupRecordView = {
  id: string;
  kind: BackupKind;
  filename: string;
  destinationId: string;
  status: 'created' | 'encrypted' | 'verified' | 'failed' | 'interrupted' | 'restored' | 'expired';
  reason: string;
  createdAt: number;
  completedAt: number | null;
  durationMs: number | null;
  sizeBytes: number;
  payloadSizeBytes: number;
  payloadSha256: string | null;
  encryptedSha256: string | null;
  encrypted: boolean;
  encryptionKeyId: string | null;
  encryptionKeyFingerprint: string | null;
  parentBackupId: string | null;
  components: {
    database: boolean;
    media: boolean;
    config: boolean;
    incrementalMedia: boolean;
  };
  dbMode: 'mongo' | 'filesystem';
  dbDumpFormat: 'mongodump_archive_gz' | 'store_json_snapshot' | 'none';
  appVersion: string;
  mediaFileCount: number;
  mediaTotalBytes: number;
  deletedMediaCount: number;
  verifiedAt: number | null;
  verificationNote: string | null;
  error: string | null;
  lastRestoredAt: number | null;
  expiredAt: number | null;
  actor: string;
  legacyUnencrypted?: boolean;
  keyAvailable: boolean;
  archiveState: 'encrypted' | 'unencrypted_legacy' | 'key_unavailable' | 'integrity_failed' | 'missing';
};

export type BackupPolicy = {
  scheduleEnabled: boolean;
  cadence: ScheduleCadence;
  defaultKind: Exclude<BackupKind, 'media_incremental'>;
  retainCount: number;
  retainDays: number;
  autoDeleteExpired: boolean;
  autoVerify: boolean;
  hourUtc: number;
  nextScheduledAt: number | null;
  lastScheduledRunAt: number | null;
};

export type ActiveBackupJob = {
  id: string;
  operation: 'backup' | 'restore' | 'verify';
  kind: string;
  phase: string;
  currentComponent: string | null;
  startedAt: number;
  updatedAt: number;
  processedFiles: number;
  totalFiles: number;
  processedBytes: number;
  totalBytes: number;
  message: string;
};

export type BackupAuditEntry = {
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string;
  result: 'success' | 'failed';
  detail?: string;
};

export type BackupDependencyRow = {
  component: string;
  source: string;
  backupType: string;
  included: boolean;
  note: string;
};

export type BackupOverviewResponse = {
  encryption: BackupEncryptionStatus;
  mongoUriConfigured: boolean;
  tools: {
    mongodump: boolean;
    mongorestore: boolean;
    tar: boolean;
    gzip: boolean;
  };
  policy: BackupPolicy;
  activeJob: ActiveBackupJob | null;
  maintenanceState: {
    active: boolean;
    reason: string | null;
    startedAt: number | null;
  };
  stats: {
    totalBackups: number;
    verifiedCount: number;
    encryptedCount: number;
    failedCount: number;
    legacyUnencryptedCount: number;
    totalSizeBytes: number;
    lastSuccessAt: number | null;
    lastVerifiedAt: number | null;
  };
  destinations: BackupDestinationInfo[];
  dependencyMap: BackupDependencyRow[];
};

export type RestorePreviewResponse = {
  backup: {
    id: string;
    kind: BackupKind;
    filename: string;
    createdAt: number;
    appVersion: string;
    dbMode: string;
    dbDumpFormat: string;
    components: BackupRecordView['components'];
    sizeBytes: number;
    status: string;
    encrypted: boolean;
    keyAvailable: boolean;
    verificationNote: string | null;
    mediaFileCount: number;
    deletedMediaCount: number;
    parentBackupId: string | null;
  };
  chain: { ok: boolean; chain: string[]; error?: string };
  supportedModes: RestoreMode[];
  warnings: string[];
  affectedData: {
    database: string | null;
    media: string | null;
    config: string | null;
  };
  canRestore: boolean;
};

const CSRF_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Khime-Client': 'web',
  'X-Requested-With': 'XMLHttpRequest',
};

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || 'عملیات بکاپ ناموفق بود.');
  }
  return data as T;
}

export async function fetchBackupOverview(adminFetch: typeof fetch): Promise<BackupOverviewResponse> {
  return parseJson(await adminFetch('/api/admin/backup-platform/overview', { headers: CSRF_HEADERS }));
}

export async function fetchBackupList(adminFetch: typeof fetch): Promise<{ backups: BackupRecordView[] }> {
  return parseJson(await adminFetch('/api/admin/backup-platform/backups', { headers: CSRF_HEADERS }));
}

export async function fetchBackupJob(
  adminFetch: typeof fetch,
): Promise<{ activeJob: ActiveBackupJob | null; maintenanceState: BackupOverviewResponse['maintenanceState'] }> {
  return parseJson(await adminFetch('/api/admin/backup-platform/job', { headers: CSRF_HEADERS }));
}

export async function createPlatformBackup(
  adminFetch: typeof fetch,
  payload: { kind: BackupKind; reason?: string; parentBackupId?: string | null },
): Promise<{ success: boolean; backup: BackupRecordView }> {
  return parseJson(
    await adminFetch('/api/admin/backup-platform/backups', {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function verifyPlatformBackup(
  adminFetch: typeof fetch,
  id: string,
  explicitEncryptionKey?: string,
): Promise<{ ok: boolean; note: string; record: BackupRecordView }> {
  return parseJson(
    await adminFetch(`/api/admin/backup-platform/backups/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify(explicitEncryptionKey ? { explicitEncryptionKey } : {}),
    }),
  );
}

export async function previewPlatformRestore(
  adminFetch: typeof fetch,
  id: string,
): Promise<RestorePreviewResponse> {
  return parseJson(
    await adminFetch(`/api/admin/backup-platform/backups/${encodeURIComponent(id)}/preview-restore`, {
      headers: CSRF_HEADERS,
    }),
  );
}

export async function executePlatformRestore(
  adminFetch: typeof fetch,
  id: string,
  payload: {
    mode: RestoreMode;
    confirmText: string;
    createRecoveryPoint?: boolean;
    explicitEncryptionKey?: string;
  },
): Promise<{
  success: boolean;
  backupId: string;
  mode: RestoreMode;
  recoveryPointId: string | null;
  chainUsed: string[];
  restoredUsers: number;
  restoredMediaFiles: number;
}> {
  return parseJson(
    await adminFetch(`/api/admin/backup-platform/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function deletePlatformBackup(adminFetch: typeof fetch, id: string): Promise<{ success: boolean }> {
  return parseJson(
    await adminFetch(`/api/admin/backup-platform/backups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: CSRF_HEADERS,
    }),
  );
}

export async function deleteAllPlatformBackups(
  adminFetch: typeof fetch,
  password: string,
): Promise<{ success: boolean; deletedCount: number; deletedIds: string[]; failed: Array<{ id: string; error: string }> }> {
  return parseJson(
    await adminFetch('/api/admin/backup-platform/backups', {
      method: 'DELETE',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ password }),
    }),
  );
}

export async function updateBackupPolicy(
  adminFetch: typeof fetch,
  patch: Partial<BackupPolicy>,
): Promise<{ success: boolean; policy: BackupPolicy }> {
  return parseJson(
    await adminFetch('/api/admin/backup-platform/policy', {
      method: 'PUT',
      headers: CSRF_HEADERS,
      body: JSON.stringify(patch),
    }),
  );
}

export async function runBackupRetention(
  adminFetch: typeof fetch,
): Promise<{ success: boolean; expired: string[]; deleted: string[] }> {
  return parseJson(
    await adminFetch('/api/admin/backup-platform/retention/run', {
      method: 'POST',
      headers: CSRF_HEADERS,
    }),
  );
}

export async function fetchBackupAudit(
  adminFetch: typeof fetch,
  limit = 100,
): Promise<{ audit: BackupAuditEntry[] }> {
  return parseJson(
    await adminFetch(`/api/admin/backup-platform/audit?limit=${encodeURIComponent(String(limit))}`, {
      headers: CSRF_HEADERS,
    }),
  );
}
