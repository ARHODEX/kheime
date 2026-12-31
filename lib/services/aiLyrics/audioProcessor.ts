import { execFile } from 'child_process';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type { AudioTechnicalInfo } from '../../../src/shared/aiLyricsTypes';
import { setupFfmpeg } from '../../media/ffmpegSetup';
import { resolveInsideStorage } from '../../utils/storagePath';

const execFileAsync = promisify(execFile);

let resolvedFfmpegBin: string | null = null;
let resolvedFfprobeBin: string | null = null;

async function resolveMediaBinaries(): Promise<{ ffmpegBin: string; ffprobeBin: string }> {
  await setupFfmpeg();

  if (!resolvedFfmpegBin) {
    const candidates: string[] = [];
    if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
    try {
      const mod = await import('ffmpeg-static');
      const bin = typeof mod === 'string' ? mod : (mod as { default?: string }).default;
      if (bin) candidates.push(bin);
    } catch {
      /* ignore */
    }
    candidates.push('/usr/bin/ffmpeg', 'ffmpeg');
    for (const c of candidates) {
      if (c === 'ffmpeg' || fs.existsSync(c)) {
        resolvedFfmpegBin = c;
        break;
      }
    }
    if (!resolvedFfmpegBin) resolvedFfmpegBin = 'ffmpeg';
  }

  if (!resolvedFfprobeBin) {
    const candidates: string[] = [];
    if (process.env.FFPROBE_PATH) candidates.push(process.env.FFPROBE_PATH);
    try {
      const mod = await import('ffprobe-static');
      const raw = (mod as { default?: string | { path?: string } }).default ?? mod;
      const probe = typeof raw === 'string' ? raw : raw && typeof raw === 'object' && 'path' in raw ? raw.path : null;
      if (probe) candidates.push(probe);
    } catch {
      /* ignore */
    }
    candidates.push('/usr/bin/ffprobe', 'ffprobe');
    for (const c of candidates) {
      if (c === 'ffprobe' || fs.existsSync(c)) {
        resolvedFfprobeBin = c;
        break;
      }
    }
    if (!resolvedFfprobeBin) resolvedFfprobeBin = 'ffprobe';
  }

  return { ffmpegBin: resolvedFfmpegBin, ffprobeBin: resolvedFfprobeBin };
}

export interface AudioChunkSpec {
  chunkIndex: number;
  startMs: number;
  endMs: number;
  overlapStartMs: number;
  overlapEndMs: number;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AudioTempWorkspace {
  workspaceDir: string;
  sourceFilePath: string;
  audioInfo: AudioTechnicalInfo;
  pcmPath: string;
  cleanup: () => Promise<void>;
}

const TEMP_PREFIX = 'khime-ai-lyrics-';

/**
 * Removes orphaned temporary processing directories left over from crashes/restarts.
 */
export async function cleanupOrphanedAudioWorkspaces(maxAgeMs = 60 * 60 * 1000): Promise<number> {
  let removed = 0;
  try {
    const tmp = os.tmpdir();
    const entries = await fsp.readdir(tmp, { withFileTypes: true });
    const now = Date.now();
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith(TEMP_PREFIX)) continue;
      const full = path.join(tmp, ent.name);
      try {
        const st = await fsp.stat(full);
        if (now - st.mtimeMs >= maxAgeMs) {
          await fsp.rm(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  return removed;
}

/**
 * Safely resolves the original audio file strictly inside storageDir without modifying it.
 */
export async function resolveAndValidateTrackAudioFile(
  storageDir: string,
  trackPath: string,
): Promise<{ absPath: string; audioInfo: AudioTechnicalInfo }> {
  const absPath = resolveInsideStorage(storageDir, trackPath);
  if (!absPath) {
    throw new Error('مسیر فایل صوتی خارج از محدوده مجاز ذخیره‌سازی است.');
  }
  const st = await fsp.stat(absPath).catch(() => null);
  if (!st || !st.isFile() || st.size <= 0) {
    throw new Error('فایل صوتی اصلی در سرور یافت نشد یا قابل خواندن نیست.');
  }

  const audioInfo = await probeAudioTechnicalInfo(absPath, st.size);
  return { absPath, audioInfo };
}

export async function probeAudioTechnicalInfo(
  absPath: string,
  knownSizeBytes?: number,
): Promise<AudioTechnicalInfo> {
  const { ffprobeBin } = await resolveMediaBinaries();
  const stSize = knownSizeBytes ?? (await fsp.stat(absPath)).size;

  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v',
        'error',
        '-show_format',
        '-show_streams',
        '-select_streams',
        'a:0',
        '-of',
        'json',
        absPath,
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout || '{}') as {
      format?: { duration?: string; format_name?: string; bit_rate?: string };
      streams?: Array<{
        codec_name?: string;
        sample_rate?: string;
        channels?: number;
        duration?: string;
        bit_rate?: string;
      }>;
    };

    const stream = Array.isArray(parsed.streams) ? parsed.streams[0] : undefined;
    const durationSec = Number(parsed.format?.duration || stream?.duration || 0);
    const durationMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : 0;

    return {
      durationMs,
      format: String(parsed.format?.format_name || path.extname(absPath).slice(1) || 'unknown'),
      codec: String(stream?.codec_name || 'unknown'),
      sampleRate: Math.max(8000, Math.round(Number(stream?.sample_rate) || 44100)),
      channels: Math.max(1, Math.round(Number(stream?.channels) || 2)),
      bitRate: Math.max(0, Math.round(Number(parsed.format?.bit_rate || stream?.bit_rate) || 0)),
      fileSizeBytes: stSize,
    };
  } catch (err) {
    throw new Error(
      `فایل صوتی معتبر نیست یا خوانده نشد (${err instanceof Error ? err.message : 'ffprobe error'}).`,
    );
  }
}

/**
 * Prepares a temporary processing workspace:
 * - Decodes 16kHz mono s16le PCM for independent waveform analysis & alignment (zero alteration to original).
 */
export async function prepareAudioWorkspace(
  storageDir: string,
  trackPath: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<AudioTempWorkspace> {
  const { absPath, audioInfo } = await resolveAndValidateTrackAudioFile(storageDir, trackPath);
  const { ffmpegBin } = await resolveMediaBinaries();

  const workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), `${TEMP_PREFIX}${jobId.slice(0, 12)}-`));
  const pcmPath = path.join(workspaceDir, 'waveform_16k_mono.pcm');

  const cleanup = async () => {
    await fsp.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    if (signal?.aborted) throw new Error('CANCELLED');
    await execFileAsync(
      ffmpegBin,
      [
        '-v',
        'error',
        '-y',
        '-i',
        absPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        's16le',
        pcmPath,
      ],
      { timeout: 180_000, signal },
    );

    // If ffprobe returned 0 duration (rare VBR containers), infer exact duration from PCM byte length
    const pcmStat = await fsp.stat(pcmPath);
    if (audioInfo.durationMs <= 0 && pcmStat.size > 0) {
      audioInfo.durationMs = Math.round((pcmStat.size / (16000 * 2)) * 1000);
    }

    return {
      workspaceDir,
      sourceFilePath: absPath,
      audioInfo,
      pcmPath,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

export interface ChunkPlanItem {
  chunkIndex: number;
  startMs: number;
  endMs: number;
  overlapStartMs: number;
  overlapEndMs: number;
}

/**
 * Computes controlled overlapping chunks across the global track timeline.
 * Tracks <= 85s run in 1 single whole-track window to preserve unbroken context.
 */
export function buildOverlappingChunkPlan(
  durationMs: number,
  opts?: {
    windowMs?: number;
    overlapMs?: number;
    rangeStartMs?: number;
    rangeEndMs?: number;
  },
): ChunkPlanItem[] {
  const safeDuration = Math.max(1000, Math.round(durationMs));
  const rangeStart = Math.max(0, Math.min(safeDuration - 1000, Math.round(opts?.rangeStartMs ?? 0)));
  const rangeEnd = Math.max(rangeStart + 1000, Math.min(safeDuration, Math.round(opts?.rangeEndMs ?? safeDuration)));

  const span = rangeEnd - rangeStart;
  const windowMs = Math.max(20_000, Math.min(120_000, opts?.windowMs ?? 60_000));
  const overlapMs = Math.max(4_000, Math.min(20_000, opts?.overlapMs ?? 10_000));

  if (span <= windowMs + 10_000) {
    return [
      {
        chunkIndex: 0,
        startMs: rangeStart,
        endMs: rangeEnd,
        overlapStartMs: rangeStart,
        overlapEndMs: rangeEnd,
      },
    ];
  }

  const chunks: ChunkPlanItem[] = [];
  const stepMs = windowMs - overlapMs;
  let cursor = rangeStart;
  let index = 0;

  while (cursor < rangeEnd) {
    const endMs = Math.min(rangeEnd, cursor + windowMs);
    chunks.push({
      chunkIndex: index,
      startMs: cursor,
      endMs,
      overlapStartMs: index === 0 ? cursor : cursor + overlapMs / 2,
      overlapEndMs: endMs >= rangeEnd ? rangeEnd : endMs - overlapMs / 2,
    });
    if (endMs >= rangeEnd) break;
    cursor += stepMs;
    index += 1;
  }

  return chunks;
}

/**
 * Copies an exact byte range from a PCM file into a temporary slice file without loading it all into RAM.
 */
async function copyFileByteRange(
  srcPath: string,
  destPath: string,
  startByte: number,
  lengthBytes: number,
): Promise<void> {
  const srcFd = await fsp.open(srcPath, 'r');
  const dstFd = await fsp.open(destPath, 'w');
  try {
    const chunkSize = 256 * 1024;
    const buf = Buffer.allocUnsafe(Math.min(chunkSize, Math.max(1, lengthBytes)));
    let remaining = lengthBytes;
    let srcPos = startByte;
    while (remaining > 0) {
      const toRead = Math.min(buf.length, remaining);
      const { bytesRead } = await srcFd.read(buf, 0, toRead, srcPos);
      if (bytesRead <= 0) break;
      await dstFd.write(buf, 0, bytesRead);
      srcPos += bytesRead;
      remaining -= bytesRead;
    }
  } finally {
    await Promise.allSettled([srcFd.close(), dstFd.close()]);
  }
}

/**
 * Extracts one compressed mono MP3 audio window.
 * Prefers exact sample-aligned slicing from the decoded 16kHz mono s16le PCM timeline
 * (`workspace.pcmPath`) to eliminate container/VBR keyframe seek drift relative to
 * waveform analysis timestamps; falls back to seeking `workspace.sourceFilePath`.
 */
export async function extractAudioChunkFile(
  workspace: AudioTempWorkspace,
  planItem: ChunkPlanItem,
  signal?: AbortSignal,
): Promise<AudioChunkSpec> {
  if (signal?.aborted) throw new Error('CANCELLED');
  const { ffmpegBin } = await resolveMediaBinaries();

  const outPath = path.join(workspace.workspaceDir, `chunk_${planItem.chunkIndex}.mp3`);
  const pcmStat = workspace.pcmPath ? await fsp.stat(workspace.pcmPath).catch(() => null) : null;

  const SAMPLE_RATE = 16000;
  const BYTES_PER_SAMPLE = 2; // s16le mono
  const startSample = Math.max(0, Math.round((planItem.startMs / 1000) * SAMPLE_RATE));
  const minSamples = Math.round(0.5 * SAMPLE_RATE);
  const endSample = Math.max(startSample + minSamples, Math.round((planItem.endMs / 1000) * SAMPLE_RATE));
  const startByte = startSample * BYTES_PER_SAMPLE;
  const requestedBytes = (endSample - startSample) * BYTES_PER_SAMPLE;

  if (pcmStat && pcmStat.isFile() && pcmStat.size > startByte + BYTES_PER_SAMPLE) {
    const lengthBytes = Math.min(pcmStat.size - startByte, requestedBytes);
    const slicePath = path.join(workspace.workspaceDir, `chunk_${planItem.chunkIndex}.pcm`);
    try {
      await copyFileByteRange(workspace.pcmPath, slicePath, startByte, lengthBytes);
      if (signal?.aborted) throw new Error('CANCELLED');
      await execFileAsync(
        ffmpegBin,
        [
          '-v',
          'error',
          '-y',
          '-f',
          's16le',
          '-ar',
          String(SAMPLE_RATE),
          '-ac',
          '1',
          '-i',
          slicePath,
          '-b:a',
          '96k',
          '-f',
          'mp3',
          outPath,
        ],
        { timeout: 60_000, signal },
      );
      const st = await fsp.stat(outPath);
      return {
        ...planItem,
        filePath: outPath,
        mimeType: 'audio/mp3',
        sizeBytes: st.size,
      };
    } finally {
      await fsp.rm(slicePath, { force: true }).catch(() => {});
    }
  }

  // Fallback when PCM workspace file is absent
  const startSec = (planItem.startMs / 1000).toFixed(3);
  const durSec = Math.max(0.5, (planItem.endMs - planItem.startMs) / 1000).toFixed(3);
  await execFileAsync(
    ffmpegBin,
    [
      '-v',
      'error',
      '-y',
      '-ss',
      startSec,
      '-t',
      durSec,
      '-i',
      workspace.sourceFilePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      '-b:a',
      '96k',
      '-f',
      'mp3',
      outPath,
    ],
    { timeout: 60_000, signal },
  );

  const st = await fsp.stat(outPath);
  return {
    ...planItem,
    filePath: outPath,
    mimeType: 'audio/mp3',
    sizeBytes: st.size,
  };
}
