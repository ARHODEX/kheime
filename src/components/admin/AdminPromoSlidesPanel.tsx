import React, { useCallback, useEffect, useState } from 'react';
import { ImagePlus, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

type PromoSlide = {
  id: string;
  title: string;
  titleEn?: string;
  imagePath: string | null;
  redirectUrl: string;
  enabled: boolean;
  order: number;
};

type PromoConfig = {
  autoplayEnabled: boolean;
  autoplayIntervalMs: number;
  promoSlotCount: number;
  slides: PromoSlide[];
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

function newSlideId() {
  return `promo-${Date.now().toString(36)}`;
}

export function AdminPromoSlidesPanel({ adminFetch }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [config, setConfig] = useState<PromoConfig>({
    autoplayEnabled: true,
    autoplayIntervalMs: 6000,
    promoSlotCount: 2,
    slides: [],
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/home-promo/config');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      const c = data.config || {};
      setConfig({
        autoplayEnabled: c.autoplayEnabled !== false,
        autoplayIntervalMs: Number(c.autoplayIntervalMs) || 6000,
        promoSlotCount: Number(c.promoSlotCount) ?? 2,
        slides: Array.isArray(c.slides) ? c.slides : [],
      });
    } catch {
      toast.error('بارگذاری تنظیمات اسلایدر تبلیغات ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/home-promo/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('تنظیمات اسلایدر ذخیره شد');
      void load();
    } catch {
      toast.error('ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const uploadBanner = async (slideId: string, file: File) => {
    setUploadingId(slideId);
    try {
      const fd = new FormData();
      fd.append('banner', file);
      const res = await adminFetch(`/api/admin/home-promo/slides/${encodeURIComponent(slideId)}/banner`, {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) throw new Error('upload_failed');
      const data = await res.json();
      setConfig((prev) => ({
        ...prev,
        slides: prev.slides.map((s) =>
          s.id === slideId ? { ...s, imagePath: data.imagePath || s.imagePath } : s,
        ),
      }));
      toast.success('بنر آپلود شد — ذخیره را فراموش نکنید');
    } catch {
      toast.error('آپلود بنر ناموفق بود');
    } finally {
      setUploadingId(null);
    }
  };

  const removeBanner = async (slideId: string) => {
    try {
      const res = await adminFetch(`/api/admin/home-promo/slides/${encodeURIComponent(slideId)}/banner`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('delete_failed');
      setConfig((prev) => ({
        ...prev,
        slides: prev.slides.map((s) => (s.id === slideId ? { ...s, imagePath: null } : s)),
      }));
      toast.success('بنر حذف شد');
    } catch {
      toast.error('حذف بنر ناموفق بود');
    }
  };

  const addSlide = () => {
    const id = newSlideId();
    setConfig((prev) => ({
      ...prev,
      slides: [
        ...prev.slides,
        { id, title: '', imagePath: null, redirectUrl: '', enabled: true, order: prev.slides.length },
      ],
    }));
  };

  const removeSlide = (id: string) => {
    setConfig((prev) => ({ ...prev, slides: prev.slides.filter((s) => s.id !== id) }));
  };

  const updateSlide = (id: string, patch: Partial<PromoSlide>) => {
    setConfig((prev) => ({
      ...prev,
      slides: prev.slides.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-teal-400" size={32} />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl" dir="rtl">
      <div>
        <h2 className="text-xl font-black text-white">اسلایدر «پیشنهاد ویژه»</h2>
        <p className="text-sm text-slate-400 mt-1 leading-relaxed">
          کارت «پیشنهاد ویژه» همیشه اسلاید اول است. بنرهای تبلیغاتی در اسلایدهای بعدی نمایش داده می‌شوند.
        </p>
      </div>

      <div className="rounded-[var(--kh-radius-lg)] border border-white/10 bg-white/[0.03] p-4 space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-xs font-bold text-slate-400">تعداد کارت تبلیغاتی (۰–۶)</span>
            <input
              type="number"
              min={0}
              max={6}
              value={config.promoSlotCount}
              onChange={(e) =>
                setConfig((p) => ({
                  ...p,
                  promoSlotCount: Math.min(6, Math.max(0, Number(e.target.value) || 0)),
                }))
              }
              className="mt-1 w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-slate-400">فاصله سوئیچ خودکار (میلی‌ثانیه)</span>
            <input
              type="number"
              min={3000}
              max={60000}
              step={500}
              value={config.autoplayIntervalMs}
              onChange={(e) =>
                setConfig((p) => ({ ...p, autoplayIntervalMs: Math.max(3000, Number(e.target.value) || 6000) }))
              }
              className="mt-1 w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm"
            />
          </label>
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={config.autoplayEnabled}
            onChange={(e) => setConfig((p) => ({ ...p, autoplayEnabled: e.target.checked }))}
            className="rounded"
          />
          <span className="text-sm font-bold text-white">سوئیچ خودکار اسلایدها</span>
        </label>
      </div>

      <div className="space-y-3">
        {config.slides.map((slide) => (
          <div key={slide.id} className="rounded-[var(--kh-radius-lg)] border border-white/10 bg-black/30 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={slide.enabled}
                  onChange={(e) => updateSlide(slide.id, { enabled: e.target.checked })}
                />
                <span className="font-bold text-white">فعال</span>
              </label>
              <button
                type="button"
                onClick={() => removeSlide(slide.id)}
                className="p-2 rounded-lg text-red-400 hover:bg-red-500/10"
                aria-label="حذف اسلاید"
              >
                <Trash2 size={16} />
              </button>
            </div>
            <input
              type="text"
              placeholder="عنوان فارسی (اختیاری)"
              value={slide.title}
              onChange={(e) => updateSlide(slide.id, { title: e.target.value })}
              className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="English title (optional)"
              value={slide.titleEn || ''}
              onChange={(e) => updateSlide(slide.id, { titleEn: e.target.value })}
              className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm ltr text-left"
              dir="ltr"
            />
            <input
              type="url"
              placeholder="لینک هدایت (https://… یا /artist/…)"
              value={slide.redirectUrl}
              onChange={(e) => updateSlide(slide.id, { redirectUrl: e.target.value })}
              className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm ltr text-left"
              dir="ltr"
            />
            <div className="flex items-center gap-3 flex-wrap">
              {slide.imagePath ? (
                <img
                  src={`/api/cover?file=${encodeURIComponent(slide.imagePath)}`}
                  alt=""
                  className="w-24 h-24 rounded-xl object-cover border border-white/10"
                />
              ) : (
                <div className="w-24 h-24 rounded-xl border border-dashed border-white/20 flex items-center justify-center text-slate-500 text-xs">
                  بدون بنر
                </div>
              )}
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-teal-600/20 text-teal-200 text-xs font-bold cursor-pointer hover:bg-teal-600/30">
                {uploadingId === slide.id ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ImagePlus size={14} />
                )}
                آپلود بنر
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadBanner(slide.id, f);
                    e.target.value = '';
                  }}
                />
              </label>
              {slide.imagePath ? (
                <button
                  type="button"
                  onClick={() => void removeBanner(slide.id)}
                  className="text-xs text-red-400 font-bold"
                >
                  حذف تصویر
                </button>
              ) : null}
            </div>
            <p className="text-[10px] text-slate-500 font-mono ltr text-left" dir="ltr">
              id: {slide.id}
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={addSlide}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-sm font-bold hover:bg-white/10"
        >
          <Plus size={16} /> افزودن بنر
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-black hover:bg-teal-500 disabled:opacity-50"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          ذخیره تنظیمات
        </button>
      </div>
    </div>
  );
}
