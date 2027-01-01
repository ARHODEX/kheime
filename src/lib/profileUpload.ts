import { getStoredAccessToken } from './accessToken';

/** Minimum profile photo size (8 KB). */
export const PROFILE_PHOTO_MIN_BYTES = 8 * 1024;

/** Maximum profile photo size (5 MB). */
export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** Minimum banner size (8 KB). */
export const BANNER_MIN_BYTES = 8 * 1024;

/** Maximum banner size (8 MB). */
export const BANNER_MAX_BYTES = 8 * 1024 * 1024;

export function formatProfilePhotoSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
}

export function validateProfilePhotoFile(file: File): string | null {
  if (!file.type.startsWith('image/')) return 'فقط فایل تصویر مجاز است';
  if (file.size < PROFILE_PHOTO_MIN_BYTES) {
    return `حجم تصویر باید حداقل ${formatProfilePhotoSize(PROFILE_PHOTO_MIN_BYTES)} باشد`;
  }
  if (file.size > PROFILE_PHOTO_MAX_BYTES) {
    return `حجم تصویر حداکثر ${formatProfilePhotoSize(PROFILE_PHOTO_MAX_BYTES)} باشد`;
  }
  return null;
}

export function validateBannerFile(file: File): string | null {
  if (!file.type.startsWith('image/')) return 'فقط فایل تصویر مجاز است';
  if (file.size < BANNER_MIN_BYTES) {
    return `حجم بنر باید حداقل ${formatProfilePhotoSize(BANNER_MIN_BYTES)} باشد`;
  }
  if (file.size > BANNER_MAX_BYTES) {
    return `حجم بنر حداکثر ${formatProfilePhotoSize(BANNER_MAX_BYTES)} باشد`;
  }
  return null;
}

function authHeaders(xhr: XMLHttpRequest): void {
  xhr.withCredentials = true;
  xhr.setRequestHeader('X-Khime-Client', 'web');
  xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
  const token = getStoredAccessToken();
  if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
}

export function uploadUserProfileForm(
  formData: FormData,
  onProgress: (pct: number) => void,
): Promise<{ success?: boolean; user: Record<string, unknown> }> {
  if (!formData.has('publicProfileEnabled')) {
    formData.append('publicProfileEnabled', 'false');
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/user/profile');
    authHeaders(xhr);

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };

    xhr.onload = () => {
      let data: { error?: string; message?: string; user?: Record<string, unknown> } = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.user) {
        resolve({ success: true, user: data.user });
        return;
      }
      const msg =
        data.message ||
        (data.error === 'file_too_small'
          ? `حجم تصویر باید حداقل ${formatProfilePhotoSize(PROFILE_PHOTO_MIN_BYTES)} باشد`
          : data.error === 'file_too_large'
            ? `حجم تصویر حداکثر ${formatProfilePhotoSize(PROFILE_PHOTO_MAX_BYTES)} باشد`
            : data.error === 'invalid_image'
              ? 'فقط فایل تصویر مجاز است'
              : data.error === 'username_taken'
                ? 'این نام کاربری قبلاً انتخاب شده است.'
                : data.error === 'phone_not_allowed'
                  ? 'استفاده از شماره موبایل به‌عنوان نام کاربری مجاز نیست.'
                  : data.error === 'username_too_short'
                    ? 'نام کاربری باید حداقل ۳ کاراکتر باشد.'
                    : data.error === 'username_too_long'
                      ? 'نام کاربری نمی‌تواند بیشتر از ۳۲ کاراکتر باشد.'
                      : data.error === 'username_needs_letter'
                        ? 'نام کاربری باید حداقل یک حرف انگلیسی داشته باشد.'
                        : data.error === 'username_reserved'
                          ? 'این نام کاربری رزرو شده است.'
                          : data.error === 'username_invalid'
                            ? 'نام کاربری فقط می‌تواند شامل حروف کوچک انگلیسی، عدد و خط زیر (_) باشد.'
                            : 'ذخیره پروفایل ناموفق بود');
      reject(new Error(msg));
    };

    xhr.onerror = () => reject(new Error('خطای شبکه'));
    xhr.send(formData);
  });
}

export function uploadUserBanner(
  file: File,
  onProgress: (pct: number) => void,
): Promise<{ bannerUrl: string }> {
  const formData = new FormData();
  formData.append('banner', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/user/profile/banner');
    authHeaders(xhr);

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };

    xhr.onload = () => {
      let data: { error?: string; message?: string; bannerUrl?: string } = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.bannerUrl) {
        resolve({ bannerUrl: data.bannerUrl });
        return;
      }
      const msg =
        data.message ||
        (data.error === 'file_too_large'
          ? `حجم بنر حداکثر ${formatProfilePhotoSize(BANNER_MAX_BYTES)} باشد`
          : data.error === 'invalid_image'
            ? 'فقط فایل تصویر مجاز است'
            : 'آپلود بنر ناموفق بود');
      reject(new Error(msg));
    };

    xhr.onerror = () => reject(new Error('خطای شبکه'));
    xhr.send(formData);
  });
}
