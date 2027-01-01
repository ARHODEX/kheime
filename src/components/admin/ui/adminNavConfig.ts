import {
  Users,
  BadgeCheck,
  Music,
  ListMusic,
  Compass,
  MessageCircle,
  BarChart2,
  Settings,
  Shield,
  Clapperboard,
  UploadCloud,
  FileText,
  ImagePlus,
  Globe,
  Coffee,
  Bell,
  Radio,
  Flag,
  Signal,
  Activity,
  AlertTriangle,
  History,
  CheckCircle2,
  Archive,
  Key,
  Cpu,
  LayoutDashboard,
  Bot,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { tabToPanelPermission, type AdminPermissions } from '../../../../lib/utils/adminPermissions';

export type AdminTabId =
  | 'users'
  | 'artists'
  | 'namayeh'
  | 'home-explore'
  | 'home-promo'
  | 'donate'
  | 'capacity'
  | 'readiness'
  | 'analytics'
  | 'requests'
  | 'incidents'
  | 'activity'
  | 'monitoring'
  | 'backup'
  | 'user-reports'
  | 'settings'
  | 'referrals'
  | 'notifications'
  | 'uploads'
  | 'feedback'
  | 'suggestions'
  | 'music-catalog'
  | 'lyrics'
  | 'seo'
  | 'telpat'
  | 'telegram-bot'
  | 'eitaa-bot'
  | 'khimeban'
  | 'ai-settings'
  | 'integrations'
  | 'vpn'
  | 'admins';

export interface AdminNavTab {
  id: AdminTabId;
  label: string;
  shortLabel?: string;
  description: string;
  icon: LucideIcon;
  ownerOnly?: boolean;
  keywords?: string;
}

export interface AdminWorkspace {
  id: string;
  label: string;
  icon: LucideIcon;
  defaultTab: AdminTabId;
  tabs: AdminNavTab[];
}

/**
 * 7-workspace hierarchical Admin Information Architecture preserving all 26 existing tab IDs & deep links.
 */
export const ADMIN_WORKSPACES: AdminWorkspace[] = [
  {
    id: 'overview',
    label: 'نمای کلی',
    icon: LayoutDashboard,
    defaultTab: 'readiness',
    tabs: [
      {
        id: 'readiness',
        label: 'آمادگی راه‌اندازی',
        shortLabel: 'آمادگی',
        description: 'بررسی تنظیمات production و بازسازی ایندکس موسیقی',
        icon: CheckCircle2,
        keywords: 'readiness production checklist reindex ایندکس نمای کلی',
      },
      {
        id: 'capacity',
        label: 'ظرفیت زنده',
        description: 'اتصال‌های همزمان، حافظه و سلامت لحظه‌ای فرایند سرور',
        icon: Signal,
        keywords: 'capacity online sockets memory ظرفیت آنلاین',
      },
    ],
  },
  {
    id: 'users-community',
    label: 'کاربران و جامعه',
    icon: Users,
    defaultTab: 'users',
    tabs: [
      {
        id: 'users',
        label: 'کاربران',
        description: 'مدیریت حساب‌های کاربری، جستجو، مسدودسازی و پیش‌ثبت‌نام',
        icon: Users,
        keywords: 'users members accounts پیش‌ثبت‌نام',
      },
      {
        id: 'admins',
        label: 'نقش‌های مدیر و امنیت',
        shortLabel: 'مدیران و امنیت',
        description: 'حساب‌های مدیر محدود، تغییر رمز مالک، ۲FA و نشست‌های فعال',
        icon: Shield,
        ownerOnly: true,
        keywords: 'admins security 2fa sessions owner امنیت',
      },
      {
        id: 'feedback',
        label: 'بازخوردها',
        description: 'مطالعه و مدیریت پیام‌های ارسال‌شده از کاربران',
        icon: MessageCircle,
        keywords: 'feedback messages بازخورد پیام',
      },
      {
        id: 'user-reports',
        label: 'گزارش‌های کاربران',
        shortLabel: 'گزارش‌ها',
        description: 'رسیدگی به گزارش‌های تخلف و محتوای ارسالی',
        icon: Flag,
        keywords: 'reports abuse تخلف گزارش',
      },
      {
        id: 'referrals',
        label: 'کد معرفی',
        description: 'وضعیت ماژول کد معرفی (در نسخه فعلی غیرفعال)',
        icon: Key,
        keywords: 'referrals invite code معرفی دعوت',
      },
    ],
  },
  {
    id: 'content',
    label: 'محتوا',
    icon: Music,
    defaultTab: 'music-catalog',
    tabs: [
      {
        id: 'music-catalog',
        label: 'کتابخانه نواها و سبک‌ها',
        shortLabel: 'کتابخانه نواها',
        description: 'مدیریت فایل‌های صوتی، کاور، سبک‌ها و نام‌های مستعار مداحان',
        icon: Music,
        keywords: 'catalog tracks music genres نوا نوحه سبک',
      },
      {
        id: 'artists',
        label: 'آرتیست‌ها و مدیران',
        shortLabel: 'آرتیست‌ها',
        description: 'مدیریت پروفایل مداحان، تیک تأیید و دسترسی مدیران',
        icon: BadgeCheck,
        keywords: 'artists managers مداحان مدیران',
      },
      {
        id: 'namayeh',
        label: 'نمایه‌ها (ویدیو)',
        shortLabel: 'نمایه‌ها',
        description: 'مدیریت ویدیوهای کوتاه و خوراک نمایه',
        icon: Clapperboard,
        keywords: 'namayeh video reels ویدیو',
      },
      {
        id: 'suggestions',
        label: 'پلی‌لیست‌ها',
        description: 'مدیریت پلی‌لیست‌های روزانه، پیشنهادهای ویژه و کش صفحهٔ اصلی',
        icon: ListMusic,
        keywords: 'playlists suggestions daily پلی‌لیست پیشنهاد',
      },
      {
        id: 'uploads',
        label: 'بارگذاری‌های کاربر',
        shortLabel: 'بارگذاری‌ها',
        description: 'بررسی، ویرایش و حذف نواهای ارسال‌شده توسط کاربران',
        icon: UploadCloud,
        keywords: 'uploads files آپلود',
      },
      {
        id: 'lyrics',
        label: 'مدیریت متون و استودیو AI',
        shortLabel: 'شعر و متن',
        description: 'استودیو هوشمند استخراج متن از صوت با Gemini، همگام‌سازی و بارگذاری گروهی',
        icon: FileText,
        keywords: 'lyrics text lrc ai studio gemini sync استودیو هوشمند متن شعر تایم‌کد',
      },
    ],
  },
  {
    id: 'analytics-insights',
    label: 'آنالیز و بینش',
    icon: BarChart2,
    defaultTab: 'analytics',
    tabs: [
      {
        id: 'analytics',
        label: 'آنالیز و بازدید',
        shortLabel: 'آنالیز',
        description: 'آمار رشد شنوندگان، پخش‌ها و لاگ IP بازدید',
        icon: BarChart2,
        keywords: 'analytics visits stats آمار بازدید',
      },
      {
        id: 'requests',
        label: 'درخواست‌های API',
        shortLabel: 'درخواست‌ها',
        description: 'آمار ۱۴ روزه ترافیک و پرتکرارترین مسیرهای API',
        icon: Activity,
        keywords: 'requests api traffic ترافیک',
      },
    ],
  },
  {
    id: 'realtime',
    label: 'سرویس‌های زنده',
    icon: Radio,
    defaultTab: 'telpat',
    tabs: [
      {
        id: 'telpat',
        label: 'مرکز کنترل محفل',
        shortLabel: 'محفل زنده',
        description: 'مدیریت اتاق‌های زنده، کلید سراسری و دسترسی کاربران محفل',
        icon: Radio,
        keywords: 'mahfel telpat jam live room هم‌شنوی محفل کنترل',
      },
      {
        id: 'notifications',
        label: 'اعلان‌ها',
        description: 'ارسال، ویرایش و بازارسال اعلان‌های درون‌برنامه و پوش',
        icon: Bell,
        keywords: 'notifications push alerts اعلان پیام',
      },
    ],
  },
  {
    id: 'system-ops',
    label: 'سیستم و عملیات',
    icon: Cpu,
    defaultTab: 'monitoring',
    tabs: [
      {
        id: 'monitoring',
        label: 'نظارت سرور',
        description: 'بار پردازنده، حافظه، دیسک، شبکه و فرایندهای پرمصرف',
        icon: Cpu,
        keywords: 'monitoring cpu ram disk شبکه سرور',
      },
      {
        id: 'backup',
        label: 'بکاپ و بازیابی',
        shortLabel: 'بکاپ',
        description: 'پلتفرم پشتیبان‌گیری رمزنگاری‌شده، زمان‌بندی و بازیابی کنترل‌شده',
        icon: Archive,
        keywords: 'backup database restore encrypted بکاپ پشتیبان بازیابی',
      },
      {
        id: 'telegram-bot',
        label: 'ربات تلگرام',
        shortLabel: 'ربات تلگرام',
        description: 'بکاپ خودکار به کانال، آپلودر هوشمند موزیک با هشتگ و هشدار منابع سرور',
        icon: Bot,
        keywords: 'telegram bot backup uploader status cpu ram تلگرام ربات',
      },
      {
        id: 'eitaa-bot',
        label: 'ربات ایتا',
        shortLabel: 'ربات ایتا',
        description: 'مدیریت توکن، نام برنامک، پشتیبانی، ورود خودکار، ارسال پیام و کاربران ایتا',
        icon: Bot,
        keywords: 'eitaa bot miniapp token support channel ایتا ربات برنامک',
      },
      {
        id: 'khimeban',
        label: 'خیمه‌بان (دستیار AI)',
        shortLabel: 'خیمه‌بان',
        description: 'دستیار مستقل عملیات، سئو، رشد، CRM و دژبان امنیتی مبتنی بر داده‌های واقعی خیمه',
        icon: Sparkles,
        keywords: 'khimeban ai assistant devops seo crm security خیمه‌بان دستیار هوش مصنوعی دژبان امنیت',
      },
      {
        id: 'incidents',
        label: 'حوادث',
        description: 'ثبت خطاهای مهم سرور و promiseهای مدیریت‌نشده',
        icon: AlertTriangle,
        keywords: 'incidents errors crash خطا حادثه',
      },
      {
        id: 'activity',
        label: 'گزارش فعالیت‌ها',
        shortLabel: 'فعالیت‌ها',
        description: 'رویدادهای فایل‌منیجر و خروجی JSON لاگ‌ها',
        icon: History,
        keywords: 'activity logs file manager لاگ فعالیت',
      },
    ],
  },
  {
    id: 'settings-group',
    label: 'تنظیمات و ویترین',
    icon: Settings,
    defaultTab: 'settings',
    tabs: [
      {
        id: 'settings',
        label: 'تنظیمات سیستم',
        shortLabel: 'تنظیمات',
        description: 'لینک مستقیم اپلیکیشن (.well-known)، لینک‌های منو/فوتر/دانلود، رمز فایل‌منیجر و پیش‌ثبت‌نام سریع',
        icon: Settings,
        keywords: 'settings config fm password deep links assetlinks apple-app-site-association sha256 android ios footer drawer download bazaar myket apk تنظیمات لینک مستقیم اثر انگشت فوتر منو کافه‌بازار مایکت دانلود',
      },
      {
        id: 'home-explore',
        label: 'کاوش و خانه',
        description: 'چیدمان بخش کاوش و دسته‌های صفحهٔ اصلی',
        icon: Compass,
        keywords: 'explore home discover کاوش خانه',
      },
      {
        id: 'home-promo',
        label: 'اسلایدر ویژه',
        description: 'مدیریت اسلایدها و بنرهای پیشنهادی صفحهٔ اصلی',
        icon: ImagePlus,
        keywords: 'promo slider banner بنر اسلایدر',
      },
      {
        id: 'seo',
        label: 'سئو و گوگل',
        description: 'متاتگ‌ها، ایندکس‌سازی و ساختار جستجوی گوگل',
        icon: Globe,
        keywords: 'seo google sitemap robots متا سئو',
      },
      {
        id: 'ai-settings',
        label: 'هوش مصنوعی (Gemini)',
        shortLabel: 'هوش مصنوعی',
        description: 'مدیریت مدل، کش، پایش مصرف API و اسکن دوزبانه‌سازی (تشخیص انگلیسی فیک، پلی‌لیست‌ها و نام‌ها)',
        icon: Sparkles,
        keywords: 'gemini ai model usage timeout cache quota bilingual english persian translate هوش مصنوعی جمنای مدل مصرف api ترجمه دوزبانه انگلیسی فیک',
      },
      {
        id: 'integrations',
        label: 'پیکربندی و کلیدهای API',
        shortLabel: 'کلیدهای API',
        description: 'کدهای سرچ کنسول، آنالیتیکس، کلیدهای پوش، ایمیل، درگاه حمایت و دامنه بکاپ',
        icon: Key,
        keywords: 'api keys tokens search console google analytics vapid fcm smtp پیکربندی کلید توکن',
      },
      {
        id: 'vpn',
        label: 'VPN و پراکسی خروجی',
        shortLabel: 'VPN',
        description: 'مدیریت امن کانفیگ‌های VLESS / VMess / Trojan / Shadowsocks، تست پینگ واقعی TCP و مسیردهی خروجی سرور',
        icon: Shield,
        keywords: 'vpn xray vless vmess trojan shadowsocks proxy ping فیلترشکن پراکسی پینگ',
      },
      {
        id: 'donate',
        label: 'حمایت مالی',
        description: 'مدیریت وضعیت نمایش و لینک پرداخت حمایت مالی',
        icon: Coffee,
        keywords: 'donate support دونیت حمایت',
      },
    ],
  },
];

export function getVisibleWorkspaces(
  adminRole: 'owner' | 'limited' | null,
  adminPermissions?: AdminPermissions | null,
): AdminWorkspace[] {
  return ADMIN_WORKSPACES.map((ws) => ({
    ...ws,
    tabs: ws.tabs.filter((t) => {
      if (t.ownerOnly && adminRole !== 'owner') return false;
      if (adminRole === 'limited' && adminPermissions?.panel) {
        const permKey = tabToPanelPermission(t.id);
        if (permKey && adminPermissions.panel[permKey] === false) return false;
      }
      return true;
    }),
  })).filter((ws) => ws.tabs.length > 0);
}

export function findAdminTabMeta(
  tabId: string,
  adminRole: 'owner' | 'limited' | null,
): { workspace: AdminWorkspace; tab: AdminNavTab } | null {
  for (const ws of getVisibleWorkspaces(adminRole)) {
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (tab) return { workspace: ws, tab };
  }
  for (const ws of ADMIN_WORKSPACES) {
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (tab) return { workspace: ws, tab };
  }
  return null;
}

export const ALL_VALID_ADMIN_TABS = new Set<string>(
  ADMIN_WORKSPACES.flatMap((ws) => ws.tabs.map((t) => t.id)),
);
