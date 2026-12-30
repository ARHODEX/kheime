import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import {
  getEitaaInitData,
  getEitaaStartParam,
  getEitaaWebApp,
  initEitaaWebApp,
  isEitaaWebAppPresent,
  parseEitaaStartParam,
} from '../../lib/eitaaSdk';
import { setStoredAccessToken } from '../../lib/accessToken';
import { EitaaContext, type EitaaContextValue, type EitaaPublicConfig } from '../../lib/eitaaContext';
import { EitaaLaunchIntro } from './EitaaLaunchIntro';

interface EitaaShellProps {
  children: React.ReactNode;
}

export function EitaaShell({ children }: EitaaShellProps) {
  const location = useLocation();
  const navigate = useNavigate();

  // Always play the interlock splash screen on each fresh launch into `/eitaa`.
  // Keeping EitaaShell mounted across `/eitaa/*` avoids replaying on internal navigation.
  const [showIntro, setShowIntro] = useState(true);
  const [authStatus, setAuthStatus] = useState<EitaaContextValue['authStatus']>('idle');
  const [authError, setAuthError] = useState<string | null>(null);
  const [config, setConfig] = useState<EitaaPublicConfig>({
    configured: false,
    appUsername: null,
    supportId: null,
    supportUrl: null,
    appUrl: null,
  });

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

  // 3. Preload HMAC-verified authentication using raw `initData`.
  const runAuth = useCallback(async () => {
    const initData = getEitaaInitData();
    if (!initData) {
      setAuthStatus('guest');
      setAuthError(null);
      return;
    }

    setAuthStatus('authenticating');
    setAuthError(null);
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
        if (response.status === 503 && data?.code === 'bot_token_unconfigured') {
          setAuthStatus('unconfigured');
        } else {
          setAuthStatus('error');
        }
        setAuthError(String(data?.error || 'ورود خودکار ایتا انجام نشد.'));
        return;
      }
      if (data?.accessToken) {
        setStoredAccessToken(String(data.accessToken));
      }
      setAuthStatus('authenticated');
    } catch {
      setAuthStatus('error');
      setAuthError('ارتباط با سرور برای ورود ایتا برقرار نشد.');
    }
  }, []);

  useEffect(() => {
    void runAuth();
  }, [runAuth]);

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
    }
  }, [navigate, showIntro, startParam]);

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
      startParam,
      config,
      replayIntro,
      retryAuth: () => void runAuth(),
    }),
    [authError, authStatus, config, isLiveWebApp, replayIntro, runAuth, startParam],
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
      </div>
    </EitaaContext.Provider>
  );
}
