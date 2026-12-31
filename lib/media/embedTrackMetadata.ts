import fs from 'fs';
import path from 'path';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { optimizeTrackCover } from '../utils/imageOptimizer';

if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic);
}
if (ffprobeStatic?.path) {
  ffmpeg.setFfprobePath(ffprobeStatic.path);
}

const EMBED_EXTS = new Set(['.mp3', '.m4a', '.flac', '.ogg', '.opus', '.aac', '.wav']);

export type EmbedTrackMetadataInput = {
  title?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  coverPath?: string;
  trackNo?: number | null;
  trackTotal?: number | null;
  trackLabel?: string | null;
  discNo?: number | null;
};

function artistDisplay(input: EmbedTrackMetadataInput): string | undefined {
  const fromList = (input.artists || []).map((a) => String(a || '').trim()).filter(Boolean);
  if (fromList.length) return fromList.join(' / ');
  const one = String(input.artist || '').trim();
  return one || undefined;
}

function sanitizeMetaValue(val: string): string {
  return val.replace(/[\r\n\0]+/g, ' ').trim();
}

function safeMoveReplaceSync(src: string, dest: string) {
  try {
    fs.renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EPERM') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

export function canEmbedMetadataInFile(audioPath: string): boolean {
  return EMBED_EXTS.has(path.extname(audioPath).toLowerCase());
}

/** Write title/artist/album and optional cover into the audio file (in-place via same-filesystem temp file). */
export async function embedTrackMetadataInFile(
  audioPath: string,
  input: EmbedTrackMetadataInput,
): Promise<void> {
  if (!fs.existsSync(audioPath)) throw new Error('file_not_found');
  const ext = path.extname(audioPath).toLowerCase();
  if (!EMBED_EXTS.has(ext)) throw new Error('unsupported_format');

  // Keep temp file in the SAME directory as audioPath to avoid cross-device EXDEV errors.
  const dir = path.dirname(audioPath);
  const rand = Math.random().toString(36).slice(2, 8);
  const tmpOut = path.join(dir, `.khime-meta-${Date.now()}-${rand}${ext}`);
  const artist = artistDisplay(input);

  // Convert & optimize any cover (WebP/PNG/JPEG) to clean MozJPEG baseline so ffmpeg/ID3v2/MP4
  // embed it reliably at minimal size without quality loss.
  let effectiveCoverPath = input.coverPath && fs.existsSync(input.coverPath) ? input.coverPath : undefined;
  let tempJpgCover: string | null = null;
  if (effectiveCoverPath) {
    const coverExt = path.extname(effectiveCoverPath).toLowerCase();
    const coverBytes = fs.statSync(effectiveCoverPath).size;
    if (coverExt !== '.jpg' || coverBytes > 400_000) {
      tempJpgCover = path.join(os.tmpdir(), `.khime-cov-${Date.now()}-${rand}.jpg`);
      const opt = await optimizeTrackCover(effectiveCoverPath);
      fs.writeFileSync(tempJpgCover, opt.embedJpegBuffer);
      effectiveCoverPath = tempJpgCover;
    }
  }

  try {
    await new Promise<void>((resolve, reject) => {
      let cmd = ffmpeg(audioPath);
      const hasCover = Boolean(effectiveCoverPath && fs.existsSync(effectiveCoverPath));

      if (hasCover) {
        cmd = cmd.input(effectiveCoverPath!);
      }

      const outOpts: string[] = ['-map', '0:a:0?', '-c:a', 'copy'];
      if (hasCover) {
        outOpts.push('-map', '1:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
        if (ext === '.mp3') {
          outOpts.push('-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)');
        }
      } else {
        // Preserve the source file's existing attached picture (video stream).
        outOpts.push('-map', '0:v?', '-c:v', 'copy');
      }
      if (input.title !== undefined) {
        outOpts.push('-metadata', `title=${sanitizeMetaValue(input.title)}`);
      }
      if (artist !== undefined) {
        outOpts.push('-metadata', `artist=${sanitizeMetaValue(artist)}`);
      }
      if (input.album !== undefined) {
        outOpts.push('-metadata', `album=${sanitizeMetaValue(input.album)}`);
      }
      const resolvedTrackTag = (() => {
        if (input.trackLabel != null && String(input.trackLabel).trim()) {
          return sanitizeMetaValue(String(input.trackLabel).trim());
        }
        const tNo = typeof input.trackNo === 'number' && Number.isFinite(input.trackNo) && input.trackNo > 0
          ? Math.trunc(input.trackNo)
          : null;
        const tTot = typeof input.trackTotal === 'number' && Number.isFinite(input.trackTotal) && input.trackTotal > 0
          ? Math.trunc(input.trackTotal)
          : null;
        if (tNo != null && tTot != null) return `${tNo}/${tTot}`;
        if (tNo != null) return String(tNo);
        return '';
      })();
      if (resolvedTrackTag) {
        outOpts.push('-metadata', `track=${resolvedTrackTag}`);
      }
      if (typeof input.discNo === 'number' && Number.isFinite(input.discNo) && input.discNo > 0) {
        outOpts.push('-metadata', `disc=${Math.trunc(input.discNo)}`);
      }
      if (ext === '.mp3') outOpts.push('-id3v2_version', '3');

      cmd
        .outputOptions(...outOpts)
        .on('error', (err) => reject(err))
        .on('end', () => resolve())
        .save(tmpOut);
    });

    if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size === 0) {
      throw new Error('ffmpeg_empty_output');
    }

    safeMoveReplaceSync(tmpOut, audioPath);
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch { /* ignore */ }
    try {
      if (tempJpgCover && fs.existsSync(tempJpgCover)) fs.unlinkSync(tempJpgCover);
    } catch { /* ignore */ }
  }
}

/** Embed cover image from buffer (writes temp file). */
export async function embedTrackCoverInFile(
  audioPath: string,
  coverBuffer: Buffer,
  coverExt = '.jpg',
): Promise<void> {
  const tmpCover = path.join(os.tmpdir(), `khime-cover-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${coverExt}`);
  fs.writeFileSync(tmpCover, coverBuffer);
  try {
    await embedTrackMetadataInFile(audioPath, { coverPath: tmpCover });
  } finally {
    try {
      if (fs.existsSync(tmpCover)) fs.unlinkSync(tmpCover);
    } catch {
      /* ignore */
    }
  }
}
