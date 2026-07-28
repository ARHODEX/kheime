import fs from 'fs';
import sharp from 'sharp';

export const PROFILE_PHOTO_FULL_NAME = 'profile.webp';
export const PROFILE_PHOTO_THUMB_NAME = 'profile_thumb.webp';

export function profilePhotoApiPath(username: string, fileName: string, version?: number): string {
  const q = version != null ? `?v=${version}` : '';
  return `/api/user/photo/${encodeURIComponent(username)}/${fileName}${q}`;
}

/** Full profile photo (~720px, used as the large in-app header) and a retina avatar thumb
 *  (~144px), both WebP. The full image is kept high-res/quality so it stays crisp full-width
 *  on high-DPI phones instead of looking blurred. */
export async function processProfilePhotoFromTemp(tempPath: string): Promise<{ full: Buffer; thumb: Buffer }> {
  const input = sharp(tempPath).rotate();
  const [full, thumb] = await Promise.all([
    input
      .clone()
      .resize(720, 720, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer(),
    input
      .clone()
      .resize(144, 144, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer(),
  ]);
  try {
    fs.unlinkSync(tempPath);
  } catch {
    /* ignore */
  }
  return { full, thumb };
}
