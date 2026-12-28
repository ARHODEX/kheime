import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

type HomeSectionKind =
  | 'promo_slides'
  | 'genres'
  | 'top_tracks'
  | 'top_artists'
  | 'new_releases'
  | 'top_collections'
  | 'artist_albums'
  | 'my_playlists'
  | 'custom_genre'
  | 'custom_artist';

type HomeSectionConfig = {
  id: string;
  kind: HomeSectionKind;
  title: string;
  visible: boolean;
  customValue?: string;
};

type NavVisibilityConfig = {
  home: boolean;
  search: boolean;
  stats: boolean;
  explore: boolean;
  namayeh: boolean;
  mahfel: boolean;
};

const DEFAULT_SECTIONS: HomeSectionConfig[] = [
  { id: 'promo_slides', kind: 'promo_slides', title: 'اسلایدر پیشنهاد ویژه', visible: true },
  { id: 'genres', kind: 'genres', title: 'سبک‌ها', visible: true },
  { id: 'top_tracks', kind: 'top_tracks', title: 'برترین نواها', visible: true },
  { id: 'top_artists', kind: 'top_artists', title: 'برترین هنرمندان', visible: true },
  { id: 'new_releases', kind: 'new_releases', title: 'انتشارات جدید', visible: true },
  { id: 'top_collections', kind: 'top_collections', title: 'برترین گلچین‌ها', visible: true },
  { id: 'artist_albums', kind: 'artist_albums', title: 'آلبوم‌های مداحان', visible: true },
  { id: 'my_playlists', kind: 'my_playlists', title: 'پلی‌لیست‌های من', visible: true },
];

const NAV_ITEMS: Array<{ key: keyof NavVisibilityConfig; label: string; hint: string }> = [
  { key: 'home', label: 'خانه', hint: 'صفحه اصلی خیمه' },
  { key: 'search', label: 'جستجو', hint: 'جستجوی نواها، مداحان و شعر' },
  { key: 'stats', label: 'آمار و گزارش', hint: 'آمار شنیدن کاربر' },
  { key: 'explore', label: 'کاوش', hint: 'مرور دسته‌بندی‌ها و تازه‌ها' },
  { key: 'namayeh', label: 'نمایه‌ها (ویدیو)', hint: 'به‌صورت پیش‌فرض مخفی است' },
  { key: 'mahfel', label: 'محفل زنده', hint: 'اتاق‌های هم‌شنوی' },
];

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function AdminHomeExplorePanel({ adminFetch }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sections, setSections] = useState<HomeSectionConfig[]>(DEFAULT_SECTIONS);
  const [navVis, setNavVis] = useState<NavVisibilityConfig>({
    home: true,
    search: true,
    stats: true,
    explore: true,
    namayeh: false,
    mahfel: true,
  });

  const [customTitle, setCustomTitle] = useState('');
  const [customKind, setCustomKind] = useState<'custom_genre' | 'custom_artist'>('custom_genre');
  const [customValue, setCustomValue] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/home-explore/curation');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      const cur = data.curation || {};
      if (Array.isArray(cur.homeSections) && cur.homeSections.length) {
        setSections(cur.homeSections);
      }
      if (cur.navVisibility && typeof cur.navVisibility === 'object') {
        setNavVis({
          home: cur.navVisibility.home !== false,
          search: cur.navVisibility.search !== false,
          stats: cur.navVisibility.stats !== false,
          explore: cur.navVisibility.explore !== false,
          namayeh: cur.navVisibility.namayeh === true,
          mahfel: cur.navVisibility.mahfel !== false,
        });
      }
    } catch {
      toast.error('دریافت چیدمان صفحه اصلی ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const moveSection = (idx: number, dir: -1 | 1) => {
    setSections((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const addCustomSection = () => {
    const title = customTitle.trim();
    const val = customValue.trim();
    if (!title || !val) {
      toast.error('عنوان و مقدار بخش سفارشی را وارد کنید.');
      return;
    }
    const id = `custom_${Date.now().toString(36)}`;
    setSections((prev) => [
      ...prev,
      { id, kind: customKind, title, visible: true, customValue: val },
    ]);
    setCustomTitle('');
    setCustomValue('');
    toast.success('بخش سفارشی اضافه شد — برای اعمال، دکمه ذخیره را بزنید.');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/home-explore/curation', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          homeSections: sections,
          navVisibility: navVis,
        }),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('چیدمان صفحه اصلی و منوهای سایت ذخیره شد.');
    } catch {
      toast.error('ذخیره چیدمان ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="animate-spin text-teal-400" size={20} />
        در حال بارگذاری چیدمان صفحه اصلی…
      </div>
    );
  }

  return (
    <div className="space-y-6 font-sans max-w-4xl" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white">چیدمان صفحه اصلی و منوها</h2>
          <p className="text-xs text-slate-400 mt-1">
            ترتیب و نمایش بخش‌های صفحه اصلی، افزودن بخش‌های دلخواه و فعال/مخفی‌کردن منوها (از جمله نمایه‌ها) را مدیریت کنید.
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          ذخیره تغییرات
        </button>
      </div>

      {/* Home Sections Ordering */}
      <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-white">ترتیب و نمایش بخش‌های صفحه اصلی</h3>
          <button
            type="button"
            onClick={() => {
              setSections(DEFAULT_SECTIONS.map((x) => ({ ...x })));
              toast.message('ترتیب پیش‌فرض اعمال شد — برای ثبت نهایی ذخیره کنید.');
            }}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
          >
            <RotateCcw size={12} /> بازگردانی ترتیب پیش‌فرض
          </button>
        </div>

        <div className="divide-y divide-white/[0.05]">
          {sections.map((sec, idx) => {
            const isCustom = sec.kind === 'custom_genre' || sec.kind === 'custom_artist';
            return (
              <div
                key={sec.id}
                className={`px-4 py-3 flex flex-wrap items-center gap-3 ${!sec.visible ? 'opacity-55' : ''}`}
              >
                <span className="w-6 text-center text-xs font-black text-slate-500 tabular-nums shrink-0">
                  {(idx + 1).toLocaleString('fa-IR')}
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveSection(idx, -1)}
                    className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 disabled:opacity-30 cursor-pointer"
                    aria-label="بالا"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sections.length - 1}
                    onClick={() => moveSection(idx, 1)}
                    className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 disabled:opacity-30 cursor-pointer"
                    aria-label="پایین"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>

                <input
                  value={sec.title}
                  onChange={(e) =>
                    setSections((prev) =>
                      prev.map((item) => (item.id === sec.id ? { ...item, title: e.target.value } : item)),
                    )
                  }
                  className="flex-1 min-w-[160px] bg-black/30 border border-white/10 rounded-lg px-3 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-teal-400/60"
                />

                {sec.customValue ? (
                  <span className="text-[11px] text-teal-300 whitespace-nowrap">
                    {sec.kind === 'custom_genre' ? 'سبک' : 'مداح'}: {sec.customValue}
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={() =>
                    setSections((prev) =>
                      prev.map((item) => (item.id === sec.id ? { ...item, visible: !item.visible } : item)),
                    )
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    sec.visible
                      ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                      : 'bg-white/[0.06] text-slate-400 border border-white/10'
                  }`}
                >
                  {sec.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  {sec.visible ? 'نمایش' : 'مخفی'}
                </button>

                {isCustom ? (
                  <button
                    type="button"
                    onClick={() => setSections((prev) => prev.filter((item) => item.id !== sec.id))}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                    aria-label="حذف"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Add Custom Section */}
        <div className="p-4 border-t border-white/[0.06] bg-black/20 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <select
            value={customKind}
            onChange={(e) => setCustomKind(e.target.value as 'custom_genre' | 'custom_artist')}
            className="bg-black/35 border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
          >
            <option value="custom_genre">بخش سفارشی بر اساس سبک</option>
            <option value="custom_artist">بخش سفارشی بر اساس مداح</option>
          </select>
          <input
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="عنوان نمایشی بخش (مثلاً نواهای محرم)"
            className="flex-1 bg-black/35 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <input
            value={customValue}
            onChange={(e) => setCustomValue(e.target.value)}
            placeholder={customKind === 'custom_genre' ? 'نام دقیق سبک' : 'نام دقیق مداح'}
            className="flex-1 bg-black/35 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={addCustomSection}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <Plus size={14} /> افزودن بخش
          </button>
        </div>
      </section>

      {/* Nav Menu Visibility */}
      <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-3">
        <div>
          <h3 className="text-sm font-black text-white">نمایش بخش‌ها در منو و ناوبری سایت</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            هر گزینه را غیرفعال کنید در نوار کناری، منوی موبایل و دسترسی سریع پنهان می‌شود.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {NAV_ITEMS.map((item) => {
            const on = navVis[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setNavVis((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                className={`rounded-xl border p-3 text-right transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                  on
                    ? 'border-teal-500/35 bg-teal-500/[0.07]'
                    : 'border-white/[0.08] bg-black/25 opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">{item.label}</div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">{item.hint}</div>
                </div>
                <span className={`text-[11px] font-black shrink-0 ${on ? 'text-teal-300' : 'text-slate-500'}`}>
                  {on ? 'نمایش' : 'مخفی'}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
