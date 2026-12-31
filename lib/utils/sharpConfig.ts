import './initFontConfig';
import sharp from 'sharp';

let sharpConfigured = false;

/**
 * Cap libvips native memory cache and worker concurrency so background image
 * processing (thumbnails, OG cards, story cards, QR codes) does not inflate RSS RAM.
 */
export function configureSharpMemoryLimits(): void {
  if (sharpConfigured) return;
  sharpConfigured = true;
  try {
    sharp.cache({ memory: 12, files: 0, items: 20 });
    const rawConc = Number(process.env.SHARP_CONCURRENCY || 2);
    const concurrency = Number.isFinite(rawConc) && rawConc >= 1 ? Math.min(4, Math.floor(rawConc)) : 2;
    sharp.concurrency(concurrency);
  } catch {
    /* ignore if sharp runtime overrides aren't supported */
  }
}

export class BoundedBufferCache {
  private readonly maxItems: number;
  private readonly maxBytes: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, { buf: Buffer; at: number }>();
  private totalBytes = 0;

  constructor(opts: { maxItems: number; maxBytes: number; ttlMs: number }) {
    this.maxItems = Math.max(1, opts.maxItems);
    this.maxBytes = Math.max(64 * 1024, opts.maxBytes);
    this.ttlMs = Math.max(1000, opts.ttlMs);
  }

  private pruneExpired(now: number): void {
    for (const [k, v] of this.entries) {
      if (now - v.at >= this.ttlMs) {
        this.totalBytes -= v.buf.byteLength;
        this.entries.delete(k);
      }
    }
  }

  get(key: string): Buffer | null {
    const hit = this.entries.get(key);
    if (!hit) return null;
    const now = Date.now();
    if (now - hit.at >= this.ttlMs) {
      this.totalBytes -= hit.buf.byteLength;
      this.entries.delete(key);
      return null;
    }
    // Touch to keep MRU order
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.buf;
  }

  set(key: string, buf: Buffer): void {
    if (!buf || buf.byteLength === 0) return;
    const now = Date.now();
    this.pruneExpired(now);

    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.buf.byteLength;
      this.entries.delete(key);
    }

    // Do not cache single objects larger than half the budget
    if (buf.byteLength > this.maxBytes * 0.5) return;

    while (this.entries.size >= this.maxItems || this.totalBytes + buf.byteLength > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      const val = this.entries.get(oldest);
      if (val) this.totalBytes -= val.buf.byteLength;
      this.entries.delete(oldest);
    }

    this.entries.set(key, { buf, at: now });
    this.totalBytes += buf.byteLength;
  }

  stats(): { items: number; totalBytes: number } {
    return { items: this.entries.size, totalBytes: this.totalBytes };
  }
}
