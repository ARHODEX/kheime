export type ReportCategoryKind = 'track' | 'playlist' | 'technical' | 'namayeh';

export interface ReportReasonPreset {
  code: string;
  label: string;
  labelEn: string;
  requiresDetails?: boolean;
  allowsSuggestedLyrics?: boolean;
  placeholder?: string;
}

export const TRACK_REPORT_REASONS: readonly ReportReasonPreset[] = [
  {
    code: 'track_broken',
    label: 'این نوا پخش نمی‌شود یا فایل خراب است',
    labelEn: 'Audio fails to play or file is broken',
    placeholder: 'در صورت امکان بفرمایید در چه ثانیه یا دستگاهی پخش قطع می‌شود…',
  },
  {
    code: 'lyrics_missing',
    label: 'متن نوا ثبت نشده یا ناقص است',
    labelEn: 'Lyrics are missing or incomplete',
    allowsSuggestedLyrics: true,
    placeholder: 'اگر بخشی از شعر جا افتاده، می‌توانید اینجا یادداشت کنید…',
  },
  {
    code: 'lyrics_wrong',
    label: 'متن شعر اشتباه یا نامرتبط با این نواست',
    labelEn: 'Lyrics are incorrect or unrelated',
    allowsSuggestedLyrics: true,
    placeholder: 'توضیح دهید کدام بخش متن اشتباه است…',
  },
  {
    code: 'lyrics_suggestion',
    label: 'پیشنهاد یا اصلاح متن شعر (من متن را می‌نویسم)',
    labelEn: 'Suggest or correct lyrics text',
    allowsSuggestedLyrics: true,
    requiresDetails: true,
    placeholder: 'اگر توضیحی درباره نسخه شعر دارید بنویسید…',
  },
  {
    code: 'metadata_wrong',
    label: 'نام نوا یا نام مداح / هنرمند نادرست است',
    labelEn: 'Track title or artist name is incorrect',
    placeholder: 'عنوان درست یا نام صحیح مداح را بنویسید…',
  },
  {
    code: 'low_audio_quality',
    label: 'کیفیت صدا پایین یا دارای نویز است',
    labelEn: 'Low audio quality or distortion',
    placeholder: 'توضیحات بیشتر درباره کیفیت صدا…',
  },
  {
    code: 'copyright_issue',
    label: 'مشکل کپی‌رایت یا مالکیت اثر',
    labelEn: 'Copyright or ownership issue',
    placeholder: 'جزئیات مالکیت یا درخواست حذف…',
  },
  {
    code: 'inappropriate_content',
    label: 'محتوای نامناسب یا مغایر با قوانین',
    labelEn: 'Inappropriate content',
  },
  {
    code: 'other',
    label: 'سایر موارد',
    labelEn: 'Other issue',
    requiresDetails: true,
    placeholder: 'مشکل یا پیشنهاد خود را بنویسید…',
  },
] as const;

export const PLAYLIST_REPORT_REASONS: readonly ReportReasonPreset[] = [
  {
    code: 'playlist_playback_error',
    label: 'لیست پخش باز یا پخش نمی‌شود',
    labelEn: 'Playlist fails to load or play',
    placeholder: 'توضیح کوتاه درباره خطای مشاهده‌شده…',
  },
  {
    code: 'playlist_unrelated_tracks',
    label: 'نواهای نامرتبط یا تکراری در لیست پخش وجود دارد',
    labelEn: 'Unrelated or duplicate tracks in playlist',
    placeholder: 'نام نوای نامرتبط یا تکراری را بنویسید…',
  },
  {
    code: 'playlist_metadata_wrong',
    label: 'عنوان یا تصویر کاور لیست پخش نادرست است',
    labelEn: 'Playlist title or cover image is incorrect',
    placeholder: 'عنوان یا توضیح پیشنهادی خود را بنویسید…',
  },
  {
    code: 'playlist_missing_tracks',
    label: 'برخی قطعات یا نوحه‌های این مجموعه ناقص است',
    labelEn: 'Missing tracks in playlist',
    placeholder: 'کدام نواها در این لیست پخش جا افتاده‌اند؟',
  },
  {
    code: 'other',
    label: 'سایر موارد',
    labelEn: 'Other issue',
    requiresDetails: true,
    placeholder: 'توضیح مشکل لیست پخش…',
  },
] as const;

export const TECHNICAL_REPORT_REASONS: readonly ReportReasonPreset[] = [
  {
    code: 'tech_bug',
    label: 'گزارش باگ یا خطای فنی برنامه',
    labelEn: 'Technical bug or crash',
    requiresDetails: true,
    placeholder: 'چه کاری انجام دادید که خطا رخ داد؟',
  },
  {
    code: 'tech_playback_ui',
    label: 'مشکل در پخش‌کننده، صف پخش یا دانلود آفلاین',
    labelEn: 'Player, queue, or offline playback issue',
    requiresDetails: true,
    placeholder: 'جزئیات مشکل پخش یا رابط کاربری را بنویسید…',
  },
  {
    code: 'tech_feature_suggestion',
    label: 'پیشنهاد قابلیت جدید یا بهبود برنامه',
    labelEn: 'Feature suggestion',
    requiresDetails: true,
    placeholder: 'چه قابلیتی اضافه یا بهتر شود؟',
  },
  {
    code: 'tech_criticism',
    label: 'انتقاد یا نظر درباره تجربه کاربری',
    labelEn: 'Criticism or UX feedback',
    requiresDetails: true,
    placeholder: 'انتقاد یا نظر خود را با ما در میان بگذارید…',
  },
  {
    code: 'other',
    label: 'سایر موارد',
    labelEn: 'Other',
    requiresDetails: true,
    placeholder: 'پیام خود را بنویسید…',
  },
] as const;

export const NAMAYEH_REPORT_REASONS: readonly ReportReasonPreset[] = [
  {
    code: 'video_broken',
    label: 'ویدیو پخش نمی‌شود یا فایل خراب است',
    labelEn: 'Video fails to play or file is broken',
  },
  {
    code: 'metadata_wrong',
    label: 'عنوان یا نام هنرمند / مداح اشتباه است',
    labelEn: 'Title or artist is incorrect',
  },
  {
    code: 'low_quality',
    label: 'کیفیت صدا یا تصویر پایین است',
    labelEn: 'Low audio or video quality',
  },
  {
    code: 'inappropriate_content',
    label: 'محتوای نامناسب یا مغایر با قوانین',
    labelEn: 'Inappropriate content',
  },
  {
    code: 'copyright_issue',
    label: 'مشکل کپی‌رایت یا مالکیت اثر',
    labelEn: 'Copyright or ownership issue',
  },
  {
    code: 'other',
    label: 'سایر موارد',
    labelEn: 'Other',
    requiresDetails: true,
  },
] as const;

export const REPORT_REASONS_BY_KIND: Record<ReportCategoryKind, readonly ReportReasonPreset[]> = {
  track: TRACK_REPORT_REASONS,
  playlist: PLAYLIST_REPORT_REASONS,
  technical: TECHNICAL_REPORT_REASONS,
  namayeh: NAMAYEH_REPORT_REASONS,
};

export function normalizeReportKind(raw: unknown): ReportCategoryKind {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'playlist' || s === 'playlists') return 'playlist';
  if (s === 'technical' || s === 'app' || s === 'feedback' || s === 'bug' || s === 'suggestion') return 'technical';
  if (s === 'namayeh' || s === 'video') return 'namayeh';
  return 'track';
}

export function getReportReasonsForKind(kind: ReportCategoryKind): readonly ReportReasonPreset[] {
  return REPORT_REASONS_BY_KIND[kind] || TRACK_REPORT_REASONS;
}

export function resolveReportReason(
  kind: ReportCategoryKind,
  reasonCodeRaw?: unknown,
  reasonTextRaw?: unknown,
): { reasonCode: string; reasonLabel: string } {
  const presets = getReportReasonsForKind(kind);
  const code = String(reasonCodeRaw || '').trim();
  const text = String(reasonTextRaw || '').trim();

  if (code) {
    const byCode = presets.find((p) => p.code === code);
    if (byCode) return { reasonCode: byCode.code, reasonLabel: byCode.label };
  }

  if (text) {
    const byLabel = presets.find((p) => p.label === text || text.startsWith(p.label));
    if (byLabel) return { reasonCode: byLabel.code, reasonLabel: byLabel.label };
    const byCodeInText = presets.find((p) => p.code === text);
    if (byCodeInText) return { reasonCode: byCodeInText.code, reasonLabel: byCodeInText.label };
  }

  return {
    reasonCode: code && presets.some((p) => p.code === code) ? code : 'other',
    reasonLabel: text ? text.slice(0, 120) : presets[presets.length - 1]?.label || 'سایر موارد',
  };
}
