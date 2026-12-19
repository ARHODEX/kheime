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
  type LucideIcon,
} from 'lucide-react';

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

export const ADMIN_WORKSPACES: AdminWorkspace[] = [
  {
    id: 'users-access',
    label: 'کاربران و دسترسی',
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
    ],
  },
  {
    id: 'artists-media',
    label: 'مداحان و نمایه‌ها',
    icon: BadgeCheck,
    defaultTab: 'artists',
    tabs: [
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
    ],
  },
  {
    id: 'catalog-hub',
    label: 'نوحه و مناجات',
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
        id: 'uploads',
        label: 'بارگذاری‌های کاربر',
        shortLabel: 'بارگذاری‌ها',
        description: 'بررسی، ویرایش و حذف نواهای ارسال‌شده توسط کاربران',
        icon: UploadCloud,
        keywords: 'uploads files آپلود',
      },
      {
        id: 'lyrics',
        label: 'مدیریت متون و شعر',
        shortLabel: 'شعر و متن',
        description: 'ویرایش، همگام‌سازی و بارگذاری گروهی متن نواها',
        icon: FileText,
        keywords: 'lyrics text lrc متن شعر',
      },
    ],
  },
  {
    id: 'playlists',
    label: 'پلی‌لیست‌ها',
    icon: ListMusic,
    defaultTab: 'suggestions',
    tabs: [
      {
        id: 'suggestions',
        label: 'پلی‌لیست‌ها',
        description: 'مدیریت پلی‌لیست‌های روزانه، پیشنهادهای ویژه و کش صفحهٔ اصلی',
        icon: ListMusic,
        keywords: 'playlists suggestions daily پلی‌لیست پیشنهاد',
      },
    ],
  },
  {
    id: 'storefront-seo',
    label: 'صفحهٔ اصلی و سئو',
    icon: Compass,
    defaultTab: 'home-explore',
    tabs: [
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
        id: 'donate',
        label: 'حمایت مالی',
        description: 'مدیریت وضعیت نمایش و لینک پرداخت حمایت مالی',
        icon: Coffee,
        keywords: 'donate support دونیت حمایت',
      },
    ],
  },
  {
    id: 'community-hub',
    label: 'گزارش‌ها و ارتباط',
    icon: MessageCircle,
    defaultTab: 'feedback',
    tabs: [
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
        id: 'notifications',
        label: 'اعلان‌ها',
        description: 'ارسال، ویرایش و بازارسال اعلان‌های درون‌برنامه و پوش',
        icon: Bell,
        keywords: 'notifications push alerts اعلان پیام',
      },
      {
        id: 'telpat',
        label: 'تِلپَت زنده',
        description: 'پایش اتاق‌های هم‌شنوی زنده و مدیریت تِلپَت',
        icon: Radio,
        keywords: 'telpat jam live room هم‌شنوی تلپت',
      },
    ],
  },
  {
    id: 'observability',
    label: 'آنالیز و پایش',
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
        id: 'capacity',
        label: 'ظرفیت زنده',
        description: 'اتصال‌های همزمان، حافظه و سلامت لحظه‌ای فرایند سرور',
        icon: Signal,
        keywords: 'capacity online sockets memory ظرفیت آنلاین',
      },
      {
        id: 'requests',
        label: 'درخواست‌های API',
        shortLabel: 'درخواست‌ها',
        description: 'آمار ۱۴ روزه ترافیک و پرتکرارترین مسیرهای API',
        icon: Activity,
        keywords: 'requests api traffic ترافیک',
      },
      {
        id: 'monitoring',
        label: 'نظارت سرور',
        description: 'بار پردازنده، حافظه، دیسک، شبکه و فرایندهای پرمصرف',
        icon: Cpu,
        keywords: 'monitoring cpu ram disk شبکه سرور',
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
      {
        id: 'readiness',
        label: 'آمادگی راه‌اندازی',
        shortLabel: 'آمادگی',
        description: 'بررسی تنظیمات production و بازسازی ایندکس موسیقی',
        icon: CheckCircle2,
        keywords: 'readiness production checklist reindex ایندکس',
      },
    ],
  },
  {
    id: 'system-settings',
    label: 'تنظیمات و بکاپ',
    icon: Settings,
    defaultTab: 'settings',
    tabs: [
      {
        id: 'settings',
        label: 'تنظیمات سیستم',
        shortLabel: 'تنظیمات',
        description: 'رمز فایل‌منیجر، پیش‌ثبت‌نام سریع و راهنمای امنیتی',
        icon: Settings,
        keywords: 'settings config fm password تنظیمات',
      },
      {
        id: 'backup',
        label: 'بکاپ دیتابیس',
        shortLabel: 'بکاپ',
        description: 'تهیه و مدیریت پشتیبان پایگاه داده',
        icon: Archive,
        keywords: 'backup database restore بکاپ پشتیبان',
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
];

export function getVisibleWorkspaces(adminRole: 'owner' | 'limited' | null): AdminWorkspace[] {
  return ADMIN_WORKSPACES.map((ws) => ({
    ...ws,
    tabs: ws.tabs.filter((t) => !t.ownerOnly || adminRole === 'owner'),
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
  // Fallback lookup across all workspaces (e.g., owner-only tab before role resolves)
  for (const ws of ADMIN_WORKSPACES) {
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (tab) return { workspace: ws, tab };
  }
  return null;
}

export const ALL_VALID_ADMIN_TABS = new Set<string>(
  ADMIN_WORKSPACES.flatMap((ws) => ws.tabs.map((t) => t.id)),
);
