import fs from 'fs';
import ffmpeg from 'fluent-ffmpeg';
import { isFfmpegAvailable, setupFfmpeg } from '../media/ffmpegSetup';

export async function trimNamayehVideo(
  inputPath: string,
  outputPath: string,
  startSec: number,
  endSec: number,
): Promise<void> {
  await setupFfmpeg();
  if (!isFfmpegAvailable()) {
    throw new Error('ffmpeg_unavailable');
  }

  const start = Math.max(0, startSec);
  const end = Math.max(start + 0.5, endSec);
  const duration = end - start;

  await new Promise<void>((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(start)
      .setDuration(duration)
      .outputOptions(['-c:v copy', '-c:a copy', '-movflags +faststart'])
      .on('error', (err) => reject(err))
      .on('end', () => resolve())
      .save(outputPath);
  });
}

export async function probeVideoDurationSec(filePath: string): Promise<number | null> {
  await setupFfmpeg();
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, data) => {
      if (err) resolve(null);
      else {
        const d = data?.format?.duration;
        resolve(typeof d === 'number' && Number.isFinite(d) ? d : null);
      }
    });
  });
}

export function namayehFileSizeBytes(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

export async function extractNamayehThumbnail(videoPath: string, outputPath: string): Promise<void> {
  await setupFfmpeg();
  if (!isFfmpegAvailable()) throw new Error('ffmpeg_unavailable');
  await new Promise<void>((resolve, reject) => {
    ffmpeg(videoPath)
      .inputOptions(['-ss 0'])
      .outputOptions(['-vframes 1', '-f image2', '-vcodec webp', '-q:v 80'])
      .on('error', reject)
      .on('end', resolve)
      .save(outputPath);
  });
}
