export type TelpatAccessMode = 'everyone' | 'allowlist' | 'disabled';
export type TelpatShutdownPolicy = 'graceful' | 'immediate' | 'readonly';

export type TelpatAccessAuditEntry = {
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string;
  reason?: string;
};

export type TelpatPolicyConfig = {
  enabled: boolean;
  allowCreate: boolean;
  allowJoin: boolean;
  maintenanceMode: boolean;
  unavailableMessage: string;
  shutdownPolicy: TelpatShutdownPolicy;
  accessMode: TelpatAccessMode;
  allowlist: string[];
  denylist: string[];
  /** Optional unix ms expiration timestamps keyed by normalized username. */
  userExpiry: Record<string, number>;
  maxRoomParticipants: number;
  maxQueueSize: number;
  roomTtlMinutes: number;
  inactivityTimeoutMinutes: number;
  reconnectGraceSeconds: number;
  defaultIsPublic: boolean;
  chatEnabled: boolean;
  chatMaxLength: number;
  joinFailMaxPerMinute: number;
  accessAudit: TelpatAccessAuditEntry[];
};

export type TelpatAccessDecision = {
  allowed: boolean;
  code:
    | 'OK'
    | 'TELPAT_DISABLED'
    | 'MAINTENANCE_MODE'
    | 'CREATE_SUSPENDED'
    | 'JOIN_SUSPENDED'
    | 'CHAT_DISABLED'
    | 'USER_DENYLISTED'
    | 'NOT_IN_ALLOWLIST'
    | 'ACCESS_EXPIRED'
    | 'INVALID_POLICY';
  reason: string;
};

const MAX_ACCESS_AUDIT = 150;

export function normalizeTelpatUsername(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().slice(0, 64);
}

export function defaultTelpatPolicy(): TelpatPolicyConfig {
  return {
    enabled: true,
    allowCreate: true,
    allowJoin: true,
    maintenanceMode: false,
    unavailableMessage: 'سرویس تِلپَت موقتاً در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.',
    shutdownPolicy: 'graceful',
    accessMode: 'everyone',
    allowlist: [],
    denylist: [],
    userExpiry: {},
    maxRoomParticipants: 50,
    maxQueueSize: 100,
    roomTtlMinutes: 1440,
    inactivityTimeoutMinutes: 120,
    reconnectGraceSeconds: 60,
    defaultIsPublic: false,
    chatEnabled: true,
    chatMaxLength: 700,
    joinFailMaxPerMinute: Math.max(3, Math.min(60, Number(process.env.TELPAT_JOIN_FAIL_MAX || 10) || 10)),
    accessAudit: [],
  };
}

export function getTelpatPolicy(appConfig: Record<string, any> | undefined): TelpatPolicyConfig {
  const base = defaultTelpatPolicy();
  const saved = appConfig?.telpatPolicy;
  if (!saved || typeof saved !== 'object') return base;

  const accessMode: TelpatAccessMode =
    saved.accessMode === 'everyone' || saved.accessMode === 'allowlist' || saved.accessMode === 'disabled'
      ? saved.accessMode
      : base.accessMode;
  const shutdownPolicy: TelpatShutdownPolicy =
    saved.shutdownPolicy === 'graceful' || saved.shutdownPolicy === 'immediate' || saved.shutdownPolicy === 'readonly'
      ? saved.shutdownPolicy
      : base.shutdownPolicy;

  const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
  };

  const cleanList = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    return Array.from(new Set(arr.map(normalizeTelpatUsername).filter(Boolean))).slice(0, 2000);
  };

  const cleanExpiry: Record<string, number> = {};
  if (saved.userExpiry && typeof saved.userExpiry === 'object') {
    for (const [k, v] of Object.entries(saved.userExpiry)) {
      const uname = normalizeTelpatUsername(k);
      const ts = Number(v);
      if (uname && Number.isFinite(ts) && ts > 0) cleanExpiry[uname] = ts;
    }
  }

  return {
    enabled: saved.enabled !== false,
    allowCreate: saved.allowCreate !== false,
    allowJoin: saved.allowJoin !== false,
    maintenanceMode: saved.maintenanceMode === true,
    unavailableMessage:
      typeof saved.unavailableMessage === 'string' && saved.unavailableMessage.trim()
        ? saved.unavailableMessage.trim().slice(0, 300)
        : base.unavailableMessage,
    shutdownPolicy,
    accessMode,
    allowlist: cleanList(saved.allowlist),
    denylist: cleanList(saved.denylist),
    userExpiry: cleanExpiry,
    maxRoomParticipants: clampInt(saved.maxRoomParticipants, 2, 500, base.maxRoomParticipants),
    maxQueueSize: clampInt(saved.maxQueueSize, 5, 500, base.maxQueueSize),
    roomTtlMinutes: clampInt(saved.roomTtlMinutes, 10, 4320, base.roomTtlMinutes),
    inactivityTimeoutMinutes: clampInt(saved.inactivityTimeoutMinutes, 5, 1440, base.inactivityTimeoutMinutes),
    reconnectGraceSeconds: clampInt(saved.reconnectGraceSeconds, 10, 600, base.reconnectGraceSeconds),
    defaultIsPublic: saved.defaultIsPublic === true,
    chatEnabled: saved.chatEnabled !== false,
    chatMaxLength: clampInt(saved.chatMaxLength, 100, 2000, base.chatMaxLength),
    joinFailMaxPerMinute: clampInt(saved.joinFailMaxPerMinute, 3, 60, base.joinFailMaxPerMinute),
    accessAudit: Array.isArray(saved.accessAudit) ? saved.accessAudit.slice(0, MAX_ACCESS_AUDIT) : [],
  };
}

/** Validates an incoming partial policy update and throws a Persian user-facing error on invalid values. */
export function validateAndMergeTelpatPolicy(
  current: TelpatPolicyConfig,
  patch: Record<string, unknown>,
): TelpatPolicyConfig {
  const next: TelpatPolicyConfig = {
    ...current,
    allowlist: [...current.allowlist],
    denylist: [...current.denylist],
    userExpiry: { ...current.userExpiry },
    accessAudit: [...current.accessAudit],
  };

  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.allowCreate !== undefined) next.allowCreate = Boolean(patch.allowCreate);
  if (patch.allowJoin !== undefined) next.allowJoin = Boolean(patch.allowJoin);
  if (patch.maintenanceMode !== undefined) next.maintenanceMode = Boolean(patch.maintenanceMode);
  if (patch.defaultIsPublic !== undefined) next.defaultIsPublic = Boolean(patch.defaultIsPublic);
  if (patch.chatEnabled !== undefined) next.chatEnabled = Boolean(patch.chatEnabled);

  if (patch.unavailableMessage !== undefined) {
    const msg = String(patch.unavailableMessage || '').trim();
    if (!msg) throw new Error('متن پیام عدم دسترس‌پذیری نمی‌تواند خالی باشد.');
    next.unavailableMessage = msg.slice(0, 300);
  }
  if (patch.shutdownPolicy !== undefined) {
    if (!['graceful', 'immediate', 'readonly'].includes(String(patch.shutdownPolicy))) {
      throw new Error('سیاست خاموش‌سازی نامعتبر است.');
    }
    next.shutdownPolicy = patch.shutdownPolicy as TelpatShutdownPolicy;
  }
  if (patch.accessMode !== undefined) {
    if (!['everyone', 'allowlist', 'disabled'].includes(String(patch.accessMode))) {
      throw new Error('حالت دسترسی کاربران نامعتبر است.');
    }
    next.accessMode = patch.accessMode as TelpatAccessMode;
  }

  const checkInt = (field: keyof TelpatPolicyConfig, min: number, max: number, label: string) => {
    if (patch[field] === undefined) return;
    const raw = Number(patch[field]);
    if (!Number.isFinite(raw) || raw < min || raw > max) {
      throw new Error(`${label} باید عددی بین ${min} تا ${max} باشد.`);
    }
    (next as any)[field] = Math.floor(raw);
  };

  checkInt('maxRoomParticipants', 2, 500, 'حداکثر اعضای اتاق');
  checkInt('maxQueueSize', 5, 500, 'حداکثر اندازه صف');
  checkInt('roomTtlMinutes', 10, 4320, 'مدت انقضای اتاق (دقیقه)');
  checkInt('inactivityTimeoutMinutes', 5, 1440, 'مهلت عدم فعالیت (دقیقه)');
  checkInt('reconnectGraceSeconds', 10, 600, 'مهلت اتصال مجدد (ثانیه)');
  checkInt('chatMaxLength', 100, 2000, 'حداکثر طول پیام چت');
  checkInt('joinFailMaxPerMinute', 3, 60, 'محدودیت تلاش ناموفق ورود');

  return next;
}

export function appendTelpatPolicyAudit(
  policy: TelpatPolicyConfig,
  entry: Omit<TelpatAccessAuditEntry, 'id' | 'at'>,
): TelpatPolicyConfig {
  const nextEntry: TelpatAccessAuditEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    actor: String(entry.actor || 'owner').slice(0, 64),
    action: String(entry.action).slice(0, 64),
    target: String(entry.target).slice(0, 120),
    reason: entry.reason ? String(entry.reason).slice(0, 200) : undefined,
  };
  return {
    ...policy,
    accessAudit: [nextEntry, ...(policy.accessAudit || [])].slice(0, MAX_ACCESS_AUDIT),
  };
}

/**
 * Authoritative, fail-closed Telpat access evaluation.
 * Admin RBAC is intentionally separate from ordinary listener eligibility.
 */
export function evaluateTelpatAccess(
  policy: TelpatPolicyConfig,
  username: string | null | undefined,
  action: 'discover' | 'create' | 'join' | 'mutate' | 'chat' = 'discover',
  now = Date.now(),
): TelpatAccessDecision {
  if (!policy || typeof policy !== 'object') {
    return { allowed: false, code: 'INVALID_POLICY', reason: 'پیکربندی دسترسی تِلپَت نامعتبر است.' };
  }

  if (!policy.enabled) {
    return { allowed: false, code: 'TELPAT_DISABLED', reason: policy.unavailableMessage };
  }

  if (policy.maintenanceMode && action !== 'discover') {
    if (action === 'create' || action === 'join' || action === 'mutate' || action === 'chat') {
      return { allowed: false, code: 'MAINTENANCE_MODE', reason: policy.unavailableMessage };
    }
  }

  if (action === 'chat' && !policy.chatEnabled) {
    return { allowed: false, code: 'CHAT_DISABLED', reason: 'ارسال پیام در تِلپَت توسط مدیر غیرفعال شده است.' };
  }

  if (action === 'create' && !policy.allowCreate) {
    return { allowed: false, code: 'CREATE_SUSPENDED', reason: 'ساخت اتاق جدید موقتاً متوقف شده است.' };
  }

  if (action === 'join' && !policy.allowJoin) {
    return { allowed: false, code: 'JOIN_SUSPENDED', reason: 'ورود به اتاق‌ها موقتاً متوقف شده است.' };
  }

  if (policy.accessMode === 'disabled') {
    return { allowed: false, code: 'TELPAT_DISABLED', reason: policy.unavailableMessage };
  }

  const normalized = normalizeTelpatUsername(username);
  if (normalized && policy.denylist.includes(normalized)) {
    return { allowed: false, code: 'USER_DENYLISTED', reason: 'دسترسی شما به تِلپَت مسدود شده است.' };
  }

  if (policy.accessMode === 'allowlist') {
    if (!normalized || !policy.allowlist.includes(normalized)) {
      return { allowed: false, code: 'NOT_IN_ALLOWLIST', reason: 'حساب شما در فهرست کاربران مجاز تِلپَت نیست.' };
    }
    const exp = policy.userExpiry[normalized];
    if (typeof exp === 'number' && exp > 0 && now > exp) {
      return { allowed: false, code: 'ACCESS_EXPIRED', reason: 'مدت مجوز دسترسی شما به تِلپَت به پایان رسیده است.' };
    }
  } else if (normalized) {
    const exp = policy.userExpiry[normalized];
    if (typeof exp === 'number' && exp > 0 && now > exp) {
      return { allowed: false, code: 'ACCESS_EXPIRED', reason: 'مدت مجوز دسترسی شما به تِلپَت به پایان رسیده است.' };
    }
  }

  return { allowed: true, code: 'OK', reason: 'دسترسی مجاز است.' };
}
