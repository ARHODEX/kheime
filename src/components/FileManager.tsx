import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Folder,
  File,
  FileText,
  Image as ImageIcon,
  Music,
  Video,
  Archive,
  Code,
  Download,
  Trash2,
  Search,
  List,
  Grid,
  RefreshCw,
  Moon,
  Sun,
  Settings as SettingsIcon,
  Home,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  Upload as UploadIcon,
  ArrowRight,
  Copy,
  Move,
  Edit3,
  X,
  Check,
  Info,
  Loader2,
  Clock,
  Zap,
  Menu,
  Lock,
  HardDrive,
  Eye,
  CheckSquare,
  Square,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import axios, { type CancelTokenSource } from 'axios';
import NProgress from 'nprogress';
import { toast } from 'sonner';
import 'nprogress/nprogress.css';

NProgress.configure({ showSpinner: false });

interface FileItem {
  name: string;
  type: 'file' | 'folder';
  size: number | null;
  modified: number;
  isImage?: boolean;
  isMusic?: boolean;
  isVideo?: boolean;
  isPdf?: boolean;
  hasCover?: boolean;
  artist?: string;
  album?: string;
}

interface SidebarDir {
  name: string;
  path: string;
}

interface UploadStatus {
  id: string;
  fileName: string;
  progress: number;
  speed: number;
  remainingTime: number;
  status: 'pending' | 'uploading' | 'completed' | 'error' | 'cancelled';
  cancelToken?: CancelTokenSource;
}

type CategoryFilter = 'all' | 'folders' | 'audio' | 'image' | 'video' | 'doc';
type SortOption = 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc' | 'date-desc';

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'همه' },
  { id: 'folders', label: 'پوشه‌ها' },
  { id: 'audio', label: 'صوت و نوا' },
  { id: 'image', label: 'تصویر' },
  { id: 'video', label: 'ویدیو' },
  { id: 'doc', label: 'اسناد' },
];

function formatSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(i >= 2 ? 1 : 0))} ${sizes[i]}`;
}

function formatDateFa(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

function getFileCategory(item: FileItem): Exclude<CategoryFilter, 'all'> {
  if (item.type === 'folder') return 'folders';
  if (item.isMusic) return 'audio';
  if (item.isImage) return 'image';
  if (item.isVideo) return 'video';
  const ext = getFileExtension(item.name);
  if (['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'wma', 'opus'].includes(ext)) return 'audio';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext)) return 'video';
  return 'doc';
}

function getFileTypeLabel(item: FileItem): string {
  if (item.type === 'folder') return 'پوشه';
  const ext = getFileExtension(item.name).toUpperCase();
  if (item.isMusic || getFileCategory(item) === 'audio') return ext ? `صوت ${ext}` : 'صوت';
  if (item.isImage || getFileCategory(item) === 'image') return ext ? `تصویر ${ext}` : 'تصویر';
  if (item.isVideo || getFileCategory(item) === 'video') return ext ? `ویدیو ${ext}` : 'ویدیو';
  if (item.isPdf || ext === 'PDF') return 'سند PDF';
  return ext || 'فایل';
}

function triggerFileDownload(filePath: string) {
  const a = document.createElement('a');
  a.href = `/api/download?file=${encodeURIComponent(filePath)}`;
  a.download = filePath.split('/').pop() || 'download';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function buildStreamUrl(filePath: string): string {
  return `/api/stream?file=${encodeURIComponent(filePath)}`;
}

export default function FileManager() {
  const params = useParams();
  const navigate = useNavigate();

  const currentDir = useMemo(
    () =>
      (params['*'] || '')
        .split('/')
        .filter(Boolean)
        .map((segment) => {
          try {
            return decodeURIComponent(segment);
          } catch {
            return segment;
          }
        })
        .join('/'),
    [params],
  );

  const [files, setFiles] = useState<FileItem[]>([]);
  const [sidebarDirs, setSidebarDirs] = useState<SidebarDir[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('name-asc');
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: FileItem } | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderTarget, setNewFolderTarget] = useState<'main' | 'modal'>('main');
  const [newFolderBusy, setNewFolderBusy] = useState(false);

  const [deleteTargets, setDeleteTargets] = useState<string[] | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [isMoveModalOpen, setIsMoveModalOpen] = useState(false);
  const [isCopyModalOpen, setIsCopyModalOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState('');
  const [modalCurrentDir, setModalCurrentDir] = useState('');
  const [modalFolders, setModalFolders] = useState<FileItem[]>([]);
  const [isModalLoading, setIsModalLoading] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [itemsToProcess, setItemsToProcess] = useState<string[]>([]);

  const [renameState, setRenameState] = useState<{ oldName: string; newName: string } | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);

  const [fmUnlocked, setFmUnlocked] = useState(false);
  const [fmUnlockInput, setFmUnlockInput] = useState('');
  const [fmUnlockError, setFmUnlockError] = useState('');
  const [fmStatusLoading, setFmStatusLoading] = useState(true);
  const [storageInfo, setStorageInfo] = useState({ total: 0, free: 0, appUsage: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [uploadQueue, setUploadQueue] = useState<UploadStatus[]>([]);
  const [uploadPanelCollapsed, setUploadPanelCollapsed] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);

  const uploadQueueRef = useRef<UploadStatus[]>([]);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const filesFetchGenRef = useRef(0);
  const dragDepthRef = useRef(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesLoadError, setFilesLoadError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  // Palette helpers (dark studio obsidian default, crisp light option)
  const theme = useMemo(
    () =>
      isDarkMode
        ? {
            canvas: 'bg-[#0b0e11] text-slate-100',
            rail: 'bg-[#101419] border-white/[0.07]',
            surface: 'bg-[#141920]',
            surfaceHover: 'hover:bg-[#1a212a]',
            header: 'bg-[#0b0e11]/90 border-white/[0.07]',
            border: 'border-white/[0.08]',
            borderSubtle: 'border-white/[0.06]',
            text: 'text-slate-100',
            muted: 'text-slate-400',
            faint: 'text-slate-500',
            input: 'bg-[#141920] border-white/[0.09] text-slate-100 placeholder:text-slate-500 focus:border-[var(--kh-accent)]',
            btnGhost: 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.08] text-slate-200',
            modal: 'bg-[#12171e] border-white/[0.1] text-slate-100',
            thumbBg: 'bg-[#0d1116]',
            menu: 'bg-[#151b23] border-white/[0.1] text-slate-200',
            rowHover: 'hover:bg-white/[0.035]',
            activeNav: 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border-[var(--kh-border-accent)]',
            inactiveNav: 'text-slate-300 hover:bg-white/[0.045] hover:text-white border-transparent',
          }
        : {
            canvas: 'bg-slate-50 text-slate-900',
            rail: 'bg-white border-slate-200',
            surface: 'bg-white',
            surfaceHover: 'hover:bg-slate-50',
            header: 'bg-white/90 border-slate-200',
            border: 'border-slate-200',
            borderSubtle: 'border-slate-100',
            text: 'text-slate-900',
            muted: 'text-slate-600',
            faint: 'text-slate-400',
            input: 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-teal-600',
            btnGhost: 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700',
            modal: 'bg-white border-slate-200 text-slate-900',
            thumbBg: 'bg-slate-100',
            menu: 'bg-white border-slate-200 text-slate-800',
            rowHover: 'hover:bg-slate-100/80',
            activeNav: 'bg-teal-50 text-teal-800 border-teal-200',
            inactiveNav: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border-transparent',
          },
    [isDarkMode],
  );

  const filesPathFromSegments = (segments: string[]) =>
    segments
      .filter(Boolean)
      .map((s) => encodeURIComponent(s))
      .join('/');

  const fullPathFor = useCallback(
    (name: string) => (currentDir ? `${currentDir}/${name}` : name),
    [currentDir],
  );

  const fetchFiles = useCallback(async (dir: string) => {
    const gen = ++filesFetchGenRef.current;
    setFilesLoading(true);
    setFilesLoadError(null);
    NProgress.start();
    try {
      const res = await fetch(`/api/list?dir=${encodeURIComponent(dir)}&_=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const data = await res.json();
      if (gen !== filesFetchGenRef.current) return;
      if (res.status === 401 || data.error === 'file_manager_locked') {
        setFmUnlocked(false);
        setFiles([]);
        setFilesLoadError('مدیریت فایل قفل است. برای ادامه رمز عبور را وارد کنید.');
        return;
      }
      if (data.error) throw new Error(String(data.error));
      setFiles(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      if (gen !== filesFetchGenRef.current) return;
      setFiles([]);
      setFilesLoadError(err instanceof Error ? err.message : 'خطا در بارگذاری این پوشه.');
    } finally {
      if (gen === filesFetchGenRef.current) {
        setFilesLoading(false);
        NProgress.done();
      }
    }
  }, []);

  const fetchSidebar = useCallback(async () => {
    try {
      const res = await fetch(`/api/sidebar?_${Date.now()}`, { cache: 'no-store', credentials: 'include' });
      const data = await res.json();
      if (res.status === 401 || data.error === 'file_manager_locked') {
        setFmUnlocked(false);
        setSidebarDirs([]);
        return;
      }
      setSidebarDirs(Array.isArray(data.dirs) ? data.dirs : []);
    } catch {
      /* ignore */
    }
  }, []);

  const fetchStorageInfo = useCallback(async () => {
    try {
      const res = await fetch(`/api/storage-info?_${Date.now()}`, { cache: 'no-store', credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setStorageInfo({
          total: Number(data.total) || 0,
          free: Number(data.free) || 0,
          appUsage: Number(data.appUsage) || 0,
        });
      }
    } catch {
      /* ignore */
    }
  }, []);

  const checkFmStatus = useCallback(async () => {
    setFmStatusLoading(true);
    try {
      const res = await fetch('/api/file-manager/status', { credentials: 'include', cache: 'no-store' });
      const data = await res.json();
      setFmUnlocked(Boolean(data.unlocked));
    } catch {
      setFmUnlocked(false);
    } finally {
      setFmStatusLoading(false);
    }
  }, []);

  const unlockFileManager = async () => {
    setFmUnlockError('');
    setUnlockBusy(true);
    try {
      const res = await fetch('/api/file-manager/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password: fmUnlockInput }),
      });
      if (!res.ok) {
        setFmUnlockError('رمز عبور اشتباه است. از رمز مدیریت فایل استفاده کنید.');
        return;
      }
      setFmUnlocked(true);
      setFmUnlockInput('');
      toast.success('قفل مدیریت فایل باز شد.');
      void fetchFiles(currentDir);
      void fetchSidebar();
      void fetchStorageInfo();
    } catch {
      setFmUnlockError('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const lockFileManager = useCallback(async () => {
    try {
      await fetch('/api/file-manager/lock', { method: 'POST', credentials: 'include' });
    } catch {
      /* ignore */
    }
    setFmUnlocked(false);
    setFiles([]);
    setSidebarDirs([]);
    setSelectedItems(new Set());
    toast.message('مدیریت فایل قفل شد.');
  }, []);

  useEffect(() => {
    void checkFmStatus();
  }, [checkFmStatus]);

  useEffect(() => {
    if (fmStatusLoading || !fmUnlocked) return;
    void fetchFiles(currentDir);
    void fetchSidebar();
    void fetchStorageInfo();
  }, [currentDir, fmUnlocked, fmStatusLoading, fetchFiles, fetchSidebar, fetchStorageInfo]);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setRenameState(null);
        setPreviewFile(null);
        setIsNewFolderOpen(false);
        setDeleteTargets(null);
        setIsMoveModalOpen(false);
        setIsCopyModalOpen(false);
        setIsSettingsOpen(false);
      }
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const openUploadPicker = () => {
    if (!fmUnlocked) {
      toast.error('ابتدا قفل مدیریت فایل را باز کنید.');
      return;
    }
    uploadInputRef.current?.click();
  };

  const handleContextMenu = (e: React.MouseEvent, item: FileItem) => {
    e.preventDefault();
    const menuW = 210;
    const menuH = 310;
    const x = Math.min(Math.max(12, e.clientX), window.innerWidth - menuW - 12);
    const y = Math.min(Math.max(12, e.clientY), window.innerHeight - menuH - 12);
    setContextMenu({ x, y, item });
  };

  const handleNavigate = (name: string) => {
    if (!fmUnlocked || filesLoading) return;
    setIsMobileSidebarOpen(false);
    setSelectedItems(new Set());
    setCategoryFilter('all');
    if (name === '..') {
      const parts = currentDir.split('/').filter(Boolean);
      parts.pop();
      navigate(parts.length ? `/files/${filesPathFromSegments(parts)}` : '/files');
    } else {
      const parts = currentDir ? [...currentDir.split('/').filter(Boolean), name] : [name];
      navigate(`/files/${filesPathFromSegments(parts)}`);
    }
  };

  const navigateToDir = (dirPath: string) => {
    if (!fmUnlocked) return;
    setIsMobileSidebarOpen(false);
    setSelectedItems(new Set());
    setCategoryFilter('all');
    const segments = dirPath.split('/').filter(Boolean);
    navigate(segments.length ? `/files/${filesPathFromSegments(segments)}` : '/files');
  };

  const openNewFolderModal = (target: 'main' | 'modal') => {
    if (!fmUnlocked) return;
    setNewFolderTarget(target);
    setNewFolderName('');
    setIsNewFolderOpen(true);
  };

  const submitCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!fmUnlocked || !name) return;
    setNewFolderBusy(true);
    try {
      const targetDir = newFolderTarget === 'modal' ? modalCurrentDir : currentDir;
      const res = await fetch('/api/create_folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: targetDir, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(data.message || 'ایجاد پوشه ناموفق بود.');
        return;
      }
      setIsNewFolderOpen(false);
      setNewFolderName('');
      toast.success(`پوشه «${name}» ایجاد شد.`);
      if (newFolderTarget === 'modal') {
        void fetchModalFolders(modalCurrentDir);
      } else {
        void fetchFiles(currentDir);
      }
      void fetchSidebar();
    } catch {
      toast.error('خطا در ارتباط با سرور برای ایجاد پوشه.');
    } finally {
      setNewFolderBusy(false);
    }
  };

  const requestDelete = (names: string[]) => {
    if (!fmUnlocked || names.length === 0) return;
    setDeleteTargets(names);
  };

  const confirmDelete = async () => {
    if (!fmUnlocked || !deleteTargets || deleteTargets.length === 0) return;
    setDeleteBusy(true);
    let okCount = 0;
    let failMsg = '';
    try {
      for (const name of deleteTargets) {
        try {
          const res = await fetch('/api/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            credentials: 'include',
            body: JSON.stringify({ dir: currentDir, name, password: '' }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.success) {
            failMsg = data?.message || `حذف «${name}» ناموفق بود.`;
          } else {
            okCount += 1;
            if (previewFile?.name === name) setPreviewFile(null);
          }
        } catch {
          failMsg = `خطا در حذف «${name}».`;
        }
      }

      if (okCount > 0) {
        toast.success(
          okCount === 1
            ? 'آیتم با موفقیت حذف شد.'
            : `${okCount.toLocaleString('fa-IR')} آیتم حذف شد.`,
        );
      }
      if (failMsg) toast.error(failMsg);

      setDeleteTargets(null);
      setSelectedItems(new Set());
      await fetchFiles(currentDir);
      await fetchSidebar();
      await fetchStorageInfo();
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRename = async () => {
    if (!renameState || !renameState.newName.trim() || !fmUnlocked) return;
    if (renameState.newName.trim() === renameState.oldName) {
      setRenameState(null);
      return;
    }
    setRenameBusy(true);
    try {
      const res = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          dir: currentDir,
          oldName: renameState.oldName,
          newName: renameState.newName.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setRenameState(null);
        toast.success('نام با موفقیت تغییر یافت.');
        void fetchFiles(currentDir);
        void fetchSidebar();
      } else {
        toast.error(data.message || 'تغییر نام ناموفق بود.');
      }
    } catch {
      toast.error('خطا در تغییر نام فایل.');
    } finally {
      setRenameBusy(false);
    }
  };

  const fetchModalFolders = useCallback(async (dir: string) => {
    setIsModalLoading(true);
    try {
      const res = await fetch(`/api/list?dir=${encodeURIComponent(dir)}&_=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const data = await res.json();
      if (res.status === 401 || data.error === 'file_manager_locked') {
        setFmUnlocked(false);
        setModalFolders([]);
        return;
      }
      if (Array.isArray(data.items)) {
        setModalFolders(data.items.filter((item: FileItem) => item.type === 'folder'));
      }
    } catch {
      setModalFolders([]);
    } finally {
      setIsModalLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isMoveModalOpen || isCopyModalOpen) {
      void fetchModalFolders(modalCurrentDir);
      setMoveTarget(modalCurrentDir);
    }
  }, [isMoveModalOpen, isCopyModalOpen, modalCurrentDir, fetchModalFolders]);

  const handleModalNavigate = (name: string) => {
    if (name === '..') {
      const parts = modalCurrentDir.split('/').filter(Boolean);
      parts.pop();
      setModalCurrentDir(parts.join('/'));
    } else {
      setModalCurrentDir(modalCurrentDir ? `${modalCurrentDir}/${name}` : name);
    }
  };

  const executeTransfer = async (mode: 'move' | 'copy') => {
    if (!fmUnlocked) return;
    setTransferBusy(true);
    try {
      const res = await fetch(mode === 'move' ? '/api/move' : '/api/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: currentDir, names: itemsToProcess, target: moveTarget, password: '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(
          mode === 'move'
            ? `${itemsToProcess.length.toLocaleString('fa-IR')} آیتم منتقل شد.`
            : `${itemsToProcess.length.toLocaleString('fa-IR')} آیتم کپی شد.`,
        );
        setIsMoveModalOpen(false);
        setIsCopyModalOpen(false);
        setModalCurrentDir('');
        setItemsToProcess([]);
        setSelectedItems(new Set());
        void fetchFiles(currentDir);
        void fetchStorageInfo();
      } else {
        toast.error(data.message || (mode === 'move' ? 'انتقال ناموفق بود.' : 'کپی ناموفق بود.'));
      }
    } catch {
      toast.error(mode === 'move' ? 'خطا در انتقال فایل‌ها.' : 'خطا در کپی فایل‌ها.');
    } finally {
      setTransferBusy(false);
    }
  };

  const processQueue = async (filesToUpload: File[], uploadStatuses: UploadStatus[]) => {
    setIsUploading(true);
    setUploadPanelCollapsed(false);

    const CONCURRENCY = 3;
    const queue = filesToUpload.map((f, i) => ({ file: f, status: uploadStatuses[i] }));

    const uploadNext = async () => {
      if (queue.length === 0) return;
      const { file, status } = queue.shift()!;

      const currentStatus = uploadQueueRef.current.find((s) => s.id === status.id);
      if (currentStatus?.status === 'cancelled') {
        await uploadNext();
        return;
      }

      const source = axios.CancelToken.source();
      const updateItem = (patch: Partial<UploadStatus>) => {
        setUploadQueue((prev) => prev.map((s) => (s.id === status.id ? { ...s, ...patch } : s)));
        uploadQueueRef.current = uploadQueueRef.current.map((s) => (s.id === status.id ? { ...s, ...patch } : s));
      };

      updateItem({ status: 'uploading', cancelToken: source });
      const formData = new FormData();
      formData.append('file', file);
      const startTime = Date.now();

      try {
        await axios.post(`/api/upload?dir=${encodeURIComponent(currentDir)}`, formData, {
          cancelToken: source.token,
          withCredentials: true,
          onUploadProgress: (progressEvent) => {
            if (progressEvent.total) {
              const progress = Math.round((progressEvent.loaded * 100) / progressEvent.total);
              const elapsedTime = Math.max(0.1, (Date.now() - startTime) / 1000);
              const speed = progressEvent.loaded / elapsedTime;
              const remainingBytes = Math.max(0, progressEvent.total - progressEvent.loaded);
              const remainingTime = speed > 0 ? remainingBytes / speed : 0;
              updateItem({ progress, speed, remainingTime });
            }
          },
        });
        updateItem({ status: 'completed', progress: 100 });
      } catch (err) {
        if (axios.isCancel(err)) {
          updateItem({ status: 'cancelled' });
        } else {
          updateItem({ status: 'error' });
        }
      }

      await uploadNext();
    };

    const workers = Array(Math.min(CONCURRENCY, queue.length))
      .fill(null)
      .map(() => uploadNext());
    await Promise.all(workers);

    setIsUploading(false);
    await fetchFiles(currentDir);
    await fetchSidebar();
    await fetchStorageInfo();
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement> | React.DragEvent) => {
    let selectedFiles: FileList | null = null;
    if ('files' in e.target && e.target.files) {
      selectedFiles = e.target.files;
    } else if ('dataTransfer' in e && e.dataTransfer.files) {
      selectedFiles = e.dataTransfer.files;
    }

    const filesArray = selectedFiles ? Array.from(selectedFiles) : [];
    if ('target' in e && e.target && 'value' in e.target) {
      (e.target as HTMLInputElement).value = '';
    }
    if (filesArray.length === 0) return;
    if (!fmUnlocked) {
      toast.error('ابتدا قفل مدیریت فایل را باز کنید.');
      return;
    }

    const newUploads: UploadStatus[] = filesArray.map((file: File) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      fileName: file.name,
      progress: 0,
      speed: 0,
      remainingTime: 0,
      status: 'pending',
    }));

    setUploadQueue((prev) => [...prev, ...newUploads]);
    uploadQueueRef.current = [...uploadQueueRef.current, ...newUploads];
    void processQueue(filesArray, newUploads);
  };

  const cancelUpload = (id: string) => {
    const status = uploadQueueRef.current.find((s) => s.id === id);
    if (status?.cancelToken) {
      status.cancelToken.cancel('cancelled');
    } else {
      setUploadQueue((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'cancelled' } : s)));
      uploadQueueRef.current = uploadQueueRef.current.map((s) => (s.id === id ? { ...s, status: 'cancelled' } : s));
    }
  };

  const clearCompletedUploads = () => {
    const activeOnly = (s: UploadStatus) => s.status === 'pending' || s.status === 'uploading';
    setUploadQueue((prev) => prev.filter(activeOnly));
    uploadQueueRef.current = uploadQueueRef.current.filter(activeOnly);
  };

  const renderFileThumb = (item: FileItem, compact = false) => {
    if (item.type === 'folder') {
      return (
        <div
          className={`flex items-center justify-center rounded-xl ${
            compact ? 'w-10 h-10' : 'w-16 h-16'
          } ${isDarkMode ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]' : 'bg-teal-50 text-teal-700'}`}
        >
          <Folder size={compact ? 20 : 34} strokeWidth={1.7} />
        </div>
      );
    }

    if (item.isImage || (item.isMusic && item.hasCover)) {
      const fp = fullPathFor(item.name);
      return (
        <img
          src={`/api/thumbnail?file=${encodeURIComponent(fp)}`}
          alt={item.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      );
    }

    const cat = getFileCategory(item);
    const ext = getFileExtension(item.name);
    const iconSize = compact ? 18 : 30;
    if (cat === 'audio') {
      return (
        <div className="flex flex-col items-center justify-center gap-1 text-teal-400">
          <Music size={iconSize} strokeWidth={1.6} />
          {!compact && ext ? <span className="text-[10px] font-mono uppercase tracking-wider opacity-75">{ext}</span> : null}
        </div>
      );
    }
    if (cat === 'video') {
      return (
        <div className="flex flex-col items-center justify-center gap-1 text-sky-400">
          <Video size={iconSize} strokeWidth={1.6} />
          {!compact && ext ? <span className="text-[10px] font-mono uppercase tracking-wider opacity-75">{ext}</span> : null}
        </div>
      );
    }
    if (cat === 'image') {
      return <ImageIcon size={iconSize} strokeWidth={1.6} className="text-emerald-400" />;
    }
    if (item.isPdf || ext === 'pdf') {
      return <FileText size={iconSize} strokeWidth={1.6} className="text-rose-400" />;
    }
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
      return <Archive size={iconSize} strokeWidth={1.6} className="text-amber-400" />;
    }
    if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'md', 'yml', 'yaml'].includes(ext)) {
      return <Code size={iconSize} strokeWidth={1.6} className="text-cyan-400" />;
    }
    return <File size={iconSize} strokeWidth={1.6} className={theme.faint} />;
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: files.length,
      folders: 0,
      audio: 0,
      image: 0,
      video: 0,
      doc: 0,
    };
    for (const f of files) {
      counts[getFileCategory(f)] += 1;
    }
    return counts;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files
      .filter((f) => {
        if (categoryFilter !== 'all' && getFileCategory(f) !== categoryFilter) return false;
        if (!q) return true;
        return (
          f.name.toLowerCase().includes(q) ||
          (f.artist || '').toLowerCase().includes(q) ||
          (f.album || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Folders always first
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        switch (sortBy) {
          case 'name-asc':
            return a.name.localeCompare(b.name, 'fa');
          case 'name-desc':
            return b.name.localeCompare(a.name, 'fa');
          case 'size-asc':
            return (a.size || 0) - (b.size || 0);
          case 'size-desc':
            return (b.size || 0) - (a.size || 0);
          case 'date-desc':
            return (b.modified || 0) - (a.modified || 0);
          default:
            return 0;
        }
      });
  }, [files, searchQuery, categoryFilter, sortBy]);

  const totalFolderBytes = useMemo(
    () => filteredFiles.reduce((acc, f) => acc + (f.type === 'file' ? f.size || 0 : 0), 0),
    [filteredFiles],
  );

  const toggleSelection = (name: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedItems((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (filteredFiles.length === 0) return;
    if (selectedItems.size === filteredFiles.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredFiles.map((f) => f.name)));
    }
  };

  const handleOpenItem = (item: FileItem) => {
    if (item.type === 'folder') {
      handleNavigate(item.name);
      return;
    }
    const cat = getFileCategory(item);
    if (cat === 'image' || cat === 'video' || cat === 'audio' || item.isPdf) {
      setPreviewFile(item);
    } else {
      triggerFileDownload(fullPathFor(item.name));
    }
  };

  const usedBytes = Math.max(0, storageInfo.total - storageInfo.free);
  const usedPct = storageInfo.total > 0 ? Math.min(100, Math.round((usedBytes / storageInfo.total) * 100)) : 0;
  const appPct = storageInfo.total > 0 ? Math.min(usedPct, Math.round((storageInfo.appUsage / storageInfo.total) * 100)) : 0;
  const activeUploadsCount = uploadQueue.filter((u) => u.status === 'uploading' || u.status === 'pending').length;
  const completedUploadsCount = uploadQueue.filter((u) => u.status === 'completed').length;

  const dirSegments = currentDir ? currentDir.split('/').filter(Boolean) : [];

  return (
    <div
      dir="rtl"
      className={`flex h-[100dvh] max-h-[100dvh] min-h-0 overflow-hidden transition-colors duration-200 ${theme.canvas}`}
      onDragEnter={(e) => {
        if (!fmUnlocked) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        if (!fmUnlocked) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!fmUnlocked) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e) => {
        if (!fmUnlocked) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        handleUpload(e);
      }}
    >
      {/* Hidden multi-file input */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept="audio/*,image/*,video/*,application/pdf,.mp3,.wav,.flac,.m4a,.ogg,.aac,.wma,.zip,.rar,.lrc"
        className="sr-only"
        onChange={handleUpload}
      />

      {/* Drag & Drop Fullscreen Overlay */}
      <AnimatePresence>
        {isDragging ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[140] flex items-center justify-center bg-black/65 backdrop-blur-sm p-6 pointer-events-none"
          >
            <div className="rounded-3xl border-2 border-dashed border-[var(--kh-accent)] bg-[#10161d]/95 px-10 py-12 text-center shadow-2xl max-w-md w-full space-y-3">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center text-[var(--kh-accent)]">
                <UploadIcon size={26} />
              </div>
              <h3 className="text-lg font-black text-white">فایل‌ها را اینجا رها کنید</h3>
              <p className="text-xs text-slate-400">
                مسیر مقصد:{' '}
                <span className="font-mono text-teal-300" dir="ltr">
                  /{currentDir || 'root'}
                </span>
              </p>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Lock Screen Overlay */}
      {(!fmUnlocked || fmStatusLoading) ? (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-[#090c0f]/95 backdrop-blur-md p-6">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#12171e] p-7 shadow-2xl"
          >
            {fmStatusLoading ? (
              <div className="flex flex-col items-center gap-3.5 py-8" role="status">
                <Loader2 className="h-8 w-8 animate-spin text-[var(--kh-accent)]" />
                <p className="text-xs text-slate-400">در حال بررسی وضعیت دسترسی…</p>
              </div>
            ) : (
              <>
                <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] text-[var(--kh-accent)]">
                  <Lock size={22} />
                </div>
                <div className="text-center space-y-1.5">
                  <h2 className="text-lg font-black text-white">مدیریت فایل خیمه</h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    برای دسترسی به آرشیو فایل‌ها، پوشه‌ها و آپلود نواها رمز عبور پنل مدیریت را وارد کنید.
                  </p>
                </div>
                <label htmlFor="fm-unlock-password" className="sr-only">
                  رمز عبور مدیریت فایل
                </label>
                <input
                  id="fm-unlock-password"
                  type="password"
                  value={fmUnlockInput}
                  onChange={(e) => setFmUnlockInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void unlockFileManager();
                  }}
                  dir="ltr"
                  className="mt-5 min-h-[44px] w-full rounded-xl border border-white/10 bg-black/30 px-4 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[var(--kh-accent)]"
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
                {fmUnlockError ? (
                  <p role="alert" className="mt-2.5 text-xs text-rose-300 text-center">
                    {fmUnlockError}
                  </p>
                ) : null}
                <button
                  type="button"
                  disabled={unlockBusy || !fmUnlockInput.trim()}
                  onClick={() => void unlockFileManager()}
                  className="mt-4 min-h-[44px] w-full rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-40 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {unlockBusy ? <Loader2 size={16} className="animate-spin" /> : null}
                  <span>{unlockBusy ? 'در حال بررسی…' : 'ورود به مدیریت فایل'}</span>
                </button>
              </>
            )}
          </motion.div>
        </div>
      ) : null}

      {/* Mobile Sidebar Backdrop */}
      {isMobileSidebarOpen ? (
        <button
          type="button"
          aria-label="بستن منو"
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      ) : null}

      {/* Right Rail Sidebar (RTL-native) */}
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-[min(17.5rem,86vw)] lg:w-64 shrink-0 flex-col border-l transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          theme.rail
        } ${isMobileSidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Header */}
        <div className={`flex items-center justify-between px-5 h-16 border-b ${theme.borderSubtle} shrink-0`}>
          <button
            type="button"
            onClick={() => navigateToDir('')}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-lg bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] flex items-center justify-center">
              <HardDrive size={17} strokeWidth={2.2} />
            </div>
            <div className="text-right leading-tight">
              <div className={`text-sm font-black tracking-tight ${theme.text}`}>مدیریت فایل</div>
              <div className={`text-[11px] ${theme.faint}`}>آرشیو رسانه خیمه</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(false)}
            className={`lg:hidden p-2 rounded-lg ${theme.muted} hover:text-white`}
            aria-label="بستن منو"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 custom-scrollbar">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => navigateToDir('')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                currentDir === '' ? theme.activeNav : theme.inactiveNav
              }`}
            >
              <Home size={16} />
              <span>پوشه اصلی (ریشه)</span>
            </button>
            <Link
              to="/"
              onClick={() => setIsMobileSidebarOpen(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${theme.inactiveNav}`}
            >
              <Music size={16} />
              <span>بازگشت به خیمه</span>
            </Link>
            <Link
              to="/admin"
              onClick={() => setIsMobileSidebarOpen(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${theme.inactiveNav}`}
            >
              <SlidersHorizontal size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setIsMobileSidebarOpen(false);
                setIsSettingsOpen(true);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${theme.inactiveNav}`}
            >
              <SettingsIcon size={16} />
              <span>ظاهر و تنظیمات</span>
            </button>
          </div>

          {sidebarDirs.length > 0 ? (
            <div className="space-y-1">
              <div className={`px-3 pb-1 text-[11px] font-bold ${theme.faint}`}>پوشه‌های اصلی</div>
              {sidebarDirs.map((dir) => {
                const active = currentDir === dir.path || currentDir.startsWith(`${dir.path}/`);
                return (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => navigateToDir(dir.path)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      active ? theme.activeNav : theme.inactiveNav
                    }`}
                  >
                    <Folder size={15} className="shrink-0 opacity-80" />
                    <span className="truncate">{dir.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </nav>

        {/* Storage Intelligence Footer */}
        <div className={`p-4 border-t ${theme.borderSubtle} space-y-2.5 shrink-0`}>
          <div className="flex items-center justify-between text-xs">
            <span className={`font-bold ${theme.text}`}>فضای ذخیره‌سازی</span>
            <span className="font-mono text-[11px] font-bold text-[var(--kh-accent)] tabular-nums">{usedPct}%</span>
          </div>
          <div className={`h-2 rounded-full overflow-hidden flex ${isDarkMode ? 'bg-white/[0.08]' : 'bg-slate-200'}`}>
            <div
              className="h-full bg-[var(--kh-accent)] transition-all duration-500"
              style={{ width: `${appPct}%` }}
              title="مصرف برنامه"
            />
            <div
              className={`h-full transition-all duration-500 ${isDarkMode ? 'bg-slate-500/70' : 'bg-slate-400'}`}
              style={{ width: `${Math.max(0, usedPct - appPct)}%` }}
              title="سایر فایل‌های سیستم"
            />
          </div>
          <div className={`grid grid-cols-3 gap-1 text-[10px] pt-0.5 tabular-nums ${theme.muted}`}>
            <div>
              <div className={theme.faint}>برنامه</div>
              <div className="font-mono font-bold mt-0.5" dir="ltr">
                {formatSize(storageInfo.appUsage)}
              </div>
            </div>
            <div className="text-center">
              <div className={theme.faint}>آزاد</div>
              <div className="font-mono font-bold mt-0.5" dir="ltr">
                {formatSize(storageInfo.free)}
              </div>
            </div>
            <div className="text-left">
              <div className={theme.faint}>کل</div>
              <div className="font-mono font-bold mt-0.5" dir="ltr">
                {formatSize(storageInfo.total)}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Sticky Top Header */}
        <header className={`sticky top-0 z-30 h-16 px-3 sm:px-6 border-b backdrop-blur-xl flex items-center justify-between gap-3 shrink-0 ${theme.header}`}>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              className={`lg:hidden p-2 rounded-xl border ${theme.btnGhost} shrink-0`}
              aria-label="باز کردن منو"
            >
              <Menu size={18} />
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1.5 text-xs sm:text-sm overflow-x-auto min-w-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => navigateToDir('')}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg transition-colors shrink-0 cursor-pointer ${
                  dirSegments.length === 0 ? `${theme.text} font-bold` : `${theme.muted} hover:text-white`
                }`}
              >
                <Home size={15} />
                <span>ریشه</span>
              </button>
              {dirSegments.map((seg, idx) => {
                const isLast = idx === dirSegments.length - 1;
                return (
                  <React.Fragment key={`${seg}_${idx}`}>
                    <ChevronLeft size={14} className={`${theme.faint} shrink-0`} />
                    <button
                      type="button"
                      onClick={() => navigateToDir(dirSegments.slice(0, idx + 1).join('/'))}
                      className={`px-2 py-1 rounded-lg truncate max-w-[9rem] sm:max-w-[14rem] transition-colors cursor-pointer ${
                        isLast ? `${theme.text} font-bold` : `${theme.muted} hover:text-white`
                      }`}
                      dir="auto"
                    >
                      {seg}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsDarkMode((d) => !d)}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${theme.btnGhost}`}
              title={isDarkMode ? 'حالت روشن' : 'حالت تیره'}
              aria-label="تغییر پوسته"
            >
              {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              onClick={() => {
                void checkFmStatus();
                if (fmUnlocked) {
                  void fetchFiles(currentDir);
                  void fetchStorageInfo();
                }
              }}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${theme.btnGhost}`}
              title="بروزرسانی"
              aria-label="بروزرسانی"
            >
              <RefreshCw size={16} className={filesLoading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => void lockFileManager()}
              className={`p-2 rounded-xl border transition-colors cursor-pointer hover:text-amber-300 ${theme.btnGhost}`}
              title="قفل کردن مدیریت فایل"
              aria-label="قفل کردن"
            >
              <Lock size={16} />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 custom-scrollbar min-h-0">
          {/* Action & Search Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            {/* Search */}
            <div className="relative flex-1 min-w-0">
              <Search className={`absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${theme.faint} pointer-events-none`} />
              <input
                type="text"
                placeholder="جستجو در نام فایل، هنرمند یا آلبوم…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`w-full min-h-[42px] rounded-xl border pr-10 pl-9 text-xs sm:text-sm outline-none transition-colors ${theme.input}`}
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className={`absolute left-3 top-1/2 -translate-y-1/2 p-0.5 rounded-md ${theme.muted} hover:text-white cursor-pointer`}
                  aria-label="پاک کردن جستجو"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>

            {/* Primary Controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openUploadPicker}
                disabled={!fmUnlocked}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] px-4 text-xs font-black transition-colors disabled:opacity-45 cursor-pointer"
              >
                <UploadIcon size={15} />
                <span>آپلود فایل</span>
              </button>
              <button
                type="button"
                onClick={() => openNewFolderModal('main')}
                className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${theme.btnGhost}`}
              >
                <FolderPlus size={15} />
                <span>پوشه جدید</span>
              </button>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="مرتب‌سازی"
                className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold outline-none cursor-pointer ${theme.input}`}
              >
                <option value="name-asc">نام (الف ← ی)</option>
                <option value="name-desc">نام (ی ← الف)</option>
                <option value="date-desc">جدیدترین ویرایش</option>
                <option value="size-desc">بزرگ‌ترین حجم</option>
                <option value="size-asc">کوچک‌ترین حجم</option>
              </select>

              <div className={`flex items-center p-1 rounded-xl border ${theme.border} ${theme.surface}`}>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`p-2 rounded-lg transition-colors cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]'
                      : `${theme.muted} hover:text-white`
                  }`}
                  title="نمای شبکه‌ای"
                  aria-label="نمای شبکه‌ای"
                >
                  <Grid size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`p-2 rounded-lg transition-colors cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]'
                      : `${theme.muted} hover:text-white`
                  }`}
                  title="نمای فهرستی"
                  aria-label="نمای فهرستی"
                >
                  <List size={15} />
                </button>
              </div>
            </div>
          </div>

          {/* Filter Tabs + Folder Stats Strip */}
          <div className={`flex flex-wrap items-center justify-between gap-3 pb-3 border-b ${theme.borderSubtle}`}>
            <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {CATEGORY_TABS.map((t) => {
                const active = categoryFilter === t.id;
                const count = categoryCounts[t.id];
                if (t.id !== 'all' && count === 0) return null;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCategoryFilter(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]'
                        : `${theme.muted} hover:text-white hover:bg-white/[0.04]`
                    }`}
                  >
                    {t.label}
                    <span className="mr-1.5 text-[11px] opacity-70 tabular-nums">
                      {count.toLocaleString('fa-IR')}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className={`flex items-center gap-3 text-xs ${theme.muted} shrink-0 tabular-nums`}>
              <span>
                {filteredFiles.length.toLocaleString('fa-IR')} مورد
                <span className="mx-1.5 opacity-40">·</span>
                <span className="font-mono" dir="ltr">
                  {formatSize(totalFolderBytes)}
                </span>
              </span>
              {filteredFiles.length > 0 ? (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="inline-flex items-center gap-1.5 hover:text-white font-bold cursor-pointer"
                >
                  {selectedItems.size === filteredFiles.length ? (
                    <CheckSquare size={14} className="text-[var(--kh-accent)]" />
                  ) : (
                    <Square size={14} />
                  )}
                  <span>{selectedItems.size === filteredFiles.length ? 'لغو انتخاب' : 'انتخاب همه'}</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Bulk Selection Action Bar */}
          <AnimatePresence>
            {selectedItems.size > 0 ? (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className={`rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 ${
                  isDarkMode
                    ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)]'
                    : 'border-teal-200 bg-teal-50'
                }`}
              >
                <span className="text-xs font-black text-[var(--kh-accent)] tabular-nums">
                  {selectedItems.size.toLocaleString('fa-IR')} آیتم انتخاب شده
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setItemsToProcess(Array.from(selectedItems));
                      setModalCurrentDir(currentDir);
                      setIsMoveModalOpen(true);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                  >
                    <Move size={13} /> انتقال
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setItemsToProcess(Array.from(selectedItems));
                      setModalCurrentDir(currentDir);
                      setIsCopyModalOpen(true);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                  >
                    <Copy size={13} /> کپی
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDelete(Array.from(selectedItems))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-bold cursor-pointer"
                  >
                    <Trash2 size={13} /> حذف
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedItems(new Set())}
                    className={`p-1.5 rounded-lg ${theme.muted} hover:text-white cursor-pointer`}
                    aria-label="لغو انتخاب"
                  >
                    <X size={15} />
                  </button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Load Error Banner */}
          {filesLoadError ? (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-rose-200">{filesLoadError}</p>
              <button
                type="button"
                onClick={() => void fetchFiles(currentDir)}
                className="text-xs font-bold text-rose-100 hover:text-white cursor-pointer"
              >
                تلاش مجدد
              </button>
            </div>
          ) : null}

          {/* Loading State */}
          {filesLoading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3">
              <Loader2 className="h-7 w-7 animate-spin text-[var(--kh-accent)]" />
              <p className={`text-xs ${theme.muted}`}>در حال بارگذاری محتوای پوشه…</p>
            </div>
          ) : null}

          {/* Grid View */}
          {!filesLoading && viewMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 pb-16">
              {currentDir ? (
                <button
                  type="button"
                  onClick={() => handleNavigate('..')}
                  className={`rounded-2xl border border-dashed ${theme.border} ${theme.surface} ${theme.surfaceHover} p-4 flex flex-col items-center justify-center gap-2 min-h-[180px] transition-colors cursor-pointer`}
                >
                  <ArrowRight size={24} className={theme.muted} />
                  <span className={`text-xs font-bold ${theme.muted}`}>بازگشت به پوشه قبل</span>
                </button>
              ) : null}

              {filteredFiles.map((file) => {
                const selected = selectedItems.has(file.name);
                const cat = getFileCategory(file);
                const canPreview = file.type === 'file' && (cat === 'image' || cat === 'video' || cat === 'audio' || file.isPdf);
                return (
                  <div
                    key={file.name}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || e.shiftKey) {
                        toggleSelection(file.name, e);
                      } else {
                        handleOpenItem(file);
                      }
                    }}
                    onContextMenu={(e) => handleContextMenu(e, file)}
                    className={`group rounded-2xl border transition-all cursor-pointer overflow-hidden flex flex-col ${theme.surface} ${
                      selected
                        ? 'border-[var(--kh-accent)] ring-1 ring-[var(--kh-accent)]'
                        : `${theme.border} hover:border-white/[0.2]`
                    }`}
                  >
                    {/* Thumbnail Area */}
                    <div className={`relative aspect-[4/3] w-full flex items-center justify-center overflow-hidden ${theme.thumbBg}`}>
                      <div className="w-full h-full flex items-center justify-center transition-transform duration-300 group-hover:scale-[1.03]">
                        {renderFileThumb(file)}
                      </div>

                      {/* Selection Checkbox */}
                      <button
                        type="button"
                        onClick={(e) => toggleSelection(file.name, e)}
                        aria-label={`انتخاب ${file.name}`}
                        className={`absolute top-2.5 right-2.5 w-6 h-6 rounded-lg border flex items-center justify-center transition-opacity cursor-pointer ${
                          selected
                            ? 'bg-[var(--kh-accent)] border-[var(--kh-accent)] text-[var(--kh-accent-ink)] opacity-100'
                            : 'bg-black/50 border-white/30 text-transparent opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <Check size={13} strokeWidth={3} />
                      </button>

                      {/* Hover Quick Actions */}
                      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                        {canPreview ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewFile(file);
                            }}
                            className="p-1.5 rounded-lg bg-black/60 hover:bg-[var(--kh-accent)] hover:text-[var(--kh-accent-ink)] text-white transition-colors cursor-pointer"
                            title={cat === 'audio' ? 'پخش' : 'پیش‌نمایش'}
                          >
                            {cat === 'audio' ? <Play size={14} /> : <Eye size={14} />}
                          </button>
                        ) : null}
                        {file.type === 'file' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerFileDownload(fullPathFor(file.name));
                            }}
                            className="p-1.5 rounded-lg bg-black/60 hover:bg-[var(--kh-accent)] hover:text-[var(--kh-accent-ink)] text-white transition-colors cursor-pointer"
                            title="دانلود"
                          >
                            <Download size={14} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenameState({ oldName: file.name, newName: file.name });
                          }}
                          className="p-1.5 rounded-lg bg-black/60 hover:bg-white/25 text-white transition-colors cursor-pointer"
                          title="تغییر نام"
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            requestDelete([file.name]);
                          }}
                          className="p-1.5 rounded-lg bg-black/60 hover:bg-rose-600 text-white transition-colors cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                      {renameState?.oldName === file.name ? (
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <input
                            autoFocus
                            disabled={renameBusy}
                            value={renameState.newName}
                            onChange={(e) => setRenameState({ ...renameState, newName: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRename();
                              if (e.key === 'Escape') setRenameState(null);
                            }}
                            className={`flex-1 min-w-0 rounded-lg border px-2 py-1 text-xs outline-none ${theme.input}`}
                            dir="auto"
                          />
                          <button
                            type="button"
                            disabled={renameBusy}
                            onClick={() => void handleRename()}
                            className="p-1 rounded-md text-[var(--kh-accent)] hover:bg-white/10 cursor-pointer"
                            aria-label="تأیید نام"
                          >
                            <Check size={14} />
                          </button>
                        </div>
                      ) : (
                        <div>
                          <div className={`text-xs font-bold truncate ${theme.text}`} dir="auto" title={file.name}>
                            {file.name}
                          </div>
                          {file.isMusic && file.artist ? (
                            <div className={`text-[11px] truncate mt-0.5 ${theme.muted}`}>{file.artist}</div>
                          ) : null}
                        </div>
                      )}

                      <div className={`flex items-center justify-between text-[10px] pt-1 ${theme.faint} tabular-nums`}>
                        <span>{getFileTypeLabel(file)}</span>
                        <span className="font-mono" dir="ltr">
                          {file.type === 'folder' ? '' : formatSize(file.size)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* List (Table) View */}
          {!filesLoading && viewMode === 'list' ? (
            <div className={`rounded-2xl border ${theme.border} ${theme.surface} overflow-hidden mb-16`}>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className={`border-b ${theme.borderSubtle} ${theme.faint}`}>
                    <tr>
                      <th className="w-10 px-3 py-3 text-center">
                        <button
                          type="button"
                          onClick={toggleSelectAll}
                          className="cursor-pointer inline-flex items-center justify-center"
                          aria-label="انتخاب همه"
                        >
                          {selectedItems.size > 0 && selectedItems.size === filteredFiles.length ? (
                            <CheckSquare size={15} className="text-[var(--kh-accent)]" />
                          ) : (
                            <Square size={15} />
                          )}
                        </button>
                      </th>
                      <th className="px-3 py-3 font-bold">نام</th>
                      <th className="px-3 py-3 font-bold hidden sm:table-cell">نوع</th>
                      <th className="px-3 py-3 font-bold">حجم</th>
                      <th className="px-3 py-3 font-bold hidden md:table-cell">آخرین تغییر</th>
                      <th className="px-3 py-3 font-bold text-left w-36">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${theme.borderSubtle}`}>
                    {currentDir ? (
                      <tr onClick={() => handleNavigate('..')} className={`cursor-pointer ${theme.rowHover}`}>
                        <td className="px-3 py-2.5 text-center">
                          <ArrowRight size={15} className={`inline ${theme.muted}`} />
                        </td>
                        <td colSpan={5} className={`px-3 py-2.5 font-bold ${theme.muted}`}>
                          بازگشت به پوشه قبل (..)
                        </td>
                      </tr>
                    ) : null}

                    {filteredFiles.map((file) => {
                      const selected = selectedItems.has(file.name);
                      const cat = getFileCategory(file);
                      return (
                        <tr
                          key={file.name}
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey) toggleSelection(file.name, e);
                            else handleOpenItem(file);
                          }}
                          onContextMenu={(e) => handleContextMenu(e, file)}
                          className={`group cursor-pointer transition-colors ${
                            selected ? 'bg-[var(--kh-accent-soft)]' : theme.rowHover
                          }`}
                        >
                          <td className="px-3 py-2.5 text-center" onClick={(e) => toggleSelection(file.name, e)}>
                            <button type="button" className="cursor-pointer inline-flex items-center justify-center" aria-label={`انتخاب ${file.name}`}>
                              {selected ? (
                                <CheckSquare size={15} className="text-[var(--kh-accent)]" />
                              ) : (
                                <Square size={15} className={theme.faint} />
                              )}
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center shrink-0 ${theme.thumbBg}`}>
                                {renderFileThumb(file, true)}
                              </div>
                              <div className="min-w-0 flex-1">
                                {renameState?.oldName === file.name ? (
                                  <div className="flex items-center gap-1 max-w-sm" onClick={(e) => e.stopPropagation()}>
                                    <input
                                      autoFocus
                                      disabled={renameBusy}
                                      value={renameState.newName}
                                      onChange={(e) => setRenameState({ ...renameState, newName: e.target.value })}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') void handleRename();
                                        if (e.key === 'Escape') setRenameState(null);
                                      }}
                                      className={`flex-1 rounded-lg border px-2 py-1 text-xs outline-none ${theme.input}`}
                                      dir="auto"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleRename()}
                                      className="p-1 text-[var(--kh-accent)] cursor-pointer"
                                    >
                                      <Check size={14} />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <div className={`font-bold truncate ${theme.text}`} dir="auto">
                                      {file.name}
                                    </div>
                                    {file.isMusic && (file.artist || file.album) ? (
                                      <div className={`text-[11px] truncate ${theme.faint}`}>
                                        {[file.artist, file.album].filter(Boolean).join(' · ')}
                                      </div>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className={`px-3 py-2.5 hidden sm:table-cell whitespace-nowrap ${theme.muted}`}>
                            {getFileTypeLabel(file)}
                          </td>
                          <td className={`px-3 py-2.5 font-mono whitespace-nowrap tabular-nums ${theme.muted}`} dir="ltr">
                            {file.type === 'folder' ? '—' : formatSize(file.size)}
                          </td>
                          <td className={`px-3 py-2.5 hidden md:table-cell whitespace-nowrap tabular-nums ${theme.faint}`}>
                            {formatDateFa(file.modified)}
                          </td>
                          <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1 opacity-70 group-hover:opacity-100">
                              {file.type === 'file' && (cat === 'audio' || cat === 'image' || cat === 'video' || file.isPdf) ? (
                                <button
                                  type="button"
                                  onClick={() => setPreviewFile(file)}
                                  className={`p-1.5 rounded-lg hover:bg-white/10 ${theme.muted} hover:text-white cursor-pointer`}
                                  title={cat === 'audio' ? 'پخش' : 'پیش‌نمایش'}
                                >
                                  {cat === 'audio' ? <Play size={14} /> : <Eye size={14} />}
                                </button>
                              ) : null}
                              {file.type === 'file' ? (
                                <button
                                  type="button"
                                  onClick={() => triggerFileDownload(fullPathFor(file.name))}
                                  className={`p-1.5 rounded-lg hover:bg-white/10 ${theme.muted} hover:text-[var(--kh-accent)] cursor-pointer`}
                                  title="دانلود"
                                >
                                  <Download size={14} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => setRenameState({ oldName: file.name, newName: file.name })}
                                className={`p-1.5 rounded-lg hover:bg-white/10 ${theme.muted} hover:text-white cursor-pointer`}
                                title="تغییر نام"
                              >
                                <Edit3 size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDelete([file.name])}
                                className={`p-1.5 rounded-lg hover:bg-rose-500/20 ${theme.muted} hover:text-rose-300 cursor-pointer`}
                                title="حذف"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Empty State */}
          {!filesLoading && filteredFiles.length === 0 ? (
            <div className={`rounded-2xl border border-dashed ${theme.border} py-16 px-6 text-center space-y-3`}>
              <div className={`mx-auto w-12 h-12 rounded-xl ${theme.surface} border ${theme.border} flex items-center justify-center ${theme.faint}`}>
                <Folder size={22} />
              </div>
              <div className="space-y-1">
                <p className={`text-sm font-bold ${theme.text}`}>
                  {searchQuery || categoryFilter !== 'all' ? 'نتیجه‌ای با این فیلتر پیدا نشد' : 'این پوشه خالی است'}
                </p>
                <p className={`text-xs ${theme.muted}`}>
                  {searchQuery || categoryFilter !== 'all'
                    ? 'جستجو یا فیلتر دسته را تغییر دهید.'
                    : 'فایل‌ها را بکشید و اینجا رها کنید یا از دکمه آپلود استفاده نمایید.'}
                </p>
              </div>
              {!searchQuery && categoryFilter === 'all' ? (
                <button
                  type="button"
                  onClick={openUploadPicker}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] px-4 py-2 text-xs font-black cursor-pointer"
                >
                  <UploadIcon size={14} /> آپلود اولین فایل
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Floating Upload Queue Dock */}
        <AnimatePresence>
          {uploadQueue.length > 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              className={`fixed bottom-4 left-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border shadow-2xl overflow-hidden ${theme.modal}`}
            >
              <div className={`px-4 py-3 border-b ${theme.borderSubtle} flex items-center justify-between gap-2`}>
                <div className="flex items-center gap-2 text-xs font-black">
                  <UploadIcon size={14} className="text-[var(--kh-accent)]" />
                  <span>
                    آپلودها ({completedUploadsCount.toLocaleString('fa-IR')}/{uploadQueue.length.toLocaleString('fa-IR')})
                  </span>
                  {activeUploadsCount > 0 ? (
                    <span className="text-[11px] font-normal text-slate-400">در حال ارسال…</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setUploadPanelCollapsed((c) => !c)}
                    className={`p-1 rounded-lg ${theme.muted} hover:text-white cursor-pointer`}
                    aria-label="جمع یا باز کردن"
                  >
                    {uploadPanelCollapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {!isUploading ? (
                    <button
                      type="button"
                      onClick={clearCompletedUploads}
                      className={`p-1 rounded-lg ${theme.muted} hover:text-white cursor-pointer`}
                      aria-label="بستن صف"
                    >
                      <X size={15} />
                    </button>
                  ) : null}
                </div>
              </div>

              {!uploadPanelCollapsed ? (
                <div className="max-h-60 overflow-y-auto p-3.5 space-y-3 custom-scrollbar">
                  {uploadQueue.map((u) => (
                    <div key={u.id} className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate" dir="auto">
                            {u.fileName}
                          </div>
                          <div className={`flex items-center gap-2 mt-0.5 text-[10px] ${theme.muted} tabular-nums`}>
                            {u.status === 'uploading' ? (
                              <>
                                <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                                  <Zap size={10} /> {formatSize(u.speed)}/s
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock size={10} /> {Math.ceil(u.remainingTime)} ثانیه
                                </span>
                              </>
                            ) : null}
                            {u.status === 'completed' ? <span className="text-emerald-400 font-bold">تکمیل شد</span> : null}
                            {u.status === 'error' ? <span className="text-rose-400 font-bold">خطا در آپلود</span> : null}
                            {u.status === 'cancelled' ? <span className="text-amber-300 font-bold">لغو شد</span> : null}
                            {u.status === 'pending' ? <span>در صف…</span> : null}
                          </div>
                        </div>
                        {u.status === 'uploading' || u.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => cancelUpload(u.id)}
                            className="p-1 rounded-md text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                            aria-label="لغو آپلود"
                          >
                            <X size={13} />
                          </button>
                        ) : null}
                      </div>
                      <div className={`h-1.5 rounded-full overflow-hidden ${isDarkMode ? 'bg-white/[0.08]' : 'bg-slate-200'}`}>
                        <div
                          className={`h-full transition-all duration-200 ${
                            u.status === 'error'
                              ? 'bg-rose-500'
                              : u.status === 'completed'
                                ? 'bg-emerald-500'
                                : 'bg-[var(--kh-accent)]'
                          }`}
                          style={{ width: `${u.progress}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </main>

      {/* New Folder Modal */}
      <AnimatePresence>
        {isNewFolderOpen ? (
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => setIsNewFolderOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 ${theme.modal}`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black">ایجاد پوشه جدید</h3>
                <button type="button" onClick={() => setIsNewFolderOpen(false)} className={`p-1 rounded-lg ${theme.muted} hover:text-white cursor-pointer`}>
                  <X size={17} />
                </button>
              </div>
              <input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitCreateFolder();
                }}
                placeholder="نام پوشه را بنویسید…"
                className={`w-full min-h-[42px] rounded-xl border px-3.5 text-sm outline-none ${theme.input}`}
                dir="auto"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewFolderOpen(false)}
                  className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={newFolderBusy || !newFolderName.trim()}
                  onClick={() => void submitCreateFolder()}
                  className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-45 cursor-pointer inline-flex items-center gap-1.5"
                >
                  {newFolderBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                  ایجاد پوشه
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTargets ? (
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => !deleteBusy && setDeleteTargets(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 ${theme.modal}`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 flex items-center justify-center shrink-0">
                  <Trash2 size={18} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-black">تأیید حذف</h3>
                  <p className={`text-xs leading-relaxed ${theme.muted}`}>
                    {deleteTargets.length === 1 ? (
                      <>
                        آیا از حذف دائمی <b className={theme.text}>«{deleteTargets[0]}»</b> مطمئن هستید؟
                      </>
                    ) : (
                      <>
                        آیا از حذف دائمی <b>{deleteTargets.length.toLocaleString('fa-IR')} آیتم</b> انتخاب‌شده مطمئن هستید؟
                      </>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteTargets(null)}
                  className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => void confirmDelete()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {deleteBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                  حذف دائمی
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Settings Modal */}
      <AnimatePresence>
        {isSettingsOpen ? (
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
            onClick={() => setIsSettingsOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${theme.modal}`}
            >
              <div className={`px-5 py-4 border-b ${theme.borderSubtle} flex items-center justify-between`}>
                <h2 className="text-sm font-black">ظاهر و تنظیمات</h2>
                <button type="button" onClick={() => setIsSettingsOpen(false)} className={`p-1.5 rounded-lg ${theme.muted} hover:text-white cursor-pointer`}>
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold">پوسته نمایش</div>
                    <div className={`text-[11px] mt-0.5 ${theme.muted}`}>انتخاب بین حالت تیره استودیویی و حالت روشن</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDarkMode((d) => !d)}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                  >
                    {isDarkMode ? <Moon size={15} /> : <Sun size={15} />}
                    <span>{isDarkMode ? 'تیره' : 'روشن'}</span>
                  </button>
                </div>

                <div className={`rounded-xl border p-3.5 flex items-start gap-2.5 text-xs ${isDarkMode ? 'border-teal-500/25 bg-teal-500/[0.06] text-teal-100' : 'border-teal-200 bg-teal-50 text-teal-900'}`}>
                  <Info size={16} className="shrink-0 mt-0.5 text-[var(--kh-accent)]" />
                  <p className="leading-relaxed">
                    تمام فایل‌ها و پوشه‌ها مستقیم روی حافظه اصلی سرور ذخیره می‌شوند. می‌توانید فایل‌ها را با کشیدن و رها کردن (Drag &amp; Drop) آپلود کنید.
                  </p>
                </div>
              </div>
              <div className={`px-5 py-3.5 border-t ${theme.borderSubtle} flex justify-end`}>
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(false)}
                  className="px-5 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black cursor-pointer"
                >
                  تأیید
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Move / Copy Modal */}
      <AnimatePresence>
        {(isMoveModalOpen || isCopyModalOpen) ? (
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
            onClick={() => {
              setIsMoveModalOpen(false);
              setIsCopyModalOpen(false);
            }}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${theme.modal}`}
            >
              <div className={`px-5 py-4 border-b ${theme.borderSubtle} flex items-center justify-between gap-2`}>
                <h3 className="text-sm font-black">
                  {isMoveModalOpen ? 'انتقال' : 'کپی'} {itemsToProcess.length.toLocaleString('fa-IR')} آیتم
                </h3>
                <button
                  type="button"
                  onClick={() => openNewFolderModal('modal')}
                  className={`p-2 rounded-xl border text-[var(--kh-accent)] cursor-pointer ${theme.btnGhost}`}
                  title="ساخت پوشه جدید در مسیر فعلی"
                >
                  <FolderPlus size={16} />
                </button>
              </div>

              <div className={`px-4 py-2 border-b ${theme.borderSubtle} flex items-center gap-1.5 overflow-x-auto text-xs`}>
                <button
                  type="button"
                  onClick={() => setModalCurrentDir('')}
                  className={`px-2 py-1 rounded-md font-bold shrink-0 cursor-pointer ${
                    modalCurrentDir === '' ? 'text-[var(--kh-accent)]' : theme.muted
                  }`}
                >
                  ریشه
                </button>
                {modalCurrentDir
                  .split('/')
                  .filter(Boolean)
                  .map((part, i, arr) => (
                    <React.Fragment key={`${part}_${i}`}>
                      <ChevronLeft size={12} className={theme.faint} />
                      <button
                        type="button"
                        onClick={() => setModalCurrentDir(arr.slice(0, i + 1).join('/'))}
                        className={`px-2 py-1 rounded-md font-bold truncate max-w-[8rem] cursor-pointer ${
                          i === arr.length - 1 ? 'text-[var(--kh-accent)]' : theme.muted
                        }`}
                      >
                        {part}
                      </button>
                    </React.Fragment>
                  ))}
              </div>

              <div className="p-3 max-h-72 overflow-y-auto space-y-1 custom-scrollbar">
                {isModalLoading ? (
                  <div className="py-10 flex justify-center">
                    <Loader2 className="animate-spin text-[var(--kh-accent)]" size={20} />
                  </div>
                ) : (
                  <>
                    {modalCurrentDir ? (
                      <button
                        type="button"
                        onClick={() => handleModalNavigate('..')}
                        className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-xs font-bold cursor-pointer ${theme.muted} ${theme.rowHover}`}
                      >
                        <ArrowRight size={15} /> بازگشت به پوشه قبل
                      </button>
                    ) : null}
                    {modalFolders.length === 0 ? (
                      <p className={`py-8 text-center text-xs ${theme.faint}`}>زیرپوشه‌ای در این مسیر وجود ندارد.</p>
                    ) : (
                      modalFolders.map((folder) => (
                        <button
                          key={folder.name}
                          type="button"
                          onClick={() => handleModalNavigate(folder.name)}
                          className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-medium cursor-pointer ${theme.rowHover}`}
                        >
                          <span className="flex items-center gap-2.5 truncate">
                            <Folder size={16} className="text-[var(--kh-accent)] shrink-0" />
                            <span className="truncate">{folder.name}</span>
                          </span>
                          <ChevronLeft size={14} className={theme.faint} />
                        </button>
                      ))
                    )}
                  </>
                )}
              </div>

              <div className={`px-5 py-4 border-t ${theme.borderSubtle} space-y-3`}>
                <div className="flex items-center gap-2 text-xs">
                  <span className={theme.faint}>مقصد:</span>
                  <span className="font-mono text-[var(--kh-accent)] truncate" dir="ltr">
                    /{moveTarget || 'root'}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoveModalOpen(false);
                      setIsCopyModalOpen(false);
                      setModalCurrentDir('');
                    }}
                    className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${theme.btnGhost}`}
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={transferBusy}
                    onClick={() => void executeTransfer(isMoveModalOpen ? 'move' : 'copy')}
                    className="px-5 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {transferBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                    {isMoveModalOpen ? 'انتقال به اینجا' : 'کپی به اینجا'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Media Preview Modal (Image, Video, Audio, PDF) */}
      <AnimatePresence>
        {previewFile ? (
          <div
            className="fixed inset-0 z-[140] flex items-center justify-center p-4 md:p-8 bg-black/90 backdrop-blur-md"
            onClick={() => setPreviewFile(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-5xl w-full max-h-[90vh] flex flex-col bg-[#0e1318] rounded-2xl overflow-hidden shadow-2xl border border-white/10"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08] shrink-0">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate" dir="auto">
                    {previewFile.name}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {getFileTypeLabel(previewFile)} ·{' '}
                    <span className="font-mono" dir="ltr">
                      {formatSize(previewFile.size)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => triggerFileDownload(fullPathFor(previewFile.name))}
                    className="p-2 rounded-lg bg-white/[0.06] hover:bg-[var(--kh-accent)] hover:text-[var(--kh-accent-ink)] text-white transition-colors cursor-pointer"
                    title="دانلود"
                  >
                    <Download size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewFile(null)}
                    className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-white transition-colors cursor-pointer"
                    title="بستن"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-[260px] bg-black/50 flex items-center justify-center overflow-hidden p-4">
                {getFileCategory(previewFile) === 'audio' ? (
                  <div className="w-full max-w-md bg-[#141a22] border border-white/[0.08] rounded-2xl p-6 text-center space-y-5">
                    <div className="mx-auto w-44 h-44 rounded-2xl overflow-hidden bg-[#0c1015] border border-white/[0.07] flex items-center justify-center">
                      {previewFile.hasCover ? (
                        <img
                          src={`/api/thumbnail?file=${encodeURIComponent(fullPathFor(previewFile.name))}`}
                          alt={previewFile.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Music size={56} className="text-[var(--kh-accent)] opacity-80" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-black text-white truncate" dir="auto">
                        {previewFile.name}
                      </div>
                      {(previewFile.artist || previewFile.album) ? (
                        <div className="text-xs text-slate-400">
                          {[previewFile.artist, previewFile.album].filter(Boolean).join(' · ')}
                        </div>
                      ) : null}
                    </div>
                    <audio
                      controls
                      autoPlay
                      src={buildStreamUrl(fullPathFor(previewFile.name))}
                      className="w-full"
                    />
                  </div>
                ) : null}
                {getFileCategory(previewFile) === 'video' ? (
                  <video
                    src={buildStreamUrl(fullPathFor(previewFile.name))}
                    controls
                    autoPlay
                    className="max-w-full max-h-[75vh] rounded-xl bg-black"
                  />
                ) : null}
                {getFileCategory(previewFile) === 'image' ? (
                  <img
                    src={buildStreamUrl(fullPathFor(previewFile.name))}
                    alt={previewFile.name}
                    className="max-w-full max-h-[75vh] object-contain rounded-lg"
                  />
                ) : null}
                {previewFile.isPdf ? (
                  <iframe
                    src={buildStreamUrl(fullPathFor(previewFile.name))}
                    className="w-full h-[75vh] border-0 rounded-lg bg-white"
                    title={previewFile.name}
                  />
                ) : null}
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Context Menu (Viewport-clamped RTL) */}
      <AnimatePresence>
        {contextMenu ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onClick={(e) => e.stopPropagation()}
            className={`fixed z-[200] w-52 rounded-xl border shadow-2xl py-1.5 overflow-hidden text-xs ${theme.menu}`}
          >
            <div className={`px-3.5 py-2 border-b ${theme.borderSubtle} mb-1`}>
              <p className={`font-bold truncate ${theme.text}`} dir="auto">
                {contextMenu.item.name}
              </p>
            </div>
            {contextMenu.item.type === 'folder' ? (
              <button
                type="button"
                onClick={() => {
                  handleNavigate(contextMenu.item.name);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-right hover:bg-[var(--kh-accent-soft)] hover:text-[var(--kh-accent)] flex items-center gap-2.5 cursor-pointer"
              >
                <Folder size={14} /> باز کردن پوشه
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    handleOpenItem(contextMenu.item);
                    setContextMenu(null);
                  }}
                  className="w-full px-3.5 py-2 text-right hover:bg-[var(--kh-accent-soft)] hover:text-[var(--kh-accent)] flex items-center gap-2.5 cursor-pointer"
                >
                  <Eye size={14} /> پیش‌نمایش / پخش
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerFileDownload(fullPathFor(contextMenu.item.name));
                    setContextMenu(null);
                  }}
                  className="w-full px-3.5 py-2 text-right hover:bg-[var(--kh-accent-soft)] hover:text-[var(--kh-accent)] flex items-center gap-2.5 cursor-pointer"
                >
                  <Download size={14} /> دانلود
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                toggleSelection(contextMenu.item.name);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-right hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
            >
              <Check size={14} /> {selectedItems.has(contextMenu.item.name) ? 'لغو انتخاب' : 'انتخاب'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameState({ oldName: contextMenu.item.name, newName: contextMenu.item.name });
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-right hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
            >
              <Edit3 size={14} /> تغییر نام
            </button>
            <button
              type="button"
              onClick={() => {
                setItemsToProcess([contextMenu.item.name]);
                setModalCurrentDir(currentDir);
                setIsMoveModalOpen(true);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-right hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
            >
              <Move size={14} /> انتقال
            </button>
            <button
              type="button"
              onClick={() => {
                setItemsToProcess([contextMenu.item.name]);
                setModalCurrentDir(currentDir);
                setIsCopyModalOpen(true);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-right hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
            >
              <Copy size={14} /> کپی
            </button>
            <div className={`my-1 border-t ${theme.borderSubtle}`} />
            <button
              type="button"
              onClick={() => {
                requestDelete([contextMenu.item.name]);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-right hover:bg-rose-600/20 text-rose-400 flex items-center gap-2.5 cursor-pointer"
            >
              <Trash2 size={14} /> حذف
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
