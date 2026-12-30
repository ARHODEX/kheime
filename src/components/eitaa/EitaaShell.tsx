import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import {
  getEitaaInitData,
  getEitaaStartParam,
  getEitaaWebApp,
  initEitaaWebApp,
  isEitaaWebAppPresent,
  parseEitaaStartParam,
} from '../../lib/eitaaSdk';
import {
  authFetchInit,
  clearStoredAccessToken,
  setStoredAccessToken,
} from '../../lib/accessToken';
import {
  EitaaContext,
  type EitaaAuthStatus,
  type EitaaContextValue,
  type EitaaPublicConfig,
  type EitaaUserSummary,
} from '../../lib/eitaaContext';
import { EitaaLaunchIntro } from './EitaaLaunchIntro';
import { EitaaAuthOverlay } from './EitaaAuthOverlay';

interface EitaaShellProps {
  children: React.ReactNode;
}

function mapServerUser(raw: Record<string, unknown> | null | undefined): EitaaUserSummary | null {
  if (!raw || typeof raw.username !== 'string' || !raw.username.trim()) return null;
  const eitaaMeta =
    raw.eitaa && typeof raw.eitaa === 'object' ? (raw.eitaa as Record<string, unknown>) : null;
  return {
    id: typeof raw.id === 'string' ? raw.id : null,
    username: raw.username.trim(),
    displayName:
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName.trim()
        : raw.username.trim(),
    profilePic: typeof raw.profilePic === 'string' && raw.profilePic.trim() ? raw.profilePic.trim() : null,
    writeAccess: Boolean(eitaaMeta?.writeAccess === true),
    onboardingCompleted: Boolean(raw.onboardingCompletedAt),
  };
}

export function EitaaShell({ children }: EitaaShellProps) {
  const location = useLocation();
  const navigate = useNavigate();

  // Always play the interlock splash screen on each fresh launch into `/eitaa`.
  // Keeping EitaaShell mounted across `/eitaa/*` avoids replaying on internal navigation.
  const [showIntro, setShowIntro] = useState(true);
  const [authStatus, setAuthStatus] = useState<EitaaAuthStatus>('idle');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [eitaaUser, setEitaaUser] = useState<EitaaUserSummary | null>(null);
  const [isNewUser, setIsNewUser] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [config, setConfig] = useState<EitaaPublicConfig>({
    configured: false,
    appUsername: null,
    supportId: null,
    supportUrl: null,
    appUrl: null,
  });

  // Hold refresh token strictly in memory (never written to localStorage/sessionStorage).
  const refreshTokenRef = useRef<string | null>(null);
  const tokenExpiresAtRef = useRef<number | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const deepLinkAppliedRef = useRef(false);

  const isLiveWebApp = useMemo(() => isEitaaWebAppPresent(), []);
  const rawStartParam = useMemo(() => getEitaaStartParam(), []);
  const startParam = useMemo(() => parseEitaaStartParam(rawStartParam), [rawStartParam]);

  // 1. Initialize official Eitaa SDK (`ready`, `expand`, colors, safe-area vars).
  useEffect(() => {
    const cleanup = initEitaaWebApp();
    return cleanup;
  }, []);

  // 2. Fetch safe public Eitaa config (support handle, app username — zero secrets).
  useEffect(() => {
    let active = true;
    fetch('/api/eitaa/config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setConfig({
          configured: Boolean(data.configured),
          appUsername: data.appUsername || null,
          supportId: data.supportId || null,
          supportUrl: data.supportUrl || null,
          appUrl: data.appUrl || null,
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    const rt = refreshTokenRef.current;
    if (!rt) return false;
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Khime-Client': 'eitaa',
        },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ refreshToken: rt }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 403 && data?.code === 'account_suspended') {
          refreshTokenRef.current = null;
          clearStoredAccessToken();
          setEitaaUser(null);
          setAuthStatus('suspended');
          setAuthErrorCode('account_suspended');
          setAuthError(String(data?.error || 'این حساب کاربری توسط مدیریت مسدود شده است.'));
        }
        return false;
      }
      if (data?.accessToken) {
        setStoredAccessToken(String(data.accessToken));
      }
      if (typeof data?.refreshToken === 'string' && data.refreshToken.trim()) {
        refreshTokenRef.current = data.refreshToken.trim();
      }
      const nextExp = Number(data?.expiresAt);
      if (Number.isFinite(nextExp) && nextExp > 0) {
        tokenExpiresAtRef.current = nextExp;
      }
      window.dispatchEvent(new CustomEvent('khime:eitaa-profile-updated'));
      return true;
    } catch {
      return false;
    }
  }, []);

  const scheduleTokenRefresh = useCallback(
    (expiresAtRaw: unknown) => {
      clearRefreshTimer();
      const expiresAt = Number(expiresAtRaw);
      if (!Number.isFinite(expiresAt) || expiresAt <= 0) return;
      tokenExpiresAtRef.current = expiresAt;
      // Refresh 60s before expiry (minimum 30s delay to avoid tight loops).
      const delayMs = Math.max(30_000, expiresAt - Date.now() - 60_000);
      if (delayMs > 12 * 60 * 60 * 1000) return;
      refreshTimerRef.current = window.setTimeout(() => {
        void refreshSession();
      }, delayMs);
    },
    [clearRefreshTimer, refreshSession],
  );

  // 3. Preload HMAC-verified authentication using raw `initData` (never `initDataUnsafe`).
  const runAuth = useCallback(async () => {
    const initData = getEitaaInitData();
    if (!initData) {
      setAuthStatus('guest');
      setAuthError(null);
      setAuthErrorCode(null);
      setEitaaUser(null);
      setIsNewUser(false);
      setNeedsOnboarding(false);
      return;
    }

    setAuthStatus('authenticating');
    setAuthError(null);
    setAuthErrorCode(null);
    try {
      const response = await fetch('/api/auth/eitaa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Khime-Client': 'eitaa',
        },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ initData }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errCode = typeof data?.code === 'string' ? data.code : 'eitaa_auth_failed';
        setAuthErrorCode(errCode);
        if (response.status === 503 && errCode === 'bot_token_unconfigured') {
          setAuthStatus('unconfigured');
        } else if (response.status === 403 && errCode === 'account_suspended') {
          clearStoredAccessToken();
          refreshTokenRef.current = null;
          setAuthStatus('suspended');
        } else {
          setAuthStatus('error');
        }
        setAuthError(String(data?.error || 'ورود خودکار ایتا انجام نشد.'));
        return;
      }

      if (data?.accessToken) {
        setStoredAccessToken(String(data.accessToken));
      }
      if (typeof data?.refreshToken === 'string' && data.refreshToken.trim()) {
        refreshTokenRef.current = data.refreshToken.trim();
      }
      scheduleTokenRefresh(data?.expiresAt);

      const mapped = mapServerUser(data?.user as Record<string, unknown> | undefined);
      setEitaaUser(mapped);
      const isNewAccount = Boolean(data?.isNew);
      setIsNewUser(isNewAccount);
      setNeedsOnboarding(false);
      setAuthStatus('authenticated');
      if (isNewAccount) {
        const label = mapped?.displayName ? `${mapped.displayName} عزیز، ` : '';
        toast.success(`${label}حساب شما به‌صورت خودکار با ایتا ساخته شد.`);
      }
      window.dispatchEvent(new CustomEvent('khime:eitaa-profile-updated'));
    } catch {
      setAuthStatus('error');
      setAuthErrorCode('network_error');
      setAuthError('ارتباط با سرور برای ورود ایتا برقرار نشد.');
    }
  }, [scheduleTokenRefresh]);

  useEffect(() => {
    void runAuth();
    return () => {
      clearRefreshTimer();
    };
  }, [clearRefreshTimer, runAuth]);

  // Refresh session smoothly when the user returns to the Eitaa WebView after backgrounding.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const exp = tokenExpiresAtRef.current;
      if (!exp || exp - Date.now() > 2 * 60 * 1000) return;
      void refreshSession().then((ok) => {
        if (!ok && getEitaaInitData()) {
          void runAuth();
        }
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshSession, runAuth]);

  // 4. Native Eitaa BackButton integration (prevents abruptly closing the Mini-App).
  useEffect(() => {
    const wa = getEitaaWebApp();
    const bb = wa?.BackButton;
    if (!bb?.show || !bb?.hide || !bb?.onClick || !bb?.offClick) return;

    const isRoot = location.pathname === '/eitaa' || location.pathname === '/eitaa/' || location.pathname === '/';
    const handleBack = () => {
      if (window.history.length > 1 && !isRoot) {
        navigate(-1);
      }
    };

    if (isRoot) {
      bb.hide();
    } else {
      bb.show();
    }
    bb.onClick(handleBack);
    return () => {
      bb.offClick?.(handleBack);
    };
  }, [location.pathname, navigate]);

  // 5. Handle Eitaa `startapp` deep links (e.g., Glass Buttons in channels).
  useEffect(() => {
    if (showIntro || deepLinkAppliedRef.current || !startParam) return;
    deepLinkAppliedRef.current = true;
    if (startParam.kind === 'track' && startParam.id) {
      navigate(`/eitaa/share/${encodeURIComponent(startParam.id)}`, { replace: true });
    } else if (startParam.kind === 'playlist' && startParam.id) {
      navigate(`/eitaa/playlist/${encodeURIComponent(startParam.id)}`, { replace: true });
    } else if (startParam.kind === 'lyrics' && startParam.id) {
      navigate(`/eitaa/lyrics/${encodeURIComponent(startParam.id)}`, { replace: true });
    } else if (startParam.kind === 'artist' && startParam.slug) {
      navigate(`/eitaa/artist/${encodeURIComponent(startParam.slug)}`, { replace: true });
    } else if (startParam.kind === 'link' && startParam.code) {
      navigate(`/eitaa/profile`, { replace: true });
    }
  }, [navigate, showIntro, startParam]);

  const completeOnboarding = useCallback<EitaaContextValue['completeOnboarding']>(async (payload) => {
    try {
      const response = await fetch(
        '/api/eitaa/complete-profile',
        authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return { ok: false, error: String(data?.error || 'ذخیره اطلاعات پروفایل انجام نشد.') };
      }
      const mapped = mapServerUser(data?.user as Record<string, unknown> | undefined);
      if (mapped) {
        setEitaaUser(mapped);
      }
      setNeedsOnboarding(false);
      setIsNewUser(false);
      window.dispatchEvent(new CustomEvent('khime:eitaa-profile-updated'));
      return { ok: true };
    } catch {
      return { ok: false, error: 'ارتباط با سرور برقرار نشد.' };
    }
  }, []);

  const dismissOnboarding = useCallback(() => {
    setNeedsOnboarding(false);
  }, []);

  const logoutEitaa = useCallback(async () => {
    const rt = refreshTokenRef.current;
    refreshTokenRef.current = null;
    tokenExpiresAtRef.current = null;
    clearRefreshTimer();
    try {
      await fetch(
        '/api/eitaa/logout',
        authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: rt || '' }),
        }),
      );
    } catch {
      /* ignore network error during logout */
    }
    clearStoredAccessToken();
    setEitaaUser(null);
    setNeedsOnboarding(false);
    setIsNewUser(false);
    setAuthStatus('guest');
  }, [clearRefreshTimer]);

  const handleIntroComplete = useCallback(() => {
    setShowIntro(false);
  }, []);

  const replayIntro = useCallback(() => {
    setShowIntro(true);
  }, []);

  const contextValue = useMemo<EitaaContextValue>(
    () => ({
      isEitaaMode: true,
      isLiveWebApp,
      authStatus,
      authError,
      authErrorCode,
      eitaaUser,
      isNewUser,
      needsOnboarding,
      startParam,
      config,
      replayIntro,
      retryAuth: () => void runAuth(),
      refreshSession,
      completeOnboarding,
      dismissOnboarding,
      logoutEitaa,
    }),
    [
      authError,
      authErrorCode,
      authStatus,
      completeOnboarding,
      config,
      dismissOnboarding,
      eitaaUser,
      isLiveWebApp,
      isNewUser,
      logoutEitaa,
      needsOnboarding,
      refreshSession,
      replayIntro,
      runAuth,
      startParam,
    ],
  );

  const isAuthReady = authStatus !== 'idle' && authStatus !== 'authenticating';

  return (
    <EitaaContext.Provider value={contextValue}>
      <div
        className="min-h-[100dvh] w-full bg-[var(--kh-bg-canvas)]"
        style={{
          paddingTop: 'var(--eitaa-safe-top, 0px)',
          paddingBottom: 'var(--eitaa-safe-bottom, 0px)',
        }}
      >
        <AnimatePresence mode="wait">
          {showIntro ? (
            <React.Fragment key="eitaa-launch-intro">
              <EitaaLaunchIntro
                onComplete={handleIntroComplete}
                isAuthReady={isAuthReady}
              />
            </React.Fragment>
          ) : null}
        </AnimatePresence>
        {children}
        {!showIntro ? <EitaaAuthOverlay /> : null}
      </div>
    </EitaaContext.Provider>
  );
}
