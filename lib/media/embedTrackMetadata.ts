import fs from 'fs';
import path from 'path';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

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
};

function artistDisplay(input: EmbedTrackMetadataInput): string | undefined {
  const fromList = (input.artists || []).map((a) => String(a || '').trim()).filter(Boolean);
  if (fromList.length) return fromList.join(' / ');
  const one = String(input.artist || '').trim();
  return one || undefined;
}

export function canEmbedMetadataInFile(audioPath: string): boolean {
  return EMBED_EXTS.has(path.extname(audioPath).toLowerCase());
}

/** Write title/artist/album and optional cover into the audio file (in-place via temp file). */
export async function embedTrackMetadataInFile(
  audioPath: string,
  input: EmbedTrackMetadataInput,
): Promise<void> {
  if (!fs.existsSync(audioPath)) throw new Error('file_not_found');
  const ext = path.extname(audioPath).toLowerCase();
  if (!EMBED_EXTS.has(ext)) throw new Error('unsupported_format');

  const tmpOut = path.join(os.tmpdir(), `.khime-meta-${Date.now()}${ext}`);
  const artist = artistDisplay(input);

  await new Promise<void>((resolve, reject) => {
    let cmd = ffmpeg(audioPath);
    const hasCover = Boolean(input.coverPath && fs.existsSync(input.coverPath));

    if (hasCover) {
      cmd = cmd.input(input.coverPath!);
    }

    const outOpts: string[] = ['-map', '0:a:0?', '-c:a', 'copy'];
    if (hasCover) {
      outOpts.push('-map', '1:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
      if (ext === '.mp3') {
        outOpts.push('-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)');
      }
    } else {
      // No NEW cover supplied — preserve the source file's existing attached picture
      // (cover art is stored as an optional video stream). Without this, a metadata-only
      // edit silently strips the embedded cover and hasCover flips to false.
      outOpts.push('-map', '0:v?', '-c:v', 'copy');
    }
    if (input.title?.trim()) outOpts.push('-metadata', `title=${input.title.trim()}`);
    if (artist) outOpts.push('-metadata', `artist=${artist}`);
    if (input.album?.trim()) outOpts.push('-metadata', `album=${input.album.trim()}`);
    if (ext === '.mp3') outOpts.push('-id3v2_version', '3');

    cmd
      // NOTE: must spread — outputOptions(array) sets doSplit=true and splits any
      // 2-word value on its space (e.g. album="حسین جان." → "album=حسین" + "جان."),
      // turning the trailing word into a phantom output file (ffmpeg code 234).
      // Passing as separate args sets doSplit=false and disables that splitting.
      .outputOptions(...outOpts)
      .on('error', (err) => reject(err))
      .on('end', () => resolve())
      .save(tmpOut);
  });

  fs.renameSync(tmpOut, audioPath);
}

/** Embed cover image from buffer (writes temp file). */
export async function embedTrackCoverInFile(
  audioPath: string,
  coverBuffer: Buffer,
  coverExt = '.jpg',
): Promise<void> {
  const tmpCover = path.join(os.tmpdir(), `khime-cover-${Date.now()}${coverExt}`);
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
