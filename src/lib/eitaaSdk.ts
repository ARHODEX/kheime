/**
 * Typed client wrapper for the official Eitaa Mini-App SDK (`window.Eitaa.WebApp`).
 * All auth decisions MUST be verified server-side using raw `initData` (HMAC-SHA256).
 */

export interface EitaaThemeParams {
  bg_color?: string;
  text_color?: string;
  hint_color?: string;
  link_color?: string;
  button_color?: string;
  button_text_color?: string;
  secondary_bg_color?: string;
  header_bg_color?: string;
}

export interface EitaaSafeAreaInset {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export interface EitaaInitUserUnsafe {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
  allows_write_to_pm?: boolean;
}

export interface EitaaWebAppApi {
  initData?: string;
  initDataUnsafe?: {
    user?: EitaaInitUserUnsafe;
    start_param?: string;
    auth_date?: number;
  };
  version?: string;
  platform?: string;
  colorScheme?: 'light' | 'dark';
  themeParams?: EitaaThemeParams;
  safeAreaInset?: EitaaSafeAreaInset;
  contentSafeAreaInset?: EitaaSafeAreaInset;
  ready?: () => void;
  expand?: () => void;
  close?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  openEitaaLink?: (url: string) => void;
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void;
  requestWriteAccess?: (cb?: (granted: boolean) => void) => void;
  downloadFile?: (params: { url: string; file_name: string }, cb?: (accepted: boolean) => void) => void;
  BackButton?: {
    isVisible?: boolean;
    show?: () => void;
    hide?: () => void;
    onClick?: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
    selectionChanged?: () => void;
  };
  onEvent?: (eventType: string, handler: () => void) => void;
  offEvent?: (eventType: string, handler: () => void) => void;
}

declare global {
  interface Window {
    Eitaa?: {
      WebApp?: EitaaWebAppApi;
    };
  }
}

export type ParsedEitaaStartParam =
  | { kind: 'track'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'artist'; slug: string }
  | { kind: 'lyrics'; id: string }
  | { kind: 'link'; code: string }
  | { kind: 'raw'; value: string }
  | null;

export function getEitaaWebApp(): EitaaWebAppApi | null {
  if (typeof window === 'undefined') return null;
  return window.Eitaa?.WebApp || null;
}

export function isEitaaRoute(pathname?: string): boolean {
  if (typeof window === 'undefined') return false;
  const path = pathname ?? window.location.pathname;
  if (path === '/eitaa' || path.startsWith('/eitaa/')) return true;
  if (document.querySelector('meta[name="khime-eitaa-mode"][content="1"]')) return true;
  return false;
}

export function isEitaaWebAppPresent(): boolean {
  const wa = getEitaaWebApp();
  return Boolean(wa && typeof wa.initData === 'string' && wa.initData.length > 0);
}

export function getEitaaInitData(): string {
  const wa = getEitaaWebApp();
  return typeof wa?.initData === 'string' ? wa.initData.trim() : '';
}

export function getEitaaStartParam(): string {
  if (typeof window === 'undefined') return '';
  const wa = getEitaaWebApp();
  const fromUnsafe = wa?.initDataUnsafe?.start_param;
  if (typeof fromUnsafe === 'string' && fromUnsafe.trim()) return fromUnsafe.trim();
  const sp = new URLSearchParams(window.location.search);
  const fromQuery = sp.get('tgWebAppStartParam') || sp.get('startapp') || sp.get('start_param');
  return fromQuery ? fromQuery.trim() : '';
}

export function parseEitaaStartParam(raw: string): ParsedEitaaStartParam {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  if (clean.startsWith('track_')) return { kind: 'track', id: clean.slice(6).trim() };
  if (clean.startsWith('playlist_')) return { kind: 'playlist', id: clean.slice(9).trim() };
  if (clean.startsWith('artist_')) return { kind: 'artist', slug: clean.slice(7).trim() };
  if (clean.startsWith('lyrics_')) return { kind: 'lyrics', id: clean.slice(7).trim() };
  if (clean.startsWith('link_')) return { kind: 'link', code: clean.slice(5).trim().toUpperCase() };
  return { kind: 'raw', value: clean };
}

export function applyEitaaSafeAreaVars(): void {
  if (typeof document === 'undefined') return;
  const wa = getEitaaWebApp();
  const top = Math.max(
    Number(wa?.safeAreaInset?.top || 0),
    Number(wa?.contentSafeAreaInset?.top || 0),
  );
  const bottom = Math.max(
    Number(wa?.safeAreaInset?.bottom || 0),
    Number(wa?.contentSafeAreaInset?.bottom || 0),
  );
  document.documentElement.style.setProperty('--eitaa-safe-top', `${top}px`);
  document.documentElement.style.setProperty('--eitaa-safe-bottom', `${bottom}px`);
}

export function applyEitaaThemeVars(): void {
  if (typeof document === 'undefined') return;
  const wa = getEitaaWebApp();
  if (!wa) return;
  const root = document.documentElement;
  if (wa.colorScheme === 'light' || wa.colorScheme === 'dark') {
    root.dataset.eitaaColorScheme = wa.colorScheme;
  }
  const tp = wa.themeParams;
  if (!tp) return;
  const assignColor = (cssVar: string, val?: string) => {
    if (typeof val === 'string' && /^#[0-9a-f]{3,8}$/i.test(val.trim())) {
      root.style.setProperty(cssVar, val.trim());
    }
  };
  assignColor('--eitaa-theme-bg', tp.bg_color);
  assignColor('--eitaa-theme-text', tp.text_color);
  assignColor('--eitaa-theme-hint', tp.hint_color);
  assignColor('--eitaa-theme-link', tp.link_color);
  assignColor('--eitaa-theme-button', tp.button_color);
  assignColor('--eitaa-theme-button-text', tp.button_text_color);
  assignColor('--eitaa-theme-secondary-bg', tp.secondary_bg_color);
}

export function initEitaaWebApp(): () => void {
  const wa = getEitaaWebApp();
  if (!wa) return () => undefined;

  try {
    wa.ready?.();
    wa.expand?.();
    wa.setHeaderColor?.('#0b0f0f');
    wa.setBackgroundColor?.('#0b0f0f');
  } catch {
    /* ignore older WebView versions */
  }

  applyEitaaSafeAreaVars();
  applyEitaaThemeVars();

  const onSafeAreaChange = () => applyEitaaSafeAreaVars();
  const onThemeChange = () => applyEitaaThemeVars();
  wa.onEvent?.('viewportChanged', onSafeAreaChange);
  wa.onEvent?.('safeAreaChanged', onSafeAreaChange);
  wa.onEvent?.('contentSafeAreaChanged', onSafeAreaChange);
  wa.onEvent?.('themeChanged', onThemeChange);

  return () => {
    wa.offEvent?.('viewportChanged', onSafeAreaChange);
    wa.offEvent?.('safeAreaChanged', onSafeAreaChange);
    wa.offEvent?.('contentSafeAreaChanged', onSafeAreaChange);
    wa.offEvent?.('themeChanged', onThemeChange);
  };
}

export function closeEitaaWebApp(): void {
  try {
    getEitaaWebApp()?.close?.();
  } catch {
    /* ignore */
  }
}

export function eitaaHapticImpact(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  try {
    getEitaaWebApp()?.HapticFeedback?.impactOccurred?.(style);
  } catch {
    /* ignore */
  }
}

export function eitaaHapticNotify(type: 'success' | 'warning' | 'error'): void {
  try {
    getEitaaWebApp()?.HapticFeedback?.notificationOccurred?.(type);
  } catch {
    /* ignore */
  }
}

/** Opens native Eitaa share sheet (`https://eitaa.com/share/url?...`) when running in Eitaa. */
export function openEitaaShareLink(url: string, text?: string): boolean {
  const wa = getEitaaWebApp();
  const shareUrl = `https://eitaa.com/share/url?url=${encodeURIComponent(url)}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
  if (wa?.openEitaaLink) {
    try {
      wa.openEitaaLink(shareUrl);
      return true;
    } catch {
      /* fall through */
    }
  }
  return false;
}

export function openEitaaLink(url: string): boolean {
  const clean = String(url || '').trim();
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?eitaa\.com\//i.test(clean)) return false;
  const wa = getEitaaWebApp();
  if (wa?.openEitaaLink) {
    try {
      wa.openEitaaLink(clean);
      return true;
    } catch {
      /* fall through */
    }
  }
  return false;
}

export function requestEitaaWriteAccess(): Promise<boolean> {
  return new Promise((resolve) => {
    const wa = getEitaaWebApp();
    if (!wa?.requestWriteAccess) {
      resolve(false);
      return;
    }
    try {
      wa.requestWriteAccess((granted) => resolve(Boolean(granted)));
    } catch {
      resolve(false);
    }
  });
}

export function buildEitaaDeepLink(appUsername: string, startParam: string, buttonLabel?: string): string {
  const cleanUser = appUsername.replace(/^@+/, '').trim();
  if (!cleanUser) return '';
  const qs = new URLSearchParams();
  if (startParam) qs.set('startapp', startParam);
  if (buttonLabel) qs.set('btn', buttonLabel);
  const query = qs.toString();
  return `https://eitaa.com/${cleanUser}${query ? `?${query}` : ''}`;
}
