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
        <div className="min-h-screen bg-[#0f172a] text-white flex items-center justify-center p-6">
          <div className="max-w-xl rounded-3xl border border-red-500/20 bg-black/30 p-8 text-right" style={{ direction: 'rtl', fontFamily: 'Vazir, sans-serif' }}>
            <h1 className="text-2xl font-black">برنامه با خطا مواجه شد</h1>
            <p className="mt-3 text-slate-300 leading-7">{this.state.message}</p>
            <div className="mt-4 text-sm text-slate-400">کنسول مرورگر را برای مشاهده جزئیات خطای زمان اجرا بررسی کنید.</div>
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

    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/system/loading', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!active) return;
        setLoadingProgress(Math.max(18, Math.min(100, Number(data.progress || 0))));
        setLoadingStage(String(data.stage || 'در حال بارگذاری برنامه...'));
      } catch {
        if (active) setLoadingStage('در حال بارگذاری پوسته برنامه...');
      }
    };

    fetchStatus();
    let polls = 0;
    const interval = window.setInterval(() => {
      polls += 1;
      if (polls >= 3) {
        window.clearInterval(interval);
        return;
      }
      void fetchStatus();
    }, 2500);
    const timer = window.setTimeout(() => {
      setIsLoading(false);
    }, 1800);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.clearTimeout(timer);
    };
  }, []);

  if (isLoading) return <AppLoadingSplash progress={loadingProgress} stage={loadingStage} />;

  return (
    <RootErrorBoundary>
      <Router>
        <Routes>
          <Route path="/files" element={<FileManager />} />
          <Route path="/files/*" element={<FileManager />} />
          <Route path="/admin" element={<AdminPanel />} />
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
