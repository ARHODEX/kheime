const RELOAD_STORAGE_KEY = 'khime:chunk-reload-at';
const RELOAD_COOLDOWN_MS = 20_000;

export function getErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message || '');
  }
  return String(error || '');
}

/**
 * Matches Chromium, Firefox, Safari/WebKit, and Eitaa Android/iOS WebView
 * dynamic-import and CSS-preload error messages caused by stale chunk hashes
 * after a new deployment or transient network interruptions.
 */
export function isChunkLoadError(errorOrMessage: unknown): boolean {
  const message = getErrorMessage(errorOrMessage);
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|dynamically imported module/i.test(
    message,
  );
}

/**
 * Attempts a single automatic reload when a stale chunk is detected.
 * Guarded by sessionStorage so a persistent network failure never loops.
 */
export function triggerChunkReloadOnce(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastAttempt = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || '0');
    const now = Date.now();
    if (Number.isFinite(lastAttempt) && lastAttempt > 0 && now - lastAttempt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
  } catch {
    // If sessionStorage is unavailable in restricted WebView, fall back to manual reload UI.
    return false;
  }

  // Keep hash intact so Eitaa initData (#tgWebAppData=...) is never lost on reload.
  window.location.reload();
  return true;
}

export function installChunkRecoveryHandlers(): void {
  if (typeof window === 'undefined') return;

  // Vite fires this event when a dynamic import or preload link fails (e.g. after deploy).
  window.addEventListener('vite:preloadError', (event) => {
    const didReload = triggerChunkReloadOnce();
    if (didReload) {
      event.preventDefault();
    }
  });
}

/**
 * Clears any stale chunk-reload timestamp only after the app has booted stably
 * so future deployments can still auto-recover cleanly.
 */
export function markAppBootStable(): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(() => {
    try {
      window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, 5_000);
}
