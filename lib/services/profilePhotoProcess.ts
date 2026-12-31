import fs from 'fs';
import { optimizeProfilePhoto } from '../utils/imageOptimizer';

export const PROFILE_PHOTO_FULL_NAME = 'profile.webp';
export const PROFILE_PHOTO_THUMB_NAME = 'profile_thumb.webp';

export function profilePhotoApiPath(username: string, fileName: string, version?: number): string {
  const q = version != null ? `?v=${version}` : '';
  return `/api/user/photo/${encodeURIComponent(username)}/${fileName}${q}`;
}

/** Full profile photo (~720px, used as the large in-app header) and a retina avatar thumb
 *  (~160px), both visually-lossless WebP via unified imageOptimizer. */
export async function processProfilePhotoFromTemp(tempPath: string): Promise<{ full: Buffer; thumb: Buffer }> {
  try {
    const res = await optimizeProfilePhoto(tempPath);
    return { full: res.full, thumb: res.thumb };
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      /* ignore */
    }
  }
}
