import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Disc3,
  Edit3,
  Eye,
  Film,
  GitMerge,
  GripVertical,
  Heart,
  ImagePlus,
  Link2,
  ListOrdered,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { UserAvatar } from '../../features/khime/components/UserAvatar';
import { AdminArtistFollowersSection } from './AdminArtistFollowersSection';

export type ArtistTrackItem = {
  path: string;
  name: string;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  albumEn?: string;
  trackNo?: number | null;
  trackTotal?: number | null;
  trackLabel?: string | null;
  discNo?: number | null;
  genres: string[];
  category: string;
  duration: number | null;
  size: number | null;
  modified: number;
  hasCover: boolean;
  hasLyrics: boolean;
  coverUrl: string | null;
  playCount: number;
  uniqueListeners: number;
  likeCount: number;
  playsByDevice: { web: number; ios: number; android: number; unknown: number };
  uploadedBy: string | null;
};

export type ArtistDetailsPayload = {
  artist: {
    accountId: string;
    displayName: string;
    stageName: string;
    headline: string;
    bio: string;
    bannerUrl: string | null;
    profilePic: string | null;
    role: string;
    isArtist: boolean;
    verified: boolean;
    autoCreated: boolean;
    contactPhone: string | null;
    artistVerification: {
      verifiedAt: number;
      verifiedBy: string;
      contactPhone?: string;
      note?: string;
    } | null;
    aliases: string[];
    createdAt: number | null;
    manager: {
      username: string;
      displayName: string;
      assignedAt: number;
    } | null;
  };
  range: 7 | 30 | 90;
  device: string;
  summary: {
    totalTracks: number;
    totalPlays: number;
    totalLikes: number;
    totalNamayehs: number;
    totalNamayehViews: number;
    totalNamayehLikes: number;
    totalNamayehSaves: number;
    uniqueListeners: number;
    followerCount: number;
    tracksWithCovers: number;
    tracksWithLyrics: number;
    playsByDevice: { web: number; ios: number; android: number; unknown: number };
  };
  tracks: ArtistTrackItem[];
  topTracks: ArtistTrackItem[];
  playTrend: { date: string; plays: number; tracks: string[] }[];
  weeklyTrend: { label: string; plays: number }[];
  peakDay: { date: string; plays: number } | null;
  albums: {
    name: string;
    album?: string;
    albumEn?: string;
    isSingles?: boolean;
    trackCount: number;
    totalPlays: number;
    totalLikes: number;
    coverUrl: string | null;
    paths?: string[];
  }[];
  namayehs: {
    id: string;
    title: string;
    linkedTrackPath: string;
    linkedTrackTitle: string;
    durationSec: number | null;
    createdAt: number;
    videoUrl: string;
    viewCount: number;
    likeCount: number;
    saveCount: number;
  }[];
};

type OtherArtistOption = {
  accountId: string;
  displayName: string;
  stageName: string | null;
  trackCount?: number;
};

type Props = {
  accountId: string;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  allArtists: OtherArtistOption[];
  onBack: () => void;
  onChanged: () => void;
};

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

function fmtDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function AdminArtistDetailView({
  accountId,
  adminFetch,
  allArtists,
  onBack,
  onChanged,
}: Props) {
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [device, setDevice] = useState<'all' | 'web' | 'android' | 'ios'>('all');
  const [data, setData] = useState<ArtistDetailsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [trackQ, setTrackQ] = useState('');

  // Inline audio preview
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingPath, setPlayingPath] = useState<string | null>(null);

  // Modals
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [profDisplayName, setProfDisplayName] = useState('');
  const [profStageName, setProfStageName] = useState('');
  const [profHeadline, setProfHeadline] = useState('');
  const [profBio, setProfBio] = useState('');
  const [profAliases, setProfAliases] = useState('');
  const [profNote, setProfNote] = useState('');
  const [profSaving, setProfSaving] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [uploadAlbumEn, setUploadAlbumEn] = useState('');
  const [uploadGenres, setUploadGenres] = useState('');
  const [uploadingTrack, setUploadingTrack] = useState(false);

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignQ, setAssignQ] = useState('');
  const [assignResults, setAssignResults] = useState<
    { path: string; title: string; artist: string; album: string; albumEn?: string; hasCover: boolean; playCount: number }[]
  >([]);
  const [assignSearching, setAssignSearching] = useState(false);
  const [assigningPath, setAssigningPath] = useState<string | null>(null);

  const [editingTrack, setEditingTrack] = useState<ArtistTrackItem | null>(null);
  const [tTitle, setTTitle] = useState('');
  const [tArtist, setTArtist] = useState('');
  const [tAlbum, setTAlbum] = useState('');
  const [tAlbumEn, setTAlbumEn] = useState('');
  const [tCategory, setTCategory] = useState('');
  const [tGenres, setTGenres] = useState('');
  const [tSaving, setTSaving] = useState(false);

  const [editingAlbum, setEditingAlbum] = useState<ArtistDetailsPayload['albums'][number] | null>(null);
  const [albFa, setAlbFa] = useState('');
  const [albEn, setAlbEn] = useState('');
  const [albSaving, setAlbSaving] = useState(false);

  const [deletingAlbum, setDeletingAlbum] = useState<ArtistDetailsPayload['albums'][number] | null>(null);
  const [albDeleting, setAlbDeleting] = useState(false);

  const [reorderAlbum, setReorderAlbum] = useState<ArtistDetailsPayload['albums'][number] | null>(null);
  const [reorderItems, setReorderItems] = useState<ArtistTrackItem[]>([]);
  const [reorderSaving, setReorderSaving] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTarget, setMergeTarget] = useState('');
  const [merging, setMerging] = useState(false);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingCoverPath, setUploadingCoverPath] = useState<string | null>(null);

  // Manager modal state (unified with verified artists)
  const [mgrModalOpen, setMgrModalOpen] = useState(false);
  const [mgrLoading, setMgrLoading] = useState(false);
  const [mgrSaving, setMgrSaving] = useState(false);
  const [mgrUsername, setMgrUsername] = useState('');
  const [mgrNewUsername, setMgrNewUsername] = useState('');
  const [mgrDisplayName, setMgrDisplayName] = useState('');
  const [mgrPassword, setMgrPassword] = useState('');
  const [mgrPerms, setMgrPerms] = useState({
    uploadMusic: true,
    uploadNamayeh: true,
    editProfile: true,
    editLyrics: true,
    manageAlbums: true,
    editBanner: true,
  });

  const loadDetails = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ range: String(range), device });
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/details?${params}`);
      if (!res.ok) throw new Error('load_failed');
      const json = (await res.json()) as ArtistDetailsPayload;
      setData(json);
    } catch {
      toast.error('بارگذاری اطلاعات و آمار آرتیست ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [accountId, adminFetch, device, range]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const togglePlay = (trackPath: string) => {
    if (playingPath === trackPath) {
      audioRef.current?.pause();
      setPlayingPath(null);
      return;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.addEventListener('ended', () => setPlayingPath(null));
    }
    audioRef.current.src = `/api/stream?file=${encodeURIComponent(trackPath)}`;
    void audioRef.current.play().catch(() => toast.error('پخش پیش‌نمایش ممکن نیست'));
    setPlayingPath(trackPath);
  };

  const openProfileEdit = () => {
    if (!data) return;
    const a = data.artist;
    setProfDisplayName(a.displayName || '');
    setProfStageName(a.stageName || '');
    setProfHeadline(a.headline || '');
    setProfBio(a.bio || '');
    setProfAliases((a.aliases || []).join('، '));
    setProfNote(a.artistVerification?.note || '');
    setEditProfileOpen(true);
  };

  const saveProfile = async () => {
    if (!data) return;
    setProfSaving(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: profDisplayName.trim(),
          stageName: profStageName.trim(),
          headline: profHeadline.trim(),
          bio: profBio.trim(),
          aliases: profAliases
            .split(/[،,]/)
            .map((s) => s.trim())
            .filter(Boolean),
          note: profNote.trim(),
        }),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('پروفایل آرتیست ذخیره شد');
      setEditProfileOpen(false);
      await loadDetails();
      onChanged();
    } catch {
      toast.error('ذخیره تغییرات ناموفق بود');
    } finally {
      setProfSaving(false);
    }
  };

  const uploadPhoto = async (file: File) => {
    setUploadingPhoto(true);
    try {
      const form = new FormData();
      form.append('photo', file);
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/photo`, {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new Error('upload_failed');
      toast.success('تصویر پروفایل آرتیست به‌روزرسانی شد');
      await loadDetails();
      onChanged();
    } catch {
      toast.error('آپلود تصویر ناموفق بود');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const verifyOrRevoke = async () => {
    if (!data) return;
    const isVerified = Boolean(data.artist.artistVerification);
    try {
      if (isVerified) {
        if (!confirm(`تأیید رسمی «${data.artist.stageName}» لغو شود؟`)) return;
        const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/revoke`, {
          method: 'POST',
        });
        if (!res.ok) throw new Error('revoke_failed');
        toast.success('تأیید رسمی لغو شد');
      } else {
        const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stageName: data.artist.stageName,
            contactPhone: data.artist.contactPhone || '',
          }),
        });
        if (!res.ok) throw new Error('verify_failed');
        toast.success(`«${data.artist.stageName}» تأیید رسمی شد`);
      }
      await loadDetails();
      onChanged();
    } catch {
      toast.error('عملیات ناموفق بود');
    }
  };

  const handleUploadTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      toast.error('فایل صوتی را انتخاب کنید');
      return;
    }
    setUploadingTrack(true);
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      if (uploadTitle.trim()) form.append('title', uploadTitle.trim());
      if (uploadAlbum.trim()) form.append('album', uploadAlbum.trim());
      if (uploadAlbumEn.trim()) form.append('albumEn', uploadAlbumEn.trim());
      if (uploadGenres.trim()) form.append('genres', uploadGenres.trim());

      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/tracks/upload`, {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new Error('upload_failed');
      toast.success('نوا با موفقیت آپلود و به پروفایل آرتیست متصل شد');
      setUploadOpen(false);
      setUploadFile(null);
      setUploadTitle('');
      setUploadAlbum('');
      setUploadAlbumEn('');
      setUploadGenres('');
      await loadDetails();
      onChanged();
    } catch {
      toast.error('آپلود نوا ناموفق بود');
    } finally {
      setUploadingTrack(false);
    }
  };

  const searchCatalogForAssign = useCallback(
    async (q: string) => {
      setAssignSearching(true);
      try {
        const params = new URLSearchParams({ q, limit: '30' });
        const res = await adminFetch(
          `/api/admin/artists/${encodeURIComponent(accountId)}/catalog-search?${params}`,
        );
        if (!res.ok) throw new Error('search_failed');
        const json = await res.json();
        setAssignResults(json.tracks || []);
      } catch {
        toast.error('جستجوی کاتالوگ ناموفق بود');
      } finally {
        setAssignSearching(false);
      }
    },
    [accountId, adminFetch],
  );

  useEffect(() => {
    if (!assignOpen) return;
    const t = window.setTimeout(() => void searchCatalogForAssign(assignQ), 250);
    return () => window.clearTimeout(t);
  }, [assignOpen, assignQ, searchCatalogForAssign]);

  const assignTrackToArtist = async (trackPath: string) => {
    setAssigningPath(trackPath);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/tracks/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: trackPath }),
      });
      if (!res.ok) throw new Error('assign_failed');
      toast.success('نوا به این آرتیست اختصاص یافت');
      await loadDetails();
      onChanged();
    } catch {
      toast.error('اختصاص نوا ناموفق بود');
    } finally {
      setAssigningPath(null);
    }
  };

  const openEditTrack = (t: ArtistTrackItem) => {
    setEditingTrack(t);
    setTTitle(t.title || '');
    setTArtist(t.artist || '');
    setTAlbum(t.album || '');
    setTAlbumEn(t.albumEn || '');
    setTCategory(t.category || '');
    setTGenres((t.genres || []).join('، '));
  };

  const openEditAlbum = (alb: ArtistDetailsPayload['albums'][number]) => {
    setEditingAlbum(alb);
    setAlbFa(alb.album || '');
    setAlbEn(alb.albumEn || '');
  };

  const saveEditAlbum = async () => {
    if (!editingAlbum) return;
    setAlbSaving(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/albums`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentAlbum: editingAlbum.album || '',
          currentAlbumEn: editingAlbum.albumEn || '',
          paths: editingAlbum.paths || [],
          album: albFa.trim(),
          albumEn: albEn.trim(),
        }),
      });
      const body = await res.json().catch(() => ({})) as { updatedTracks?: number; message?: string; error?: string };
      if (!res.ok) {
        throw new Error(body.message || body.error || 'album_update_failed');
      }
      toast.success(`نام آلبوم روی ${(body.updatedTracks ?? 0).toLocaleString('fa-IR')} نوا ذخیره و همگام‌سازی شد`);
      setEditingAlbum(null);
      await loadDetails();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'album_update_failed' ? err.message : 'ویرایش آلبوم ناموفق بود');
    } finally {
      setAlbSaving(false);
    }
  };

  const confirmDeleteAlbum = async () => {
    if (!deletingAlbum) return;
    setAlbDeleting(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/albums`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          album: deletingAlbum.album || '',
          albumEn: deletingAlbum.albumEn || '',
          paths: deletingAlbum.paths || [],
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        clearedTracks?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.message || body.error || 'album_delete_failed');
      }
      const cleared = body.clearedTracks ?? 0;
      toast.success(
        cleared > 0
          ? `آلبوم حذف شد — فیلد آلبوم از ${fmtNum(cleared)} نوا پاک شد`
          : 'آلبوم حذف شد',
      );
      setDeletingAlbum(null);
      await loadDetails();
      onChanged();
    } catch (err) {
      toast.error(
        err instanceof Error && err.message !== 'album_delete_failed'
          ? err.message
          : 'حذف آلبوم ناموفق بود',
      );
    } finally {
      setAlbDeleting(false);
    }
  };

  const sortAlbumTracksByTrackMeta = (tracks: ArtistTrackItem[]): ArtistTrackItem[] => {
    return [...tracks].sort((a, b) => {
      const aHas = typeof a.trackNo === 'number' && Number.isFinite(a.trackNo) && a.trackNo > 0;
      const bHas = typeof b.trackNo === 'number' && Number.isFinite(b.trackNo) && b.trackNo > 0;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      if (aHas && bHas) {
        const aDisc = typeof a.discNo === 'number' && a.discNo > 0 ? a.discNo : 1;
        const bDisc = typeof b.discNo === 'number' && b.discNo > 0 ? b.discNo : 1;
        if (aDisc !== bDisc) return aDisc - bDisc;
        if (a.trackNo! !== b.trackNo!) return a.trackNo! - b.trackNo!;
      }
      return (a.title || a.name || '').localeCompare(b.title || b.name || '', 'fa');
    });
  };

  const openReorderAlbum = (alb: ArtistDetailsPayload['albums'][number]) => {
    if (!data) return;
    let items: ArtistTrackItem[] = [];
    if (alb.paths && alb.paths.length > 0) {
      const pathSet = new Set(alb.paths);
      items = data.tracks.filter((t) => pathSet.has(t.path));
    }
    if (items.length === 0) {
      const targetFa = (alb.album || '').trim().toLowerCase();
      const targetEn = (alb.albumEn || '').trim().toLowerCase();
      const targetName = (alb.name || '').trim().toLowerCase();
      items = data.tracks.filter((t) => {
        const tFa = (t.album || '').trim().toLowerCase();
        const tEn = (t.albumEn || '').trim().toLowerCase();
        if (targetFa && tFa === targetFa) return true;
        if (targetEn && tEn === targetEn) return true;
        if (targetName && (tFa === targetName || tEn === targetName)) return true;
        return false;
      });
    }
    setReorderAlbum(alb);
    setReorderItems(sortAlbumTracksByTrackMeta(items));
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const autoSortReorderItems = () => {
    setReorderItems((prev) => sortAlbumTracksByTrackMeta(prev));
  };

  const moveReorderItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setReorderItems((prev) => {
      if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const saveReorderAlbum = async () => {
    if (!reorderAlbum || reorderItems.length === 0) return;
    setReorderSaving(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/albums/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderedPaths: reorderItems.map((t) => t.path),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        updatedTracks?: number;
        autoAssignedCount?: number;
        embeddedCount?: number;
        embedFailedCount?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.message || body.error || 'reorder_failed');
      }
      const updated = body.updatedTracks ?? reorderItems.length;
      const autoCount = body.autoAssignedCount ?? 0;
      const failedEmbeds = body.embedFailedCount ?? 0;
      let msg = `ترتیب ${fmtNum(updated)} نوا ذخیره و در متادیتا اعمال شد`;
      if (autoCount > 0) {
        msg += ` (${fmtNum(autoCount)} مورد بدون شماره خودکار شماره‌گذاری شد)`;
      }
      if (failedEmbeds > 0) {
        msg += ` — تگ ${fmtNum(failedEmbeds)} فایل صوتی به‌روز نشد`;
      }
      toast.success(msg);
      setReorderAlbum(null);
      setReorderItems([]);
      await loadDetails();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'reorder_failed' ? err.message : 'ذخیره ترتیب آلبوم ناموفق بود');
    } finally {
      setReorderSaving(false);
    }
  };

  const saveEditTrack = async () => {
    if (!editingTrack) return;
    setTSaving(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/tracks`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: editingTrack.path,
          title: tTitle.trim(),
          artist: tArtist.trim(),
          album: tAlbum.trim(),
          albumEn: tAlbumEn.trim(),
          category: tCategory.trim(),
          genres: tGenres
            .split(/[،,]/)
            .map((g) => g.trim())
            .filter(Boolean),
        }),
      });
      const errBody = res.ok ? null : await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((errBody as { message?: string; error?: string })?.message || 'save_failed');
      toast.success('اطلاعات نوا ذخیره و همگام‌سازی شد');
      setEditingTrack(null);
      await loadDetails();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'save_failed' ? err.message : 'ذخیره اطلاعات نوا ناموفق بود');
    } finally {
      setTSaving(false);
    }
  };

  const uploadTrackCover = async (trackPath: string, file: File) => {
    setUploadingCoverPath(trackPath);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('path', trackPath);
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/tracks/cover`, {
        method: 'POST',
        body: form,
      });
      const body = await res.json().catch(() => ({})) as { message?: string; error?: string; coverBust?: number };
      if (!res.ok) throw new Error(body?.message || body?.error || 'cover_failed');
      const bust = body?.coverBust || Date.now();
      setData((prev) =>
        prev
          ? {
              ...prev,
              tracks: prev.tracks.map((tr) =>
                tr.path === trackPath
                  ? { ...tr, hasCover: true, coverUrl: `/api/cover?file=${encodeURIComponent(trackPath)}&t=${bust}` }
                  : tr,
              ),
            }
          : prev,
      );
      toast.success('کاور نوا ذخیره شد');
      await loadDetails();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'cover_failed' ? err.message : 'آپلود کاور ناموفق بود');
    } finally {
      setUploadingCoverPath(null);
    }
  };

  const removeOrDetachTrack = async (track: ArtistTrackItem, mode: 'detach' | 'delete') => {
    const msg =
      mode === 'delete'
        ? `فایل «${track.title}» برای همیشه از کاتالوگ و سرور حذف شود؟`
        : `نوای «${track.title}» از پروفایل این آرتیست جدا شود؟`;
    if (!confirm(msg)) return;
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/tracks`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: track.path, mode }),
      });
      if (!res.ok) throw new Error('action_failed');
      toast.success(mode === 'delete' ? 'نوا حذف شد' : 'نوا از آرتیست جدا شد');
      await loadDetails();
      onChanged();
    } catch {
      toast.error('عملیات ناموفق بود');
    }
  };

  const openManagerModal = async () => {
    if (!data) return;
    setMgrModalOpen(true);
    setMgrPassword('');
    const existing = data.artist.manager;
    if (!existing) {
      setMgrUsername('');
      setMgrNewUsername('');
      setMgrDisplayName(`مدیر برنامه ${data.artist.stageName || data.artist.displayName}`);
      setMgrPerms({
        uploadMusic: true,
        uploadNamayeh: true,
        editProfile: true,
        editLyrics: true,
        manageAlbums: true,
        editBanner: true,
      });
      return;
    }
    setMgrLoading(true);
    try {
      const r = await adminFetch(`/api/admin/managers/${encodeURIComponent(existing.username)}`);
      if (r.ok) {
        const d = await r.json();
        setMgrUsername(String(d.username || existing.username));
        setMgrNewUsername(String(d.username || existing.username));
        setMgrDisplayName(String(d.displayName || existing.displayName));
        if (d.permissions && typeof d.permissions === 'object') {
          setMgrPerms((prev) => ({ ...prev, ...d.permissions }));
        }
      } else {
        setMgrUsername(existing.username);
        setMgrNewUsername(existing.username);
        setMgrDisplayName(existing.displayName);
      }
    } catch {
      setMgrUsername(existing.username);
      setMgrNewUsername(existing.username);
      setMgrDisplayName(existing.displayName);
    } finally {
      setMgrLoading(false);
    }
  };

  const saveManager = async () => {
    if (!data) return;
    const isEdit = Boolean(data.artist.manager);
    setMgrSaving(true);
    try {
      if (!isEdit) {
        if (!mgrNewUsername.trim() || !mgrDisplayName.trim() || mgrPassword.length < 8) {
          toast.error('نام کاربری لاتین، نام نمایشی و رمز عبور (حداقل ۸ کاراکتر) الزامی است');
          return;
        }
        const r = await adminFetch('/api/admin/managers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: mgrNewUsername.trim().toLowerCase(),
            password: mgrPassword,
            displayName: mgrDisplayName.trim(),
            artistUsername: accountId,
            permissions: mgrPerms,
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error?.message || 'خطا در اختصاص مدیر');
        toast.success('مدیر برنامه اختصاص داده شد و آرتیست تأیید گردید');
      } else {
        const body: Record<string, unknown> = {
          displayName: mgrDisplayName.trim(),
          permissions: mgrPerms,
        };
        if (mgrPassword.length >= 8) body.newPassword = mgrPassword;
        const cleanNew = mgrNewUsername.trim().toLowerCase();
        if (cleanNew && cleanNew !== mgrUsername) body.newUsername = cleanNew;
        const r = await adminFetch(`/api/admin/managers/${encodeURIComponent(mgrUsername)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error?.message || 'خطا در ذخیره تنظیمات مدیر');
        toast.success('اطلاعات مدیر برنامه ذخیره شد');
      }
      setMgrModalOpen(false);
      await loadDetails();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'عملیات ناموفق بود');
    } finally {
      setMgrSaving(false);
    }
  };

  const revokeManager = async () => {
    if (!data?.artist.manager) return;
    if (!confirm(`دسترسی مدیر برنامه «${data.artist.manager.displayName}» لغو شود؟`)) return;
    setMgrSaving(true);
    try {
      const r = await adminFetch(`/api/admin/managers/${encodeURIComponent(data.artist.manager.username)}`, {
        method: 'DELETE',
      });
      if (!r.ok) throw new Error('revoke_failed');
      toast.success('دسترسی مدیر برنامه لغو شد');
      setMgrModalOpen(false);
      await loadDetails();
      onChanged();
    } catch {
      toast.error('لغو دسترسی ناموفق بود');
    } finally {
      setMgrSaving(false);
    }
  };

  const handleMergeArtist = async () => {
    if (!mergeTarget || mergeTarget === accountId) return;
    if (!confirm('تمام نواها، نام‌های مستعار و دنبال‌کننده‌های این آرتیست به آرتیست مقصد منتقل شوند؟')) return;
    setMerging(true);
    try {
      const res = await adminFetch('/api/admin/artists/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceUsername: accountId, targetUsername: mergeTarget }),
      });
      if (!res.ok) throw new Error('merge_failed');
      toast.success('پروفایل‌ها با موفقیت ادغام شدند');
      setMergeOpen(false);
      onChanged();
      onBack();
    } catch {
      toast.error('ادغام ناموفق بود');
    } finally {
      setMerging(false);
    }
  };

  const filteredTracks = useMemo(() => {
    if (!data) return [];
    const q = trackQ.trim().toLowerCase();
    if (!q) return data.tracks;
    return data.tracks.filter((t) =>
      [t.title, t.name, t.album, t.artist, t.category, ...(t.genres || [])]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [data, trackQ]);

  const mergeCandidates = useMemo(
    () => allArtists.filter((a) => a.accountId !== accountId),
    [allArtists, accountId],
  );

  const missingTrackNoCount = useMemo(
    () => reorderItems.filter((t) => !(typeof t.trackNo === 'number' && Number.isFinite(t.trackNo) && t.trackNo > 0)).length,
    [reorderItems],
  );

  if (loading && !data) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="animate-spin text-teal-400" size={32} />
        <p className="text-sm">در حال دریافت آمار و نواهای آرتیست...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="py-16 text-center space-y-4">
        <p className="text-slate-400 text-sm">پروفایل آرتیست یافت نشد.</p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 text-white text-sm font-bold"
        >
          <ArrowRight size={16} /> بازگشت
        </button>
      </div>
    );
  }

  const { artist, summary, playTrend, albums, namayehs } = data;
  const totalDevicePlays =
    summary.playsByDevice.web +
    summary.playsByDevice.android +
    summary.playsByDevice.ios +
    summary.playsByDevice.unknown;

  return (
    <div className="space-y-6 animate-in fade-in" dir="rtl">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-bold text-slate-200 transition-colors"
        >
          <ArrowRight size={16} />
          بازگشت به لیست آرتیست‌ها
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[var(--kh-bg-canvas)] border border-white/10 p-1">
            {([7, 30, 90] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                  range === r ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-400 hover:text-white'
                }`}
              >
                {fmtNum(r)} روز
              </button>
            ))}
          </div>

          <select
            value={device}
            onChange={(e) => setDevice(e.target.value as typeof device)}
            className="bg-[var(--kh-bg-canvas)] border border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-200 outline-none"
          >
            <option value="all">همه دستگاه‌ها</option>
            <option value="web">وب</option>
            <option value="android">اندروید</option>
            <option value="ios">iOS</option>
          </select>

          <button
            type="button"
            onClick={() => void loadDetails()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            بروزرسانی
          </button>
        </div>
      </div>

      {/* Artist Profile Hero */}
      <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 overflow-hidden ">
        {artist.bannerUrl ? (
          <div className="h-32 sm:h-40 w-full bg-[var(--kh-bg-canvas)] overflow-hidden relative">
            <img
              src={artist.bannerUrl}
              alt={artist.stageName}
              className="w-full h-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#1e293b] via-transparent to-transparent" />
          </div>
        ) : null}

        <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start sm:items-center gap-4">
            <div className="relative group shrink-0">
              <UserAvatar
                profilePic={artist.profilePic}
                className="w-20 h-20 ring-2 ring-white/10"
                roundedClassName="rounded-[var(--kh-radius-lg)]"
                iconClassName="w-[46%] h-[46%]"
              />
              <label
                className="absolute -bottom-1.5 -left-1.5 w-8 h-8 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-black flex items-center justify-center cursor-pointer shadow-md transition-colors"
                title="تغییر تصویر پروفایل"
              >
                {uploadingPhoto ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingPhoto}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadPhoto(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-white truncate">
                  {artist.stageName || artist.displayName}
                </h1>
                {artist.artistVerification ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-teal-300">
                    <BadgeCheck size={15} className="text-teal-400" />
                    تأیید رسمی
                  </span>
                ) : (
                  <span className="text-xs font-bold text-amber-300">پروفایل خودکار کاتالوگ</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <span className="font-mono" dir="ltr">@{artist.accountId}</span>
                {artist.contactPhone ? (
                  <>
                    <span>·</span>
                    <span className="font-mono text-teal-400" dir="ltr">{artist.contactPhone}</span>
                  </>
                ) : null}
                {artist.manager ? (
                  <>
                    <span>·</span>
                    <span className="text-[var(--kh-accent-hover)]">
                      مدیر برنامه: {artist.manager.displayName} (@{artist.manager.username})
                    </span>
                  </>
                ) : null}
              </div>

              {artist.aliases.length > 0 ? (
                <p className="text-xs text-slate-400">
                  نام‌های شناخته‌شده در نواها:{' '}
                  <span className="text-slate-200 font-semibold">{artist.aliases.join(' · ')}</span>
                </p>
              ) : null}

              {artist.bio ? (
                <p className="text-xs text-slate-400 line-clamp-2 max-w-2xl">{artist.bio}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={openProfileEdit}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-amber-200 bg-amber-500/10 border border-amber-500/25 hover:bg-amber-500/20"
            >
              <Edit3 size={14} /> ویرایش پروفایل
            </button>
            <button
              type="button"
              onClick={() => void openManagerModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-[var(--kh-accent-hover)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]"
            >
              <ShieldCheck size={14} />
              {artist.manager ? 'مدیریت مدیر برنامه' : 'افزودن مدیر برنامه'}
            </button>
            <button
              type="button"
              onClick={() => void verifyOrRevoke()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border ${
                artist.artistVerification
                  ? 'text-red-300 bg-red-500/10 border-red-500/25 hover:bg-red-500/20'
                  : 'text-teal-300 bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]'
              }`}
            >
              {artist.artistVerification ? <UserMinus size={14} /> : <UserCheck size={14} />}
              {artist.artistVerification ? 'لغو تأیید رسمی' : 'تأیید رسمی'}
            </button>
            {mergeCandidates.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setMergeTarget(mergeCandidates[0]?.accountId || '');
                  setMergeOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-200 bg-white/5 border border-white/10 hover:bg-white/10"
              >
                <GitMerge size={14} /> ادغام با آرتیست دیگر
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Real KPI Summary */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          {
            label: 'دنبال‌کننده‌ها',
            value: fmtNum(summary.followerCount),
            sub: 'نفر دنبال‌کننده واقعی',
            icon: Users,
            accent: 'text-teal-400',
          },
          {
            label: 'کل پخش‌ها',
            value: fmtNum(summary.totalPlays),
            sub: device === 'all' ? 'در تمام دستگاه‌ها' : `فیلتر: ${device}`,
            icon: Play,
            accent: 'text-[var(--kh-accent-hover)]',
          },
          {
            label: 'شنوندگان یکتا',
            value: fmtNum(summary.uniqueListeners),
            sub: 'کاربر منحصربه‌فرد',
            icon: UserCheck,
            accent: 'text-sky-400',
          },
          {
            label: 'تعداد نواها',
            value: fmtNum(summary.totalTracks),
            sub: `${fmtNum(summary.tracksWithCovers)} کاور · ${fmtNum(summary.tracksWithLyrics)} متن`,
            icon: Music2,
            accent: 'text-emerald-400',
          },
          {
            label: 'لایک نواها',
            value: fmtNum(summary.totalLikes),
            sub: 'علاقه‌مندی کاربران',
            icon: Heart,
            accent: 'text-rose-400',
          },
          {
            label: 'نمایه و بازدید',
            value: fmtNum(summary.totalNamayehViews),
            sub: `${fmtNum(summary.totalNamayehs)} نمایه · ${fmtNum(summary.totalNamayehLikes)} لایک`,
            icon: Film,
            accent: 'text-amber-400',
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-4 flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="font-semibold">{kpi.label}</span>
                <Icon size={15} className={kpi.accent} />
              </div>
              <div className="text-2xl font-black text-white tabular-nums">{kpi.value}</div>
              <div className="text-[11px] text-slate-500 truncate">{kpi.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-black text-white">روند شنیده شدن ({fmtNum(range)} روز اخیر)</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {data.peakDay && data.peakDay.plays > 0
                  ? `اوج پخش: ${data.peakDay.date} با ${fmtNum(data.peakDay.plays)} پخش`
                  : 'بر اساس ثبت واقعی پخش‌ها'}
              </p>
            </div>
          </div>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={playTrend} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="artistPlaysGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#14b8a6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: '#94a3b8', fontSize: 10 }}
                  tickFormatter={(v: string) => v.slice(5)}
                  minTickGap={24}
                />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '12px',
                    color: '#fff',
                    fontSize: '12px',
                    direction: 'rtl',
                  }}
                  formatter={(value: number) => [`${fmtNum(Number(value))} پخش`, 'تعداد پخش']}
                />
                <Area
                  type="monotone"
                  dataKey="plays"
                  stroke="#14b8a6"
                  strokeWidth={2}
                  fill="url(#artistPlaysGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Device Breakdown & Quality */}
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-5">
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              <Smartphone size={15} className="text-teal-400" />
              پخش بر اساس دستگاه
            </h2>
            <div className="mt-3 space-y-2.5">
              {[
                { label: 'وب (Web)', count: summary.playsByDevice.web, color: 'bg-teal-400' },
                { label: 'اندروید', count: summary.playsByDevice.android, color: 'bg-emerald-400' },
                { label: 'iOS', count: summary.playsByDevice.ios, color: 'bg-sky-400' },
                { label: 'سایر / نامشخص', count: summary.playsByDevice.unknown, color: 'bg-slate-400' },
              ].map((d) => {
                const pct = totalDevicePlays > 0 ? Math.round((d.count / totalDevicePlays) * 100) : 0;
                return (
                  <div key={d.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{d.label}</span>
                      <span className="font-bold text-white tabular-nums">
                        {fmtNum(d.count)} ({fmtNum(pct)}٪)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--kh-bg-canvas)] overflow-hidden">
                      <div className={`h-full rounded-full ${d.color}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 space-y-2 text-xs">
            <h3 className="font-bold text-slate-300">وضعیت تکمیل کاتالوگ</h3>
            <div className="flex items-center justify-between text-slate-400">
              <span>نواهای دارای کاور</span>
              <span className="font-bold text-white tabular-nums">
                {fmtNum(summary.tracksWithCovers)} از {fmtNum(summary.totalTracks)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>نواهای دارای متن (لیریکس)</span>
              <span className="font-bold text-white tabular-nums">
                {fmtNum(summary.tracksWithLyrics)} از {fmtNum(summary.totalTracks)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>آلبوم‌ها / مجموعه‌ها</span>
              <span className="font-bold text-white tabular-nums">{fmtNum(albums.length)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Tracks Management */}
      <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-black text-white flex items-center gap-2">
              <Music2 size={18} className="text-teal-400" />
              مدیریت نواهای آرتیست ({fmtNum(data.tracks.length)})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              تمام نواهای آپلود شده توسط آرتیست، مدیر برنامه یا به‌صورت دستی توسط ادمین
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-black text-xs font-black transition-colors"
            >
              <Upload size={14} /> آپلود نوای جدید برای آرتیست
            </button>
            <button
              type="button"
              onClick={() => {
                setAssignQ('');
                setAssignOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--kh-accent-soft)] hover:bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] text-[var(--kh-accent-hover)] text-xs font-bold transition-colors"
            >
              <Plus size={14} /> افزودن نوا از کاتالوگ
            </button>
          </div>
        </div>

        <div className="relative max-w-md">
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={trackQ}
            onChange={(e) => setTrackQ(e.target.value)}
            placeholder="جستجو در نام نوا، آلبوم یا سبک..."
            className="w-full bg-[var(--kh-bg-canvas)] border border-white/10 rounded-xl py-2 pr-9 pl-8 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
          />
          {trackQ ? (
            <button
              type="button"
              onClick={() => setTrackQ('')}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
            >
              <X size={13} />
            </button>
          ) : null}
        </div>

        {filteredTracks.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-xl">
            {data.tracks.length === 0
              ? 'هنوز هیچ نوایی برای این آرتیست ثبت نشده است. از دکمه‌های بالا نوا آپلود یا از کاتالوگ متصل کنید.'
              : 'موردی با این جستجو یافت نشد.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-400">
                  <th className="py-2.5 px-3 font-semibold">نوا</th>
                  <th className="py-2.5 px-3 font-semibold">آلبوم / سبک</th>
                  <th className="py-2.5 px-3 font-semibold">زمان</th>
                  <th className="py-2.5 px-3 font-semibold">پخش</th>
                  <th className="py-2.5 px-3 font-semibold">شنونده یکتا</th>
                  <th className="py-2.5 px-3 font-semibold">لایک</th>
                  <th className="py-2.5 px-3 font-semibold">وضعیت</th>
                  <th className="py-2.5 px-3 font-semibold text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-xs">
                {filteredTracks.map((t) => {
                  const isPlaying = playingPath === t.path;
                  return (
                    <tr key={t.path} className="hover:bg-white/[0.03] transition-colors">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-3 min-w-[210px]">
                          <div className="relative w-11 h-11 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                            {t.coverUrl ? (
                              <img src={t.coverUrl} alt={t.title} className="w-full h-full object-cover" />
                            ) : (
                              <Music2 size={18} className="text-slate-600" />
                            )}
                            <button
                              type="button"
                              onClick={() => togglePlay(t.path)}
                              className="absolute inset-0 bg-black/45 opacity-0 hover:opacity-100 flex items-center justify-center text-white transition-opacity"
                              title={isPlaying ? 'توقف' : 'پخش پیش‌نمایش'}
                            >
                              {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                            </button>
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="font-bold text-white truncate max-w-[210px]">{t.title}</p>
                              {(t.trackLabel || (typeof t.trackNo === 'number' && t.trackNo > 0)) ? (
                                <span
                                  dir="ltr"
                                  className="shrink-0 px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-teal-300 tabular-nums"
                                  title="شماره ترک در آلبوم"
                                >
                                  Track: {t.trackLabel || t.trackNo}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[11px] text-slate-400 truncate max-w-[230px]">
                              {t.artist}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        <div className="truncate max-w-[160px]" title={[t.album, t.albumEn].filter(Boolean).join(' | ') || undefined}>
                          {t.album || t.albumEn || '—'}
                        </div>
                        {t.album && t.albumEn ? (
                          <div className="text-[10px] text-slate-500 truncate max-w-[160px]" dir="ltr">
                            {t.albumEn}
                          </div>
                        ) : null}
                        {(t.genres?.length || t.category) ? (
                          <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                            {t.genres?.length ? t.genres.join('، ') : t.category}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-slate-400 tabular-nums" dir="ltr">
                        {fmtDuration(t.duration)}
                      </td>
                      <td className="py-3 px-3 font-bold text-teal-300 tabular-nums">
                        {fmtNum(t.playCount)}
                      </td>
                      <td className="py-3 px-3 text-slate-300 tabular-nums">
                        {fmtNum(t.uniqueListeners)}
                      </td>
                      <td className="py-3 px-3 text-rose-300 tabular-nums">
                        {fmtNum(t.likeCount)}
                      </td>
                      <td className="py-3 px-3 text-[11px] text-slate-400">
                        {t.hasCover ? 'کاور دارد' : 'بدون کاور'} · {t.hasLyrics ? 'متن دارد' : 'بدون متن'}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditTrack(t)}
                            className="p-2 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300"
                            title="ویرایش متادیتا"
                          >
                            <Edit3 size={14} />
                          </button>
                          <label
                            className="p-2 rounded-lg bg-[var(--kh-accent-soft)] hover:bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)] cursor-pointer"
                            title="آپلود/تغییر کاور"
                          >
                            {uploadingCoverPath === t.path ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <ImagePlus size={14} />
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={uploadingCoverPath === t.path}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void uploadTrackCover(t.path, f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void removeOrDetachTrack(t, 'detach')}
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                            title="جدا کردن از این آرتیست"
                          >
                            <Unlink size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeOrDetachTrack(t, 'delete')}
                            className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300"
                            title="حذف کامل نوا"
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
        )}
      </div>

      {/* Albums & Namayehs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-3">
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Disc3 size={16} className="text-[var(--kh-accent-hover)]" />
            آلبوم‌ها و مجموعه‌ها ({fmtNum(albums.length)})
          </h3>
          {albums.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">آلبومی ثبت نشده است.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {albums.map((alb) => {
                const displayName = alb.album || alb.albumEn || alb.name;
                return (
                  <div
                    key={`${alb.isSingles ? 'singles' : 'alb'}:${alb.album || ''}:${alb.albumEn || ''}:${alb.name}`}
                    className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {alb.coverUrl ? (
                        <img src={alb.coverUrl} alt={displayName} className="w-9 h-9 rounded-lg object-cover shrink-0" />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                          <Disc3 size={16} className="text-slate-500" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{displayName}</p>
                        {alb.album && alb.albumEn ? (
                          <p className="text-[10px] text-slate-500 truncate" dir="ltr">
                            {alb.albumEn}
                          </p>
                        ) : !alb.album && alb.albumEn ? (
                          <p className="text-[10px] text-amber-400/80 truncate">فاقد نام فارسی</p>
                        ) : null}
                        <p className="text-[11px] text-slate-400 tabular-nums">{fmtNum(alb.trackCount)} نوا</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-left text-[11px] text-slate-300 tabular-nums">
                        <div>{fmtNum(alb.totalPlays)} پخش</div>
                        <div className="text-rose-300">{fmtNum(alb.totalLikes)} لایک</div>
                      </div>
                      {!alb.isSingles && alb.trackCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => openReorderAlbum(alb)}
                          className="p-2 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-300"
                          title="مرتب‌سازی ترک‌ها و شماره Track"
                        >
                          <ListOrdered size={14} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openEditAlbum(alb)}
                        className="p-2 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300"
                        title={alb.isSingles ? 'افزودن به آلبوم (فارسی / انگلیسی)' : 'ویرایش نام فارسی و انگلیسی آلبوم'}
                      >
                        <Edit3 size={14} />
                      </button>
                      {!alb.isSingles ? (
                        <button
                          type="button"
                          onClick={() => setDeletingAlbum(alb)}
                          className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300"
                          title="حذف کامل آلبوم (پاک‌سازی نام فارسی و انگلیسی از همه ترک‌ها)"
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-3">
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Film size={16} className="text-amber-400" />
            نمایه‌ها ({fmtNum(namayehs.length)})
          </h3>
          {namayehs.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">نمایه ویدیویی برای این آرتیست ثبت نشده است.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {namayehs.map((nm) => (
                <div
                  key={nm.id}
                  className="flex items-center justify-between p-3 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-white truncate">{nm.title || 'بدون عنوان'}</p>
                    {nm.linkedTrackTitle ? (
                      <p className="text-[11px] text-slate-400 truncate">متصل به: {nm.linkedTrackTitle}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-300 tabular-nums shrink-0">
                    <span className="inline-flex items-center gap-1">
                      <Eye size={12} className="text-sky-400" /> {fmtNum(nm.viewCount)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart size={12} className="text-rose-400" /> {fmtNum(nm.likeCount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Followers Section */}
      <AdminArtistFollowersSection adminFetch={adminFetch} artistUsername={artist.accountId} />

      {/* Edit Profile Modal */}
      {editProfileOpen ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-teal-400">ویرایش پروفایل آرتیست</p>
                <p className="text-white font-black">{artist.stageName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3 max-h-[70vh] overflow-y-auto">
              <label className="block text-xs font-bold text-slate-400">
                نام نمایشی
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={profDisplayName}
                  onChange={(e) => setProfDisplayName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام هنری (استیج)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={profStageName}
                  onChange={(e) => setProfStageName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام‌های مستعار / القاب (با ویرگول جدا کنید، مثلاً: حاج مهدی رسولی، کربلایی مهدی رسولی)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={profAliases}
                  onChange={(e) => setProfAliases(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                تیتر کوتاه (Headline)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={profHeadline}
                  onChange={(e) => setProfHeadline(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                بیوگرافی
                <textarea
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm min-h-[72px]"
                  value={profBio}
                  onChange={(e) => setProfBio(e.target.value)}
                />
              </label>
              {artist.artistVerification ? (
                <label className="block text-xs font-bold text-slate-400">
                  یادداشت داخلی تأیید
                  <textarea
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm min-h-[56px]"
                    value={profNote}
                    onChange={(e) => setProfNote(e.target.value)}
                  />
                </label>
              ) : null}
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={profSaving}
                onClick={() => void saveProfile()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {profSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره تغییرات
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Upload Track for Artist Modal */}
      {uploadOpen ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <form
            onSubmit={handleUploadTrack}
            className="w-full max-w-md rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden"
          >
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-teal-400">آپلود نوا</p>
                <p className="text-white font-black">افزودن نوا برای {artist.stageName}</p>
              </div>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-bold text-slate-400">
                فایل صوتی (MP3, WAV, M4A, FLAC...)
                <input
                  type="file"
                  accept="audio/*"
                  required
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  className="mt-1.5 w-full text-xs text-slate-300 file:ml-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-[var(--kh-accent-soft)] file:text-teal-300 file:font-bold"
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                عنوان نوا (اختیاری — در صورت خالی بودن از متادیتا یا نام فایل خوانده می‌شود)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-400">
                  آلبوم (فارسی — نمایش پیش‌فرض)
                  <input
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    value={uploadAlbum}
                    onChange={(e) => setUploadAlbum(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-400">
                  Album (انگلیسی)
                  <input
                    dir="ltr"
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm text-left"
                    value={uploadAlbumEn}
                    onChange={(e) => setUploadAlbumEn(e.target.value)}
                    placeholder="English name"
                  />
                </label>
              </div>
              <label className="block text-xs font-bold text-slate-400">
                سبک / دسته‌بندی (اختیاری، با ویرگول جدا کنید)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  placeholder="مثلاً: شور، زمینه، مناجات"
                  value={uploadGenres}
                  onChange={(e) => setUploadGenres(e.target.value)}
                />
              </label>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={uploadingTrack || !uploadFile}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {uploadingTrack ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                آپلود و ثبت نوا
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Assign Existing Catalog Track Modal */}
      {assignOpen ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-xl rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[var(--kh-accent-hover)]">انتساب نوای موجود</p>
                <p className="text-white font-black">اتصال نواهای کاتالوگ به {artist.stageName}</p>
              </div>
              <button
                type="button"
                onClick={() => setAssignOpen(false)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="relative">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  value={assignQ}
                  onChange={(e) => setAssignQ(e.target.value)}
                  placeholder="جستجوی عنوان نوا، آرتیست فعلی یا مسیر..."
                  className="w-full bg-black/30 border border-white/10 rounded-xl py-2.5 pr-9 pl-3 text-sm text-white outline-none focus:border-[var(--kh-border-accent)]"
                />
              </div>

              <div className="max-h-80 overflow-y-auto space-y-2">
                {assignSearching ? (
                  <div className="py-10 flex justify-center">
                    <Loader2 size={22} className="animate-spin text-[var(--kh-accent-hover)]" />
                  </div>
                ) : assignResults.length === 0 ? (
                  <p className="text-center text-xs text-slate-500 py-8">موردی یافت نشد.</p>
                ) : (
                  assignResults.map((item) => (
                    <div
                      key={item.path}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--adm-bg-surface)] border border-white/5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[var(--kh-accent-ink)] truncate">{item.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {item.artist} · {item.album || item.albumEn || 'بدون آلبوم'} · {fmtNum(item.playCount)} پخش
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={assigningPath === item.path}
                        onClick={() => void assignTrackToArtist(item.path)}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-bold disabled:opacity-50"
                      >
                        {assigningPath === item.path ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Link2 size={13} />
                        )}
                        انتساب
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Track Modal */}
      {editingTrack ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-amber-400">ویرایش متادیتای نوا</p>
                <p className="text-white font-black truncate max-w-sm">{editingTrack.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTrack(null)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-bold text-slate-400">
                عنوان نوا
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={tTitle}
                  onChange={(e) => setTTitle(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                آرتیست / مداح (تغییر نام به‌صورت هوشمند به پروفایل آرتیست جدید متصل می‌شود)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={tArtist}
                  onChange={(e) => setTArtist(e.target.value)}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-400">
                  آلبوم (فارسی — نمایش پیش‌فرض)
                  <input
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    value={tAlbum}
                    onChange={(e) => setTAlbum(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-400">
                  Album (انگلیسی)
                  <input
                    dir="ltr"
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm text-left"
                    value={tAlbumEn}
                    onChange={(e) => setTAlbumEn(e.target.value)}
                    placeholder="English name"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-400">
                  دسته‌بندی
                  <input
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    value={tCategory}
                    onChange={(e) => setTCategory(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-400">
                  سبک‌ها (با ویرگول)
                  <input
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    value={tGenres}
                    onChange={(e) => setTGenres(e.target.value)}
                  />
                </label>
              </div>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTrack(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={tSaving}
                onClick={() => void saveEditTrack()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {tSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Album (Bilingual) Modal */}
      {editingAlbum ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-amber-400">ویرایش دوزبانه آلبوم</p>
                <p className="text-white font-black truncate max-w-xs">
                  {editingAlbum.album || editingAlbum.albumEn || editingAlbum.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAlbum(null)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-400">
                تغییر نام روی تمام {fmtNum(editingAlbum.trackCount)} نوای این آلبوم برای «{artist.stageName}» اعمال می‌شود. نمایش پیش‌فرض در سایت فارسی است.
              </p>
              <label className="block text-xs font-bold text-slate-400">
                نام فارسی آلبوم (نمایش پیش‌فرض)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={albFa}
                  onChange={(e) => setAlbFa(e.target.value)}
                  placeholder="مثلاً: شب عاشورا"
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام انگلیسی آلبوم (English Album Name)
                <input
                  dir="ltr"
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm text-left"
                  value={albEn}
                  onChange={(e) => setAlbEn(e.target.value)}
                  placeholder="e.g. Shab-e Ashura"
                />
              </label>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingAlbum(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={albSaving}
                onClick={() => void saveEditAlbum()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {albSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره روی همه نواها
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Reorder Album Tracks Modal */}
      {reorderAlbum ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-2xl rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-teal-400">مرتب‌سازی ترک‌های آلبوم و شماره Track</p>
                <p className="text-white font-black truncate">
                  {reorderAlbum.album || reorderAlbum.albumEn || reorderAlbum.name}
                </p>
                {reorderAlbum.album && reorderAlbum.albumEn ? (
                  <p className="text-[11px] text-slate-400 truncate" dir="ltr">
                    {reorderAlbum.albumEn}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                disabled={reorderSaving}
                onClick={() => setReorderAlbum(null)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300 shrink-0 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-5 pt-4 pb-3 border-b border-white/5 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="text-xs text-slate-400 space-y-0.5">
                <p>
                  نواها را بکشید یا با دکمه‌های بالا/پایین جابه‌جا کنید. پس از ذخیره، شماره{' '}
                  <span className="font-mono text-teal-300" dir="ltr">Track: i/{reorderItems.length}</span>{' '}
                  در متادیتا و فایل صوتی ثبت می‌شود.
                </p>
                {missingTrackNoCount > 0 ? (
                  <p className="text-amber-300 font-semibold">
                    {fmtNum(missingTrackNoCount)} نوا بدون شماره Track — هنگام ذخیره خودکار شماره‌گذاری می‌شوند.
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                disabled={reorderSaving || reorderItems.length < 2}
                onClick={autoSortReorderItems}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 disabled:opacity-50 shrink-0"
              >
                <ListOrdered size={13} />
                مرتب‌سازی بر اساس Track فعلی
              </button>
            </div>

            <div className="p-4 space-y-2 overflow-y-auto flex-1">
              {reorderItems.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">نوایی در این آلبوم یافت نشد.</p>
              ) : (
                reorderItems.map((item, idx) => {
                  const total = reorderItems.length;
                  const newLabel = `${idx + 1}/${total}`;
                  const hasPrevNo = typeof item.trackNo === 'number' && Number.isFinite(item.trackNo) && item.trackNo > 0;
                  const prevLabel = item.trackLabel || (hasPrevNo ? `${item.trackNo}${item.trackTotal ? `/${item.trackTotal}` : ''}` : null);
                  const isChanged = hasPrevNo && prevLabel !== newLabel;
                  const isDragging = dragIndex === idx;
                  const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;

                  return (
                    <div
                      key={item.path}
                      draggable={!reorderSaving}
                      onDragStart={(e) => {
                        setDragIndex(idx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(idx));
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverIndex !== idx) setDragOverIndex(idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverIndex === idx) setDragOverIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = dragIndex !== null ? dragIndex : Number(e.dataTransfer.getData('text/plain'));
                        if (Number.isInteger(from) && from >= 0 && from < reorderItems.length) {
                          moveReorderItem(from, idx);
                        }
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      className={`flex items-center gap-3 p-2.5 rounded-xl border transition-all select-none ${
                        isDragging
                          ? 'opacity-50 bg-teal-500/10 border-teal-400/50'
                          : isOver
                            ? 'bg-teal-500/15 border-teal-400 ring-1 ring-teal-400/40'
                            : 'bg-[var(--kh-bg-elevated)] border-white/10 hover:border-white/20'
                      } ${reorderSaving ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'}`}
                    >
                      <GripVertical size={16} className="text-slate-500 shrink-0" />

                      <span
                        dir="ltr"
                        className="shrink-0 px-2 py-1 rounded-lg bg-teal-500/15 border border-teal-500/30 text-[11px] font-mono font-bold text-teal-300 tabular-nums min-w-[78px] text-center"
                      >
                        Track: {newLabel}
                      </span>

                      <div className="w-10 h-10 rounded-lg bg-[var(--kh-bg-canvas)] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        {item.coverUrl ? (
                          <img src={item.coverUrl} alt={item.title} className="w-full h-full object-cover" />
                        ) : (
                          <Music2 size={15} className="text-slate-600" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white truncate">{item.title || item.name}</p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] mt-0.5">
                          <span className="text-slate-400 tabular-nums" dir="ltr">
                            {fmtDuration(item.duration)}
                          </span>
                          {!hasPrevNo ? (
                            <span className="text-amber-300 font-semibold">
                              بدون شماره → خودکار {newLabel}
                            </span>
                          ) : isChanged ? (
                            <span className="text-sky-300" dir="ltr">
                              قبلی: {prevLabel}
                            </span>
                          ) : (
                            <span className="text-slate-500" dir="ltr">
                              فعلی: {prevLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={reorderSaving || idx === 0}
                          onClick={() => moveReorderItem(idx, idx - 1)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 disabled:opacity-30 disabled:hover:bg-white/5"
                          title="انتقال به بالا"
                        >
                          <ChevronUp size={15} />
                        </button>
                        <button
                          type="button"
                          disabled={reorderSaving || idx === reorderItems.length - 1}
                          onClick={() => moveReorderItem(idx, idx + 1)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 disabled:opacity-30 disabled:hover:bg-white/5"
                          title="انتقال به پایین"
                        >
                          <ChevronDown size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-5 border-t border-white/10 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={reorderSaving}
                onClick={() => setReorderAlbum(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black disabled:opacity-50"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={reorderSaving || reorderItems.length === 0}
                onClick={() => void saveReorderAlbum()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {reorderSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره ترتیب و اعمال در متادیتا
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Album Confirmation Modal */}
      {deletingAlbum ? (
        <div className="fixed inset-0 z-[225] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-[var(--kh-radius-lg)] border border-red-500/25 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-red-300">حذف آلبوم</p>
                <p className="text-white font-black">«{deletingAlbum.album || deletingAlbum.albumEn || deletingAlbum.name}»</p>
              </div>
              <button
                type="button"
                disabled={albDeleting}
                onClick={() => setDeletingAlbum(null)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-2 text-xs text-slate-300 leading-relaxed">
              <p>
                نام فارسی و انگلیسی این آلبوم از متادیتای{' '}
                <span className="font-bold text-white tabular-nums">{fmtNum(deletingAlbum.trackCount)}</span>{' '}
                نوا (و تگ‌های داخلی فایل صوتی) پاک می‌شود.
              </p>
              <p className="text-slate-400">خود فایل‌های صوتی حذف نمی‌شوند و در بخش تک‌آهنگ‌ها باقی می‌مانند.</p>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                disabled={albDeleting}
                onClick={() => setDeletingAlbum(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black disabled:opacity-50"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={albDeleting}
                onClick={() => void confirmDeleteAlbum()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {albDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                حذف آلبوم
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Merge Artist Modal */}
      {mergeOpen ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[var(--kh-accent-hover)]">ادغام پروفایل</p>
                <p className="text-white font-black">انتقال «{artist.stageName}» به آرتیست دیگر</p>
              </div>
              <button
                type="button"
                onClick={() => setMergeOpen(false)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-400">
                تمام نواها، دنبال‌کننده‌ها، نمایه‌ها و القاب این آرتیست به آرتیست انتخابی منتقل می‌شوند.
              </p>
              <label className="block text-xs font-bold text-slate-400">
                آرتیست مقصد
                <select
                  className="mt-1.5 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2.5 text-white text-sm"
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                >
                  {mergeCandidates.map((c) => (
                    <option key={c.accountId} value={c.accountId}>
                      {c.stageName || c.displayName} (@{c.accountId})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMergeOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={merging || !mergeTarget}
                onClick={() => void handleMergeArtist()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {merging ? <Loader2 size={14} className="animate-spin" /> : <GitMerge size={14} />}
                تأیید ادغام
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Program Manager Modal (unified with verified artists) */}
      {mgrModalOpen ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-md rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[var(--kh-accent-hover)]">مدیر برنامه آرتیست</p>
                <p className="text-white font-black">{artist.stageName || artist.displayName}</p>
              </div>
              <button
                type="button"
                onClick={() => setMgrModalOpen(false)}
                className="p-2 rounded-full hover:bg-white/10 text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            {mgrLoading ? (
              <div className="p-8 flex justify-center">
                <Loader2 className="animate-spin text-[var(--kh-accent-hover)]" size={24} />
              </div>
            ) : (
              <div className="p-5 space-y-3 max-h-[70vh] overflow-y-auto">
                <label className="block text-xs font-bold text-slate-400">
                  نام کاربری مدیر (لاتین)
                  <input
                    dir="ltr"
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    placeholder="manager_username"
                    value={mgrNewUsername}
                    onChange={(e) => setMgrNewUsername(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-400">
                  نام نمایشی مدیر
                  <input
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-[var(--kh-accent-ink)] text-sm"
                    value={mgrDisplayName}
                    onChange={(e) => setMgrDisplayName(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-400">
                  {artist.manager ? 'رمز عبور جدید (اختیاری — حداقل ۸ کاراکتر)' : 'رمز عبور (حداقل ۸ کاراکتر)'}
                  <input
                    type="password"
                    dir="ltr"
                    className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                    placeholder="••••••••"
                    value={mgrPassword}
                    onChange={(e) => setMgrPassword(e.target.value)}
                  />
                </label>
                <div>
                  <p className="text-xs font-bold text-slate-400 mb-2">دسترسی‌های مدیر برنامه</p>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-200">
                    {[
                      ['uploadMusic', 'آپلود موزیک'],
                      ['uploadNamayeh', 'آپلود نمایه'],
                      ['editProfile', 'ویرایش پروفایل'],
                      ['editLyrics', 'ویرایش لیریکس'],
                      ['manageAlbums', 'مدیریت آلبوم'],
                      ['editBanner', 'ویرایش بنر'],
                    ].map(([k, lbl]) => {
                      const key = k as keyof typeof mgrPerms;
                      return (
                        <label key={k} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mgrPerms[key]}
                            onChange={(e) => setMgrPerms((p) => ({ ...p, [key]: e.target.checked }))}
                            className="rounded accent-violet-500"
                          />
                          <span>{lbl}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            <div className="p-5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              {artist.manager ? (
                <button
                  type="button"
                  disabled={mgrSaving}
                  onClick={() => void revokeManager()}
                  className="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-300 text-xs font-black disabled:opacity-50"
                >
                  لغو مدیر
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMgrModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={mgrSaving || mgrLoading}
                  onClick={() => void saveManager()}
                  className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {mgrSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  ذخیره
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
