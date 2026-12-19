import React, { useCallback, useEffect, useState } from 'react';
import { GripVertical, Loader2, Plus, Save, Search, Trash2, User } from 'lucide-react';
import { toast } from 'sonner';
import type { FeaturedArtistRef } from '../../../lib/services/homeExploreCuration';

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

type SearchArtistHit = {
  kind: 'username';
  username: string;
  displayName: string;
  trackCount: number;
  image: string | null;
  verified?: boolean;
};

export function AdminHomeExplorePanel({ adminFetch }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [featured, setFeatured] = useState<FeaturedArtistRef[]>([]);

  const [artistQ, setArtistQ] = useState('');
  const [artistHits, setArtistHits] = useState<SearchArtistHit[]>([]);
  const [artistSearching, setArtistSearching] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/home-explore/curation');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      setFeatured(data.curation?.featuredArtists || []);
    } catch {
      toast.error('بارگذاری تنظیمات کاوش ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = window.setTimeout(async () => {
      setArtistSearching(true);
      try {
        const params = new URLSearchParams();
        if (artistQ.trim()) params.set('q', artistQ.trim());
        const res = await adminFetch(`/api/admin/home-explore/search-artists?${params}`);
        if (!res.ok) return;
        const data = await res.json();
        const verifiedOnly: SearchArtistHit[] = (data.verified || []).map(
          (v: SearchArtistHit) => ({
            kind: 'username' as const,
            username: v.username,
            displayName: v.displayName,
            trackCount: v.trackCount,
            image: v.image,
            verified: true,
          }),
        );
        setArtistHits(verifiedOnly);
      } finally {
        setArtistSearching(false);
      }
    }, 320);
    return () => window.clearTimeout(t);
  }, [artistQ, adminFetch]);

  const save = async () => {
    setSaving(true);
    try {
      const curRes = await adminFetch('/api/admin/home-explore/curation');
      const curData = await curRes.json();
      const curation = curData.curation || {};
      const res = await adminFetch('/api/admin/home-explore/curation', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          featuredArtists: featured,
          newReleases: [],
          catalogArtistAliases: curation.catalogArtistAliases || {},
        }),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('تنظیمات کاوش ذخیره شد');
      await load();
    } catch {
      toast.error('ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const addFeatured = (hit: SearchArtistHit) => {
    const ref: FeaturedArtistRef = { kind: 'username', username: hit.username };
    if (featured.some((f) => f.kind === 'username' && f.username === hit.username)) {
      toast.message('این هنرمند قبلاً اضافه شده');
      return;
    }
    setFeatured((prev) => [...prev, ref]);
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-teal-400" size={32} />
      </div>
    );
  }

  return (
    <div className="space-y-8 font-sans" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white">کاوش · صفحهٔ اصلی</h2>
          <p className="text-xs text-slate-400 mt-1">
            تنها هنرمندان تأییدشدهٔ رسمی بدون تکرار در بخش «هنرمندان پرطرفدار» نمایش داده می‌شوند. بخش «انتشارهای جدید» خودکار از آخرین نواهای آپلودشده پر می‌شود.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold text-sm disabled:opacity-50"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          ذخیره
        </button>
      </div>

      <section className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/10 p-4 space-y-3 max-w-2xl">
        <h3 className="text-sm font-black text-[var(--kh-accent-hover)]">هنرمندان پرطرفدار (فقط تأییدشده رسمی)</h3>
        <div className="relative">
          <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={artistQ}
            onChange={(e) => setArtistQ(e.target.value)}
            placeholder="جستجوی هنرمند تأییدشده…"
            className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl pr-10 pl-3 py-2 text-sm text-white"
          />
        </div>
        {artistSearching ? (
          <p className="text-xs text-slate-500 text-center py-2">در حال جستجو…</p>
        ) : artistHits.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-4">هنرمند تأییدشده‌ای با این جستجو یافت نشد</p>
        ) : (
          <ul className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
            {artistHits.map((hit) => (
              <li key={hit.username}>
                <button
                  type="button"
                  onClick={() => addFeatured(hit)}
                  className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-white/5 text-right"
                >
                  <div className="w-9 h-9 rounded-full bg-[var(--adm-bg-surface-2)] overflow-hidden shrink-0 flex items-center justify-center">
                    {hit.image ? (
                      <img src={hit.image} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <User size={16} className="text-slate-500" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold truncate text-[var(--kh-accent-ink)]">{hit.displayName}</div>
                    <div className="text-[11px] text-slate-400 truncate" dir="ltr">@{hit.username} · {hit.trackCount} نوا</div>
                  </div>
                  <Plus size={16} className="text-teal-400 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <ul className="space-y-2">
          {featured.map((f, i) => (
            <li
              key={f.kind === 'username' ? f.username : f.name}
              className="flex items-center gap-2 p-2 rounded-xl bg-black/20 border border-white/5"
            >
              <GripVertical size={14} className="text-slate-600 shrink-0" />
              <span className="flex-1 text-sm font-bold truncate">
                {f.kind === 'username' ? `@${f.username}` : f.name}
              </span>
              <button
                type="button"
                onClick={() => setFeatured((prev) => prev.filter((_, j) => j !== i))}
                className="p-1.5 text-red-300 hover:bg-red-500/10 rounded-lg"
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
          {featured.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">هنوز هنرمندی انتخاب نشده</p>
          ) : null}
        </ul>
      </section>

      <section className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-accent)] bg-teal-500/5 p-4 text-sm text-slate-300 max-w-2xl">
        <p className="font-bold text-teal-200 mb-1">انتشارهای جدید (خودکار)</p>
        <p className="text-xs leading-relaxed text-slate-400">
          ۲۰ نوای آخر در کاوش به‌صورت اسکرول افقی و با زدن «همه» لیست سیستمی «۵۰ نوا جدید آپلود شده» باز می‌شود.
          این لیست در کتابخانهٔ کاربر هم نمایش داده می‌شود و قابل حذف نیست.
        </p>
      </section>
    </div>
  );
}
