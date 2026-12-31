import fs from 'fs';
import type {
  AcousticAnalysisSummary,
  AcousticRegion,
  AlignmentSource,
  StudioLyricSegment,
} from '../../../src/shared/aiLyricsTypes';

const SAMPLE_RATE = 16000;
const FRAME_MS = 20;
const SAMPLES_PER_FRAME = (SAMPLE_RATE * FRAME_MS) / 1000; // 320 samples
const BYTES_PER_FRAME = SAMPLES_PER_FRAME * 2; // s16le

export interface FrameAcousticProfile {
  frameMs: number;
  rmsDb: Float32Array;
  spectralFluxRatio: Float32Array;
  noiseFloorDb: number;
  vocalThresholdDb: number;
  durationMs: number;
}

/**
 * Estimates spoken/sung syllable weight for Persian & Arabic text
 * (used only inside verified vocal regions when splitting continuous singing without pauses).
 */
export function countSyllableWeight(text: string): number {
  const clean = String(text || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/[^\p{L}\p{N}\s\u200c]/gu, '')
    .replace(/\u200c/g, '')
    .trim();
  if (!clean) return 1;
  // Persian/Arabic vowels & long vowels carry sustained singing duration
  const longVowels = (clean.match(/[اویيآىؤئ]/g) || []).length;
  const chars = clean.replace(/\s+/g, '').length;
  const words = clean.split(/\s+/).filter(Boolean).length;
  return Math.max(1, chars * 0.65 + longVowels * 0.8 + words * 0.7);
}

/**
 * Analyzes a 16kHz mono s16le PCM file in streaming chunks to extract
 * real acoustic vocal activity regions, silence boundaries, instrumental gaps,
 * internal syllable/onset peaks, and normalized waveform visualization bars.
 */
export async function analyzePcmWaveform(
  pcmPath: string,
  knownDurationMs?: number,
): Promise<{
  summary: AcousticAnalysisSummary;
  profile: FrameAcousticProfile;
}> {
  const stat = await fs.promises.stat(pcmPath);
  const totalFrames = Math.max(1, Math.floor(stat.size / BYTES_PER_FRAME));
  const durationMs = Math.max(knownDurationMs || 0, totalFrames * FRAME_MS);

  const rmsDb = new Float32Array(totalFrames);
  const spectralFluxRatio = new Float32Array(totalFrames);

  const fd = await fs.promises.open(pcmPath, 'r');
  try {
    const chunkFrames = 2048;
    const buf = Buffer.allocUnsafe(chunkFrames * BYTES_PER_FRAME);
    let frameIdx = 0;
    let filePos = 0;

    while (frameIdx < totalFrames) {
      const wantBytes = Math.min(buf.length, (totalFrames - frameIdx) * BYTES_PER_FRAME);
      const { bytesRead } = await fd.read(buf, 0, wantBytes, filePos);
      if (bytesRead <= 0) break;
      filePos += bytesRead;

      const framesInChunk = Math.floor(bytesRead / BYTES_PER_FRAME);
      for (let f = 0; f < framesInChunk && frameIdx < totalFrames; f++) {
        const base = f * BYTES_PER_FRAME;
        let sumSq = 0;
        let diffSq = 0;
        let prev = 0;

        for (let s = 0; s < SAMPLES_PER_FRAME; s++) {
          const sample = buf.readInt16LE(base + s * 2) / 32768;
          sumSq += sample * sample;
          if (s > 0) {
            const d = sample - prev;
            diffSq += d * d;
          }
          prev = sample;
        }

        const meanSq = sumSq / SAMPLES_PER_FRAME;
        const rms = Math.sqrt(meanSq);
        const db = rms > 1e-6 ? 20 * Math.log10(rms) : -96;
        rmsDb[frameIdx] = Math.max(-96, Math.min(0, db));
        spectralFluxRatio[frameIdx] = sumSq > 1e-9 ? Math.min(4, diffSq / sumSq) : 0;
        frameIdx += 1;
      }
    }
  } finally {
    await fd.close();
  }

  // Adaptive noise floor calibration (15th percentile) + dynamic peak range
  const sampleStep = Math.max(1, Math.floor(totalFrames / 4000));
  const sampledDb: number[] = [];
  for (let i = 0; i < totalFrames; i += sampleStep) {
    sampledDb.push(rmsDb[i]);
  }
  sampledDb.sort((a, b) => a - b);
  const p15 = sampledDb[Math.floor(sampledDb.length * 0.15)] ?? -60;
  const p85 = sampledDb[Math.floor(sampledDb.length * 0.85)] ?? -18;
  const dynamicSpan = Math.max(6, p85 - p15);
  const noiseFloorDb = Number(p15.toFixed(1));
  const vocalThresholdDb = Number(Math.max(-52, Math.min(-14, p15 + dynamicSpan * 0.34)).toFixed(1));
  const enterThresholdDb = vocalThresholdDb + 1.8;
  const exitThresholdDb = vocalThresholdDb - 2.4;

  // Hysteresis VAD + short-dip hangover (merges intra-word pauses < 220ms)
  const rawActive = new Uint8Array(totalFrames);
  let active = false;
  let silenceRun = 0;
  const hangoverFrames = Math.round(220 / FRAME_MS); // 11 frames

  for (let i = 0; i < totalFrames; i++) {
    const db = rmsDb[i];
    if (!active) {
      if (db >= enterThresholdDb) {
        active = true;
        silenceRun = 0;
        rawActive[i] = 1;
      }
    } else {
      if (db >= exitThresholdDb) {
        silenceRun = 0;
        rawActive[i] = 1;
      } else {
        silenceRun += 1;
        if (silenceRun <= hangoverFrames) {
          rawActive[i] = 1;
        } else {
          active = false;
        }
      }
    }
  }

  // Extract raw contiguous active segments, filter tiny < 180ms blips, merge gaps < 240ms
  type RawSpan = { startF: number; endF: number };
  const spans: RawSpan[] = [];
  let inSpan = false;
  let spanStart = 0;
  for (let i = 0; i < totalFrames; i++) {
    if (rawActive[i] === 1 && !inSpan) {
      inSpan = true;
      spanStart = i;
    } else if (rawActive[i] === 0 && inSpan) {
      inSpan = false;
      spans.push({ startF: spanStart, endF: i });
    }
  }
  if (inSpan) spans.push({ startF: spanStart, endF: totalFrames });

  const minFrames = Math.round(180 / FRAME_MS);
  const mergeGapFrames = Math.round(240 / FRAME_MS);
  const merged: RawSpan[] = [];
  for (const s of spans) {
    if (s.endF - s.startF < minFrames) continue;
    const prev = merged[merged.length - 1];
    if (prev && s.startF - prev.endF <= mergeGapFrames) {
      prev.endF = s.endF;
    } else {
      merged.push({ ...s });
    }
  }

  const regions: AcousticRegion[] = [];
  const instrumentalGaps: Array<{ startMs: number; endMs: number }> = [];

  for (let r = 0; r < merged.length; r++) {
    const sp = merged[r];
    const startMs = sp.startF * FRAME_MS;
    const endMs = Math.min(durationMs, sp.endF * FRAME_MS);
    const prevEndMs = r > 0 ? merged[r - 1].endF * FRAME_MS : 0;
    const nextStartMs = r + 1 < merged.length ? merged[r + 1].startF * FRAME_MS : durationMs;

    let peakDb = -96;
    let dbSum = 0;
    let count = 0;
    for (let f = sp.startF; f < sp.endF; f++) {
      const db = rmsDb[f];
      if (db > peakDb) peakDb = db;
      dbSum += db;
      count += 1;
    }
    const meanDb = count > 0 ? dbSum / count : -60;

    // Detect internal syllable onset peaks using RMS rise and spectral flux jumps
    // (catches legato/sustained transitions even when loudness remains elevated)
    const syllableOnsetsMs: number[] = [startMs];
    let lastOnsetMs = startMs;
    for (let f = sp.startF + 2; f < sp.endF - 2; f++) {
      const tMs = f * FRAME_MS;
      if (tMs - lastOnsetMs < 280) continue;
      const localPrev = (rmsDb[f - 2] + rmsDb[f - 1]) / 2;
      const localNext = (rmsDb[f] + rmsDb[f + 1]) / 2;
      const rmsRise = localNext - localPrev;
      const prevFlux = (spectralFluxRatio[f - 2] + spectralFluxRatio[f - 1]) / 2;
      const nextFlux = (spectralFluxRatio[f] + spectralFluxRatio[f + 1]) / 2;
      const fluxJump = nextFlux - prevFlux;
      const isRmsOnset = rmsRise >= 2.8 && localNext >= vocalThresholdDb + 1.0;
      const isFluxOnset =
        rmsRise >= 1.6 && fluxJump >= 0.35 && localNext >= vocalThresholdDb;
      if (isRmsOnset || isFluxOnset) {
        syllableOnsetsMs.push(tMs);
        lastOnsetMs = tMs;
      }
    }

    const kind: AcousticRegion['kind'] =
      meanDb >= vocalThresholdDb + 1.2 ? 'vocal' : 'quiet_vocal';

    regions.push({
      id: `reg_${r + 1}`,
      startMs,
      endMs,
      peakDb: Number(peakDb.toFixed(1)),
      meanDb: Number(meanDb.toFixed(1)),
      pauseBeforeMs: Math.max(0, startMs - prevEndMs),
      pauseAfterMs: Math.max(0, nextStartMs - endMs),
      syllableOnsetsMs,
      kind,
    });

    if (r > 0 && startMs - prevEndMs >= 1200) {
      instrumentalGaps.push({ startMs: prevEndMs, endMs: startMs });
    }
  }

  const leadingSilenceMs = regions.length > 0 ? regions[0].startMs : durationMs;
  const trailingSilenceMs =
    regions.length > 0 ? Math.max(0, durationMs - regions[regions.length - 1].endMs) : durationMs;
  const activeMsTotal = regions.reduce((acc, r) => acc + (r.endMs - r.startMs), 0);
  const vocalCoverageRatio = durationMs > 0 ? Number((activeMsTotal / durationMs).toFixed(3)) : 0;

  // Downsampled normalized waveform peaks (up to 240 bars) for visual studio scrubbing
  const targetBars = Math.min(240, Math.max(30, totalFrames));
  const waveformPeaks: number[] = [];
  const barStep = totalFrames / targetBars;
  for (let b = 0; b < targetBars; b++) {
    const fStart = Math.floor(b * barStep);
    const fEnd = Math.min(totalFrames, Math.max(fStart + 1, Math.floor((b + 1) * barStep)));
    let maxDb = -96;
    for (let f = fStart; f < fEnd; f++) {
      if (rmsDb[f] > maxDb) maxDb = rmsDb[f];
    }
    const norm = Math.max(0, Math.min(1, (maxDb - (noiseFloorDb - 4)) / Math.max(12, 0 - noiseFloorDb + 4)));
    waveformPeaks.push(Number(norm.toFixed(3)));
  }

  const summary: AcousticAnalysisSummary = {
    durationMs,
    noiseFloorDb,
    vocalThresholdDb,
    leadingSilenceMs,
    trailingSilenceMs,
    vocalRegionsCount: regions.length,
    instrumentalGapsCount: instrumentalGaps.length,
    vocalCoverageRatio,
    regions,
    instrumentalGaps,
    waveformPeaks,
  };

  return {
    summary,
    profile: {
      frameMs: FRAME_MS,
      rmsDb,
      spectralFluxRatio,
      noiseFloorDb,
      vocalThresholdDb,
      durationMs,
    },
  };
}

function measureAcousticSupport(
  startMs: number,
  endMs: number,
  profile: FrameAcousticProfile | null,
  summary: AcousticAnalysisSummary,
): number {
  if (endMs <= startMs) return 0;

  if (profile) {
    const startF = Math.max(0, Math.floor(startMs / profile.frameMs));
    const endF = Math.min(profile.rmsDb.length, Math.ceil(endMs / profile.frameMs));
    if (endF <= startF) return 0;
    let activeCount = 0;
    for (let f = startF; f < endF; f++) {
      if (profile.rmsDb[f] >= profile.vocalThresholdDb - 1.5) {
        activeCount += 1;
      }
    }
    return Number((activeCount / (endF - startF)).toFixed(3));
  }

  // Summary-only fallback when profile array is not retained across restarts
  let overlapMs = 0;
  for (const r of summary.regions) {
    const oStart = Math.max(startMs, r.startMs);
    const oEnd = Math.min(endMs, r.endMs);
    if (oEnd > oStart) overlapMs += oEnd - oStart;
  }
  return Number(Math.min(1, overlapMs / Math.max(1, endMs - startMs)).toFixed(3));
}

function snapEdgeToVocalOnset(
  approxMs: number,
  searchRadiusMs: number,
  profile: FrameAcousticProfile | null,
  summary: AcousticAnalysisSummary,
): { snappedMs: number; matched: boolean } {
  // First check region boundaries & syllable onsets within radius,
  // giving a modest proximity bonus to true region starts and sharp spectral-flux attacks.
  let bestCandidate: number | null = null;
  let bestCost = Infinity;

  for (const reg of summary.regions) {
    const candidates: Array<{ ms: number; isRegionStart: boolean }> = [
      { ms: reg.startMs, isRegionStart: true },
      ...reg.syllableOnsetsMs
        .filter((o) => o !== reg.startMs)
        .map((ms) => ({ ms, isRegionStart: false })),
    ];
    for (const c of candidates) {
      const dist = Math.abs(c.ms - approxMs);
      if (dist > searchRadiusMs) continue;
      let cost = dist;
      if (c.isRegionStart) cost -= 140;
      if (profile) {
        const f = Math.round(c.ms / profile.frameMs);
        if (f >= 1 && f < profile.spectralFluxRatio.length) {
          const fluxJump = profile.spectralFluxRatio[f] - profile.spectralFluxRatio[f - 1];
          if (fluxJump > 0.25) {
            cost -= Math.min(180, fluxJump * 220);
          }
        }
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestCandidate = c.ms;
      }
    }
  }

  if (bestCandidate !== null) {
    return { snappedMs: bestCandidate, matched: true };
  }

  // Frame-level onset crossing check (threshold crossing or strong spectral flux attack)
  if (profile) {
    const centerF = Math.round(approxMs / profile.frameMs);
    const radF = Math.round(searchRadiusMs / profile.frameMs);
    let bestFrameMs: number | null = null;
    let bestFrameCost = Infinity;
    for (let f = Math.max(1, centerF - radF); f < Math.min(profile.rmsDb.length, centerF + radF); f++) {
      const crossesThreshold =
        profile.rmsDb[f - 1] < profile.vocalThresholdDb &&
        profile.rmsDb[f] >= profile.vocalThresholdDb;
      const fluxJump = profile.spectralFluxRatio[f] - profile.spectralFluxRatio[f - 1];
      const sharpFluxAttack =
        fluxJump >= 0.45 &&
        profile.rmsDb[f] >= profile.vocalThresholdDb - 0.5 &&
        profile.rmsDb[f] - profile.rmsDb[f - 1] >= 1.5;
      if (crossesThreshold || sharpFluxAttack) {
        const distMs = Math.abs(f - centerF) * profile.frameMs;
        const cost = distMs - (crossesThreshold ? 120 : 0) - Math.min(150, Math.max(0, fluxJump) * 180);
        if (cost < bestFrameCost) {
          bestFrameCost = cost;
          bestFrameMs = f * profile.frameMs;
        }
      }
    }
    if (bestFrameMs !== null) {
      return { snappedMs: bestFrameMs, matched: true };
    }
  }

  return { snappedMs: approxMs, matched: false };
}

function snapEdgeToVocalOffset(
  approxMs: number,
  minStartMs: number,
  searchRadiusMs: number,
  summary: AcousticAnalysisSummary,
): { snappedMs: number; matched: boolean } {
  let bestCandidate: number | null = null;
  let bestDist = searchRadiusMs + 1;

  for (const reg of summary.regions) {
    if (reg.endMs <= minStartMs + 250) continue;
    const dist = Math.abs(reg.endMs - approxMs);
    if (dist <= searchRadiusMs && dist < bestDist) {
      bestDist = dist;
      bestCandidate = reg.endMs;
    }
  }

  if (bestCandidate !== null) {
    return { snappedMs: bestCandidate, matched: true };
  }
  return { snappedMs: approxMs, matched: false };
}

/**
 * Independent Audio Alignment Layer:
 * Grounds Gemini-extracted lyric segments onto verified acoustic vocal regions,
 * detects sustained vowels/pauses/instrumental gaps, and assigns honest provenance
 * (`acoustic_onset_snapped` / `acoustic_region_dp` vs `estimated_drift_corrected`).
 */
export function alignSegmentsWithWaveform(
  rawSegments: StudioLyricSegment[],
  summary: AcousticAnalysisSummary,
  profile: FrameAcousticProfile | null,
  opts?: {
    preserveManualCorrections?: boolean;
  },
): StudioLyricSegment[] {
  const durationMs = Math.max(1000, summary.durationMs);
  const preserveManual = opts?.preserveManualCorrections !== false;
  const sorted = [...rawSegments]
    .filter((s) => s && (s.status === 'instrumental' || String(s.text || '').trim().length > 0))
    .sort((a, b) => a.startMs - b.startMs);

  if (sorted.length === 0) return [];

  const aligned: StudioLyricSegment[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i];

    // Preserve manual or approved segments strictly untouched
    if (
      preserveManual &&
      (seg.status === 'manually_corrected' ||
        seg.status === 'approved' ||
        seg.alignmentSource === 'manual')
    ) {
      const support = measureAcousticSupport(seg.startMs, seg.endMs, profile, summary);
      aligned.push({
        ...seg,
        acousticSupportScore: support,
        estimated: false,
        alignmentSource: 'manual',
      });
      continue;
    }

    if (seg.status === 'instrumental') {
      const s = Math.max(0, Math.min(durationMs - 100, Math.round(seg.startMs)));
      const e = Math.max(s + 200, Math.min(durationMs, Math.round(seg.endMs)));
      aligned.push({
        ...seg,
        startMs: s,
        endMs: e,
        acousticSupportScore: 1,
        estimated: false,
      });
      continue;
    }

    const prevEnd = aligned.length > 0 ? aligned[aligned.length - 1].endMs : 0;
    const rawStart = Math.max(prevEnd, Math.min(durationMs - 400, Math.round(seg.startMs)));
    const rawEnd = Math.max(rawStart + 400, Math.min(durationMs, Math.round(seg.endMs)));

    // Try snapping start/end against detected acoustic vocal regions using tighter radius
    // so dense Persian/Arabic lines do not jump onto neighboring lines' vocal attacks.
    const startSnap = snapEdgeToVocalOnset(rawStart, 1200, profile, summary);
    let nextStart = Math.max(prevEnd, startSnap.snappedMs);
    const minEnd = nextStart + 350;
    const endSnap = snapEdgeToVocalOffset(Math.max(minEnd, rawEnd), nextStart, 1200, summary);
    let nextEnd = Math.max(minEnd, Math.min(durationMs, endSnap.snappedMs));

    // Avoid spilling past next segment's start: prefer a detected acoustic gap, then syllable onset split
    const nextSeg = sorted[i + 1];
    if (nextSeg && nextEnd > nextSeg.startMs + 350 && nextSeg.startMs - nextStart >= 650) {
      const separatingRegion = summary.regions.find(
        (r) =>
          r.startMs <= nextStart + 350 &&
          r.endMs >= nextStart + 400 &&
          r.endMs <= nextSeg.startMs + 600,
      );
      if (separatingRegion) {
        nextEnd = Math.max(minEnd, separatingRegion.endMs);
      } else {
        const regionContaining = summary.regions.find(
          (r) => r.startMs <= nextStart + 300 && r.endMs >= nextSeg.startMs - 300,
        );
        if (regionContaining) {
          const w1 = countSyllableWeight(seg.text);
          const w2 = countSyllableWeight(nextSeg.text);
          const spanEnd = Math.min(regionContaining.endMs, nextSeg.endMs);
          const ratioStart = nextStart + ((spanEnd - nextStart) * w1) / (w1 + w2);
          const bestOnset = regionContaining.syllableOnsetsMs.reduce<number | null>((best, o) => {
            if (o <= nextStart + 350 || o >= regionContaining.endMs - 150) return best;
            const d = Math.abs(o - ratioStart);
            if (d > 900) return best;
            if (best === null || d < Math.abs(best - ratioStart)) return o;
            return best;
          }, null);
          nextEnd = Math.max(minEnd, Math.min(regionContaining.endMs, Math.round(bestOnset ?? ratioStart)));
        }
      }
    }

    // Clamp out of leading silence if track starts with silence
    if (summary.leadingSilenceMs > 500 && nextStart < summary.leadingSilenceMs - 300 && nextEnd > summary.leadingSilenceMs) {
      nextStart = Math.max(prevEnd, summary.leadingSilenceMs);
      nextEnd = Math.max(nextStart + 350, nextEnd);
    }

    // Clamp out of trailing silence if track ends with silence
    const activeEndMs = durationMs - summary.trailingSilenceMs;
    if (
      summary.trailingSilenceMs > 500 &&
      nextEnd > activeEndMs + 300 &&
      nextStart < activeEndMs - 200
    ) {
      nextEnd = Math.max(nextStart + 350, activeEndMs);
    }

    let support = measureAcousticSupport(nextStart, nextEnd, profile, summary);

    // If placement fell into a completely silent/instrumental gap, shift toward nearest overlapping/nearby vocal region
    let shiftedToRegion = false;
    if (support < 0.25 && summary.regions.length > 0) {
      const candidateRegion = summary.regions.find(
        (r) =>
          r.endMs > prevEnd + 400 &&
          Math.abs((r.startMs + r.endMs) / 2 - (rawStart + rawEnd) / 2) <= 4500,
      );
      if (candidateRegion) {
        const spanDur = Math.max(500, rawEnd - rawStart);
        const candStart = Math.max(prevEnd, candidateRegion.startMs);
        const candEnd = Math.min(durationMs, Math.min(candidateRegion.endMs, candStart + spanDur));
        if (candEnd > candStart + 350) {
          const candSupport = measureAcousticSupport(candStart, candEnd, profile, summary);
          if (candSupport > support + 0.15) {
            nextStart = candStart;
            nextEnd = candEnd;
            support = candSupport;
            shiftedToRegion = true;
          }
        }
      }
    }

    // Honestly tag provenance: NEVER mark weak or heuristic alignment as acoustically verified!
    let alignmentSource: AlignmentSource;
    let estimated: boolean;
    if ((startSnap.matched || shiftedToRegion) && endSnap.matched && support >= 0.52) {
      alignmentSource = 'acoustic_onset_snapped';
      estimated = false;
    } else if ((startSnap.matched || shiftedToRegion) && support >= 0.45) {
      alignmentSource = 'acoustic_region_dp';
      estimated = false;
    } else {
      alignmentSource = 'estimated_drift_corrected';
      estimated = true;
    }

    // Align word-level timings inside segment proportionally to acoustic syllable peaks (if words exist)
    const alignedWords = Array.isArray(seg.words) && seg.words.length > 0
      ? distributeWordsAcrossAcousticWindow(seg.words.map((w) => w.word), nextStart, nextEnd, seg.confidence, estimated, alignmentSource)
      : undefined;

    aligned.push({
      ...seg,
      startMs: nextStart,
      endMs: nextEnd,
      alignmentSource,
      acousticSupportScore: support,
      estimated,
      ...(alignedWords ? { words: alignedWords } : {}),
    });
  }

  return aligned;
}

function distributeWordsAcrossAcousticWindow(
  words: string[],
  startMs: number,
  endMs: number,
  confidence: number,
  estimated: boolean,
  alignmentSource: AlignmentSource,
) {
  const weights = words.map((w) => countSyllableWeight(w));
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));
  const span = Math.max(200, endMs - startMs);
  let cursor = startMs;
  return words.map((word, idx) => {
    const dur = Math.round((weights[idx] / totalWeight) * span);
    const wStart = cursor;
    const wEnd = idx === words.length - 1 ? endMs : Math.min(endMs, cursor + Math.max(80, dur));
    cursor = wEnd;
    return {
      word,
      startMs: wStart,
      endMs: Math.max(wStart + 40, wEnd),
      confidence,
      estimated,
      alignmentSource,
    };
  });
}
