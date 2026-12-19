import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import FileManager from './components/FileManager';
import KhimeMain from './components/khime/KhimeMain';
import AdminPanel from './components/AdminPanel';
import { LegacyKhimeRedirect } from './components/LegacyKhimeRedirect';
import { AppLoadingSplash } from './components/AppLoadingSplash';
import { applyBrandDocumentTitle } from './lib/brand';
import ManagerLogin from './components/manager/ManagerLogin';
import ManagerPanel from './components/manager/ManagerPanel';
import { OfflineIndicator } from './components/ui/OfflineIndicator';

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
  }

  render() {
    if (this.state.hasError) {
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
              برنامه با خطا مواجه شد
            </h1>
            <p className="mt-3 text-sm text-[var(--kh-text-secondary)] leading-7">
              {this.state.message}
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
  const [isLoading, setIsLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(18);
  const [loadingStage, setLoadingStage] = useState('در حال اتصال به سرور...');

  useEffect(() => {
    applyBrandDocumentTitle();
  }, []);

  useEffect(() => {
    let active = true;
    let finished = false;
    const started = Date.now();
    let interval = 0;
    let cap = 0;

    const finish = () => {
      if (!active || finished) return;
      finished = true;
      window.clearInterval(interval);
      window.clearTimeout(cap);
      const wait = Math.max(0, 400 - (Date.now() - started));
      window.setTimeout(() => {
        if (active) setIsLoading(false);
      }, wait);
    };

    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/system/loading', { cache: 'no-store' });
        if (!response.ok) return false;
        const data = await response.json();
        if (!active) return false;
        const progress = Math.max(0, Math.min(100, Number(data.progress || 0)));
        setLoadingProgress(Math.max(18, progress));
        setLoadingStage(String(data.stage || 'در حال بارگذاری برنامه...'));
        return progress >= 100;
      } catch {
        if (active) setLoadingStage('در حال بارگذاری پوسته برنامه...');
        return false;
      }
    };

    void fetchStatus().then((ready) => {
      if (ready) finish();
    });
    interval = window.setInterval(() => {
      void fetchStatus().then((ready) => {
        if (ready) finish();
      });
    }, 400);
    cap = window.setTimeout(finish, 8000);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.clearTimeout(cap);
    };
  }, []);

  if (isLoading) {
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
      <Router>
        <Routes>
          <Route path="/files" element={<FileManager />} />
          <Route path="/files/*" element={<FileManager />} />
          <Route path="/admin" element={<AdminPanel />} />
          <Route path="/admin/*" element={<AdminPanel />} />
          <Route path="/manager/login" element={<ManagerLogin />} />
          <Route path="/manager" element={<ManagerPanel />} />
          <Route path="/manager/*" element={<ManagerPanel />} />
          <Route path="/share/*" element={<KhimeMain />} />
          <Route path="/khime/*" element={<LegacyKhimeRedirect />} />
          <Route path="/*" element={<KhimeMain />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    </RootErrorBoundary>
  );
}
