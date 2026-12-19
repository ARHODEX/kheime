/**
 * Clears runtime Cache Storage entries owned by Khime so private/session-bound
 * responses or covers cannot remain accessible after user, admin, or manager logout.
 */
export async function clearKhimeCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('khime-') || k.startsWith('workbox-runtime'))
        .map((k) => window.caches.delete(k)),
    );
  } catch {
    /* ignore restricted storage environments */
  }
}
