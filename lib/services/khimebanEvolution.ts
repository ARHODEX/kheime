import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

// ─── Artist Support Staging (STRICTLY NON-PRODUCTION / ADMIN DRAFT ONLY) ───────

export const ARTIST_SUPPORT_STAGING_DOC_ID = 'artist_support_staging';

export interface ArtistSupportPackageDraft {
  id: string;
  name: string;
  amountToman: number;
  interval: 'once' | 'monthly';
  description: string;
  adFreeBenefit: string;
  enabledInDraft: boolean;
}

export interface ArtistSupportStagingDoc {
  version: 1;
  updatedAt: number;
  /** Hard-locked to false in staging phase until explicitly promoted in code. */
  productionEnabled: false;
  stage: 'draft_admin_only';
  adFreePolicyNote: string;
  eligibilityCriteria: string;
  platformFeePercentDraft: number;
  packages: ArtistSupportPackageDraft[];
  checklist: Array<{ id: string; label: string; done: boolean }>;
}

export function defaultArtistSupportStaging(): ArtistSupportStagingDoc {
  return {
    version: 1,
    updatedAt: 0,
    productionEnabled: false,
    stage: 'draft_admin_only',
    adFreePolicyNote: 'هیچ تبلیغ صوتی یا بصری مزاحمی در حین پخش نواها نمایش داده نمی‌شود؛ حمایت‌ها کاملاً داوطلبانه و شفاف هستند.',
    eligibilityCriteria: 'حساب مداح/هنرمند تأییدشده با حداقل ۳ اثر منتشرشده و تکمیل احراز هویت و اطلاعات تسویه.',
    platformFeePercentDraft: 5,
    packages: [
      {
        id: 'pkg_single_rose',
        name: 'حمایت ساده (همراه)',
        amountToman: 50000,
        interval: 'once',
        description: 'حمایت یک‌باره داوطلبانه از آثار یک مداح محبوب.',
        adFreeBenefit: 'نشان همراهی در صفحه حامیان (بدون تبلیغات)',
        enabledInDraft: true,
      },
      {
        id: 'pkg_majles',
        name: 'حامی مجلس (ماهانه)',
        amountToman: 150000,
        interval: 'monthly',
        description: 'پشتیبانی مستمر برای ضبط و انتشار باکیفیت مجالس.',
        adFreeBenefit: 'دسترسی زودهنگام به نسخه‌های جدید و نشان حامی',
        enabledInDraft: true,
      },
      {
        id: 'pkg_production',
        name: 'حامی تولید اثر',
        amountToman: 500000,
        interval: 'once',
        description: 'مشارکت مستقیم در تولید یک نوای جدید یا آلبوم مذهبی.',
        adFreeBenefit: 'درج نام حامی در توضیحات اثر (با رضایت کاربر)',
        enabledInDraft: true,
      },
    ],
    checklist: [
      { id: 'chk_gateway', label: 'تعیین درگاه پرداخت رسمی و تسویه ریالی', done: false },
      { id: 'chk_kyc', label: 'طراحی احراز هویت و شبا برای مداحان', done: false },
      { id: 'chk_terms', label: 'تنظیم قوانین شفافیت مالی و کارمزد', done: false },
      { id: 'chk_ui', label: 'آماده‌سازی UI کاربری پس از تأیید نهایی پروداکشن', done: false },
    ],
  };
}

function normalizeArtistSupportStaging(raw: Partial<ArtistSupportStagingDoc> | null | undefined): ArtistSupportStagingDoc {
  const def = defaultArtistSupportStaging();
  if (!raw || typeof raw !== 'object') return def;
  const pkgs = Array.isArray(raw.packages) && raw.packages.length > 0
    ? raw.packages.slice(0, 10).map((p, idx) => ({
        id: String(p?.id || `pkg_${idx + 1}`).slice(0, 48),
        name: String(p?.name || 'بسته حمایت').trim().slice(0, 64),
        amountToman: Math.max(10000, Math.min(500_000_000, Math.round(Number(p?.amountToman) || 50000))),
        interval: (p?.interval === 'monthly' ? 'monthly' : 'once') as 'once' | 'monthly',
        description: String(p?.description || '').trim().slice(0, 220),
        adFreeBenefit: String(p?.adFreeBenefit || '').trim().slice(0, 140),
        enabledInDraft: p?.enabledInDraft !== false,
      }))
    : def.packages;
  const checklist = Array.isArray(raw.checklist) && raw.checklist.length > 0
    ? raw.checklist.slice(0, 12).map((c, idx) => ({
        id: String(c?.id || `chk_${idx + 1}`).slice(0, 40),
        label: String(c?.label || '').trim().slice(0, 140),
        done: Boolean(c?.done),
      })).filter((c) => Boolean(c.label))
    : def.checklist;

  return {
    version: 1,
    updatedAt: Number(raw.updatedAt || 0),
    // Always enforce non-production staging guard regardless of input
    productionEnabled: false,
    stage: 'draft_admin_only',
    adFreePolicyNote: String(raw.adFreePolicyNote ?? def.adFreePolicyNote).trim().slice(0, 400),
    eligibilityCriteria: String(raw.eligibilityCriteria ?? def.eligibilityCriteria).trim().slice(0, 400),
    platformFeePercentDraft: Math.max(0, Math.min(30, Number(raw.platformFeePercentDraft ?? def.platformFeePercentDraft) || 0)),
    packages: pkgs,
    checklist,
  };
}

export async function loadArtistSupportStaging(store: MontiboxDataStore): Promise<ArtistSupportStagingDoc> {
  const raw = await store.loadAppDocument<Partial<ArtistSupportStagingDoc> | null>(ARTIST_SUPPORT_STAGING_DOC_ID).catch(() => null);
  return normalizeArtistSupportStaging(raw);
}

export async function saveArtistSupportStaging(
  store: MontiboxDataStore,
  patch: Partial<ArtistSupportStagingDoc>,
): Promise<ArtistSupportStagingDoc> {
  const current = await loadArtistSupportStaging(store);
  const merged = normalizeArtistSupportStaging({
    ...current,
    ...patch,
    productionEnabled: false,
    stage: 'draft_admin_only',
    updatedAt: Date.now(),
  });
  merged.updatedAt = Date.now();
  merged.productionEnabled = false;
  merged.stage = 'draft_admin_only';
  await store.saveAppDocument(ARTIST_SUPPORT_STAGING_DOC_ID, merged);
  return merged;
}

// ─── KhimeBan Autonomous Action Proposals & Reports ───────────────────────────

export type KhimebanActionSensitivity = 'low' | 'medium' | 'high' | 'critical';
export type KhimebanActionStatus = 'pending' | 'approved_executed' | 'manual_owner' | 'rejected' | 'failed';
export type KhimebanActionKind =
  | 'seo_settings_patch'
  | 'media_cache_policy_patch'
  | 'lyrics_clear_mismatches'
  | 'bilingual_apply_verified_safe'
  | 'home_layout_optimize'
  | 'advisory_manual';

export interface KhimebanActionDiffLine {
  field: string;
  before: string;
  after: string;
}

export interface KhimebanActionProposal {
  id: string;
  role: 'overview' | 'devops' | 'content' | 'seo' | 'growth' | 'analytics' | 'crm' | 'security';
  kind: KhimebanActionKind;
  sensitivity: KhimebanActionSensitivity;
  title: string;
  summary: string;
  canAutoExecute: boolean;
  status: KhimebanActionStatus;
  beforeState: Record<string, unknown>;
  afterState: Record<string, unknown>;
  diffLines: KhimebanActionDiffLine[];
  createdAt: number;
  updatedAt: number;
  executedAt?: number | null;
  executedBy?: string | null;
  executionResult?: string | null;
  reportMarkdown?: string | null;
  telegramNotifiedAt?: number | null;
  /** Explainable AI fields: why this change is proposed, impact, risk, and real evidence */
  rationale?: string;
  expectedImpact?: string;
  riskNote?: string;
  evidence?: string[];
  source?: 'ai' | 'local_rule';
}

export interface KhimebanAnomaly {
  id: string;
  category: 'traffic' | 'metadata' | 'security' | 'server';
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  title: string;
  detail: string;
  metric: string;
}

export interface KhimebanContentCalendarItem {
  id: string;
  title: string;
  window: string;
  theme: string;
  suggestedGenres: string[];
  recommendedAction: string;
}

export interface KhimebanWeeklyReport {
  generatedAt: number;
  periodLabel: string;
  current7dSignups: number;
  previous7dSignups: number;
  signupDeltaPercent: number | null;
  newLast24h: number;
  totalUsers: number;
  totalPlaysTracked: number;
  totalTracks: number;
  uniqueArtists: number;
  lyricsCoveragePercent: number;
  bilingualPendingIssues: number;
  topPlatforms: Array<{ platform: string; count: number }>;
  highlights: string[];
  anomalies: KhimebanAnomaly[];
  contentCalendar: KhimebanContentCalendarItem[];
  markdown: string;
}

export function buildActionId(kind: string, key: string): string {
  return 'act_' + crypto.createHash('sha1').update(`${kind}:${key}`).digest('hex').slice(0, 12);
}

export function buildActionReportMarkdown(proposal: KhimebanActionProposal): string {
  const created = new Date(proposal.createdAt).toISOString();
  const executed = proposal.executedAt ? new Date(proposal.executedAt).toISOString() : '—';
  const statusMap: Record<KhimebanActionStatus, string> = {
    pending: 'منتظر تأیید ادمین',
    approved_executed: 'تأیید و اعمال‌شده توسط خیمه‌بان',
    manual_owner: 'ارجاع به اقدام دستی ادمین',
    rejected: 'ردشده توسط ادمین',
    failed: 'ناموفق در اجرا',
  };

  const lines: string[] = [
    `# گزارش اقدام خیمه‌بان — ${proposal.title}`,
    '',
    `- **شناسه اقدام:** \`${proposal.id}\``,
    `- **نوع:** \`${proposal.kind}\``,
    `- **نقش:** \`${proposal.role}\``,
    `- **حساسیت:** \`${proposal.sensitivity}\``,
    `- **وضعیت:** ${statusMap[proposal.status]}`,
    `- **ایجاد:** ${created}`,
    `- **اجرا/تصمیم:** ${executed}`,
    `- **توسط:** ${proposal.executedBy || '—'}`,
    '',
    '## شرح تغییر',
    proposal.summary,
    ...(proposal.source
      ? ['', `- **منبع تحلیل:** ${proposal.source === 'ai' ? 'هوش مصنوعی (Gemini AI)' : 'بررسی قاعده‌محور داخلی'}`]
      : []),
    ...(proposal.rationale ? ['', '## دلیل و منطق پیشنهاد (چرا این تغییر لازم است؟)', proposal.rationale] : []),
    ...(proposal.expectedImpact ? ['', '## تأثیر مورد انتظار', proposal.expectedImpact] : []),
    ...(proposal.riskNote ? ['', '## ریسک و قابلیت بازگشت', proposal.riskNote] : []),
    ...(proposal.evidence && proposal.evidence.length > 0
      ? ['', '## شواهد و داده‌های واقعی', ...proposal.evidence.map((ev) => `- ${ev}`)]
      : []),
    '',
    '## مقایسه قبل و بعد (Before / After)',
    '| بخش | مقدار قبلی (Before) | مقدار جدید (After) |',
    '| --- | --- | --- |',
  ];

  for (const d of proposal.diffLines) {
    const clean = (s: string) => String(s || '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(`| ${clean(d.field)} | ${clean(d.before)} | ${clean(d.after)} |`);
  }

  if (proposal.executionResult) {
    lines.push('', '## نتیجه اجرا', proposal.executionResult);
  }

  lines.push(
    '',
    '## داده خام برای بازگردانی (Rollback Reference)',
    '### قبل از تغییر',
    '```json',
    JSON.stringify(proposal.beforeState, null, 2),
    '```',
    '### بعد از تغییر / پیشنهادی',
    '```json',
    JSON.stringify(proposal.afterState, null, 2),
    '```',
    '',
    '> تولیدشده به‌صورت خودکار توسط **خیمه‌بان** (پلتفرم خیمه).',
  );

  return lines.join('\n');
}

export function buildContentCalendar(now = Date.now()): KhimebanContentCalendarItem[] {
  const date = new Date(now);
  let persianMonth = '';
  try {
    persianMonth = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'long', year: 'numeric' }).format(date);
  } catch {
    persianMonth = `${date.getFullYear()}/${date.getMonth() + 1}`;
  }
  let islamicMonth = '';
  try {
    islamicMonth = new Intl.DateTimeFormat('fa-IR-u-ca-islamic', { month: 'long' }).format(date);
  } catch {
    islamicMonth = '';
  }

  const windowTag = islamicMonth ? `${persianMonth} (${islamicMonth})` : persianMonth;

  return [
    {
      id: 'cal_thursday_night',
      title: 'شب جمعه و زیارت عاشورا / کمیل',
      window: 'هر پنج‌شنبه شب',
      theme: 'مناجات، دعای کمیل و روضه‌های شب جمعه',
      suggestedGenres: ['مناجات و دعا', 'روضه', 'دعای کمیل'],
      recommendedAction: 'پلی‌لیست «شب جمعه» را در اسلایدر اول خانه برجسته کنید و نواهای دارای متن زمان‌دار را در صدر بگذارید.',
    },
    {
      id: 'cal_current_lunar',
      title: `گلچین مناسبتی ماه جاری`,
      window: windowTag,
      theme: islamicMonth ? `هماهنگ‌سازی کاورها و پلی‌لیست‌های ویژه ماه ${islamicMonth}` : 'بروزرسانی گلچین مناسبتی هفته',
      suggestedGenres: ['مدح', 'زمینه', 'شور'],
      recommendedAction: 'حداقل یک پلی‌لیست منتخب ویژه مناسبت پیش‌رو بسازید و عنوان دوزبانه آن را برای سئو تکمیل کنید.',
    },
    {
      id: 'cal_weekend_album',
      title: 'معرفی آلبوم منتخب مداحان',
      window: 'جمعه عصر تا شنبه',
      theme: 'آلبوم‌های کامل با ترتیب دقیق Track و متن تأییدشده',
      suggestedGenres: ['آلبوم', 'واحد', 'سنگین'],
      recommendedAction: 'آلبوم‌هایی را که کاور و ترتیب قطعه کامل دارند در ردیف «آلبوم‌های مداحان» در صفحه اول نگه دارید.',
    },
    {
      id: 'cal_dawn_munajat',
      title: 'مناجات و نوای سحرگاهی',
      window: 'روزهای زوج — بامداد',
      theme: 'نواهای آرام و مناجات‌های کوتاه با شنیدن پیوسته',
      suggestedGenres: ['مناجات و دعا', 'شعرخوانی'],
      recommendedAction: 'لینک اشتراک‌گذاری کوتاه و اعلان هوشمند (در صورت فعال بودن) را روی یک گلچین آرام تنظیم کنید.',
    },
  ];
}

export function buildFullOverviewMarkdown(params: {
  weekly: KhimebanWeeklyReport;
  actions: KhimebanActionProposal[];
  cachePolicy: {
    splitEnabled: boolean;
    imageEdgeMaxAgeSec: number;
    thumbnailEdgeMaxAgeSec: number;
    streamCacheMode: string;
  };
  supportStaging: ArtistSupportStagingDoc;
}): string {
  const { weekly, actions, cachePolicy, supportStaging } = params;
  const pending = actions.filter((a) => a.status === 'pending');
  const executed = actions.filter((a) => a.status === 'approved_executed');

  const lines: string[] = [
    '# گزارش جامع خیمه‌بان (Overview + Weekly + Actions)',
    '',
    `تاریخ تولید: ${new Date(weekly.generatedAt).toISOString()}`,
    `بازه مقایسه: ${weekly.periodLabel}`,
    '',
    '## ۱. خلاصه رشد هفتگی',
    `- کاربران کل: **${weekly.totalUsers.toLocaleString('fa-IR')}**`,
    `- ثبت‌نام ۷ روز اخیر: **${weekly.current7dSignups.toLocaleString('fa-IR')}**`,
    `- ثبت‌نام ۷ روز قبل از آن: **${weekly.previous7dSignups.toLocaleString('fa-IR')}**`,
    `- نرخ تغییر هفتگی: **${weekly.signupDeltaPercent == null ? 'نامشخص (داده قبلی کافی نیست)' : `${weekly.signupDeltaPercent > 0 ? '+' : ''}${weekly.signupDeltaPercent}%`}**`,
    `- کل پخش ثبت‌شده: **${weekly.totalPlaysTracked.toLocaleString('fa-IR')}**`,
    `- نواها / مداحان: **${weekly.totalTracks.toLocaleString('fa-IR')}** / **${weekly.uniqueArtists.toLocaleString('fa-IR')}**`,
    `- پوشش متن (لیریکس): **${weekly.lyricsCoveragePercent}%**`,
    '',
    '## ۲. ناهنجاری‌های تشخیص‌داده‌شده',
  ];

  if (weekly.anomalies.length === 0) {
    lines.push('- ناهنجاری فعالی مشاهده نشد.');
  } else {
    for (const a of weekly.anomalies) {
      lines.push(`- **[${a.severity}] ${a.title}** (${a.metric}): ${a.detail}`);
    }
  }

  lines.push('', '## ۳. تقویم محتوایی مذهبی پیشنهادی');
  for (const c of weekly.contentCalendar) {
    lines.push(`- **${c.title}** (${c.window}): ${c.recommendedAction}`);
  }

  lines.push('', '## ۴. اقدام‌های منتظر تأیید');
  if (pending.length === 0) {
    lines.push('- هیچ اقدام معلقی وجود ندارد.');
  } else {
    for (const act of pending) {
      const srcLabel = act.source === 'ai' ? 'AI' : 'قاعده محلی';
      lines.push(`- **[${act.sensitivity} | ${srcLabel}] ${act.title}** (\`${act.id}\`) — ${act.summary}`);
      if (act.rationale) lines.push(`  - دلیل پیشنهاد: ${act.rationale}`);
      if (act.expectedImpact) lines.push(`  - اثر مورد انتظار: ${act.expectedImpact}`);
      for (const d of act.diffLines) {
        lines.push(`  - ${d.field}: \`${d.before}\` ← \`${d.after}\``);
      }
    }
  }

  lines.push('', '## ۵. تاریخچه تغییرات اعمال‌شده توسط خیمه‌بان');
  if (executed.length === 0) {
    lines.push('- هنوز تغییری توسط خیمه‌بان اعمال نشده است.');
  } else {
    for (const act of executed) {
      lines.push(`- **${act.title}** (\`${act.id}\`) — اجرا در ${act.executedAt ? new Date(act.executedAt).toISOString() : '—'} توسط ${act.executedBy || '—'}`);
      if (act.executionResult) lines.push(`  - نتیجه: ${act.executionResult}`);
    }
  }

  lines.push(
    '',
    '## ۶. وضعیت تفکیک کش تصویر و استریم',
    `- تفکیک کش فعال: **${cachePolicy.splitEnabled ? 'بله' : 'خیر'}**`,
    `- کش لبه تصاویر (CDN): **${cachePolicy.imageEdgeMaxAgeSec}s**`,
    `- کش لبه تامبنیل‌ها: **${cachePolicy.thumbnailEdgeMaxAgeSec}s**`,
    `- رفتار کش استریم صوت: **${cachePolicy.streamCacheMode}**`,
    '',
    '## ۷. وضعیت زیرساخت حمایت از مداحان (غیرپروداکشن)',
    `- وضعیت پروداکشن: **غیرفعال (پیش‌نویس ادمین)**`,
    `- تعداد بسته‌های پیش‌نویس: **${supportStaging.packages.length.toLocaleString('fa-IR')}**`,
    `- چک‌لیست تکمیل‌شده: **${supportStaging.checklist.filter((c) => c.done).length}/${supportStaging.checklist.length}**`,
    '',
    '> تولیدشده توسط خیمه‌بان — نسخه کاملاً ایزوله و مبتنی بر داده‌های واقعی.',
  );

  return lines.join('\n');
}
