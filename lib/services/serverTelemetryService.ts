import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { monitorEventLoopDelay, type IntervalHistogram } from 'perf_hooks';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const execFileAsync = promisify(execFile);

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma', '.opus']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg']);

export type ActiveMediaStreamKind = 'audio' | 'video' | 'image' | 'download';

export interface ActiveMediaStreamItem {
  id: string;
  kind: ActiveMediaStreamKind;
  fileName: string;
  relativePath: string;
  startedAt: number;
  bytesTransferred: number;
  rangeRequested: boolean;
}

export interface TelemetryProcessItem {
  pid: number;
  ppid: number;
  name: string;
  cpuPercent: number;
  memPercent: number;
  rssBytes: number;
  port: string;
  isCurrentServer: boolean;
  category: 'khime' | 'database' | 'search' | 'cache' | 'container' | 'webserver' | 'media' | 'system';
}

export interface RamConsumerItem {
  id: string;
  label: string;
  detail: string;
  bytes: number;
  percentOfTotal: number;
  category: 'khime' | 'database' | 'search' | 'cache' | 'container' | 'webserver' | 'media' | 'system' | 'reclaimable' | 'free';
  reclaimable?: boolean;
  subItems?: Array<{
    label: string;
    bytes: number;
    detail?: string;
  }>;
}

export interface DiskCategoryItem {
  id: string;
  label: string;
  detail: string;
  bytes: number;
  fileCount: number | null;
  percentOfDisk: number;
  percentOfUsed: number;
  onTargetDisk: boolean;
  accessible: boolean;
  pathHint?: string;
}

export interface DiskPartitionInfo {
  mount: string;
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface KhimeWorkloadItem {
  id: string;
  label: string;
  status: 'active' | 'idle';
  detail: string;
  count?: number;
}

export interface ServerTelemetrySnapshot {
  collectedAt: number;
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  nodeVersion: string;
  pid: number;
  cpu: {
    currentLoad: number;
    userPercent: number;
    systemPercent: number;
    ioWaitPercent: number;
    stealPercent: number;
    idlePercent: number;
    cores: number;
    model: string;
    loadAvg: [number, number, number];
    perCore: Array<{ core: number; percent: number }>;
    processCpuPercent: number;
    eventLoopLagMs: number;
    cgroupLimitCores: number | null;
  };
  mem: {
    total: number;
    used: number;
    active: number;
    free: number;
    available: number;
    buffers: number;
    cached: number;
    swapTotal: number;
    swapUsed: number;
    usedPercent: number;
    processRss: number;
    heapUsed: number;
    heapTotal: number;
    external: number;
    arrayBuffers: number;
    cgroupLimitBytes: number | null;
    cgroupCurrentBytes: number | null;
  };
  ramConsumers: RamConsumerItem[];
  disk: {
    primary: DiskPartitionInfo;
    root: DiskPartitionInfo | null;
    breakdown: DiskCategoryItem[];
    breakdownStatus: {
      scanning: boolean;
      lastScannedAt: number | null;
      scanDurationMs: number | null;
      measuredOnTargetDiskBytes: number;
    };
  };
  network: Array<{
    iface: string;
    rx_sec: number;
    tx_sec: number;
    rx_bytes: number;
    tx_bytes: number;
  }>;
  netTotals: {
    rxBytesPerSec: number;
    txBytesPerSec: number;
    liveMediaBandwidthBps: number;
  };
  activeStreams: {
    total: number;
    audio: number;
    video: number;
    image: number;
    download: number;
    liveBandwidthBps: number;
    estimatedBufferBytes: number;
    items: ActiveMediaStreamItem[];
  };
  khimeInternals: {
    musicIndexTracks: number;
    musicIndexEstimatedBytes: number;
    musicIndexingActive: boolean;
    musicIndexingProgress: { totalFiles: number; processedFiles: number } | null;
    socketConnections: number;
    telpatActiveRooms: number;
    telpatOnlineUsers: number;
    activeStreamsCount: number;
    workloads: KhimeWorkloadItem[];
    mongo: {
      enabled: boolean;
      isLocalProcess: boolean;
      dataSizeBytes: number;
      storageSizeBytes: number;
      indexSizeBytes: number;
      objects: number;
      collections: number;
    } | null;
  };
  topCpuProcesses: TelemetryProcessItem[];
  topMemProcesses: Array<TelemetryProcessItem & { mem: number }>;
  fsSize: Array<{ fs: string; mount: string; size: number; used: number; available: number; use: number }>;
}

export type TelemetryInitDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  uploadsDir: string;
  backupDir: string;
  mongoBackupDir?: string;
  getMusicIndex: () => Array<Record<string, any>>;
  getMusicIndexStatus: () => { running: boolean; totalFiles: number; processedFiles: number } | null;
  getSocketStats: () => { connections: number; telpatRooms?: number; onlineUsers?: number };
  getExtraWorkloads?: () => KhimeWorkloadItem[];
};

type CpuTickSample = {
  user: number;
  nice: number;
  sys: number;
  idle: number;
  iowait: number;
  irq: number;
  softirq: number;
  steal: number;
  total: number;
};

type NetSample = {
  at: number;
  ifaces: Map<string, { rx: number; tx: number }>;
};

const activeStreams = new Map<string, ActiveMediaStreamItem>();
let activeStreamSeq = 0;
let liveMediaWindowBytes = 0;
let lastMediaRateAt = Date.now();
let lastMediaRateBps = 0;
const streamChangeListeners = new Set<() => void>();

export function onActiveStreamsChanged(cb: () => void): () => void {
  streamChangeListeners.add(cb);
  return () => {
    streamChangeListeners.delete(cb);
  };
}

let streamNotifyTimer: NodeJS.Timeout | null = null;
function scheduleStreamNotify() {
  if (streamNotifyTimer) return;
  streamNotifyTimer = setTimeout(() => {
    streamNotifyTimer = null;
    for (const cb of streamChangeListeners) {
      try {
        cb();
      } catch {
        /* ignore */
      }
    }
  }, 150);
  if (typeof streamNotifyTimer.unref === 'function') streamNotifyTimer.unref();
}

export function trackActiveMediaStream(meta: {
  kind: ActiveMediaStreamKind;
  filePath: string;
  storageDir?: string;
  rangeRequested?: boolean;
}): { id: string; addBytes: (bytes: number) => void; close: () => void } {
  activeStreamSeq += 1;
  const id = `${Date.now().toString(36)}_${activeStreamSeq}`;
  const rel = meta.storageDir
    ? path.relative(meta.storageDir, meta.filePath).replace(/\\/g, '/')
    : meta.filePath;
  const entry: ActiveMediaStreamItem = {
    id,
    kind: meta.kind,
    fileName: path.basename(meta.filePath) || 'media',
    relativePath: rel,
    startedAt: Date.now(),
    bytesTransferred: 0,
    rangeRequested: Boolean(meta.rangeRequested),
  };
  activeStreams.set(id, entry);
  scheduleStreamNotify();

  let closed = false;
  return {
    id,
    addBytes: (bytes: number) => {
      if (closed || !Number.isFinite(bytes) || bytes <= 0) return;
      entry.bytesTransferred += bytes;
      liveMediaWindowBytes += bytes;
    },
    close: () => {
      if (closed) return;
      closed = true;
      activeStreams.delete(id);
      scheduleStreamNotify();
    },
  };
}

let depsRef: TelemetryInitDeps | null = null;
let prevCpuAll: CpuTickSample | null = null;
let prevCpuCores: CpuTickSample[] = [];
let prevProcCpu: { usage: NodeJS.CpuUsage; at: number } | null = null;
let prevNetSample: NetSample | null = null;
let eventLoopHistogram: IntervalHistogram | null = null;

try {
  eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
  eventLoopHistogram.enable();
} catch {
  eventLoopHistogram = null;
}

let cachedPortMapAt = 0;
let cachedPortMap = new Map<number, Set<number>>();

let cachedMongoStatsAt = 0;
let cachedMongoStats: ServerTelemetrySnapshot['khimeInternals']['mongo'] = null;

let cachedDiskScanAt: number | null = null;
let cachedDiskScanDurationMs: number | null = null;
let diskScanInFlight: Promise<void> | null = null;
let cachedDiskCategories: DiskCategoryItem[] = [];
let cachedDiskMeasuredBytes = 0;
const DISK_SCAN_TTL_MS = 3 * 60_000;

let cachedIndexBytesAt = 0;
let cachedIndexLength = -1;
let cachedIndexEstimatedBytes = 0;

export function initServerTelemetry(deps: TelemetryInitDeps): void {
  depsRef = deps;
  // Prime CPU & Net baselines immediately
  const procStat = readProcStat();
  if (procStat) {
    prevCpuAll = procStat.all;
    prevCpuCores = procStat.cores;
  }
  prevProcCpu = { usage: process.cpuUsage(), at: Date.now() };
  const netIfaces = readProcNetDev();
  if (netIfaces) {
    prevNetSample = { at: Date.now(), ifaces: netIfaces };
  }
  // Kick off non-blocking initial disk breakdown in the background
  setTimeout(() => {
    void triggerDiskBreakdownScan(false);
  }, 500).unref();
}

function readProcStat(): { all: CpuTickSample; cores: CpuTickSample[] } | null {
  try {
    if (!fs.existsSync('/proc/stat')) return null;
    const raw = fs.readFileSync('/proc/stat', 'utf8');
    let all: CpuTickSample | null = null;
    const cores: CpuTickSample[] = [];
    for (const line of raw.split('\n')) {
      if (!line.startsWith('cpu')) continue;
      const parts = line.trim().split(/\s+/);
      const tag = parts[0];
      const nums = parts.slice(1).map((n) => Number(n) || 0);
      const user = nums[0] || 0;
      const nice = nums[1] || 0;
      const sys = nums[2] || 0;
      const idle = nums[3] || 0;
      const iowait = nums[4] || 0;
      const irq = nums[5] || 0;
      const softirq = nums[6] || 0;
      const steal = nums[7] || 0;
      const total = user + nice + sys + idle + iowait + irq + softirq + steal;
      const sample: CpuTickSample = { user, nice, sys, idle, iowait, irq, softirq, steal, total };
      if (tag === 'cpu') all = sample;
      else if (/^cpu\d+$/.test(tag)) cores.push(sample);
    }
    return all ? { all, cores } : null;
  } catch {
    return null;
  }
}

function computeCpuDelta(prev: CpuTickSample, cur: CpuTickSample) {
  const totalDelta = cur.total - prev.total;
  if (totalDelta <= 0) {
    return { currentLoad: 0, userPercent: 0, systemPercent: 0, ioWaitPercent: 0, stealPercent: 0, idlePercent: 100 };
  }
  const userD = (cur.user - prev.user) + (cur.nice - prev.nice);
  const sysD = (cur.sys - prev.sys) + (cur.irq - prev.irq) + (cur.softirq - prev.softirq);
  const iowaitD = cur.iowait - prev.iowait;
  const stealD = cur.steal - prev.steal;
  const idleD = cur.idle - prev.idle;
  const activeD = Math.max(0, totalDelta - idleD - iowaitD);
  const pct = (v: number) => Math.max(0, Math.min(100, Math.round((v / totalDelta) * 1000) / 10));
  return {
    currentLoad: pct(activeD),
    userPercent: pct(userD),
    systemPercent: pct(sysD),
    ioWaitPercent: pct(iowaitD),
    stealPercent: pct(stealD),
    idlePercent: pct(idleD + iowaitD),
  };
}

function readProcMeminfo(): {
  total: number;
  free: number;
  available: number;
  buffers: number;
  cached: number;
  activeUsed: number;
  swapTotal: number;
  swapUsed: number;
} | null {
  try {
    if (!fs.existsSync('/proc/meminfo')) return null;
    const raw = fs.readFileSync('/proc/meminfo', 'utf8');
    const kv = new Map<string, number>();
    for (const line of raw.split('\n')) {
      const m = /^([^:]+):\s+(\d+)/.exec(line);
      if (m) kv.set(m[1], Number(m[2]) * 1024);
    }
    const total = kv.get('MemTotal') || os.totalmem();
    const free = kv.get('MemFree') ?? os.freemem();
    const buffers = kv.get('Buffers') || 0;
    const cached = (kv.get('Cached') || 0) + (kv.get('SReclaimable') || 0);
    const available = kv.get('MemAvailable') ?? Math.min(total, free + buffers + cached);
    const activeUsed = Math.max(0, total - available);
    const swapTotal = kv.get('SwapTotal') || 0;
    const swapFree = kv.get('SwapFree') || 0;
    return {
      total,
      free,
      available,
      buffers,
      cached,
      activeUsed,
      swapTotal,
      swapUsed: Math.max(0, swapTotal - swapFree),
    };
  } catch {
    return null;
  }
}

function readCgroupLimits(): {
  memLimitBytes: number | null;
  memCurrentBytes: number | null;
  cpuLimitCores: number | null;
} {
  let memLimitBytes: number | null = null;
  let memCurrentBytes: number | null = null;
  let cpuLimitCores: number | null = null;
  try {
    if (fs.existsSync('/sys/fs/cgroup/memory.max')) {
      const raw = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      if (raw !== 'max' && /^\d+$/.test(raw)) {
        const val = Number(raw);
        if (val > 0 && val < os.totalmem() * 1.05) memLimitBytes = val;
      }
    }
    if (fs.existsSync('/sys/fs/cgroup/memory.current')) {
      const raw = fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim();
      if (/^\d+$/.test(raw)) memCurrentBytes = Number(raw);
    }
    if (fs.existsSync('/sys/fs/cgroup/cpu.max')) {
      const [quotaStr, periodStr] = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
      if (quotaStr !== 'max' && /^\d+$/.test(quotaStr) && /^\d+$/.test(periodStr || '')) {
        const q = Number(quotaStr);
        const p = Number(periodStr);
        if (q > 0 && p > 0) cpuLimitCores = Math.round((q / p) * 100) / 100;
      }
    }
  } catch {
    /* ignore */
  }
  return { memLimitBytes, memCurrentBytes, cpuLimitCores };
}

function readProcNetDev(): Map<string, { rx: number; tx: number }> | null {
  try {
    if (!fs.existsSync('/proc/net/dev')) return null;
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    const out = new Map<string, { rx: number; tx: number }>();
    for (const line of raw.split('\n').slice(2)) {
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const iface = line.slice(0, colon).trim();
      if (!iface || iface === 'lo') continue;
      const cols = line.slice(colon + 1).trim().split(/\s+/);
      const rx = Number(cols[0]) || 0;
      const tx = Number(cols[8]) || 0;
      out.set(iface, { rx, tx });
    }
    return out;
  } catch {
    return null;
  }
}

function readStatFsForPath(targetPath: string, fallbackMount = '/'): DiskPartitionInfo | null {
  try {
    const resolved = fs.existsSync(targetPath) ? targetPath : fallbackMount;
    if (typeof (fs as any).statfsSync === 'function') {
      const st = (fs as any).statfsSync(resolved);
      const bsize = Number(st.bsize || st.frsize || 4096);
      const totalBytes = Number(st.blocks || 0) * bsize;
      const freeBytes = Number(st.bfree || 0) * bsize;
      const availableBytes = Number(st.bavail ?? st.bfree ?? 0) * bsize;
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
      return {
        mount: fallbackMount,
        filesystem: 'local',
        totalBytes,
        usedBytes,
        availableBytes,
        freeBytes,
        usedPercent,
      };
    }
  } catch {
    /* fallback below */
  }
  return null;
}

async function readDfForPath(targetPath: string): Promise<DiskPartitionInfo | null> {
  try {
    const resolved = fs.existsSync(targetPath) ? targetPath : '/';
    const { stdout } = await execFileAsync('df', ['-B1', '-P', resolved], { timeout: 2000 });
    const lines = stdout.trim().split('\n');
    if (lines.length < 2) return null;
    const cols = lines[1].trim().split(/\s+/);
    if (cols.length < 6) return null;
    const totalBytes = Number(cols[1]) || 0;
    const usedBytes = Number(cols[2]) || 0;
    const availableBytes = Number(cols[3]) || 0;
    const mount = cols.slice(5).join(' ') || '/';
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    return {
      mount,
      filesystem: cols[0] || 'disk',
      totalBytes,
      usedBytes,
      availableBytes,
      freeBytes: availableBytes,
      usedPercent,
    };
  } catch {
    return readStatFsForPath(targetPath);
  }
}

async function getPidToPortsMap(): Promise<Map<number, Set<number>>> {
  const now = Date.now();
  if (now - cachedPortMapAt < 5000 && cachedPortMap.size > 0) {
    return cachedPortMap;
  }
  const map = new Map<number, Set<number>>();
  try {
    const { stdout } = await execFileAsync('ss', ['-tulnpH'], { timeout: 1500 });
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      const portMatch = /:(\d+)\s/.exec(line);
      if (!portMatch) continue;
      const port = Number(portMatch[1]);
      if (!Number.isFinite(port)) continue;
      const pidMatches = line.matchAll(/pid=(\d+)/g);
      for (const pm of pidMatches) {
        const pid = Number(pm[1]);
        if (!Number.isFinite(pid)) continue;
        if (!map.has(pid)) map.set(pid, new Set());
        map.get(pid)!.add(port);
      }
    }
    cachedPortMap = map;
    cachedPortMapAt = now;
  } catch {
    /* ss not installed or restricted; keep empty/previous */
  }
  return cachedPortMap;
}

function classifyProcessName(comm: string, pid: number): TelemetryProcessItem['category'] {
  if (pid === process.pid) return 'khime';
  const low = comm.toLowerCase();
  if (/mongo/.test(low)) return 'database';
  if (/meili/.test(low)) return 'search';
  if (/redis/.test(low)) return 'cache';
  if (/docker|containerd|runc/.test(low)) return 'container';
  if (/nginx|caddy|haproxy|apache|httpd/.test(low)) return 'webserver';
  if (/ffmpeg|ffprobe/.test(low)) return 'media';
  if (/node|tsx|pm2/.test(low)) return 'khime';
  return 'system';
}

async function readHostProcesses(totalRamBytes: number): Promise<TelemetryProcessItem[]> {
  try {
    const [psOut, portMap] = await Promise.all([
      execFileAsync('ps', ['-eo', 'pid,ppid,comm,%cpu,%mem,rss', '--sort=-rss'], { timeout: 2000 }),
      getPidToPortsMap(),
    ]);
    const list: TelemetryProcessItem[] = [];
    for (const line of psOut.stdout.trim().split('\n').slice(1)) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)/.exec(line);
      if (!m) continue;
      const pid = Number(m[1]);
      const ppid = Number(m[2]);
      const name = m[3];
      const cpuPercent = Number(m[4]) || 0;
      const rssBytes = (Number(m[6]) || 0) * 1024;
      const memPercent = totalRamBytes > 0 ? Math.round((rssBytes / totalRamBytes) * 1000) / 10 : Number(m[5]) || 0;
      const ports = portMap.get(pid);
      list.push({
        pid,
        ppid,
        name: pid === process.pid ? `${name} (Khime Server)` : name,
        cpuPercent,
        memPercent,
        rssBytes,
        port: ports && ports.size > 0 ? Array.from(ports).slice(0, 4).join(', ') : '—',
        isCurrentServer: pid === process.pid,
        category: classifyProcessName(name, pid),
      });
    }
    return list;
  } catch {
    return [];
  }
}

async function readMongoDbStats(
  store: MontiboxDataStore | undefined,
  processes: TelemetryProcessItem[],
): Promise<ServerTelemetrySnapshot['khimeInternals']['mongo']> {
  const isLocalProcess = processes.some((p) => p.category === 'database');
  if (!store || !store.mongo) {
    return {
      enabled: false,
      isLocalProcess,
      dataSizeBytes: 0,
      storageSizeBytes: 0,
      indexSizeBytes: 0,
      objects: 0,
      collections: 0,
    };
  }
  const now = Date.now();
  if (cachedMongoStats && now - cachedMongoStatsAt < 30_000) {
    return { ...cachedMongoStats, isLocalProcess };
  }
  try {
    const db = store.getClient().db();
    const stats = await db.stats();
    cachedMongoStats = {
      enabled: true,
      isLocalProcess,
      dataSizeBytes: Number(stats.dataSize || 0),
      storageSizeBytes: Number(stats.storageSize || 0),
      indexSizeBytes: Number(stats.indexSize || 0),
      objects: Number(stats.objects || 0),
      collections: Number(stats.collections || 0),
    };
    cachedMongoStatsAt = now;
    return cachedMongoStats;
  } catch {
    return {
      enabled: true,
      isLocalProcess,
      dataSizeBytes: 0,
      storageSizeBytes: 0,
      indexSizeBytes: 0,
      objects: 0,
      collections: 0,
    };
  }
}

function estimateMusicIndexMemoryBytes(musicIndex: Array<Record<string, any>>): number {
  if (musicIndex.length === cachedIndexLength && Date.now() - cachedIndexBytesAt < 30_000) {
    return cachedIndexEstimatedBytes;
  }
  // Sample up to 60 items to estimate real JSON/V8 heap footprint accurately without O(N) stall
  const sampleSize = Math.min(60, musicIndex.length);
  if (sampleSize === 0) {
    cachedIndexLength = 0;
    cachedIndexEstimatedBytes = 0;
    cachedIndexBytesAt = Date.now();
    return 0;
  }
  let sampleBytes = 0;
  const step = Math.max(1, Math.floor(musicIndex.length / sampleSize));
  let sampled = 0;
  for (let i = 0; i < musicIndex.length && sampled < sampleSize; i += step) {
    try {
      // V8 object properties + UTF-16 string overhead is ~2.2x serialized JSON length
      sampleBytes += Buffer.byteLength(JSON.stringify(musicIndex[i] || {}), 'utf8') * 2.2;
    } catch {
      sampleBytes += 1024;
    }
    sampled += 1;
  }
  cachedIndexLength = musicIndex.length;
  cachedIndexEstimatedBytes = Math.round((sampleBytes / Math.max(1, sampled)) * musicIndex.length);
  cachedIndexBytesAt = Date.now();
  return cachedIndexEstimatedBytes;
}

async function walkDirectory(
  rootDir: string,
  onFile: (fullPath: string, relPath: string, size: number) => void,
  opts?: { maxDepth?: number },
): Promise<{ accessible: boolean }> {
  if (!rootDir || !fs.existsSync(rootDir)) return { accessible: false };
  const maxDepth = opts?.maxDepth ?? 16;
  let scannedCount = 0;
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }];
  let accessible = false;

  while (queue.length > 0) {
    const current = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
      accessible = true;
    } catch {
      continue;
    }
    for (const ent of entries) {
      const fullPath = path.join(current.dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (current.depth < maxDepth) {
          queue.push({ dir: fullPath, depth: current.depth + 1 });
        }
      } else if (ent.isFile()) {
        try {
          const st = await fs.promises.stat(fullPath);
          onFile(fullPath, path.relative(rootDir, fullPath).replace(/\\/g, '/'), st.size);
        } catch {
          /* ignore */
        }
      }
      scannedCount += 1;
      if (scannedCount % 300 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
  }
  return { accessible };
}

async function measureDirTotal(dirPath: string): Promise<{ bytes: number; files: number; accessible: boolean }> {
  let bytes = 0;
  let files = 0;
  const { accessible } = await walkDirectory(dirPath, (_fp, _rel, sz) => {
    bytes += sz;
    files += 1;
  });
  return { bytes, files, accessible };
}

function getFsDeviceId(targetPath: string): number | null {
  try {
    return fs.existsSync(targetPath) ? fs.statSync(targetPath).dev : null;
  } catch {
    return null;
  }
}

export async function triggerDiskBreakdownScan(force = false): Promise<void> {
  if (!depsRef) return;
  if (diskScanInFlight) return diskScanInFlight;
  if (!force && cachedDiskScanAt && Date.now() - cachedDiskScanAt < DISK_SCAN_TTL_MS && cachedDiskCategories.length > 0) {
    return;
  }

  const run = async () => {
    const startMs = Date.now();
    const deps = depsRef!;
    const primaryDisk = (await readDfForPath(deps.storageDir)) || {
      mount: '/',
      filesystem: 'local',
      totalBytes: 0,
      usedBytes: 0,
      availableBytes: 0,
      freeBytes: 0,
      usedPercent: 0,
    };
    const targetDev = getFsDeviceId(deps.storageDir) ?? getFsDeviceId('/');

    let tracksBytes = 0;
    let tracksCount = 0;
    let coversBytes = 0;
    let coversCount = 0;
    let namayehBytes = 0;
    let namayehCount = 0;
    let storageUploadsBytes = 0;
    let storageUploadsCount = 0;
    let storageOtherBytes = 0;
    let storageOtherCount = 0;

    await walkDirectory(deps.storageDir, (_full, rel, size) => {
      const top = rel.split('/')[0]?.toLowerCase() || '';
      const ext = path.extname(rel).toLowerCase();
      const baseLower = path.basename(rel).toLowerCase();

      if (top === 'namayeh') {
        namayehBytes += size;
        namayehCount += 1;
      } else if (
        top === 'uploads' ||
        top === '.bot-upload-tmp' ||
        top === 'temp' ||
        top === 'tmp'
      ) {
        storageUploadsBytes += size;
        storageUploadsCount += 1;
      } else if (
        top === '.thumbnails' ||
        top === 'thumbnails' ||
        top === 'curatedcovers' ||
        top === 'promoslides' ||
        top === 'userbanners' ||
        top === 'artistbanners' ||
        baseLower.includes('.cover.') ||
        IMAGE_EXTS.has(ext)
      ) {
        coversBytes += size;
        coversCount += 1;
      } else if (AUDIO_EXTS.has(ext)) {
        tracksBytes += size;
        tracksCount += 1;
      } else {
        storageOtherBytes += size;
        storageOtherCount += 1;
      }
    });

    // Separate app uploads dir + music index cache + app data folder
    const resolvedUploadsDir = path.resolve(deps.uploadsDir);
    const resolvedStorageDir = path.resolve(deps.storageDir);
    const uploadsInsideStorage = resolvedUploadsDir.startsWith(resolvedStorageDir + path.sep);
    const extraUploads = !uploadsInsideStorage
      ? await measureDirTotal(deps.uploadsDir)
      : { bytes: 0, files: 0, accessible: true };

    const appDataDir = path.join(process.cwd(), 'data');
    const appDataStats = await measureDirTotal(appDataDir);
    let cacheJsonBytes = 0;
    let cacheJsonCount = 0;
    for (const cacheFile of ['music-index-cache.json', 'namayeh-cache.json']) {
      const cf = path.join(process.cwd(), cacheFile);
      try {
        if (fs.existsSync(cf)) {
          cacheJsonBytes += fs.statSync(cf).size;
          cacheJsonCount += 1;
        }
      } catch {
        /* ignore */
      }
    }

    const totalTempAndUploadsBytes =
      storageUploadsBytes + extraUploads.bytes + appDataStats.bytes + cacheJsonBytes + storageOtherBytes;
    const totalTempAndUploadsCount =
      storageUploadsCount + extraUploads.files + appDataStats.files + cacheJsonCount + storageOtherCount;
    const tempOnTarget =
      targetDev == null ||
      getFsDeviceId(deps.storageDir) === targetDev;

    // Backups & Cron archives (platform backupDir + mongoBackupDir if distinct)
    const backupRoots = [...new Set([deps.backupDir, deps.mongoBackupDir].filter((d): d is string => Boolean(d)))].map((p) =>
      path.resolve(p),
    );
    let backupsBytes = 0;
    let backupsCount = 0;
    let backupsOnTarget = false;
    let backupsAccessible = false;
    for (const bDir of backupRoots) {
      if (!fs.existsSync(bDir)) continue;
      const bStat = await measureDirTotal(bDir);
      if (bStat.accessible) backupsAccessible = true;
      backupsBytes += bStat.bytes;
      backupsCount += bStat.files;
      if (targetDev == null || getFsDeviceId(bDir) === targetDev) {
        backupsOnTarget = true;
      }
    }

    // Optional host folders: MongoDB local data / Docker / App code & dependencies / Logs
    const appCodeDir = process.cwd();
    let appRuntimeBytes = 0;
    let appRuntimeFiles = 0;
    for (const sub of ['node_modules', 'dist', 'build']) {
      const p = path.join(appCodeDir, sub);
      if (fs.existsSync(p)) {
        const m = await measureDirTotal(p);
        appRuntimeBytes += m.bytes;
        appRuntimeFiles += m.files;
      }
    }
    const appRuntimeOnTarget = targetDev == null || getFsDeviceId(appCodeDir) === targetDev;

    // Check /var/lib/docker and /var/log and /var/lib/mongodb if readable by this user
    let dockerBytes = 0;
    let dockerAccessible = false;
    let dockerOnTarget = false;
    if (fs.existsSync('/var/lib/docker')) {
      const d = await measureDirTotal('/var/lib/docker');
      dockerBytes = d.bytes;
      dockerAccessible = d.accessible;
      dockerOnTarget = targetDev == null || getFsDeviceId('/var/lib/docker') === targetDev;
    }

    const mongoStats = await readMongoDbStats(deps.store, []);
    let localMongoBytes = 0;
    let localMongoOnTarget = false;
    if (fs.existsSync('/var/lib/mongodb')) {
      const m = await measureDirTotal('/var/lib/mongodb');
      if (m.accessible) {
        localMongoBytes = m.bytes;
        localMongoOnTarget = targetDev == null || getFsDeviceId('/var/lib/mongodb') === targetDev;
      }
    }
    if (localMongoBytes === 0 && mongoStats?.enabled && mongoStats.storageSizeBytes > 0) {
      localMongoBytes = mongoStats.storageSizeBytes + mongoStats.indexSizeBytes;
      // Only subtract from target disk if mongo is local process on same host/disk
      localMongoOnTarget = false;
    }

    const rawCategories: Array<Omit<DiskCategoryItem, 'percentOfDisk' | 'percentOfUsed'>> = [
      {
        id: 'tracks',
        label: 'مجموعه نواها و فایل‌های صوتی',
        detail: `${tracksCount.toLocaleString('fa-IR')} فایل صوتی در آرشیو`,
        bytes: tracksBytes,
        fileCount: tracksCount,
        onTargetDisk: true,
        accessible: true,
        pathHint: deps.storageDir,
      },
      {
        id: 'covers',
        label: 'کاورها، تامبنیل‌ها و اسلایدرها',
        detail: `${coversCount.toLocaleString('fa-IR')} فایل تصویری و بندانگشتی`,
        bytes: coversBytes,
        fileCount: coversCount,
        onTargetDisk: true,
        accessible: true,
      },
      {
        id: 'namayeh',
        label: 'ویدیوهای نمایه (Namayeh)',
        detail: `${namayehCount.toLocaleString('fa-IR')} فایل ویدیویی`,
        bytes: namayehBytes,
        fileCount: namayehCount,
        onTargetDisk: true,
        accessible: true,
      },
      {
        id: 'backups',
        label: 'بکاپ‌ها و آرشیو کرون‌جاب‌ها',
        detail: backupsAccessible
          ? `${backupsCount.toLocaleString('fa-IR')} فایل بکاپ (${backupRoots[0] || '—'})`
          : `مسیر بکاپ خالی یا غیرقابل دسترس (${backupRoots[0] || '—'})`,
        bytes: backupsBytes,
        fileCount: backupsCount,
        onTargetDisk: backupsOnTarget,
        accessible: backupsAccessible,
        pathHint: backupRoots[0],
      },
      {
        id: 'uploads_temp',
        label: 'آپلودهای موقت، ربات و کش ایندکس',
        detail: `${totalTempAndUploadsCount.toLocaleString('fa-IR')} فایل موقت و داده کش`,
        bytes: totalTempAndUploadsBytes,
        fileCount: totalTempAndUploadsCount,
        onTargetDisk: tempOnTarget,
        accessible: true,
      },
      {
        id: 'app_runtime',
        label: 'وابستگی‌ها و سورس خیمه (node_modules / build)',
        detail: `${appRuntimeFiles.toLocaleString('fa-IR')} فایل اجرایی برنامه`,
        bytes: appRuntimeBytes,
        fileCount: appRuntimeFiles,
        onTargetDisk: appRuntimeOnTarget,
        accessible: true,
      },
    ];

    if (localMongoBytes > 0) {
      rawCategories.push({
        id: 'database',
        label: 'پایگاه داده MongoDB',
        detail: mongoStats
          ? `${mongoStats.collections.toLocaleString('fa-IR')} کالکشن · ${mongoStats.objects.toLocaleString('fa-IR')} سند`
          : 'فایل‌های دیتابیس محلی',
        bytes: localMongoBytes,
        fileCount: null,
        onTargetDisk: localMongoOnTarget,
        accessible: true,
      });
    }

    if (dockerAccessible && dockerBytes > 0) {
      rawCategories.push({
        id: 'docker',
        label: 'ایمیج‌ها و والیوم‌های Docker',
        detail: '/var/lib/docker',
        bytes: dockerBytes,
        fileCount: null,
        onTargetDisk: dockerOnTarget,
        accessible: true,
        pathHint: '/var/lib/docker',
      });
    }

    const measuredOnTarget = rawCategories
      .filter((c) => c.onTargetDisk)
      .reduce((sum, c) => sum + c.bytes, 0);
    const systemRemainderBytes = Math.max(0, primaryDisk.usedBytes - measuredOnTarget);
    rawCategories.push({
      id: 'system_other',
      label: 'سیستم‌عامل، داکر، لاگ‌ها و سایر سرویس‌های سرور',
      detail: 'باقیمانده فضای اشغال‌شده پارتیشن خارج از پوشه‌های خیمه (OS، پکیج‌ها، کانتینر/لاگ)',
      bytes: systemRemainderBytes,
      fileCount: null,
      onTargetDisk: true,
      accessible: true,
    });

    const totalDisk = Math.max(1, primaryDisk.totalBytes);
    const usedDisk = Math.max(1, primaryDisk.usedBytes);
    cachedDiskCategories = rawCategories
      .map((c) => ({
        ...c,
        percentOfDisk: Math.round((c.bytes / totalDisk) * 1000) / 10,
        percentOfUsed: c.onTargetDisk ? Math.round((c.bytes / usedDisk) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.bytes - a.bytes);

    cachedDiskMeasuredBytes = measuredOnTarget;
    cachedDiskScanAt = Date.now();
    cachedDiskScanDurationMs = cachedDiskScanAt - startMs;
  };

  diskScanInFlight = run().finally(() => {
    diskScanInFlight = null;
  });
  return diskScanInFlight;
}

export async function collectServerTelemetrySnapshot(): Promise<ServerTelemetrySnapshot> {
  const deps = depsRef;
  const now = Date.now();

  // 1. CPU ticks delta (Linux /proc/stat)
  let procStat = readProcStat();
  if (procStat && !prevCpuAll) {
    prevCpuAll = procStat.all;
    prevCpuCores = procStat.cores;
    await new Promise((r) => setTimeout(r, 120));
    procStat = readProcStat();
  }
  let cpuStats = {
    currentLoad: 0,
    userPercent: 0,
    systemPercent: 0,
    ioWaitPercent: 0,
    stealPercent: 0,
    idlePercent: 100,
  };
  const perCore: Array<{ core: number; percent: number }> = [];
  if (procStat && prevCpuAll) {
    cpuStats = computeCpuDelta(prevCpuAll, procStat.all);
    for (let i = 0; i < procStat.cores.length; i += 1) {
      const prevC = prevCpuCores[i];
      if (prevC) {
        perCore.push({ core: i, percent: computeCpuDelta(prevC, procStat.cores[i]).currentLoad });
      }
    }
    prevCpuAll = procStat.all;
    prevCpuCores = procStat.cores;
  } else {
    // Non-Linux fallback
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    cpuStats.currentLoad = total > 0 ? Math.round(((total - idle) / total) * 1000) / 10 : 0;
  }

  // Node process CPU %
  const curProcUsage = process.cpuUsage();
  let processCpuPercent = 0;
  if (prevProcCpu) {
    const elapsedUs = Math.max(1000, (now - prevProcCpu.at) * 1000);
    const usedUs =
      (curProcUsage.user - prevProcCpu.usage.user) +
      (curProcUsage.system - prevProcCpu.usage.system);
    const coreCount = Math.max(1, os.cpus().length);
    processCpuPercent = Math.min(100, Math.round((usedUs / (elapsedUs * coreCount)) * 1000) / 10);
  }
  prevProcCpu = { usage: curProcUsage, at: now };

  const eventLoopLagMs = eventLoopHistogram
    ? Math.round((Number(eventLoopHistogram.mean || 0) / 1e6) * 100) / 100
    : 0;
  if (eventLoopHistogram) {
    try {
      eventLoopHistogram.reset();
    } catch {
      /* ignore */
    }
  }

  // 2. RAM & cgroup limits
  const memInfo = readProcMeminfo();
  const totalRam = memInfo?.total ?? os.totalmem();
  const freeRam = memInfo?.free ?? os.freemem();
  const availableRam = memInfo?.available ?? freeRam;
  const buffersRam = memInfo?.buffers ?? 0;
  const cachedRam = memInfo?.cached ?? 0;
  const activeUsedRam = memInfo?.activeUsed ?? Math.max(0, totalRam - availableRam);
  const ramUsedPercent = totalRam > 0 ? Math.round((activeUsedRam / totalRam) * 1000) / 10 : 0;
  const cgroup = readCgroupLimits();
  const nodeMem = process.memoryUsage();

  // 3. Network stats + live active media bandwidth
  const netNow = readProcNetDev();
  const network: ServerTelemetrySnapshot['network'] = [];
  let netRxSec = 0;
  let netTxSec = 0;
  if (netNow && prevNetSample) {
    const dtSec = Math.max(0.1, (now - prevNetSample.at) / 1000);
    for (const [iface, vals] of netNow.entries()) {
      const prev = prevNetSample.ifaces.get(iface);
      const rxSec = prev ? Math.max(0, Math.round((vals.rx - prev.rx) / dtSec)) : 0;
      const txSec = prev ? Math.max(0, Math.round((vals.tx - prev.tx) / dtSec)) : 0;
      netRxSec += rxSec;
      netTxSec += txSec;
      network.push({
        iface,
        rx_sec: rxSec,
        tx_sec: txSec,
        rx_bytes: vals.rx,
        tx_bytes: vals.tx,
      });
    }
  }
  if (netNow) {
    prevNetSample = { at: now, ifaces: netNow };
  }

  const mediaElapsedMs = now - lastMediaRateAt;
  if (mediaElapsedMs >= 500) {
    lastMediaRateBps = Math.round((liveMediaWindowBytes * 1000) / mediaElapsedMs);
    liveMediaWindowBytes = 0;
    lastMediaRateAt = now;
  }

  // 4. Processes & MongoDB
  const processes = await readHostProcesses(totalRam);
  const mongoStats = await readMongoDbStats(deps?.store, processes);

  // 5. Active streams & Khime internals
  const streamList = Array.from(activeStreams.values()).sort((a, b) => b.startedAt - a.startedAt);
  let audioCount = 0;
  let videoCount = 0;
  let imageCount = 0;
  let downloadCount = 0;
  for (const s of streamList) {
    if (s.kind === 'audio') audioCount += 1;
    else if (s.kind === 'video') videoCount += 1;
    else if (s.kind === 'image') imageCount += 1;
    else downloadCount += 1;
  }
  // Each piped stream holds a 64KB ReadStream buffer + OS socket send buffer (~256KB)
  const estimatedStreamBufferBytes = streamList.length * (64 + 256) * 1024;

  const musicIndex = deps?.getMusicIndex() || [];
  const musicIndexBytes = estimateMusicIndexMemoryBytes(musicIndex);
  const indexStatus = deps?.getMusicIndexStatus() || null;
  const sockStats = deps?.getSocketStats() || { connections: 0, telpatRooms: 0, onlineUsers: 0 };
  const socketEstBytes = (sockStats.connections || 0) * 64 * 1024;

  // Build transparent RAM consumer breakdown
  const khimeHeapAndCodeBytes = Math.max(0, nodeMem.rss - Math.min(nodeMem.rss, musicIndexBytes + estimatedStreamBufferBytes + socketEstBytes));
  const ramConsumers: RamConsumerItem[] = [
    {
      id: 'khime_node',
      label: 'فرایند سرور خیمه (Node.js)',
      detail: `PID ${process.pid} · V8 Heap ${(nodeMem.heapUsed / 1048576).toFixed(0)} MB`,
      bytes: nodeMem.rss,
      percentOfTotal: totalRam > 0 ? Math.round((nodeMem.rss / totalRam) * 1000) / 10 : 0,
      category: 'khime',
      subItems: [
        {
          label: 'ایندکس موسیقی و کش‌های متادیتا در حافظه',
          bytes: Math.min(nodeMem.rss, musicIndexBytes),
          detail: `${musicIndex.length.toLocaleString('fa-IR')} نوا`,
        },
        {
          label: 'پخش‌های زنده صوتی/ویدیویی و سوکت‌های هم‌شنوی',
          bytes: Math.min(nodeMem.rss, estimatedStreamBufferBytes + socketEstBytes),
          detail: `${streamList.length.toLocaleString('fa-IR')} پخش فعال · ${(sockStats.connections || 0).toLocaleString('fa-IR')} سوکت`,
        },
        {
          label: 'هسته Node، V8 Heap و بافرهای خارجی',
          bytes: khimeHeapAndCodeBytes,
          detail: `Heap ${(nodeMem.heapUsed / 1048576).toFixed(1)} MB · External ${(nodeMem.external / 1048576).toFixed(1)} MB`,
        },
      ],
    },
  ];

  const groupMeta: Array<{
    id: string;
    category: TelemetryProcessItem['category'];
    label: string;
  }> = [
    { id: 'database', category: 'database', label: 'پایگاه داده MongoDB' },
    { id: 'search', category: 'search', label: 'موتور جستجو (Meilisearch)' },
    { id: 'cache', category: 'cache', label: 'حافظه موقت Redis' },
    { id: 'container', category: 'container', label: 'سرویس‌های Docker و کانتینرها' },
    { id: 'webserver', category: 'webserver', label: 'وب‌سرور و پراکسی (Nginx / Caddy)' },
    { id: 'media', category: 'media', label: 'پردازش رسانه (FFmpeg)' },
    { id: 'khime_workers', category: 'khime', label: 'سایر فرایندهای Node / PM2' },
    { id: 'system_procs', category: 'system', label: 'سایر فرایندهای سیستم‌عامل' },
  ];

  for (const gm of groupMeta) {
    const matched = processes.filter((p) => !p.isCurrentServer && p.category === gm.category);
    const sumBytes = matched.reduce((acc, p) => acc + p.rssBytes, 0);
    if (sumBytes <= 0) continue;
    ramConsumers.push({
      id: gm.id,
      label: gm.label,
      detail: `${matched.length.toLocaleString('fa-IR')} فرایند (${matched.slice(0, 3).map((m) => m.name).join('، ')})`,
      bytes: sumBytes,
      percentOfTotal: totalRam > 0 ? Math.round((sumBytes / totalRam) * 1000) / 10 : 0,
      category: gm.category,
    });
  }

  const pageCacheTotal = buffersRam + cachedRam;
  if (pageCacheTotal > 0) {
    ramConsumers.push({
      id: 'kernel_cache',
      label: 'کش دیسک هسته لینوکس (Page Cache & Buffers)',
      detail: 'حافظه قابل بازپس‌گیری خودکار توسط سیستم‌عامل برای افزایش سرعت خواندن نواها',
      bytes: pageCacheTotal,
      percentOfTotal: totalRam > 0 ? Math.round((pageCacheTotal / totalRam) * 1000) / 10 : 0,
      category: 'reclaimable',
      reclaimable: true,
    });
  }

  if (freeRam > 0) {
    ramConsumers.push({
      id: 'free_ram',
      label: 'حافظه کاملاً آزاد (Free)',
      detail: 'آماده تخصیص فوری',
      bytes: freeRam,
      percentOfTotal: totalRam > 0 ? Math.round((freeRam / totalRam) * 1000) / 10 : 0,
      category: 'free',
    });
  }

  // 6. Disk & cached breakdown
  const primaryDisk =
    (await readDfForPath(deps?.storageDir || '/')) ||
    readStatFsForPath(deps?.storageDir || '/', '/') || {
      mount: '/',
      filesystem: 'disk',
      totalBytes: 0,
      usedBytes: 0,
      availableBytes: 0,
      freeBytes: 0,
      usedPercent: 0,
    };
  const rootDisk = await readDfForPath('/');
  if (!cachedDiskScanAt && !diskScanInFlight) {
    void triggerDiskBreakdownScan(false);
  }

  const workloads: KhimeWorkloadItem[] = [
    {
      id: 'streams',
      label: 'پخش و دانلود زنده رسانه',
      status: streamList.length > 0 ? 'active' : 'idle',
      count: streamList.length,
      detail: streamList.length > 0
        ? `${audioCount} صوتی · ${videoCount} نمایه · ${downloadCount} دانلود`
        : 'بدون استریم باز در این لحظه',
    },
    {
      id: 'indexer',
      label: 'ایندکس‌ساز آرشیو موسیقی',
      status: indexStatus?.running ? 'active' : 'idle',
      detail: indexStatus?.running
        ? `${indexStatus.processedFiles}/${indexStatus.totalFiles} فایل`
        : `${musicIndex.length.toLocaleString('fa-IR')} نوا آماده در حافظه`,
    },
    {
      id: 'telpat',
      label: 'سوکت‌ها و اتاق‌های محفل',
      status: (sockStats.connections || 0) > 0 ? 'active' : 'idle',
      count: sockStats.connections || 0,
      detail: `${(sockStats.telpatRooms || 0).toLocaleString('fa-IR')} اتاق فعال · ${(sockStats.connections || 0).toLocaleString('fa-IR')} اتصال`,
    },
    ...(deps?.getExtraWorkloads ? deps.getExtraWorkloads() : []),
  ];

  const topCpuProcesses = [...processes]
    .sort((a, b) => b.cpuPercent - a.cpuPercent)
    .slice(0, 12);
  const topMemProcesses = [...processes]
    .sort((a, b) => b.rssBytes - a.rssBytes)
    .slice(0, 15)
    .map((p) => ({ ...p, mem: p.memPercent }));

  const cpus = os.cpus();
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [
    Math.round((rawLoad[0] || 0) * 100) / 100,
    Math.round((rawLoad[1] || 0) * 100) / 100,
    Math.round((rawLoad[2] || 0) * 100) / 100,
  ];

  const fsSizeList = [primaryDisk, ...(rootDisk && rootDisk.mount !== primaryDisk.mount ? [rootDisk] : [])].map((d) => ({
    fs: d.filesystem,
    mount: d.mount,
    size: d.totalBytes,
    used: d.usedBytes,
    available: d.availableBytes,
    use: d.usedPercent,
  }));

  return {
    collectedAt: now,
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    uptimeSeconds: Math.floor(os.uptime()),
    nodeVersion: process.version,
    pid: process.pid,
    cpu: {
      currentLoad: cpuStats.currentLoad,
      userPercent: cpuStats.userPercent,
      systemPercent: cpuStats.systemPercent,
      ioWaitPercent: cpuStats.ioWaitPercent,
      stealPercent: cpuStats.stealPercent,
      idlePercent: cpuStats.idlePercent,
      cores: cpus.length,
      model: cpus[0]?.model || 'CPU',
      loadAvg,
      perCore,
      processCpuPercent,
      eventLoopLagMs,
      cgroupLimitCores: cgroup.cpuLimitCores,
    },
    mem: {
      total: totalRam,
      used: activeUsedRam,
      active: activeUsedRam,
      free: freeRam,
      available: availableRam,
      buffers: buffersRam,
      cached: cachedRam,
      swapTotal: memInfo?.swapTotal ?? 0,
      swapUsed: memInfo?.swapUsed ?? 0,
      usedPercent: ramUsedPercent,
      processRss: nodeMem.rss,
      heapUsed: nodeMem.heapUsed,
      heapTotal: nodeMem.heapTotal,
      external: nodeMem.external,
      arrayBuffers: nodeMem.arrayBuffers,
      cgroupLimitBytes: cgroup.memLimitBytes,
      cgroupCurrentBytes: cgroup.memCurrentBytes,
    },
    ramConsumers,
    disk: {
      primary: primaryDisk,
      root: rootDisk,
      breakdown: cachedDiskCategories,
      breakdownStatus: {
        scanning: Boolean(diskScanInFlight),
        lastScannedAt: cachedDiskScanAt,
        scanDurationMs: cachedDiskScanDurationMs,
        measuredOnTargetDiskBytes: cachedDiskMeasuredBytes,
      },
    },
    network,
    netTotals: {
      rxBytesPerSec: netRxSec,
      txBytesPerSec: netTxSec,
      liveMediaBandwidthBps: lastMediaRateBps,
    },
    activeStreams: {
      total: streamList.length,
      audio: audioCount,
      video: videoCount,
      image: imageCount,
      download: downloadCount,
      liveBandwidthBps: lastMediaRateBps,
      estimatedBufferBytes: estimatedStreamBufferBytes,
      items: streamList.slice(0, 15),
    },
    khimeInternals: {
      musicIndexTracks: musicIndex.length,
      musicIndexEstimatedBytes: musicIndexBytes,
      musicIndexingActive: Boolean(indexStatus?.running),
      musicIndexingProgress: indexStatus?.running
        ? { totalFiles: indexStatus.totalFiles, processedFiles: indexStatus.processedFiles }
        : null,
      socketConnections: sockStats.connections || 0,
      telpatActiveRooms: sockStats.telpatRooms || 0,
      telpatOnlineUsers: sockStats.onlineUsers || 0,
      activeStreamsCount: streamList.length,
      workloads,
      mongo: mongoStats,
    },
    topCpuProcesses,
    topMemProcesses,
    fsSize: fsSizeList,
  };
}
