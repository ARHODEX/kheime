import React, { Suspense, lazy, useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import KhimeMain from './components/khime/KhimeMain';
import { LegacyKhimeRedirect } from './components/LegacyKhimeRedirect';
import { AppLoadingSplash } from './components/AppLoadingSplash';
import { applyBrandDocumentTitle } from './lib/brand';
import { OfflineIndicator } from './components/ui/OfflineIndicator';
import { PwaUpdatePrompt } from './components/ui/PwaUpdatePrompt';
import { EitaaShell } from './components/eitaa/EitaaShell';
import { isEitaaRoute } from './lib/eitaaSdk';
import { isChunkLoadError, triggerChunkReloadOnce } from './lib/chunkRecovery';
import { reportClientError } from './lib/clientErrorReporter';

const FileManager = lazy(() => import('./components/FileManager'));
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const ManagerLogin = lazy(() => import('./components/manager/ManagerLogin'));
const ManagerPanel = lazy(() => import('./components/manager/ManagerPanel'));

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[100dvh] w-full items-center justify-center bg-[var(--kh-bg-canvas)] text-[var(--kh-text-secondary)]"
      dir="rtl"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-border-default)] border-t-[var(--kh-accent)]" />
        <span className="text-xs font-semibold">در حال بارگذاری بخش...</span>
      </div>
    </div>
  );
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; message: string }> {
  props!: { children: React.ReactNode };
  state: { hasError: boolean; message: string };

  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error.message || 'خطای غیرمنتظره در فرانت‌اند',
    };
  }

  componentDidCatch(error: Error) {
    console.error('[App][RootErrorBoundary]', error);
    const isChunk = isChunkLoadError(error);
    reportClientError({
      kind: isChunk ? 'chunk_error' : 'boundary_error',
      code: error.name || 'BoundaryError',
    });
    if (isChunk) {
      triggerChunkReloadOnce();
    }
  }

  render() {
    if (this.state.hasError) {
      const chunkErr = isChunkLoadError(this.state.message);
      return (
        <div
          className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] text-[var(--kh-text-primary)] flex items-center justify-center p-6"
          dir="rtl"
        >
          <div
            role="alert"
            className="w-full max-w-lg rounded-2xl border border-red-500/25 bg-[var(--kh-bg-elevated)] p-6 sm:p-8 text-right shadow-2xl"
          >
            <h1 className="text-xl sm:text-2xl font-black text-[var(--kh-text-primary)]">
              {chunkErr ? 'به‌روزرسانی برنامه لازم است' : 'برنامه با خطا مواجه شد'}
            </h1>
            <p className="mt-3 text-sm text-[var(--kh-text-secondary)] leading-7">
              {chunkErr
                ? 'نسخه جدیدی از خیمه منتشر شده یا اتصال هنگام بارگذاری این بخش قطع شده است. برای دریافت فایل‌های جدید صفحه را بارگذاری مجدد کنید.'
                : this.state.message}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--kh-accent)] px-5 py-2.5 text-sm font-black text-[var(--kh-accent-ink)] transition-colors hover:bg-[var(--kh-accent-hover)]"
              >
                بارگذاری مجدد صفحه
              </button>
              <a
                href="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] px-5 py-2.5 text-sm font-bold text-[var(--kh-text-primary)] transition-colors hover:bg-[var(--kh-bg-hover)]"
              >
                بازگشت به صفحه اصلی
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function App() {
  const isEitaaEntry = typeof window !== 'undefined' && isEitaaRoute(window.location.pathname);
  const [isLoading, setIsLoading] = useState(!isEitaaEntry);
  const [loadingProgress, setLoadingProgress] = useState(18);
  const [loadingStage, setLoadingStage] = useState('در حال اتصال به سرور...');

  useEffect(() => {
    applyBrandDocumentTitle();
  }, []);

  useEffect(() => {
    if (isEitaaEntry) return;
    let active = true;
    let finished = false;
    let failedAttempts = 0;
    const started = Date.now();
    let interval = 0;
    let cap = 0;

    const finish = (minWait = 120) => {
      if (!active || finished) return;
      finished = true;
      window.clearInterval(interval);
      window.clearTimeout(cap);
      const wait = Math.max(0, minWait - (Date.now() - started));
      window.setTimeout(() => {
        if (active) setIsLoading(false);
      }, wait);
    };

    // Fast-path when browser reports offline: render cached shell immediately instead of polling for 8s.
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setLoadingProgress(100);
      setLoadingStage('حالت آفلاین — باز کردن پوسته ذخیره‌شده...');
      finish(100);
      return () => {
        active = false;
      };
    }

    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/system/loading', { cache: 'no-store' });
        if (!response.ok) {
          failedAttempts += 1;
          return failedAttempts >= 2;
        }
        failedAttempts = 0;
        const data = await response.json();
        if (!active) return false;
        const progress = Math.max(0, Math.min(100, Number(data.progress || 0)));
        setLoadingProgress(Math.max(18, progress));
        setLoadingStage(String(data.stage || 'در حال بارگذاری برنامه...'));
        return progress >= 100;
      } catch {
        failedAttempts += 1;
        if (active) setLoadingStage('در حال بارگذاری پوسته برنامه...');
        // Fail fast on network errors (offline / captive portal) instead of blocking.
        return failedAttempts >= 2 || (typeof navigator !== 'undefined' && !navigator.onLine);
      }
    };

    void fetchStatus().then((ready) => {
      if (ready) finish();
    });
    interval = window.setInterval(() => {
      void fetchStatus().then((ready) => {
        if (ready) finish();
      });
    }, 300);
    cap = window.setTimeout(() => finish(), 3200);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.clearTimeout(cap);
    };
  }, []);

  if (isLoading && !isEitaaEntry) {
    return (
      <>
        <OfflineIndicator />
        <AppLoadingSplash progress={loadingProgress} stage={loadingStage} />
      </>
    );
  }

  return (
    <RootErrorBoundary>
      <OfflineIndicator />
      {!isEitaaEntry ? <PwaUpdatePrompt /> : null}
      <Router>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/files" element={<FileManager />} />
            <Route path="/files/*" element={<FileManager />} />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="/admin/*" element={<AdminPanel />} />
            <Route path="/manager/login" element={<ManagerLogin />} />
            <Route path="/manager" element={<ManagerPanel />} />
            <Route path="/manager/*" element={<ManagerPanel />} />
            <Route
              path="/eitaa/*"
              element={
                <EitaaShell>
                  <KhimeMain />
                </EitaaShell>
              }
            />
            <Route
              path="/eitaa"
              element={
                <EitaaShell>
                  <KhimeMain />
                </EitaaShell>
              }
            />
            <Route path="/share/*" element={<KhimeMain />} />
            <Route path="/khime/*" element={<LegacyKhimeRedirect />} />
            <Route path="/*" element={<KhimeMain />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Router>
    </RootErrorBoundary>
  );
}
