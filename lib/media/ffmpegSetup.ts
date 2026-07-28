import { execSync } from 'child_process';
import ffmpeg from 'fluent-ffmpeg';

let configured = false;
let ffmpegOk = false;

/** Resolve ffmpeg/ffprobe paths (env → bundled static → system PATH). */
export async function setupFfmpeg(): Promise<void> {
  if (configured) return;
  configured = true;

  if (process.env.FFMPEG_PATH) {
    ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
    ffmpegOk = true;
  }
  if (process.env.FFPROBE_PATH) {
    ffmpeg.setFfprobePath(process.env.FFPROBE_PATH);
  }

  if (!ffmpegOk) {
    try {
      const mod = await import('ffmpeg-static');
      const bin = typeof mod === 'string' ? mod : (mod as { default?: string }).default;
      if (bin) {
        ffmpeg.setFfmpegPath(bin);
        ffmpegOk = true;
      }
    } catch {
      /* optional dependency */
    }
  }

  if (!process.env.FFPROBE_PATH) {
    try {
      const mod = await import('ffprobe-static');
      const raw = (mod as { default?: string | { path?: string } }).default ?? mod;
      const probe =
        typeof raw === 'string' ? raw : raw && typeof raw === 'object' && 'path' in raw ? raw.path : null;
      if (probe) ffmpeg.setFfprobePath(probe);
    } catch {
      /* optional */
    }
  }

  if (!ffmpegOk) {
    try {
      execSync('ffmpeg -version', { stdio: 'ignore' });
      ffmpegOk = true;
    } catch {
      ffmpegOk = false;
    }
  }
}

export function isFfmpegAvailable(): boolean {
  return ffmpegOk;
}
