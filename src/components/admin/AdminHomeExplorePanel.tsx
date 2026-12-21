import React from 'react';
import { BarChart3, Sparkles } from 'lucide-react';

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function AdminHomeExplorePanel(_props: Props) {
  return (
    <div className="space-y-6 font-sans max-w-2xl" dir="rtl">
      <div>
        <h2 className="text-xl font-black text-white">کاوش · صفحهٔ اصلی</h2>
        <p className="text-xs text-slate-400 mt-1">
          هر دو بخش «هنرمندان پرطرفدار» و «انتشارهای جدید» اکنون به‌صورت تمام‌خودکار و بر اساس داده‌های واقعی پخش و آپلود مدیریت می‌شوند.
        </p>
      </div>

      <section className="rounded-[var(--kh-radius-lg)] border border-teal-500/30 bg-teal-500/5 p-5 space-y-2">
        <div className="flex items-center gap-2 text-teal-200 font-bold text-sm">
          <BarChart3 size={18} className="shrink-0" />
          هنرمندان پرطرفدار (رتبه‌بندی خودکار بر اساس تعداد پخش)
        </div>
        <p className="text-xs leading-relaxed text-slate-300">
          چیدمان و ترتیب نمایش هنرمندان در بخش «هنرمندان پرطرفدار» صفحه اصلی دیگر نیازی به انتخاب دستی ندارد و به‌صورت خودکار بر اساس مجموع تعداد پخش واقعی نواهای هر هنرمند (بیشترین پخش در رتبه اول) مرتب می‌شود.
        </p>
        <p className="text-[11px] leading-relaxed text-slate-400">
          در صورت تساوی تعداد پخش بین دو هنرمند، تعداد آثار منتشرشده و سپس ترتیب الفبایی ملاک قرار می‌گیرد.
        </p>
      </section>

      <section className="rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-elevated)] p-5 space-y-2">
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <Sparkles size={18} className="text-teal-300 shrink-0" />
          انتشارهای جدید (خودکار)
        </div>
        <p className="text-xs leading-relaxed text-slate-400">
          ۲۰ نوای آخر در کاوش به‌صورت اسکرول افقی و با زدن «همه» لیست سیستمی «۵۰ نوا جدید آپلود شده» باز می‌شود. این لیست در کتابخانهٔ کاربر هم نمایش داده می‌شود و قابل حذف نیست.
        </p>
      </section>
    </div>
  );
}
