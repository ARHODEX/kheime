import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  Network,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Server,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { createTelpatSocket } from '../lib/telpatClient';
import { adminFetch } from '../lib/adminFetch';
import type {
  ActiveMediaStreamItem,
  DiskCategoryItem,
  RamConsumerItem,
  ServerTelemetrySnapshot,
  TelemetryProcessItem,
} from '../../lib/services/serverTelemetryService';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminPageHeader,
  AdminSection,
  AdminStatStrip,
} from './admin/ui/AdminPrimitives';

type StreamMode = 'connecting' | 'websocket' | 'sse' | 'error';

function formatBytes(bytes: number | null | undefined, decimals = 2): string {
  const val = Number(bytes || 0);
  if (!Number.isFinite(val) || val <= 0) return '0 B';
  if (val < 1024) return `${Math.round(val)} B`;
  if (val < 1024 ** 2) return `${(val / 1024).toFixed(1)} KB`;
  if (val < 1024 ** 3) return `${(val / 1024 ** 2).toFixed(val >= 100 * 1024 ** 2 ? 0 : 1)} MB`;
  if (val < 1024 ** 4) return `${(val / 1024 ** 3).toFixed(decimals)} GB`;
  return `${(val / 1024 ** 4).toFixed(decimals)} TB`;
}

function formatRate(bytesPerSec: number | null | undefined): string {
  const val = Number(bytesPerSec || 0);
  if (!Number.isFinite(val) || val <= 0) return '0 KB/s';
  if (val < 1024) return `${Math.round(val)} B/s`;
  if (val < 1024 ** 2) return `${(val / 1024).toFixed(1)} KB/s`;
  return `${(val / 1024 ** 2).toFixed(2)} MB/s`;
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days.toLocaleString('fa-IR')} روز و ${hours.toLocaleString('fa-IR')} ساعت`;
  if (hours > 0) return `${hours.toLocaleString('fa-IR')} ساعت و ${mins.toLocaleString('fa-IR')} دقیقه`;
  return `${mins.toLocaleString('fa-IR')} دقیقه`;
}

function formatDurationShort(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

const RAM_COLORS: Record<RamConsumerItem['category'], string> = {
  khime: '#10b981',
  database: '#3b82f6',
  search: '#8b5cf6',
  cache: '#f59e0b',
  container: '#06b6d4',
  webserver: '#ec4899',
  media: '#f43f5e',
  system: '#64748b',
  reclaimable: '#6366f1',
  free: '#27272a',
};

const DISK_COLORS: Record<string, string> = {
  tracks: '#10b981',
  covers: '#38bdf8',
  namayeh: '#a855f7',
  backups: '#f59e0b',
  uploads_temp: '#fb7185',
  app_runtime: '#60a5fa',
  database: '#3b82f6',
  docker: '#06b6d4',
  system_other: '#64748b',
};

const PROCESS_CATEGORY_LABELS: Record<TelemetryProcessItem['category'], string> = {
  khime: 'خیمه',
  database: 'دیتابیس',
  search: 'جستجو',
  cache: 'کش',
  container: 'کانتینر',
  webserver: 'وب‌سرور',
  media: 'رسانه',
  system: 'سیستم',
};

const STREAM_KIND_LABELS: Record<ActiveMediaStreamItem['kind'], string> = {
  audio: 'پخش صوتی',
  video: 'پخش نمایه',
  image: 'تصویر',
  download: 'دانلود',
};

export default function Monitoring() {
  const [snapshot, setSnapshot] = useState<ServerTelemetrySnapshot | null>(null);
  const [streamMode, setStreamMode] = useState<StreamMode>('connecting');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [rescanningDisk, setRescanningDisk] = useState(false);
  const [processView, setProcessView] = useState<'ram' | 'cpu'>('ram');

  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const socketRef = useRef<ReturnType<typeof createTelpatSocket> | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const applySnapshot = useCallback((next: ServerTelemetrySnapshot | null | undefined) => {
    if (!next || typeof next !== 'object') return;
    if (pausedRef.current) return;
    setSnapshot(next);
  }, []);

  useEffect(() => {
    let disposed = false;
    let fallbackTimer: number | null = null;

    const closeSse = () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };

    const startSseFallback = () => {
      if (disposed || eventSourceRef.current) return;
      try {
        const es = new EventSource('/api/admin/monitoring/stream', { withCredentials: true });
        eventSourceRef.current = es;

        es.onopen = () => {
          if (disposed) return;
          setStreamMode('sse');
          setStreamError(null);
        };

        es.addEventListener('snapshot', (ev: MessageEvent) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(ev.data) as ServerTelemetrySnapshot;
            setStreamMode('sse');
            setStreamError(null);
            applySnapshot(parsed);
          } catch {
            /* ignore malformed SSE frame */
          }
        });

        es.onerror = () => {
          if (disposed) return;
          setStreamMode((prev) => (prev === 'websocket' ? 'websocket' : 'error'));
          setStreamError('ارتباط جریان زنده موقتاً قطع شد؛ در حال تلاش مجدد…');
        };
      } catch {
        if (!disposed) {
          setStreamMode('error');
          setStreamError('امکان برقراری جریان زنده SSE وجود ندارد.');
        }
      }
    };

    const socket = createTelpatSocket();
    socketRef.current = socket;

    const subscribeViaSocket = () => {
      socket.emit('admin:monitoring:subscribe', {}, (ack?: { ok?: boolean; snapshot?: ServerTelemetrySnapshot; error?: string }) => {
        if (disposed) return;
        if (ack?.ok && ack.snapshot) {
          if (fallbackTimer) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          closeSse();
          setStreamMode('websocket');
          setStreamError(null);
          applySnapshot(ack.snapshot);
        } else if (ack?.error) {
          startSseFallback();
        }
      });
    };

    socket.on('connect', () => {
      if (disposed) return;
      subscribeViaSocket();
    });

    socket.on('admin:monitoring:snapshot', (next: ServerTelemetrySnapshot) => {
      if (disposed) return;
      setStreamMode('websocket');
      setStreamError(null);
      applySnapshot(next);
    });

    socket.on('connect_error', () => {
      if (disposed) return;
      startSseFallback();
    });

    socket.on('disconnect', () => {
      if (disposed) return;
      if (!eventSourceRef.current) {
        setStreamMode('connecting');
      }
    });

    // If Socket.IO doesn't establish within 3.5s (e.g., strict WS proxy), engage SSE automatically
    fallbackTimer = window.setTimeout(() => {
      if (!disposed && !socket.connected) {
        startSseFallback();
      }
    }, 3500);

    socket.connect();

    return () => {
      disposed = true;
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      closeSse();
      try {
        if (socket.connected) {
          socket.emit('admin:monitoring:unsubscribe');
        }
        socket.removeAllListeners();
        socket.disconnect();
      } catch {
        /* ignore cleanup errors */
      }
      socketRef.current = null;
    };
  }, [applySnapshot]);

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      pausedRef.current = next;
      return next;
    });
  };

  const handleRescanDisk = async () => {
    if (rescanningDisk) return;
    setRescanningDisk(true);
    try {
      const socket = socketRef.current;
      if (socket && socket.connected) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 15000);
          socket.emit(
            'admin:monitoring:rescan_disk',
            {},
            (ack?: { ok?: boolean; snapshot?: ServerTelemetrySnapshot }) => {
              window.clearTimeout(timer);
              if (ack?.ok && ack.snapshot) {
                setSnapshot(ack.snapshot);
              }
              resolve();
            },
          );
        });
      } else {
        const res = await adminFetch('/api/admin/monitoring/disk-rescan', { method: 'POST' });
        if (res.ok) {
          const next = (await res.json()) as ServerTelemetrySnapshot;
          setSnapshot(next);
        }
      }
    } catch {
      /* ignore rescan errors */
    } finally {
      setRescanningDisk(false);
    }
  };

  const sortedRamConsumers = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.ramConsumers].sort((a, b) => {
      if (a.category === 'free') return 1;
      if (b.category === 'free') return -1;
      return b.bytes - a.bytes;
    });
  }, [snapshot]);

  const sortedDiskBreakdown = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.disk.breakdown].sort((a, b) => b.bytes - a.bytes);
  }, [snapshot]);

  const activeProcessRows = useMemo(() => {
    if (!snapshot) return [];
    return processView === 'cpu' ? snapshot.topCpuProcesses : snapshot.topMemProcesses;
  }, [snapshot, processView]);

  if (!snapshot) {
    return (
      <div className="max-w-[1440px] mx-auto space-y-6" dir="rtl">
        <AdminPageHeader
          title="نظارت زنده سرور"
          description="در حال برقراری اتصال لحظه‌ای برای دریافت تله‌متری واقعی سرور…"
        />
        <AdminSection>
          <AdminLoadingState label={streamError || 'در حال اتصال به جریان زنده سرور (WebSocket / SSE)…'} />
        </AdminSection>
      </div>
    );
  }

  const { cpu, mem, disk, activeStreams, netTotals, khimeInternals, network } = snapshot;
  const pageCacheBytes = mem.buffers + mem.cached;
  const primaryMountLabel = disk.primary.mount || '/';
  const diskTargetSegments = sortedDiskBreakdown.filter((item) => item.onTargetDisk && item.bytes > 0);
  const diskFreePercent = disk.primary.totalBytes > 0
    ? Math.max(0, Math.round((disk.primary.availableBytes / disk.primary.totalBytes) * 1000) / 10)
    : 0;

  const streamStatusBadge =
    paused ? (
      <span className="inline-flex items-center gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <Pause size={11} aria-hidden />
        متوقف‌شده (نمای ثابت)
      </span>
    ) : streamMode === 'websocket' ? (
      <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        <Wifi size={11} aria-hidden />
        جریان زنده (WebSocket)
      </span>
    ) : streamMode === 'sse' ? (
      <span className="inline-flex items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300">
        <Radio size={11} aria-hidden />
        جریان زنده (SSE)
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--kh-border-default)] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-[var(--kh-text-muted)]">
        <WifiOff size={11} aria-hidden />
        {streamError ? 'تلاش مجدد اتصال…' : 'در حال اتصال…'}
      </span>
    );

  return (
    <div className="max-w-[1440px] mx-auto space-y-6" dir="rtl">
      <AdminPageHeader
        title="نظارت زنده سرور"
        description="آمار دقیق و لحظه‌ای از کرنل سرور فعلی به همراه تفکیک کامل مصرف‌کنندگان RAM، دیسک و CPU"
        meta={
          <span className="inline-flex flex-wrap items-center gap-2">
            {streamStatusBadge}
            <span className="text-[var(--kh-text-muted)] kh-ltr">
              {snapshot.hostname} · PID {snapshot.pid}
            </span>
            <span>· آپتایم {formatUptime(snapshot.uptimeSeconds)}</span>
            <span>
              · نمونه{' '}
              {new Date(snapshot.collectedAt).toLocaleTimeString('fa-IR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </span>
        }
        actions={
          <>
            <AdminButton variant="secondary" size="sm" onClick={handleTogglePause}>
              {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
              {paused ? 'ازسرگیری زنده' : 'توقف موقت'}
            </AdminButton>
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={() => void handleRescanDisk()}
              disabled={rescanningDisk || disk.breakdownStatus.scanning}
            >
              <RefreshCw
                size={14}
                className={rescanningDisk || disk.breakdownStatus.scanning ? 'animate-spin' : ''}
                aria-hidden
              />
              {rescanningDisk || disk.breakdownStatus.scanning ? 'در حال اسکن دیسک…' : 'اسکن مجدد دیسک'}
            </AdminButton>
          </>
        }
      />

      <AdminStatStrip
        cols={4}
        items={[
          {
            label: 'بار پردازنده (CPU)',
            value: `${cpu.currentLoad.toFixed(1)}٪`,
            tone: cpu.currentLoad > 85 ? 'danger' : cpu.currentLoad > 65 ? 'warning' : 'default',
            hint: (
              <span className="kh-num">
                {cpu.cores.toLocaleString('fa-IR')} هسته · خیمه{' '}
                <span className="kh-ltr inline-block">{cpu.processCpuPercent.toFixed(1)}%</span> · Load{' '}
                <span className="kh-ltr inline-block">{cpu.loadAvg[0].toFixed(2)}</span>
              </span>
            ),
          },
          {
            label: 'مصرف واقعی حافظه (RAM)',
            value: `${mem.usedPercent.toFixed(1)}٪`,
            tone: mem.usedPercent > 88 ? 'danger' : mem.usedPercent > 75 ? 'warning' : 'default',
            hint: (
              <span>
                <span className="kh-ltr inline-block">{formatBytes(mem.active)}</span> از{' '}
                <span className="kh-ltr inline-block">{formatBytes(mem.total)}</span> · کش هسته{' '}
                <span className="kh-ltr inline-block">{formatBytes(pageCacheBytes)}</span>
              </span>
            ),
          },
          {
            label: `فضای دیسک (${primaryMountLabel})`,
            value: `${disk.primary.usedPercent.toFixed(1)}٪`,
            tone: disk.primary.usedPercent > 90 ? 'danger' : disk.primary.usedPercent > 78 ? 'warning' : 'default',
            hint: (
              <span>
                <span className="kh-ltr inline-block">{formatBytes(disk.primary.usedBytes)}</span> از{' '}
                <span className="kh-ltr inline-block">{formatBytes(disk.primary.totalBytes)}</span> · آزاد{' '}
                <span className="kh-ltr inline-block">{formatBytes(disk.primary.availableBytes)}</span>
              </span>
            ),
          },
          {
            label: 'پخش زنده و شبکه',
            value: `${activeStreams.total.toLocaleString('fa-IR')} استریم`,
            tone: 'accent',
            hint: (
              <span>
                پخش <span className="kh-ltr inline-block">{formatRate(activeStreams.liveBandwidthBps)}</span> · TX{' '}
                <span className="kh-ltr inline-block">{formatRate(netTotals.txBytesPerSec)}</span> · RX{' '}
                <span className="kh-ltr inline-block">{formatRate(netTotals.rxBytesPerSec)}</span>
              </span>
            ),
          },
        ]}
      />

      {/* Consumer Breakdowns: RAM + Disk */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* RAM Breakdown */}
        <AdminSection
          title="حافظه رم (RAM) دقیقاً چه چیزهایی مصرف می‌کنند؟"
          description="محاسبه از /proc/meminfo و RSS واقعی فرایندها؛ کش قابل بازپس‌گیری لینوکس جداگانه نمایش داده شده است."
          actions={
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--kh-text-secondary)] kh-ltr">
              <MemoryStick size={14} className="text-[var(--kh-accent)]" aria-hidden />
              {formatBytes(mem.active)} / {formatBytes(mem.total)}
            </span>
          }
        >
          {/* Stacked RAM Bar */}
          <div className="mb-4">
            <div
              className="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06] border border-[var(--kh-border-subtle)]"
              role="img"
              aria-label="نمودار توزیع حافظه رم"
            >
              {sortedRamConsumers.map((item) => {
                const widthPct = Math.max(0, Math.min(100, item.percentOfTotal));
                if (widthPct <= 0.1) return null;
                return (
                  <div
                    key={item.id}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: RAM_COLORS[item.category] || '#64748b',
                    }}
                    title={`${item.label}: ${formatBytes(item.bytes)} (${item.percentOfTotal.toFixed(1)}%)`}
                    className="h-full transition-[width] duration-300 first:rounded-r-full last:rounded-l-full"
                  />
                );
              })}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--kh-text-muted)]">
              <span>
                در دسترس واقعی (MemAvailable):{' '}
                <strong className="text-[var(--kh-text-primary)] kh-ltr">{formatBytes(mem.available)}</strong>
              </span>
              {mem.swapTotal > 0 ? (
                <span>
                  Swap:{' '}
                  <strong className="text-[var(--kh-text-primary)] kh-ltr">
                    {formatBytes(mem.swapUsed)} / {formatBytes(mem.swapTotal)}
                  </strong>
                </span>
              ) : null}
              {mem.cgroupLimitBytes ? (
                <span>
                  محدودیت کانتینر:{' '}
                  <strong className="text-[var(--kh-text-primary)] kh-ltr">{formatBytes(mem.cgroupLimitBytes)}</strong>
                </span>
              ) : null}
            </div>
          </div>

          <div className="divide-y divide-[var(--kh-border-subtle)] border-t border-[var(--kh-border-subtle)]">
            {sortedRamConsumers.map((item) => (
              <div key={item.id} className="py-3 first:pt-3 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{ backgroundColor: RAM_COLORS[item.category] || '#64748b' }}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-[var(--kh-text-primary)]">{item.label}</span>
                        {item.reclaimable ? (
                          <span className="rounded border border-indigo-400/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                            قابل بازپس‌گیری خودکار
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--kh-text-muted)] break-words">{item.detail}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-left">
                    <div className="text-[13px] font-bold text-[var(--kh-text-primary)] kh-ltr kh-num">
                      {formatBytes(item.bytes)}
                    </div>
                    <div className="text-[11px] text-[var(--kh-text-muted)] kh-num">
                      {item.percentOfTotal.toFixed(1)}٪ از رم
                    </div>
                  </div>
                </div>

                {item.subItems && item.subItems.length > 0 ? (
                  <div className="mt-2.5 mr-5 space-y-1.5 border-r border-[var(--kh-border-default)] pr-3">
                    {item.subItems.map((sub, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <span className="text-[var(--kh-text-secondary)]">{sub.label}</span>
                          {sub.detail ? (
                            <span className="mr-1.5 text-[11px] text-[var(--kh-text-muted)]">({sub.detail})</span>
                          ) : null}
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--kh-text-primary)] kh-ltr kh-num">
                          {formatBytes(sub.bytes)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </AdminSection>

        {/* Disk Breakdown */}
        <AdminSection
          title={`فضای دیسک (${primaryMountLabel}) را چه فایل‌هایی پر کرده‌اند؟`}
          description={
            disk.breakdownStatus.lastScannedAt
              ? `آخرین اسکن کامل: ${new Date(disk.breakdownStatus.lastScannedAt).toLocaleTimeString('fa-IR')} (${disk.breakdownStatus.scanDurationMs ?? 0}ms)`
              : 'در حال محاسبه حجم پوشه‌های آرشیو، بکاپ‌ها و سیستم…'
          }
          actions={
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--kh-text-secondary)] kh-ltr">
              <HardDrive size={14} className="text-[var(--kh-accent)]" aria-hidden />
              {formatBytes(disk.primary.usedBytes)} / {formatBytes(disk.primary.totalBytes)}
            </span>
          }
        >
          {/* Stacked Disk Bar */}
          <div className="mb-4">
            <div
              className="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06] border border-[var(--kh-border-subtle)]"
              role="img"
              aria-label="نمودار تفکیک فضای دیسک"
            >
              {diskTargetSegments.map((item) => {
                const widthPct = Math.max(0, Math.min(100, item.percentOfDisk));
                if (widthPct <= 0.1) return null;
                return (
                  <div
                    key={item.id}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: DISK_COLORS[item.id] || '#64748b',
                    }}
                    title={`${item.label}: ${formatBytes(item.bytes)} (${item.percentOfDisk.toFixed(1)}% کل دیسک)`}
                    className="h-full transition-[width] duration-300 first:rounded-r-full"
                  />
                );
              })}
              {diskFreePercent > 0.1 ? (
                <div
                  style={{ width: `${diskFreePercent}%`, backgroundColor: '#27272a' }}
                  title={`فضای آزاد: ${formatBytes(disk.primary.availableBytes)} (${diskFreePercent.toFixed(1)}%)`}
                  className="h-full last:rounded-l-full"
                />
              ) : null}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--kh-text-muted)]">
              <span>
                فایل‌سیستم: <strong className="text-[var(--kh-text-secondary)] kh-ltr">{disk.primary.filesystem}</strong>
              </span>
              {disk.root && disk.root.mount !== disk.primary.mount ? (
                <span>
                  پارتیشن ریشه (<span className="kh-ltr">{disk.root.mount}</span>):{' '}
                  <strong className="text-[var(--kh-text-secondary)] kh-ltr">
                    {formatBytes(disk.root.usedBytes)} / {formatBytes(disk.root.totalBytes)}
                  </strong>
                </span>
              ) : null}
            </div>
          </div>

          {sortedDiskBreakdown.length > 0 ? (
            <div className="divide-y divide-[var(--kh-border-subtle)] border-t border-[var(--kh-border-subtle)]">
              {sortedDiskBreakdown.map((item: DiskCategoryItem) => (
                <div key={item.id} className="py-3 first:pt-3 last:pb-0 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{ backgroundColor: DISK_COLORS[item.id] || '#64748b' }}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-[var(--kh-text-primary)]">{item.label}</span>
                        {!item.onTargetDisk ? (
                          <span className="rounded border border-[var(--kh-border-default)] bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[var(--kh-text-muted)]">
                            پارتیشن/سرور مجزا
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--kh-text-muted)] break-words">{item.detail}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-left">
                    <div className="text-[13px] font-bold text-[var(--kh-text-primary)] kh-ltr kh-num">
                      {formatBytes(item.bytes)}
                    </div>
                    <div className="text-[11px] text-[var(--kh-text-muted)] kh-num">
                      {item.percentOfUsed.toFixed(1)}٪ از فضای پر شده · {item.percentOfDisk.toFixed(1)}٪ کل
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <AdminEmptyState title="در حال اندازه‌گیری دسته‌بندی دیسک…" description="نتیجه اسکن به‌زودی در همین بخش ظاهر می‌شود." />
          )}
        </AdminSection>
      </div>

      {/* CPU + Khime Internals & Active Streams + Network */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <AdminSection
          className="xl:col-span-7"
          title="تفکیک بار پردازنده (CPU) و وضعیت داخلی خیمه"
          description={`${cpu.model} · میانگین بار ۱/۵/۱۵ دقیقه: ${cpu.loadAvg.map((v) => v.toFixed(2)).join(' / ')}`}
          actions={
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--kh-text-secondary)] kh-ltr">
              <Cpu size={14} className="text-[var(--kh-accent)]" aria-hidden />
              Event Loop Lag: {cpu.eventLoopLagMs.toFixed(2)} ms
            </span>
          }
        >
          {/* CPU Stacked Bar */}
          <div className="space-y-2.5 mb-5">
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06] border border-[var(--kh-border-subtle)]">
              <div
                style={{ width: `${cpu.userPercent}%`, backgroundColor: '#10b981' }}
                title={`User: ${cpu.userPercent.toFixed(1)}%`}
              />
              <div
                style={{ width: `${cpu.systemPercent}%`, backgroundColor: '#3b82f6' }}
                title={`System/Kernel: ${cpu.systemPercent.toFixed(1)}%`}
              />
              <div
                style={{ width: `${cpu.ioWaitPercent}%`, backgroundColor: '#f59e0b' }}
                title={`I/O Wait: ${cpu.ioWaitPercent.toFixed(1)}%`}
              />
              <div
                style={{ width: `${cpu.stealPercent}%`, backgroundColor: '#ef4444' }}
                title={`Steal: ${cpu.stealPercent.toFixed(1)}%`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--kh-text-secondary)] kh-num">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-emerald-500" aria-hidden /> User: <strong>{cpu.userPercent.toFixed(1)}٪</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-blue-500" aria-hidden /> Kernel: <strong>{cpu.systemPercent.toFixed(1)}٪</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-amber-500" aria-hidden /> I/O Wait: <strong>{cpu.ioWaitPercent.toFixed(1)}٪</strong>
              </span>
              {cpu.stealPercent > 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-red-500" aria-hidden /> Steal: <strong>{cpu.stealPercent.toFixed(1)}٪</strong>
                </span>
              ) : null}
              <span className="text-[var(--kh-text-muted)]">
                آزاد: <strong className="text-[var(--kh-text-primary)]">{cpu.idlePercent.toFixed(1)}٪</strong>
              </span>
            </div>
          </div>

          {/* Per-core bars */}
          {cpu.perCore.length > 0 ? (
            <div className="mb-5">
              <p className="mb-2 text-xs font-semibold text-[var(--kh-text-secondary)]">مصرف تک‌تک هسته‌ها</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                {cpu.perCore.map((core) => (
                  <div
                    key={core.core}
                    className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/20 px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between text-[11px] kh-num">
                      <span className="text-[var(--kh-text-muted)] kh-ltr">Core {core.core}</span>
                      <span className="font-bold text-[var(--kh-text-primary)]">{core.percent.toFixed(0)}٪</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className={`h-full transition-[width] duration-300 ${
                          core.percent > 85 ? 'bg-red-400' : core.percent > 65 ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${Math.max(2, Math.min(100, core.percent))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Khime Workloads + Mongo stats */}
          <div className="border-t border-[var(--kh-border-subtle)] pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-[var(--kh-text-secondary)]">فعالیت‌های لحظه‌ای خیمه</h4>
              {khimeInternals.mongo?.enabled ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--kh-text-muted)]">
                  <Database size={12} className="text-blue-400" aria-hidden />
                  MongoDB {khimeInternals.mongo.isLocalProcess ? 'محلی' : 'ریموت'}:{' '}
                  <span className="text-[var(--kh-text-primary)] kh-ltr">
                    {formatBytes(khimeInternals.mongo.storageSizeBytes)}
                  </span>{' '}
                  ({khimeInternals.mongo.objects.toLocaleString('fa-IR')} سند)
                </span>
              ) : null}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {khimeInternals.workloads.map((w) => (
                <div
                  key={w.id}
                  className="flex items-start justify-between gap-2 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/20 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--kh-text-primary)]">{w.label}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--kh-text-muted)] truncate">{w.detail}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      w.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/[0.04] text-[var(--kh-text-muted)] border border-[var(--kh-border-subtle)]'
                    }`}
                  >
                    {w.status === 'active' ? 'فعال' : 'آماده‌باش'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </AdminSection>

        {/* Live Media Streams & Network Interfaces */}
        <AdminSection
          className="xl:col-span-5"
          title="پخش‌های زنده و ترافیک شبکه"
          description="استریم‌های باز صوتی/ویدیویی و سرعت لحظه‌ای کارت‌های شبکه سرور"
          actions={
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--kh-text-secondary)] kh-ltr">
              <Network size={14} className="text-[var(--kh-accent)]" aria-hidden />
              TX {formatRate(netTotals.txBytesPerSec)}
            </span>
          }
        >
          {/* Stream Counters */}
          <div className="grid grid-cols-4 gap-2 mb-4">
            {[
              { label: 'صوتی', count: activeStreams.audio },
              { label: 'نمایه', count: activeStreams.video },
              { label: 'تصویر', count: activeStreams.image },
              { label: 'دانلود', count: activeStreams.download },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/20 px-2.5 py-2 text-center"
              >
                <div className="text-lg font-bold text-[var(--kh-text-primary)] kh-num">
                  {s.count.toLocaleString('fa-IR')}
                </div>
                <div className="text-[11px] text-[var(--kh-text-muted)]">{s.label}</div>
              </div>
            ))}
          </div>

          {/* Active Streams List */}
          <div className="mb-5">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--kh-text-secondary)]">استریم‌های در حال ارسال هم‌اکنون</span>
              <span className="text-[11px] text-[var(--kh-text-muted)] kh-ltr">
                Buffer ~{formatBytes(activeStreams.estimatedBufferBytes, 1)}
              </span>
            </div>
            {activeStreams.items.length > 0 ? (
              <div className="max-h-56 overflow-y-auto divide-y divide-[var(--kh-border-subtle)] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/20">
                {activeStreams.items.map((st) => (
                  <div key={st.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--kh-text-primary)] truncate" title={st.relativePath}>
                        {st.fileName}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--kh-text-muted)]">
                        <span>{STREAM_KIND_LABELS[st.kind]}</span>
                        {st.rangeRequested ? <span className="kh-ltr">Range</span> : null}
                      </div>
                    </div>
                    <div className="shrink-0 text-left kh-ltr kh-num">
                      <div className="text-[var(--kh-text-primary)] font-semibold">{formatBytes(st.bytesTransferred, 1)}</div>
                      <div className="text-[11px] text-[var(--kh-text-muted)]">
                        {formatDurationShort(snapshot.collectedAt - st.startedAt)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/15 px-3 py-5 text-center text-xs text-[var(--kh-text-muted)]">
                در این لحظه فایل صوتی یا ویدیویی در حال استریم باز نیست.
              </div>
            )}
          </div>

          {/* Network Interfaces */}
          <div className="border-t border-[var(--kh-border-subtle)] pt-4">
            <p className="mb-2 text-xs font-semibold text-[var(--kh-text-secondary)]">اینترفیس‌های شبکه سرور</p>
            {network.length > 0 ? (
              <div className="space-y-1.5">
                {network.map((nic) => (
                  <div
                    key={nic.iface}
                    className="flex items-center justify-between gap-2 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/20 px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-semibold text-[var(--kh-text-primary)] kh-ltr">{nic.iface}</span>
                    <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--kh-text-secondary)] kh-ltr kh-num">
                      <span>↓ {formatRate(nic.rx_sec)}</span>
                      <span>↑ {formatRate(nic.tx_sec)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--kh-text-muted)]">اطلاعات اینترفیس شبکه در دسترس نیست.</p>
            )}
          </div>
        </AdminSection>
      </div>

      {/* Top Processes Table */}
      <AdminSection
        title={processView === 'cpu' ? 'پرمصرف‌ترین فرایندها بر اساس پردازنده (CPU)' : 'پرمصرف‌ترین فرایندها بر اساس حافظه (RAM)'}
        description="پایش لحظه‌ای فرایندهای فعال سیستم‌عامل، پایگاه داده، کانتینرها و خیمه"
        noPadding
        actions={
          <div className="inline-flex rounded-[var(--kh-radius-md)] border border-[var(--kh-border-default)] bg-black/25 p-0.5">
            <button
              type="button"
              onClick={() => setProcessView('ram')}
              className={`rounded-[6px] px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                processView === 'ram'
                  ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                  : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
              }`}
            >
              پرمصرف‌ترین رم
            </button>
            <button
              type="button"
              onClick={() => setProcessView('cpu')}
              className={`rounded-[6px] px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                processView === 'cpu'
                  ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                  : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
              }`}
            >
              پرمصرف‌ترین CPU
            </button>
          </div>
        }
      >
        {activeProcessRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="admin-stack w-full text-right">
              <thead>
                <tr className="text-[var(--kh-text-muted)] text-xs bg-black/20 border-b border-[var(--kh-border-subtle)]">
                  <th className="py-2.5 px-5">PID</th>
                  <th className="py-2.5 px-5">نام فرایند</th>
                  <th className="py-2.5 px-5">نقش</th>
                  <th className="py-2.5 px-5">پورت</th>
                  <th className="py-2.5 px-5">CPU (٪)</th>
                  <th className="py-2.5 px-5">رم (٪)</th>
                  <th className="py-2.5 px-5">حافظه واقعی (RSS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                {activeProcessRows.map((p) => (
                  <tr
                    key={`${p.pid}-${p.name}`}
                    className={`transition-colors ${p.isCurrentServer ? 'bg-emerald-500/[0.04]' : 'hover:bg-white/[0.02]'}`}
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[var(--kh-text-muted)] kh-ltr kh-num" data-label="PID">
                      {p.pid}
                    </td>
                    <td className="py-3 px-5 text-[13px] font-semibold text-[var(--kh-text-primary)]" data-label="نام فرایند">
                      <div className="flex items-center gap-2">
                        {p.isCurrentServer ? (
                          <Server size={14} className="text-emerald-400 shrink-0" aria-hidden />
                        ) : (
                          <Activity size={14} className="text-[var(--kh-text-muted)] shrink-0" aria-hidden />
                        )}
                        <span className="kh-ltr">{p.name}</span>
                        {p.isCurrentServer ? (
                          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            فرایند فعلی خیمه
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-3 px-5 text-xs text-[var(--kh-text-secondary)]" data-label="نقش">
                      {PROCESS_CATEGORY_LABELS[p.category] || 'سیستم'}
                    </td>
                    <td className="py-3 px-5 font-mono text-xs text-[var(--kh-text-muted)] kh-ltr" data-label="پورت">
                      {p.port || '—'}
                    </td>
                    <td
                      className={`py-3 px-5 font-mono text-xs kh-num ${
                        p.cpuPercent > 50 ? 'text-amber-300 font-bold' : 'text-[var(--kh-text-primary)]'
                      }`}
                      data-label="CPU"
                    >
                      {p.cpuPercent.toFixed(1)}٪
                    </td>
                    <td className="py-3 px-5 font-mono text-xs text-[var(--kh-text-primary)] kh-num" data-label="رم ٪">
                      {p.memPercent.toFixed(1)}٪
                    </td>
                    <td className="py-3 px-5 font-mono text-xs font-semibold text-[var(--kh-text-primary)] kh-ltr kh-num" data-label="RSS">
                      {formatBytes(p.rssBytes, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <AdminEmptyState title="داده‌ای برای فرایندها ثبت نشده است" />
        )}
      </AdminSection>
    </div>
  );
}
