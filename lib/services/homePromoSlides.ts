import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export const HOME_PROMO_DOC_ID = 'home_promo_slides';
export const HOME_PROMO_MEDIA_DIR = 'PromoSlides';

export type PromoRedirectType = 'internal' | 'external' | 'none';

export type HomePromoSlide = {
  id: string;
  title: string;
  titleEn?: string;
  imagePath: string | null;
  redirectUrl: string;
  enabled: boolean;
  order: number;
  startAt?: number | null;
  endAt?: number | null;
};

export type HomePromoSlidesDoc = {
  version: 1;
  updatedAt: number;
  autoplayEnabled: boolean;
  autoplayIntervalMs: number;
  /** How many promo banner slots to expose on home (0–6). Does not include the «پیشنهاد ویژه» card. */
  promoSlotCount: number;
  slides: HomePromoSlide[];
};

const DEFAULT_DOC = (): HomePromoSlidesDoc => ({
  version: 1,
  updatedAt: 0,
  autoplayEnabled: true,
  autoplayIntervalMs: 6000,
  promoSlotCount: 2,
  slides: [],
});

export function sanitizePromoRedirectUrl(raw: unknown): string {
  const s = String(raw || '').trim().slice(0, 1024);
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject non-URL/unsafe schemes (javascript:, data:, vbscript:, etc.)
  }
  return '';
}

export function detectPromoRedirectType(safeUrl: string): PromoRedirectType {
  if (!safeUrl) return 'none';
  if (safeUrl.startsWith('/')) return 'internal';
  return 'external';
}

export function normalizeOptionalTimestamp(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? Math.floor(val) : null;
  }
  const str = String(val).trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

export function isPromoSlideActiveAt(slide: HomePromoSlide, nowMs = Date.now()): boolean {
  if (!slide.enabled || !slide.imagePath) return false;
  const startAt = normalizeOptionalTimestamp(slide.startAt);
  const endAt = normalizeOptionalTimestamp(slide.endAt);
  if (startAt !== null && nowMs < startAt) return false;
  if (endAt !== null && nowMs > endAt) return false;
  return true;
}

export async function loadHomePromoSlidesDoc(store: MontiboxDataStore): Promise<HomePromoSlidesDoc> {
  const raw = await store.loadAppDocument<Partial<HomePromoSlidesDoc>>(HOME_PROMO_DOC_ID);
  if (!raw || raw.version !== 1) return DEFAULT_DOC();
  const slides = Array.isArray(raw.slides)
    ? raw.slides
        .filter((s) => s && typeof s === 'object' && String((s as HomePromoSlide).id || '').trim())
        .map((s) => {
          const item = s as HomePromoSlide;
          const titleEn = item.titleEn ? String(item.titleEn).trim().slice(0, 180) : '';
          return {
            id: String(item.id).trim(),
            title: String(item.title || '').trim().slice(0, 180),
            ...(titleEn ? { titleEn } : {}),
            imagePath: item.imagePath ? String(item.imagePath) : null,
            redirectUrl: sanitizePromoRedirectUrl(item.redirectUrl),
            enabled: item.enabled !== false,
            order: Number(item.order) || 0,
            startAt: normalizeOptionalTimestamp(item.startAt),
            endAt: normalizeOptionalTimestamp(item.endAt),
          };
        })
    : [];
  slides.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt) || 0,
    autoplayEnabled: raw.autoplayEnabled !== false,
    autoplayIntervalMs: clampInterval(raw.autoplayIntervalMs),
    promoSlotCount: clampSlotCount(raw.promoSlotCount),
    slides,
  };
}

export async function saveHomePromoSlidesDoc(store: MontiboxDataStore, doc: HomePromoSlidesDoc): Promise<void> {
  doc.updatedAt = Date.now();
  doc.autoplayIntervalMs = clampInterval(doc.autoplayIntervalMs);
  doc.promoSlotCount = clampSlotCount(doc.promoSlotCount);
  doc.slides = [...doc.slides].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  await store.saveAppDocument(HOME_PROMO_DOC_ID, doc);
}

function clampInterval(ms: unknown): number {
  const n = Number(ms);
  if (!Number.isFinite(n)) return 6000;
  return Math.min(60000, Math.max(3000, Math.floor(n)));
}

function clampSlotCount(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 2;
  return Math.min(6, Math.max(0, Math.floor(v)));
}

export function promoSlideImageUrl(slide: HomePromoSlide, version?: number): string | null {
  if (!slide.imagePath) return null;
  const v = typeof version === 'number' && version > 0 ? `&v=${Math.floor(version)}` : '';
  return `/api/cover?file=${encodeURIComponent(slide.imagePath)}${v}`;
}

export function buildPublicPromoPayload(doc: HomePromoSlidesDoc, nowMs = Date.now()) {
  const maxSlots = clampSlotCount(doc.promoSlotCount);
  const enabled = maxSlots === 0
    ? []
    : doc.slides
        .filter((s) => isPromoSlideActiveAt(s, nowMs))
        .slice(0, maxSlots)
        .map((s, idx) => {
          const safeUrl = sanitizePromoRedirectUrl(s.redirectUrl);
          return {
            id: s.id,
            title: s.title,
            ...(s.titleEn ? { titleEn: s.titleEn } : {}),
            imageUrl: promoSlideImageUrl(s, doc.updatedAt)!,
            redirectUrl: safeUrl,
            redirectType: detectPromoRedirectType(safeUrl),
            order: Number.isFinite(s.order) ? s.order : idx,
            startAt: normalizeOptionalTimestamp(s.startAt),
            endAt: normalizeOptionalTimestamp(s.endAt),
          };
        });
  return {
    autoplayEnabled: doc.autoplayEnabled,
    autoplayIntervalMs: doc.autoplayIntervalMs,
    promoSlotCount: maxSlots,
    activeCount: enabled.length,
    slides: enabled,
    updatedAt: doc.updatedAt,
  };
}

export function promoSlideMediaPath(storageDir: string, slideId: string, ext: string): string {
  const safe = String(slideId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(storageDir, HOME_PROMO_MEDIA_DIR, `${safe}${ext}`);
}

export function promoSlideRelPath(slideId: string, ext: string): string {
  const safe = String(slideId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${HOME_PROMO_MEDIA_DIR}/${safe}${ext}`;
}

export function ensurePromoMediaDir(storageDir: string): string {
  const dir = path.join(storageDir, HOME_PROMO_MEDIA_DIR);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function removePromoSlideFiles(storageDir: string, slideId: string): void {
  const dir = path.join(storageDir, HOME_PROMO_MEDIA_DIR);
  const safe = String(slideId).replace(/[^a-zA-Z0-9_-]/g, '_');
  for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
    const full = path.join(dir, `${safe}${ext}`);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
}
