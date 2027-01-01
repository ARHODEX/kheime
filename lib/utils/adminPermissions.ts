/**
 * Shared Admin Panel & Telegram Bot granular RBAC permission schema.
 * Owner always holds every permission; limited admins hold only explicitly enabled flags.
 */

export type AdminPanelPermissionKey =
  | 'users'
  | 'artists'
  | 'catalog'
  | 'lyrics'
  | 'playlists'
  | 'namayeh'
  | 'notifications'
  | 'analytics'
  | 'ai'
  | 'backups'
  | 'security'
  | 'telpat'
  | 'khimeban'
  | 'settings';

export type TelegramBotPermissionKey =
  | 'accessBot'
  | 'uploadTracks'
  | 'editMetadata'
  | 'editLyrics'
  | 'sendNotifications'
  | 'viewStats'
  | 'manageUsers'
  | 'manageArtists'
  | 'manageBackups'
  | 'moderateReports';

export interface AdminPermissions {
  panel: Record<AdminPanelPermissionKey, boolean>;
  telegramBot: Record<TelegramBotPermissionKey, boolean>;
}

export const PANEL_PERMISSION_META: Array<{ key: AdminPanelPermissionKey; label: string; description: string }> = [
  { key: 'users', label: 'کاربران و مهمانان', description: 'مشاهده، بررسی و مدیریت کاربران، کاربران ایتا و مهمان' },
  { key: 'artists', label: 'آرتیست‌ها و مداحان', description: 'تأیید پروفایل، آلبوم‌ها و مشاهده دنبال‌کنندگان' },
  { key: 'catalog', label: 'کتابخانه نواها', description: 'آپلود، ویرایش متادیتا، سبک‌ها و حذف نوا' },
  { key: 'lyrics', label: 'مدیریت لیریکس', description: 'اسکن خودکار، صف تأیید و ویرایش متن نواها' },
  { key: 'playlists', label: 'پلی‌لیست‌ها و ویترین', description: 'مدیریت پلی‌لیست‌ها، کاوش و اسلایدر صفحه اول' },
  { key: 'namayeh', label: 'نمایه‌ها', description: 'مدیریت ویدیوها و نماهای کوتاه' },
  { key: 'notifications', label: 'اعلان‌ها و پیام‌رسانی', description: 'ارسال اعلان درون‌برنامه‌ای، پوش و کانال ایتا' },
  { key: 'analytics', label: 'آنالیز و بینش', description: 'آمار بازدید، شنیدن، ترافیک و رفتار کاربران' },
  { key: 'ai', label: 'هوش مصنوعی و دوزبانه', description: 'تنظیمات جمینای، اسکن دوزبانه و ترجمه عنوان‌ها' },
  { key: 'backups', label: 'پشتیبان‌گیری', description: 'ایجاد و مشاهده تاریخچه بک‌آپ‌ها' },
  { key: 'security', label: 'امنیت و ضدربات', description: 'نشست‌ها، گزارش فعالیت و تنظیمات ضد استخراج' },
  { key: 'telpat', label: 'تالار و تلپت', description: 'مدیریت اتاق‌های هم‌شنوایی و مراسم‌ها' },
  { key: 'khimeban', label: 'خیمه‌بان', description: 'پایش هوشمند، پیشنهادها و تقویم مناسبت‌ها' },
  { key: 'settings', label: 'تنظیمات و سئو', description: 'تنظیمات عمومی، سئو، لینک‌ها و حمایت مالی' },
];

export const TELEGRAM_PERMISSION_META: Array<{ key: TelegramBotPermissionKey; label: string; description: string }> = [
  { key: 'accessBot', label: 'ورود به منوی مدیریت ربات', description: 'اجازه باز کردن پنل مدیریتی داخل ربات تلگرام' },
  { key: 'uploadTracks', label: 'آپلود نوا از تلگرام', description: 'ارسال و ثبت مستقیم فایل صوتی در کاتالوگ' },
  { key: 'editMetadata', label: 'ویرایش مشخصات نوا', description: 'تغییر عنوان، مداح، آلبوم، تاریخ و کاور از ربات' },
  { key: 'editLyrics', label: 'ویرایش و ارسال لیریکس', description: 'ثبت و اصلاح متن و فایل LRC از ربات' },
  { key: 'sendNotifications', label: 'ارسال اعلان و پیام گروهی', description: 'ارسال پیام به کاربران یا انتشار در کانال' },
  { key: 'viewStats', label: 'مشاهده آمار و وضعیت سرور', description: 'دریافت گزارش شنیدن، کاربران آنلاین و ظرفیت' },
  { key: 'manageUsers', label: 'جستجو و مدیریت کاربران', description: 'مشاهده اطلاعات و محدودسازی کاربران از ربات' },
  { key: 'manageArtists', label: 'مدیریت آرتیست‌ها', description: 'تأیید و ویرایش پروفایل مداحان از ربات' },
  { key: 'manageBackups', label: 'دریافت و اجرای بک‌آپ', description: 'ایجاد بکاپ دستی و دریافت آرشیو از تلگرام' },
  { key: 'moderateReports', label: 'رسیدگی به گزارش‌ها و بازخورد', description: 'بررسی تیکت‌ها، گزارش تخلف و بازخوردها' },
];

export function createDefaultLimitedPermissions(): AdminPermissions {
  return {
    panel: {
      users: true,
      artists: true,
      catalog: true,
      lyrics: true,
      playlists: true,
      namayeh: true,
      notifications: false,
      analytics: true,
      ai: false,
      backups: false,
      security: false,
      telpat: false,
      khimeban: false,
      settings: false,
    },
    telegramBot: {
      accessBot: true,
      uploadTracks: true,
      editMetadata: true,
      editLyrics: true,
      sendNotifications: false,
      viewStats: true,
      manageUsers: false,
      manageArtists: false,
      manageBackups: false,
      moderateReports: true,
    },
  };
}

export function createFullPermissions(): AdminPermissions {
  const panel = {} as Record<AdminPanelPermissionKey, boolean>;
  for (const m of PANEL_PERMISSION_META) panel[m.key] = true;
  const telegramBot = {} as Record<TelegramBotPermissionKey, boolean>;
  for (const m of TELEGRAM_PERMISSION_META) telegramBot[m.key] = true;
  return { panel, telegramBot };
}

export function normalizeAdminPermissions(raw: unknown): AdminPermissions {
  const defaults = createDefaultLimitedPermissions();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as { panel?: Record<string, unknown>; telegramBot?: Record<string, unknown> };
  const panel = { ...defaults.panel };
  if (obj.panel && typeof obj.panel === 'object') {
    for (const { key } of PANEL_PERMISSION_META) {
      if (typeof obj.panel[key] === 'boolean') panel[key] = obj.panel[key] as boolean;
    }
  }
  const telegramBot = { ...defaults.telegramBot };
  if (obj.telegramBot && typeof obj.telegramBot === 'object') {
    for (const { key } of TELEGRAM_PERMISSION_META) {
      if (typeof obj.telegramBot[key] === 'boolean') telegramBot[key] = obj.telegramBot[key] as boolean;
    }
  }
  return { panel, telegramBot };
}

export function tabToPanelPermission(tabId: string): AdminPanelPermissionKey | null {
  switch (tabId) {
    case 'users':
    case 'feedback':
    case 'user-reports':
    case 'referrals':
      return 'users';
    case 'artists':
      return 'artists';
    case 'music-catalog':
    case 'uploads':
      return 'catalog';
    case 'lyrics':
      return 'lyrics';
    case 'suggestions':
    case 'home-explore':
    case 'home-promo':
      return 'playlists';
    case 'namayeh':
      return 'namayeh';
    case 'notifications':
    case 'telegram-bot':
    case 'eitaa-bot':
      return 'notifications';
    case 'analytics':
    case 'requests':
    case 'monitoring':
    case 'capacity':
      return 'analytics';
    case 'ai-settings':
      return 'ai';
    case 'backup':
      return 'backups';
    case 'admins':
    case 'incidents':
    case 'activity':
      return 'security';
    case 'telpat':
      return 'telpat';
    case 'khimeban':
      return 'khimeban';
    case 'settings':
    case 'seo':
    case 'donate':
    case 'integrations':
    case 'vpn':
    case 'readiness':
      return 'settings';
    default:
      return null;
  }
}
