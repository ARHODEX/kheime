/**
 * Safe URL helpers to block javascript:, data:, vbscript: and other unsafe schemes
 * on any dynamic redirect or external link opened from the client UI.
 */

export function sanitizeExternalUrl(raw: unknown): string | null {
  const input = String(raw ?? '').trim();
  if (!input) return null;

  // Allow safe in-app relative paths (reject protocol-relative "//evil.com")
  if (input.startsWith('/') && !input.startsWith('//')) {
    return input;
  }

  try {
    const parsed = new URL(input);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function openSafeExternalUrl(raw: unknown): boolean {
  const safe = sanitizeExternalUrl(raw);
  if (!safe || typeof window === 'undefined') return false;
  if (safe.startsWith('/') && !safe.startsWith('//')) {
    window.history.pushState({}, '', safe);
    window.dispatchEvent(new PopStateEvent('popstate'));
    return true;
  }
  const win = window.open(safe, '_blank', 'noopener,noreferrer');
  if (win) win.opener = null;
  return true;
}
