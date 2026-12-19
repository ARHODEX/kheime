import React, { useState, useEffect, useCallback, useRef } from 'react';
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
  ChevronRight, 
  FolderPlus, 
  Upload as UploadIcon,
  ArrowUp,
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
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import axios, { CancelTokenSource } from 'axios';
import NProgress from 'nprogress';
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

export default function FileManager() {
  const params = useParams();
  const navigate = useNavigate();
  const currentDir = (params['*'] || '')
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
  
  const [files, setFiles] = useState<FileItem[]>([]);
  const [sidebarDirs, setSidebarDirs] = useState<SidebarDir[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('name-asc');
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<{ x: number, y: number, item: FileItem } | null>(null);
  
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isMoveModalOpen, setIsMoveModalOpen] = useState(false);
  const [isCopyModalOpen, setIsCopyModalOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState('');
  const [modalCurrentDir, setModalCurrentDir] = useState('');
  const [modalFolders, setModalFolders] = useState<FileItem[]>([]);
  const [isModalLoading, setIsModalLoading] = useState(false);
  const [itemsToProcess, setItemsToProcess] = useState<string[]>([]);
  const [renameState, setRenameState] = useState<{oldName: string, newName: string} | null>(null);
  const [fmUnlocked, setFmUnlocked] = useState(false);
  const [fmUnlockInput, setFmUnlockInput] = useState('');
  const [fmUnlockError, setFmUnlockError] = useState('');
  const [fmStatusLoading, setFmStatusLoading] = useState(true);
  const [storageInfo, setStorageInfo] = useState({ total: 0, free: 0, appUsage: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [uploadQueue, setUploadQueue] = useState<UploadStatus[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const uploadQueueRef = useRef<UploadStatus[]>([]);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const filesFetchGenRef = useRef(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesLoadError, setFilesLoadError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const filesPathFromSegments = (segments: string[]) =>
    segments.filter(Boolean).map((s) => encodeURIComponent(s)).join('/');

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
        setFilesLoadError('Fileify is locked. Enter the password to continue.');
        return;
      }
      if (data.error) throw new Error(String(data.error));
      setFiles(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      if (gen !== filesFetchGenRef.current) return;
      console.error('Failed to fetch files:', err);
      setFiles([]);
      setFilesLoadError(err instanceof Error ? err.message : 'Could not load this folder.');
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
      setSidebarDirs(data.dirs || []);
    } catch (err) {
      console.error('Failed to fetch sidebar:', err);
    }
  }, []);

  const fetchStorageInfo = useCallback(async () => {
    try {
      const res = await fetch(`/api/storage-info?_${Date.now()}`, { cache: 'no-store', credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setStorageInfo(data);
      }
    } catch (err) {
      console.error('Failed to fetch storage info:', err);
    }
  }, []);

  const checkFmStatus = useCallback(async () => {
    setFmStatusLoading(true);
    try {
      const res = await fetch('/api/file-manager/status', { credentials: 'include', cache: 'no-store' });
      const data = await res.json();
      setFmUnlocked(!!data.unlocked);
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
        setFmUnlockError('Wrong password. Ask the admin for the Fileify password.');
        return;
      }
      setFmUnlocked(true);
      setFmUnlockInput('');
      void fetchFiles(currentDir);
      void fetchSidebar();
      void fetchStorageInfo();
    } catch {
      setFmUnlockError('Could not reach the server. Check your connection and try again.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const openUploadPicker = () => {
    if (!fmUnlocked) {
      setFmUnlockError('Unlock Fileify before uploading music.');
      return;
    }
    uploadInputRef.current?.click();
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
    document.body.classList.toggle('light-mode', !isDarkMode);
  }, [isDarkMode]);

  useEffect(() => {
    const handleClick = () => setContextMenu(null);
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, []);

  const handleContextMenu = (e: React.MouseEvent, item: FileItem) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  };

  const handleNavigate = (name: string) => {
    if (!fmUnlocked || filesLoading) return;
    setIsMobileSidebarOpen(false);
    setSelectedItems(new Set());
    setFilesLoading(true);
    setFilesLoadError(null);
    if (name === '..') {
      const parts = currentDir.split('/').filter(Boolean);
      parts.pop();
      navigate(`/files/${filesPathFromSegments(parts)}`);
    } else {
      const parts = currentDir ? [...currentDir.split('/').filter(Boolean), name] : [name];
      navigate(`/files/${filesPathFromSegments(parts)}`);
    }
  };

  const navigateToDir = (dirPath: string) => {
    if (!fmUnlocked) return;
    setIsMobileSidebarOpen(false);
    setSelectedItems(new Set());
    setFilesLoading(true);
    setFilesLoadError(null);
    const segments = dirPath.split('/').filter(Boolean);
    navigate(segments.length ? `/files/${filesPathFromSegments(segments)}` : '/files');
  };

  const handleCreateFolder = async () => {
    if (!fmUnlocked) return;
    const name = prompt('Folder name:');
    if (!name) return;
    try {
      const res = await fetch('/api/create_folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: currentDir, name })
      });
      const data = await res.json();
      if (data.success) {
        fetchFiles(currentDir);
        fetchSidebar();
      }
    } catch (err) {
      console.error('Failed to create folder:', err);
    }
  };

  const handleDelete = async (name: string) => {
    if (!fmUnlocked) return;
    if (!confirm(`Are you sure you want to delete ${name}?`)) return;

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
        alert((data && data.message) || 'Delete failed');
        return;
      }
      setFiles((prev) => prev.filter((f) => f.name !== name));
      setSelectedItems((prev) => {
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
      if (previewFile?.name === name) setPreviewFile(null);
      await fetchFiles(currentDir);
      await fetchSidebar();
      await fetchStorageInfo();
    } catch (err) {
      console.error('Failed to delete:', err);
      alert('Delete failed');
    }
  };

  const handleRename = async () => {
    if (!renameState || !renameState.newName || !fmUnlocked) return;
    try {
      const res = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ 
          dir: currentDir, 
          oldName: renameState.oldName, 
          newName: renameState.newName 
        })
      });
      const data = await res.json();
      if (data.success) {
        setRenameState(null);
        fetchFiles(currentDir);
      } else {
        alert(data.message || 'Rename failed');
      }
    } catch (err) {
      console.error('Rename failed:', err);
    }
  };

  const fetchModalFolders = async (dir: string) => {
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
      if (data.items) {
        setModalFolders(data.items.filter((item: FileItem) => item.type === 'folder'));
      }
    } catch (err) {
      console.error('Failed to fetch modal folders:', err);
    } finally {
      setIsModalLoading(false);
    }
  };

  useEffect(() => {
    if (isMoveModalOpen || isCopyModalOpen) {
      fetchModalFolders(modalCurrentDir);
      setMoveTarget(modalCurrentDir);
    }
  }, [isMoveModalOpen, isCopyModalOpen, modalCurrentDir]);

  const handleModalCreateFolder = async () => {
    if (!fmUnlocked) return;
    const name = prompt('New folder name:');
    if (!name) return;
    try {
      const res = await fetch('/api/create_folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: modalCurrentDir, name })
      });
      const data = await res.json();
      if (data.success) {
        fetchModalFolders(modalCurrentDir);
        fetchSidebar();
      }
    } catch (err) {
      console.error('Failed to create folder in modal:', err);
    }
  };

  const handleModalNavigate = (name: string) => {
    if (name === '..') {
      const parts = modalCurrentDir.split('/').filter(Boolean);
      parts.pop();
      setModalCurrentDir(parts.join('/'));
    } else {
      const newPath = modalCurrentDir ? `${modalCurrentDir}/${name}` : name;
      setModalCurrentDir(newPath);
    }
  };

  const handleMove = async () => {
    if (!fmUnlocked) return;
    try {
      const res = await fetch('/api/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: currentDir, names: itemsToProcess, target: moveTarget, password: '' })
      });
      const data = await res.json();
      if (data.success) {
        setIsMoveModalOpen(false);
        setModalCurrentDir('');
        setItemsToProcess([]);
        setSelectedItems(new Set());
        fetchFiles(currentDir);
        fetchStorageInfo();
      } else {
        alert(data.message || 'Move failed');
      }
    } catch (err) {
      console.error('Move failed:', err);
    }
  };

  const handleCopy = async () => {
    if (!fmUnlocked) return;
    try {
      const res = await fetch('/api/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dir: currentDir, names: itemsToProcess, target: moveTarget, password: '' })
      });
      const data = await res.json();
      if (data.success) {
        setIsCopyModalOpen(false);
        setModalCurrentDir('');
        setItemsToProcess([]);
        setSelectedItems(new Set());
        fetchFiles(currentDir);
        fetchStorageInfo();
      } else {
        alert(data.message || 'Copy failed');
      }
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement> | React.DragEvent) => {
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
      setFmUnlockError('Unlock Fileify before uploading music.');
      return;
    }

    const newUploads: UploadStatus[] = filesArray.map((file: File) => ({
      id: Math.random().toString(36).substring(7),
      fileName: file.name,
      progress: 0,
      speed: 0,
      remainingTime: 0,
      status: 'pending'
    }));

    setUploadQueue(prev => [...prev, ...newUploads]);
    uploadQueueRef.current = [...uploadQueueRef.current, ...newUploads];

    if (!isUploading) {
      processQueue(filesArray, newUploads);
    }
  };

  const processQueue = async (filesToUpload: File[], uploadStatuses: UploadStatus[]) => {
    setIsUploading(true);

    const CONCURRENCY = 3;
    const queue = [...filesToUpload.map((f, i) => ({ file: f, status: uploadStatuses[i] }))];
    
    const uploadNext = async () => {
      if (queue.length === 0) return;
      const { file, status } = queue.shift()!;
      
      // Check if cancelled
      const currentStatus = uploadQueueRef.current.find(s => s.id === status.id);
      if (currentStatus?.status === 'cancelled') {
        await uploadNext();
        return;
      }

      const source = axios.CancelToken.source();
      
      setUploadQueue(prev => prev.map(s => s.id === status.id ? { ...s, status: 'uploading', cancelToken: source } : s));
      uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === status.id ? { ...s, status: 'uploading', cancelToken: source } : s);

      const formData = new FormData();
      formData.append('file', file);

      let startTime = Date.now();

      try {
        await axios.post(`/api/upload?dir=${encodeURIComponent(currentDir)}`, formData, {
          cancelToken: source.token,
          withCredentials: true,
          onUploadProgress: (progressEvent) => {
            if (progressEvent.total) {
              const progress = Math.round((progressEvent.loaded * 100) / progressEvent.total);
              const elapsedTime = (Date.now() - startTime) / 1000;
              const speed = progressEvent.loaded / elapsedTime; // bytes per second
              const remainingBytes = progressEvent.total - progressEvent.loaded;
              const remainingTime = speed > 0 ? remainingBytes / speed : 0;

              setUploadQueue(prev => prev.map(s => s.id === status.id ? { ...s, progress, speed, remainingTime } : s));
              uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === status.id ? { ...s, progress, speed, remainingTime } : s);
            }
          }
        });

        setUploadQueue(prev => prev.map(s => s.id === status.id ? { ...s, status: 'completed', progress: 100 } : s));
        uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === status.id ? { ...s, status: 'completed', progress: 100 } : s);
      } catch (err) {
        if (axios.isCancel(err)) {
          setUploadQueue(prev => prev.map(s => s.id === status.id ? { ...s, status: 'cancelled' } : s));
          uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === status.id ? { ...s, status: 'cancelled' } : s);
        } else {
          setUploadQueue(prev => prev.map(s => s.id === status.id ? { ...s, status: 'error' } : s));
          uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === status.id ? { ...s, status: 'error' } : s);
        }
      }
      
      await uploadNext();
    };

    const workers = Array(Math.min(CONCURRENCY, queue.length)).fill(null).map(() => uploadNext());
    await Promise.all(workers);

    setIsUploading(false);
    await fetchFiles(currentDir);
    await fetchSidebar();
    await fetchStorageInfo();
  };

  const cancelUpload = (id: string) => {
    const status = uploadQueueRef.current.find(s => s.id === id);
    if (status?.cancelToken) {
      status.cancelToken.cancel('Upload cancelled by user');
    } else {
      setUploadQueue(prev => prev.map(s => s.id === id ? { ...s, status: 'cancelled' } : s));
      uploadQueueRef.current = uploadQueueRef.current.map(s => s.id === id ? { ...s, status: 'cancelled' } : s);
    }
  };

  const clearCompletedUploads = () => {
    setUploadQueue(prev => prev.filter(s => s.status !== 'completed' && s.status !== 'cancelled' && s.status !== 'error'));
    uploadQueueRef.current = uploadQueueRef.current.filter(s => s.status !== 'completed' && s.status !== 'cancelled' && s.status !== 'error');
  };

  const getFileIcon = (item: FileItem) => {
    if (item.type === 'folder') return <Folder className="text-blue-500" />;
    
    if (item.isImage || (item.isMusic && item.hasCover)) {
      const filePath = currentDir ? `${currentDir}/${item.name}` : item.name;
      return (
        <img 
          src={`/api/thumbnail?file=${encodeURIComponent(filePath)}`} 
          alt="" 
          className="w-full h-full object-cover rounded-lg"
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      );
    }

    const ext = item.name.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'pdf': return <FileText className="text-red-500" />;
      case 'mp3': case 'wav': case 'flac': return <Music className="text-purple-500" />;
      case 'mp4': case 'avi': case 'mov': return <Video className="text-blue-500" />;
      case 'jpg': case 'jpeg': case 'png': case 'gif': return <ImageIcon className="text-purple-500" />;
      case 'zip': case 'rar': return <Archive className="text-yellow-600" />;
      case 'js': case 'ts': case 'tsx': case 'html': case 'css': return <Code className="text-teal-500" />;
      default: return <File className="text-gray-400" />;
    }
  };

  const formatSize = (bytes: number | null) => {
    if (bytes === null) return '';
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const filteredFiles = files
    .filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => {
      const [field, order] = sortBy.split('-');
      if (field === 'name') {
        return order === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      } else if (field === 'size') {
        const sA = a.size || 0;
        const sB = b.size || 0;
        return order === 'asc' ? sA - sB : sB - sA;
      }
      return 0;
    });

  const handleDragOver = (e: React.DragEvent) => {
    if (!fmUnlocked) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!fmUnlocked) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!fmUnlocked) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    handleUpload(e);
  };

  const toggleSelection = (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newSelection = new Set(selectedItems);
    if (newSelection.has(name)) {
      newSelection.delete(name);
    } else {
      newSelection.add(name);
    }
    setSelectedItems(newSelection);
  };

  return (
    <div 
      className={`flex h-[100dvh] max-h-[100dvh] min-h-0 overflow-hidden transition-colors duration-300 ${isDarkMode ? 'bg-[#121212] text-white' : 'bg-slate-50 text-slate-900'}`} dir="rtl"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-blue-500/20 backdrop-blur-sm pointer-events-none border-4 border-dashed border-blue-500 m-4 rounded-2xl">
          <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-bounce">
            <Music size={48} className="text-blue-500" />
            <p className="text-xl font-bold">فایل‌ها را برای بارگذاری در اینجا رها کنید {currentDir || 'Root'}</p>
          </div>
        </div>
      )}
      {(!fmUnlocked || fmStatusLoading) && (
        <div className="fixed inset-0 z-[var(--kh-z-modal)] flex items-center justify-center bg-[var(--kh-bg-canvas)]/95 backdrop-blur-md p-6" dir="rtl">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--kh-border-default)] bg-[var(--kh-bg-elevated)] p-6 sm:p-8 shadow-2xl text-center">
            {fmStatusLoading ? (
              <div className="flex flex-col items-center gap-4 py-6" role="status">
                <Loader2 className="h-10 w-10 animate-spin text-[var(--kh-accent)]" aria-hidden />
                <p className="text-sm text-[var(--kh-text-secondary)]">در حال بررسی دسترسی…</p>
              </div>
            ) : (
              <>
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)]">
                  <Lock className="h-7 w-7 text-[var(--kh-accent)]" aria-hidden />
                </div>
                <h2 className="text-lg font-black text-[var(--kh-text-primary)]">باز کردن قفل مدیریت فایل</h2>
                <p className="mt-2 text-xs text-[var(--kh-text-secondary)] leading-relaxed">
                  نواها را برای خیمه آپلود و سازماندهی کنید. از رمز عبور پنل مدیریت استفاده کنید.
                </p>
                <label htmlFor="fm-unlock-password" className="sr-only">رمز عبور پنل مدیریت</label>
                <input
                  id="fm-unlock-password"
                  type="password"
                  value={fmUnlockInput}
                  onChange={(e) => setFmUnlockInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void unlockFileManager();
                  }}
                  className="mt-5 min-h-[44px] w-full rounded-xl border border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] px-4 py-2.5 text-sm text-[var(--kh-text-primary)] outline-none focus:border-[var(--kh-accent)] kh-ltr"
                  placeholder="رمز عبور"
                  autoComplete="current-password"
                />
                {fmUnlockError ? (
                  <p role="alert" className="mt-2 text-xs font-bold text-red-300">{fmUnlockError}</p>
                ) : null}
                <button
                  type="button"
                  disabled={unlockBusy || !fmUnlockInput.trim()}
                  onClick={() => void unlockFileManager()}
                  className="mt-5 min-h-[44px] w-full rounded-xl bg-[var(--kh-accent)] py-2.5 text-sm font-black text-[var(--kh-accent-ink)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-45 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {unlockBusy ? <Loader2 size={18} className="animate-spin" /> : null}
                  {unlockBusy ? 'در حال باز کردن قفل…' : 'باز کردن قفل'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {isMobileSidebarOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] md:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}
      {/* Sidebar — drawer on small screens */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[min(18rem,88vw)] sm:w-64 flex-col bg-[var(--kh-bg-elevated)] border-r border-[var(--kh-border-subtle)] transition-transform duration-300 ease-out md:relative md:translate-x-0 ${
          isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="flex md:hidden items-center justify-between p-3 border-b border-[var(--kh-border-subtle)] shrink-0">
          <span className="text-sm font-black tracking-tight text-white">منو</span>
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(false)}
            className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 transition-colors"
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>
        <div className="p-6">
          <h2 className="text-2xl font-black text-white flex items-center gap-3 tracking-tighter">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
              <Folder className="text-white" size={18} />
            </div>
            Fileify
          </h2>
        </div>
        
        <nav className="flex-1 overflow-y-auto custom-scrollbar">
          <div className="px-4 space-y-1 mb-6">
            <div 
              className={`sidebar-item ${currentDir === '' ? 'active' : ''}`}
              onClick={() => navigateToDir('')}
            >
              <Home size={20} /> خانه
            </div>
            <Link to="/" className="sidebar-item" onClick={() => setIsMobileSidebarOpen(false)}>
              <Music size={20} /> خیمه
            </Link>
            <div className="sidebar-item" onClick={() => { setIsMobileSidebarOpen(false); setIsSettingsOpen(true); }}>
              <SettingsIcon size={20} /> تنظیمات
            </div>
          </div>

          <div className="px-6 mb-2">
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">دسترسی سریع</p>
          </div>
          
          <div className="px-4 space-y-1">
            {sidebarDirs.map(dir => (
              <div 
                key={dir.path}
                className={`sidebar-item ${currentDir === dir.path ? 'active' : ''}`}
                onClick={() => navigateToDir(dir.path)}
              >
                <Folder size={18} className="text-slate-400" /> 
                <span className="truncate">{dir.name}</span>
              </div>
            ))}
          </div>
        </nav>

        <div className="p-4">
          <div className="bg-slate-800/50 p-4 rounded-xl border border-[var(--kh-border-default)]">
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-bold">میزان استفاده از حافظه</p>
              <span className="text-[10px] font-bold text-blue-400">{storageInfo.total > 0 ? Math.round((storageInfo.total - storageInfo.free) / storageInfo.total * 100) : 0}%</span>
            </div>
            <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <motion.div 
                initial={{ width: 0 }}
                animate={{ width: `${storageInfo.total > 0 ? (storageInfo.total - storageInfo.free) / storageInfo.total * 100 : 0}%` }}
                className="h-full bg-blue-500"
              />
            </div>
            <div className="mt-2 space-y-1">
              <div className="flex justify-between text-[10px] font-bold">
                <span className="text-slate-500">برنامه:</span>
                <span className="text-slate-300">{formatSize(storageInfo.appUsage)}</span>
              </div>
              <div className="flex justify-between text-[10px] font-bold">
                <span className="text-slate-500">آزاد:</span>
                <span className="text-slate-300">{formatSize(storageInfo.free)}</span>
              </div>
              <div className="flex justify-between text-[10px] font-bold">
                <span className="text-slate-500">کل:</span>
                <span className="text-slate-300">{formatSize(storageInfo.total)}</span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 relative">
        <header className="sticky top-0 z-30 bg-[var(--kh-bg-canvas)]/80 backdrop-blur-xl px-3 py-3 sm:p-6 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kh-border-subtle)]">
          <div className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0">
            <button
              type="button"
              className="md:hidden p-2 rounded-xl hover:bg-slate-800 text-slate-200 shrink-0 transition-colors"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open sidebar"
            >
              <Menu size={22} />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-400 overflow-x-auto min-w-0 flex-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
              <button type="button" onClick={() => navigateToDir('')} className="hover:text-white flex items-center gap-1 shrink-0">
                <Home size={16} /> خانه
              </button>
              {currentDir.split('/').filter(Boolean).map((part, i, arr) => (
                <React.Fragment key={i}>
                  <ChevronRight size={14} className="shrink-0" />
                  <button
                    type="button"
                    onClick={() => navigateToDir(arr.slice(0, i + 1).join('/'))}
                    className="hover:text-white truncate max-w-[8rem] sm:max-w-none"
                  >
                    {decodeURIComponent(part)}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {selectedItems.size > 0 && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center gap-2 mr-4 bg-blue-600/10 px-4 py-1.5 rounded-full border border-blue-600/20"
              >
                <span className="text-xs font-bold text-blue-500">{selectedItems.size} انتخاب شده</span>
                <div className="w-px h-4 bg-slate-700 mx-1" />
                <button 
                  onClick={() => { setItemsToProcess(Array.from(selectedItems)); setIsMoveModalOpen(true); }}
                  className="text-xs font-bold hover:text-white flex items-center gap-1"
                >
                  <Move size={12} /> Move
                </button>
                <button 
                  onClick={() => { setItemsToProcess(Array.from(selectedItems)); setIsCopyModalOpen(true); }}
                  className="text-xs font-bold hover:text-white flex items-center gap-1"
                >
                  <Copy size={12} /> Copy
                </button>
                <button 
                  onClick={() => setSelectedItems(new Set())}
                  className="text-xs hover:text-white"
                >
                  <X size={14} />
                </button>
              </motion.div>
            )}
            
            <button
              type="button"
              onClick={() => {
                void checkFmStatus();
                if (fmUnlocked) void fetchFiles(currentDir);
              }}
              className="p-2 hover:bg-slate-800 rounded-full transition-colors"
              title="تازه‌سازی"
            >
              <RefreshCw size={20} />
            </button>
            <button
              type="button"
              onClick={() => void lockFileManager()}
              className="p-2 hover:bg-slate-800 rounded-full transition-colors text-slate-400 hover:text-amber-400"
              title="قفل مدیریت فایل"
            >
              <Lock size={20} />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-3 sm:p-6 custom-scrollbar smooth-scroll-y min-h-0">
          {/* Toolbar */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 sm:gap-4 mb-6 sm:mb-8">
            <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
              <input 
                type="text" 
                placeholder="جستجو در پوشه فعلی..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-800/50 border border-[var(--kh-border-default)] rounded-xl py-2.5 pl-12 pr-6 focus:ring-2 focus:ring-[var(--kh-accent)]/50 focus:bg-slate-800 transition-all outline-none"
              />
            </div>
            
            <div className="flex items-center gap-2">
              <button 
                onClick={openUploadPicker}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-sm font-bold transition-all"
              >
                <UploadIcon size={16} /> آپلود فایل
              </button>
              <button 
                onClick={handleCreateFolder}
                className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-[var(--kh-border-default)] text-white px-4 py-2 rounded-xl text-sm font-bold transition-all"
              >
                <FolderPlus size={16} /> ایجاد پوشه
              </button>
            </div>
            <div className="flex items-center gap-1 bg-slate-800/50 p-1 rounded-xl border border-[var(--kh-border-default)]">
              <button 
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'list' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-white'}`}
              >
                <List size={18} />
              </button>
              <button 
                onClick={() => setViewMode('grid')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'grid' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-white'}`}
              >
                <Grid size={18} />
              </button>
            </div>

            <select 
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="bg-slate-800/50 border border-[var(--kh-border-default)] rounded-xl py-2 px-6 text-sm outline-none focus:ring-2 focus:ring-[var(--kh-accent)]/50"
            >
              <option value="name-asc">الف-ی</option>
              <option value="name-desc">ی-الف</option>
              <option value="size-asc">کوچکترین</option>
              <option value="size-desc">بزرگترین</option>
            </select>
          </div>

          {filesLoadError ? (
            <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-red-200">{filesLoadError}</p>
              <button
                type="button"
                onClick={() => void fetchFiles(currentDir)}
                className="text-xs font-bold uppercase tracking-wide text-red-100 hover:text-white"
              >
                Retry
              </button>
            </div>
          ) : null}

          {filesLoading ? (
            <div className="flex flex-col items-center justify-center py-16 sm:py-24 gap-4">
              <Loader2 className="h-10 w-10 animate-spin text-blue-500" />
              <p className="text-sm text-slate-400 font-semibold">در حال بارگذاری پوشه...</p>
            </div>
          ) : null}

          {/* File Grid/List */}
          <div className={`
            ${filesLoading ? 'opacity-40 pointer-events-none' : ''}
            ${viewMode === 'grid' 
              ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-4 md:gap-6' 
              : 'flex flex-col space-y-1'}
          `}>
            {currentDir && (
              <div 
                onClick={() => handleNavigate('..')}
                className={`
                  ${viewMode === 'grid' 
                    ? 'file-card flex flex-col items-center justify-center aspect-square' 
                    : 'flex items-center p-3 hover:bg-slate-800 rounded-lg cursor-pointer'}
                `}
              >
                <ArrowUp className="text-slate-500 mb-2" size={viewMode === 'grid' ? 40 : 20} />
                <span className="text-sm font-bold">Go Back</span>
              </div>
            )}

            {filteredFiles.map((file) => (
              <motion.div
                layout
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                key={file.name}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    toggleSelection(file.name, e);
                  } else if (file.type === 'folder') {
                    handleNavigate(file.name);
                  } else if (file.isImage || file.isVideo || file.isPdf) {
                    setPreviewFile(file);
                  }
                }}
                onContextMenu={(e) => handleContextMenu(e, file)}
                className={`
                  ${viewMode === 'grid' 
                    ? 'file-card group' 
                    : 'flex items-center p-3 hover:bg-slate-800 rounded-lg cursor-pointer group relative'}
                  ${selectedItems.has(file.name) ? 'ring-2 ring-blue-500 bg-blue-500/10' : ''}
                `}
              >
                {viewMode === 'grid' ? (
                  <>
                    <div className="w-full aspect-square bg-slate-900/50 rounded-xl flex items-center justify-center relative overflow-hidden mb-4 border border-[var(--kh-border-subtle)]">
                      <div className="w-full h-full flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                        {getFileIcon(file)}
                      </div>
                      <div 
                        className={`absolute top-3 left-3 w-5 h-5 rounded-full border-2 transition-all ${selectedItems.has(file.name) ? 'bg-blue-500 border-blue-500' : 'border-[var(--kh-border-default)] opacity-0 group-hover:opacity-100'}`}
                        onClick={(e) => toggleSelection(file.name, e)}
                      />
                      
                      {/* Hover Actions */}
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                        {file.type === 'file' && (
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              window.open(`/api/download?file=${encodeURIComponent(currentDir ? `${currentDir}/${file.name}` : file.name)}`, '_blank');
                            }}
                            className="p-2 bg-blue-600 text-white rounded-lg hover:scale-110 transition-transform"
                            title="Download"
                          >
                            <Download size={16} />
                          </button>
                        )}
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(file.name);
                          }}
                          className="p-2 bg-red-600 text-white rounded-lg hover:scale-110 transition-transform"
                          title="Delete"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                    <div className="w-full px-1">
                      {renameState?.oldName === file.name ? (
                        <div className="flex items-center gap-1">
                          <input 
                            autoFocus
                            className="bg-slate-800 border-none rounded px-2 py-1 text-xs w-full outline-none"
                            value={renameState.newName}
                            onChange={(e) => setRenameState({...renameState, newName: e.target.value})}
                            onKeyDown={(e) => e.key === 'Enter' && handleRename()}
                          />
                          <button onClick={handleRename} className="text-blue-500"><Check size={14}/></button>
                        </div>
                      ) : (
                        <div className="w-full px-1">
                          <p className="text-sm font-bold truncate w-full group-hover:text-white transition-colors">{file.name}</p>
                          {file.isMusic && (
                            <p className="text-[10px] text-slate-400 truncate">{file.artist || 'Unknown Artist'}</p>
                          )}
                        </div>
                      )}
                      <p className="text-[10px] font-bold text-slate-500 mt-1 uppercase tracking-wider">
                        {file.type === 'folder' ? 'Folder' : formatSize(file.size)}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div 
                      className={`mr-4 w-5 h-5 rounded-full border-2 transition-all flex items-center justify-center ${selectedItems.has(file.name) ? 'bg-blue-500 border-blue-500' : 'border-[var(--kh-border-default)]'}`}
                      onClick={(e) => toggleSelection(file.name, e)}
                    >
                      {selectedItems.has(file.name) && <Check size={12} className="text-white font-bold" />}
                    </div>
                    <div className="mr-4 w-10 h-10 flex items-center justify-center bg-slate-900/50 rounded-lg overflow-hidden shrink-0">
                      {getFileIcon(file)}
                    </div>
                    <div className="flex-1 min-w-0">
                      {renameState?.oldName === file.name ? (
                        <input 
                          autoFocus
                          className="bg-slate-800 border-none rounded px-2 py-1 text-sm w-full outline-none"
                          value={renameState.newName}
                          onChange={(e) => setRenameState({...renameState, newName: e.target.value})}
                          onKeyDown={(e) => e.key === 'Enter' && handleRename()}
                        />
                      ) : (
                        <div className="flex flex-col">
                          <p className="text-sm font-medium truncate">{file.name}</p>
                          {file.isMusic && (
                            <p className="text-[10px] text-slate-500 truncate">
                              {file.artist || 'Unknown Artist'} • {file.album || 'Unknown Album'}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mr-8 font-mono">{formatSize(file.size)}</div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button 
                        onClick={(e) => { e.stopPropagation(); setRenameState({oldName: file.name, newName: file.name}); }}
                        className="p-2 hover:text-white"
                        title="Rename"
                      >
                        <Edit3 size={16} />
                      </button>
                      <button 
                        onClick={(e) => { e.stopPropagation(); handleDelete(file.name); }}
                        className="p-2 hover:text-red-500"
                        title="Delete"
                      >
                        <Trash2 size={16} />
                      </button>
                      <button 
                        className="p-2 hover:text-blue-500"
                        onClick={(e) => { e.stopPropagation(); window.open(`/api/download?file=${encodeURIComponent(currentDir ? `${currentDir}/${file.name}` : file.name)}`, '_blank'); }}
                        title="Download"
                      >
                        <Download size={16} />
                      </button>
                    </div>
                  </>
                )}
              </motion.div>
            ))}

            {!filesLoading && filteredFiles.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-500 text-sm px-4">
                {currentDir ? 'This folder is empty.' : 'Root is empty.'} Tap the blue upload button to add music.
              </div>
            ) : null}
          </div>
        </div>

        {/* Floating Action Buttons */}
        <div className="fixed bottom-5 right-4 z-40 flex flex-col gap-3 pb-[env(safe-area-inset-bottom,0px)] sm:bottom-8 sm:right-8 sm:gap-4">
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac,.wma"
            className="sr-only"
            onChange={handleUpload}
          />
          <button
            type="button"
            onClick={openUploadPicker}
            disabled={!fmUnlocked}
            className="w-12 h-12 sm:w-14 sm:h-14 bg-blue-600 text-white rounded-2xl flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition-transform duration-200 ease-out disabled:opacity-40"
            aria-label="Upload files"
            title={fmUnlocked ? 'Upload music' : 'Unlock Fileify to upload'}
          >
            <UploadIcon size={24} />
          </button>
          <button
            type="button"
            onClick={handleCreateFolder}
            className="w-12 h-12 sm:w-14 sm:h-14 bg-slate-800 text-white rounded-2xl flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition-transform duration-200 ease-out border border-[var(--kh-border-default)]"
          >
            <FolderPlus size={24} />
          </button>
        </div>

        {/* Upload Progress Box */}
        <AnimatePresence>
          {uploadQueue.length > 0 && (
            <motion.div 
              initial={{ opacity: 0, y: 50, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 50, scale: 0.9 }}
              className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] right-4 sm:bottom-28 sm:right-8 w-[min(20rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] bg-[var(--kh-bg-elevated)] rounded-2xl shadow-2xl border border-[var(--kh-border-default)] overflow-hidden z-50"
            >
              <div className="p-4 bg-slate-800 flex justify-between items-center border-b border-[var(--kh-border-default)]">
                <h3 className="text-sm font-black flex items-center gap-2">
                  <UploadIcon size={16} className="text-blue-500" />
                  UPLOADS
                </h3>
                <button onClick={clearCompletedUploads} className="p-1 hover:bg-slate-700 rounded-lg">
                  <X size={16} />
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto custom-scrollbar p-4 space-y-4">
                {uploadQueue.map(upload => (
                  <div key={upload.id} className="space-y-2">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold truncate">{upload.fileName}</p>
                        <div className="flex items-center gap-3 mt-1 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          {upload.status === 'uploading' && (
                            <>
                              <span className="flex items-center gap-1"><Zap size={10} /> {formatSize(upload.speed)}/s</span>
                              <span className="flex items-center gap-1"><Clock size={10} /> {Math.ceil(upload.remainingTime)}s left</span>
                            </>
                          )}
                          {upload.status === 'completed' && <span className="text-teal-500">Completed</span>}
                          {upload.status === 'error' && <span className="text-red-500">Error</span>}
                          {upload.status === 'cancelled' && <span className="text-yellow-500">Cancelled</span>}
                          {upload.status === 'pending' && <span>Pending...</span>}
                        </div>
                      </div>
                      {upload.status === 'uploading' && (
                        <button 
                          onClick={() => cancelUpload(upload.id)}
                          className="p-1 hover:bg-red-500/20 text-red-500 rounded"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                    <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: `${upload.progress}%` }}
                        className={`h-full transition-all ${upload.status === 'error' ? 'bg-red-500' : upload.status === 'completed' ? 'bg-teal-500' : 'bg-blue-500'}`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Settings Modal */}
      <AnimatePresence>
        {isSettingsOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-[var(--kh-bg-elevated)] w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden border border-[var(--kh-border-default)]"
            >
              <div className="p-8 flex justify-between items-center border-b border-[var(--kh-border-subtle)]">
                <h2 className="text-2xl font-black">Settings</h2>
                <button onClick={() => setIsSettingsOpen(false)} className="p-2 hover:bg-slate-800 rounded-full">
                  <X size={24} />
                </button>
              </div>
              <div className="p-8 space-y-8">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-bold">Appearance</h4>
                    <p className="text-sm text-slate-500">Switch between dark and light mode</p>
                  </div>
                  <button 
                    onClick={() => setIsDarkMode(!isDarkMode)}
                    className="flex items-center gap-2 bg-slate-800 px-4 py-2 rounded-xl border border-[var(--kh-border-default)] hover:bg-slate-700 transition-all"
                  >
                    {isDarkMode ? <Moon size={18} /> : <Sun size={18} />}
                    {isDarkMode ? 'Dark Mode' : 'Light Mode'}
                  </button>
                </div>

                <div className="bg-blue-500/10 p-4 rounded-2xl border border-blue-500/20 flex gap-4">
                  <Info className="text-blue-500 shrink-0" size={20} />
                  <p className="text-xs text-blue-400 leading-relaxed">
                    Fileify uses your local storage to manage files. Make sure you have enough permissions to read/write in the application directory.
                  </p>
                </div>
              </div>
              <div className="p-8 bg-slate-900/50 flex justify-end">
                <button 
                  onClick={() => setIsSettingsOpen(false)}
                  className="bg-blue-600 text-white px-8 py-3 rounded-2xl font-bold hover:scale-105 transition-transform"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Move/Copy Modal */}
      <AnimatePresence>
        {(isMoveModalOpen || isCopyModalOpen) && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-[var(--kh-bg-elevated)] w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-[var(--kh-border-default)]"
            >
              <div className="p-6 border-b border-[var(--kh-border-subtle)] flex justify-between items-center">
                <h3 className="text-lg font-bold">{isMoveModalOpen ? 'Move' : 'Copy'} {itemsToProcess.length} item(s)</h3>
                <button 
                  onClick={handleModalCreateFolder}
                  className="p-2 bg-slate-800 hover:bg-slate-700 rounded-xl border border-[var(--kh-border-default)] transition-all text-blue-400"
                  title="Create New Folder Here"
                >
                  <FolderPlus size={18} />
                </button>
              </div>
              
              <div className="px-6 py-2 bg-slate-900/50 border-b border-[var(--kh-border-subtle)] flex items-center gap-2 overflow-x-auto no-scrollbar">
                <button 
                  onClick={() => setModalCurrentDir('')}
                  className={`text-xs font-bold whitespace-nowrap px-2 py-1 rounded hover:bg-slate-800 ${modalCurrentDir === '' ? 'text-blue-400' : 'text-slate-500'}`}
                >
                  Root
                </button>
                {modalCurrentDir.split('/').filter(Boolean).map((part, i, arr) => (
                  <React.Fragment key={i}>
                    <ChevronRight size={10} className="text-slate-600 shrink-0" />
                    <button 
                      onClick={() => setModalCurrentDir(arr.slice(0, i + 1).join('/'))}
                      className={`text-xs font-bold whitespace-nowrap px-2 py-1 rounded hover:bg-slate-800 ${i === arr.length - 1 ? 'text-blue-400' : 'text-slate-500'}`}
                    >
                      {part}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div className="p-4 max-h-96 overflow-y-auto custom-scrollbar space-y-1">
                {isModalLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="animate-spin text-blue-500" />
                  </div>
                ) : (
                  <>
                    {modalCurrentDir && (
                      <div 
                        className="p-3 rounded-xl cursor-pointer transition-all flex items-center gap-3 hover:bg-slate-800 text-slate-400 hover:text-white"
                        onClick={() => handleModalNavigate('..')}
                      >
                        <ArrowUp size={18} /> <span className="text-sm font-bold">Go Back</span>
                      </div>
                    )}
                    
                    {modalFolders.length === 0 && !modalCurrentDir && (
                      <p className="text-center py-8 text-slate-500 text-sm italic">No folders found in root.</p>
                    )}
                    
                    {modalFolders.map(folder => (
                      <div 
                        key={folder.name}
                        className="p-3 rounded-xl cursor-pointer transition-all flex items-center justify-between hover:bg-slate-800 group"
                        onClick={() => handleModalNavigate(folder.name)}
                      >
                        <div className="flex items-center gap-3">
                          <Folder size={18} className="text-blue-500" />
                          <span className="text-sm font-medium text-slate-200">{folder.name}</span>
                        </div>
                        <ChevronRight size={16} className="text-slate-600 group-hover:text-slate-400" />
                      </div>
                    ))}
                  </>
                )}
              </div>

              <div className="p-6 border-t border-[var(--kh-border-subtle)] bg-slate-900/30">
                <div className="flex items-center gap-2 mb-4 text-xs text-slate-500">
                  <span className="font-bold uppercase tracking-widest">Target:</span>
                  <span className="text-blue-400 font-mono truncate">/{moveTarget || 'Root'}</span>
                </div>
                <div className="flex justify-end gap-3">
                  <button 
                    onClick={() => { setIsMoveModalOpen(false); setIsCopyModalOpen(false); setModalCurrentDir(''); }}
                    className="px-6 py-2 text-sm font-bold hover:text-white transition-colors"
                  >
                    Cancel
                  </button>
                  <button 
                    onClick={isMoveModalOpen ? handleMove : handleCopy}
                    className="bg-blue-600 text-white px-8 py-2 rounded-2xl text-sm font-bold hover:scale-105 transition-transform shadow-lg shadow-blue-500/20"
                  >
                    {isMoveModalOpen ? 'Move Here' : 'Copy Here'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Preview Modal */}
      <AnimatePresence>
        {previewFile && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 md:p-8 bg-black/90 backdrop-blur-md" onClick={() => setPreviewFile(null)}>
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-6xl w-full h-full max-h-[90vh] flex flex-col bg-[var(--kh-bg-canvas)] rounded-3xl overflow-hidden shadow-2xl border border-[var(--kh-border-subtle)]"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex justify-between items-center p-4 border-b border-[var(--kh-border-subtle)] bg-black/20 z-10 relative shrink-0">
                <h3 className="font-bold text-white truncate max-w-[80%] flex items-center gap-3">
                  {previewFile.isVideo && <Video className="text-blue-500" size={18} />}
                  {previewFile.isImage && <ImageIcon className="text-purple-500" size={18} />}
                  {previewFile.isPdf && <FileText className="text-red-500" size={18} />}
                  {previewFile.name}
                </h3>
                <button 
                  onClick={() => setPreviewFile(null)}
                  className="p-2 bg-white/5 hover:bg-white/10 rounded-xl transition-colors text-white"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="flex-1 overflow-hidden bg-black/50 flex items-center justify-center relative">
                {previewFile.isVideo && (
                  <video 
                    src={`/api/stream?file=${encodeURIComponent(currentDir ? `${currentDir}/${previewFile.name}` : previewFile.name)}`} 
                    controls 
                    autoPlay
                    className="w-full h-full object-contain bg-black"
                  />
                )}
                {previewFile.isImage && (
                  <img 
                    src={`/api/stream?file=${encodeURIComponent(currentDir ? `${currentDir}/${previewFile.name}` : previewFile.name)}`} 
                    alt={previewFile.name}
                    className="max-w-full max-h-full object-contain"
                  />
                )}
                {previewFile.isPdf && (
                  <iframe 
                    src={`/api/stream?file=${encodeURIComponent(currentDir ? `${currentDir}/${previewFile.name}` : previewFile.name)}`} 
                    className="w-full h-full border-0 bg-white"
                    title={previewFile.name}
                  />
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Context Menu */}
      <AnimatePresence>
        {contextMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-[200] bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-xl shadow-2xl py-2 min-w-[160px] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2 border-b border-[var(--kh-border-subtle)] mb-1">
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest truncate">{contextMenu.item.name}</p>
            </div>
            {contextMenu.item.type === 'folder' ? (
              <button 
                onClick={() => { handleNavigate(contextMenu.item.name); setContextMenu(null); }}
                className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
              >
                <Folder size={14} /> Open Folder
              </button>
            ) : (
              <button 
                onClick={() => { window.open(`/api/download?file=${encodeURIComponent(currentDir ? `${currentDir}/${contextMenu.item.name}` : contextMenu.item.name)}`, '_blank'); setContextMenu(null); }}
                className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
              >
                <Download size={14} /> Download
              </button>
            )}
            <button 
              onClick={() => { toggleSelection(contextMenu.item.name, { stopPropagation: () => {} } as any); setContextMenu(null); }}
              className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
            >
              <Check size={14} /> {selectedItems.has(contextMenu.item.name) ? 'Deselect' : 'Select'}
            </button>
            <button 
              onClick={() => { setRenameState({ oldName: contextMenu.item.name, newName: contextMenu.item.name }); setContextMenu(null); }}
              className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
            >
              <Edit3 size={14} /> Rename
            </button>
            <button 
              onClick={() => { setItemsToProcess([contextMenu.item.name]); setIsMoveModalOpen(true); setContextMenu(null); }}
              className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
            >
              <Move size={14} /> Move
            </button>
            <button 
              onClick={() => { setItemsToProcess([contextMenu.item.name]); setIsCopyModalOpen(true); setContextMenu(null); }}
              className="w-full px-4 py-2 text-left text-sm hover:bg-blue-600 hover:text-white flex items-center gap-2 transition-colors"
            >
              <Copy size={14} /> Copy
            </button>
            <div className="h-px bg-slate-800 my-1" />
            <button 
              onClick={() => { handleDelete(contextMenu.item.name); setContextMenu(null); }}
              className="w-full px-4 py-2 text-left text-sm hover:bg-red-600 hover:text-white flex items-center gap-2 transition-colors text-red-500"
            >
              <Trash2 size={14} /> Delete
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
