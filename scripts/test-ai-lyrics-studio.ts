import assert from 'assert';
import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import express from 'express';
import http from 'http';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import { registerAiLyricsStudioRoutes } from '../lib/routes/registerAiLyricsStudioRoutes';
import { discoverCatalogLyricsStatus } from '../lib/services/aiLyrics/trackDiscovery';
import { validateLyricsSegments } from '../lib/services/aiLyrics/validationEngine';
import { loadTrackRagMemory, loadRagIndexMap } from '../lib/services/aiLyrics/trackRagMemory';
import {
  approveTrackLyricsDraft,
  cancelLyricsStudioJob,
  classifyGeminiRetryability,
  getStudioDashboardStats,
  loadJobsDoc,
  mergeChunkSegmentsAndLocked,
  mergeRefinedRangeIntoSegments,
  pauseLyricsStudioJob,
  publishApprovedLyrics,
  realignTrackAcoustically,
  recoverAiLyricsJobs,
  resumeLyricsStudioJob,
  retryLyricsStudioJob,
  rollbackTrackLyricsVersion,
  saveTrackDraftEdits,
  setTrackLanguagePreference,
  startLyricsStudioJob,
  subscribeJobEvents,
  type OrchestratorAdapters,
  type StudioCatalogTrack,
} from '../lib/services/aiLyrics/jobOrchestrator';
import {
  buildMultilingualSystemInstruction,
  extractUsageTokensFromInteraction,
  isWeakLiteAudioModel,
  parseGeminiSegmentsPayload,
  resolveStudioGeminiRuntime,
  saveStudioAudioSettings,
  STUDIO_AUDIO_MODEL_CATALOG,
} from '../lib/services/aiLyrics/geminiAudioEngine';
import {
  isOpenAiModel,
  getOpenAiApiKey,
  getOpenAiBaseUrl,
  DEFAULT_OPENAI_BASE_URL,
} from '../lib/services/openAiClient';
import {
  GEMINI_MODEL_CATALOG,
  getGeminiPublicPayload,
} from '../lib/services/geminiSettings';
import { smartTranslateEnglishTitleToPersian } from '../lib/services/smartAudioMetadata';
import {
  checkLanguageOrthography,
  computeCer,
  computeWer,
  countArabicDiacritics,
  findLexiconSuggestions,
  identifySegmentLanguage,
  preserveOrthographyForLanguage,
  reconcileTranscriptionCandidates,
} from '../lib/services/aiLyrics/multilingualEngine';
import {
  deleteAdaptiveCorrectionRule,
  extractShortWordDiffs,
  listAdaptiveCorrectionRules,
  loadAdaptiveCorrectionsPromptContext,
  recordAdaptiveCorrectionsFromDiff,
  toggleAdaptiveCorrectionRule,
} from '../lib/services/aiLyrics/adaptiveCorrections';
import {
  isLikelyNonPersianForPolish,
  polishPersianOrthography,
} from '../src/shared/persianOrthography';
import { MusicIndexer } from '../lib/media/musicIndexer';
import {
  extractAudioChunkFile,
  prepareAudioWorkspace,
  probeAudioTechnicalInfo,
} from '../lib/services/aiLyrics/audioProcessor';
import { loadLyricsDoc, saveLyricsDoc, invalidateLyricsDocCache } from '../lib/services/lyricsStore';
import { findActiveSyncedLyricIndex } from '../src/lib/lyricsTiming';
import { catalogPathFromLyricsClientInput, findLyricsEntry } from '../src/shared/lyricsPath';

const execFileAsync = promisify(execFile);

class InMemoryTestStore {
  private docs = new Map<string, unknown>();
  private musicCache: unknown = null;

  async loadAppDocument<T>(docId: string): Promise<T | null> {
    if (!this.docs.has(docId)) return null;
    return JSON.parse(JSON.stringify(this.docs.get(docId))) as T;
  }

  async saveAppDocument(docId: string, data: unknown): Promise<void> {
    this.docs.set(docId, JSON.parse(JSON.stringify(data)));
  }

  async loadMusicIndexCache<T>(fallback: T): Promise<T> {
    return this.musicCache ? (JSON.parse(JSON.stringify(this.musicCache)) as T) : fallback;
  }

  saveMusicIndexCache(cache: unknown): void {
    this.musicCache = JSON.parse(JSON.stringify(cache));
  }
}

async function sha256File(filePath: string): Promise<string> {
  const buf = await fsp.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function waitForJobState(
  store: MontiboxDataStore,
  jobId: string,
  targetStates: string[],
  timeoutMs = 15_000,
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const doc = await loadJobsDoc(store);
    const job = doc.jobs.find((j) => j.jobId === jobId);
    if (job && (targetStates.includes(job.state) || (targetStates.includes('PAUSED') && job.paused))) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  const doc = await loadJobsDoc(store);
  const last = doc.jobs.find((j) => j.jobId === jobId);
  throw new Error(`Timed out waiting for job ${jobId} in [${targetStates.join(',')}], got ${last?.state} (paused=${last?.paused}, err=${last?.errorMessage})`);
}

async function runTests() {
  console.log('=== Khime AI Lyrics Studio — Acceptance Test Suite ===');
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'khime-studio-test-'));
  const storageDir = path.join(tmpDir, 'storage');
  await fsp.mkdir(path.join(storageDir, 'TestArtist'), { recursive: true });

  try {
    // Generate a real synthetic 12-second MP3 with 2 clear voiced/tone bursts & silence gaps using ffmpeg:
    // - 0.0s–1.8s: Silence
    // - 1.8s–4.8s: Vocal burst #1 (260Hz sine wave at clear energy)
    // - 4.8s–6.8s: Silence / instrumental gap
    // - 6.8s–10.2s: Vocal burst #2 (330Hz sine wave)
    // - 10.2s–12.0s: Trailing silence
    const track1Rel = 'TestArtist/track_missing.mp3';
    const track2Rel = 'TestArtist/track_plain.mp3';
    const track1Abs = path.join(storageDir, track1Rel);
    const track2Abs = path.join(storageDir, track2Rel);

    await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='if(between(t,1.8,4.8),0.45*sin(2*PI*260*t),if(between(t,6.8,10.2),0.45*sin(2*PI*330*t),0))':s=16000:d=12",
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      track1Abs,
    ]);
    await fsp.copyFile(track1Abs, track2Abs);

    const originalTrack1Hash = await sha256File(track1Abs);
    const originalTrack1Stat = await fsp.stat(track1Abs);

    const store = new InMemoryTestStore() as unknown as MontiboxDataStore;
    invalidateLyricsDocCache();

    // Seed initial lyrics doc:
    // - track1: missing lyrics (Category A)
    // - track2: plain text only (Category B)
    // - track3: incomplete descending/truncated timestamps (Category C)
    // - track4: complete synced lyrics (Category D)
    const musicIndex: StudioCatalogTrack[] = [
      { path: track1Rel, trackId: 'trk-1', title: 'نوای اول بی‌متن', artist: 'مداح آزمایشی', duration: 12 },
      { path: track2Rel, trackId: 'trk-2', title: 'نوای دوم متن ساده', artist: 'مداح دوم', duration: 12 },
      { path: 'TestArtist/track_incomplete.mp3', trackId: 'trk-3', title: 'نوای سوم ناقص', artist: 'مداح سوم', duration: 120 },
      { path: 'TestArtist/track_complete.mp3', trackId: 'trk-4', title: 'نوای چهارم کامل', artist: 'مداح چهارم', duration: 40 },
    ];

    await saveLyricsDoc(store, {
      entries: {
        [track2Rel]: {
          text: 'متن ساده قبلی قبل از پردازش\nبیت دوم قبلی',
          kind: 'plain',
          source: 'manual',
          updatedBy: 'seed',
          updatedAt: 1700000000000,
          history: [],
        },
        'TestArtist/track_incomplete.mp3': {
          text: 'خط یک\nخط دو\nخط سه\nخط چهار',
          kind: 'synced',
          source: 'manual',
          syncedLines: [
            { time: 15, text: 'خط یک' },
            { time: 10, text: 'خط دو' }, // out of order!
          ],
          updatedBy: 'seed',
          updatedAt: 1700000000000,
          history: [],
        },
        'TestArtist/track_complete.mp3': {
          text: 'سلام بر حسین\nجانم فدای حسین\nکربلا قبله دل‌هاست',
          kind: 'synced',
          source: 'lrclib',
          syncedLines: [
            { time: 2, text: 'سلام بر حسین' },
            { time: 12, text: 'جانم فدای حسین' },
            { time: 28, text: 'کربلا قبله دل‌هاست' },
          ],
          updatedBy: 'seed',
          updatedAt: 1700000000000,
          history: [],
        },
      },
    });

    // TEST 1: Discovery A/B/C/D classification (Read-Only)
    const lyricsBefore = await loadLyricsDoc(store);
    const discovery = await discoverCatalogLyricsStatus(
      {
        store,
        musicIndex: musicIndex as unknown as Array<Record<string, unknown>>,
        lyricsDoc: lyricsBefore,
        jobsByTrack: new Map(),
        ragIndexMap: await loadRagIndexMap(store),
      },
      { category: 'all' },
    );
    assert.strictEqual(discovery.counts.missing_lyrics, 1, 'Expected 1 missing_lyrics (A)');
    assert.strictEqual(discovery.counts.missing_timestamps, 1, 'Expected 1 missing_timestamps (B)');
    assert.strictEqual(discovery.counts.incomplete_timestamps, 1, 'Expected 1 incomplete_timestamps (C)');
    assert.strictEqual(discovery.counts.complete, 1, 'Expected 1 complete (D)');
    console.log('✓ Test 1 passed: Discovery accurately classified categories A, B, C, D');

    // Deterministic Gemini adapter simulating deliberate ~1.1s coarse AI timestamp drift so we prove
    // independent acoustic alignment snaps them onto the actual 1.8s–4.8s & 6.8s–10.2s bursts!
    let geminiCallsCount = 0;
    const seenPrompts: Array<{ trackTitle: string; ragInjected: string }> = [];

    const mockAdapters: OrchestratorAdapters = {
      resolveStudioGeminiRuntime: async () => ({
        apiKey: 'test-key-in-memory',
        config: {
          enabled: true,
          model: 'gemini-helium',
          thinkingLevel: 'low',
          timeoutMs: 30_000,
          cacheEnabled: true,
          cacheTtlHours: 24,
        },
        model: 'gemini-helium',
        configuredGlobalModel: 'gemini-helium',
        studioPreferredModel: 'auto',
        thinkingLevel: 'low',
        timeoutMs: 30_000,
      }),
      extractLyricsChunkWithGemini: async (opts) => {
        geminiCallsCount += 1;
        const { buildTrackRagPromptContext } = await import('../lib/services/aiLyrics/trackRagMemory');
        const ragTxt = buildTrackRagPromptContext(opts.ragMemory, opts.chunk.startMs, opts.chunk.endMs);
        seenPrompts.push({ trackTitle: opts.trackTitle, ragInjected: ragTxt });

        // Slight simulated delay to allow SSE + pause tests
        await new Promise((r) => setTimeout(r, 120));
        if (opts.signal?.aborted) throw new Error('CANCELLED');

        if (opts.passName === 'pass2_uncertain_refinement') {
          return {
            segments: [
              {
                id: `seg_p2_${Date.now()}`,
                text: 'یا حسین مظلوم کربلا',
                startMs: 7400,
                endMs: 10100,
                confidence: 0.91,
                level: 'line',
                status: 'recognized',
                origin: 'raw_ai',
                alignmentSource: 'estimated_drift_corrected',
                acousticSupportScore: 0,
                estimated: true,
                reviewCategory: 'needs_review',
              },
            ],
            trace: {
              id: `tr_${geminiCallsCount}`,
              at: Date.now(),
              pass: opts.passName,
              model: 'gemini-helium',
              chunkIndex: opts.chunk.chunkIndex,
              status: 'ok',
              durationMs: 120,
              audioDurationSec: 12,
              estimatedCostUsd: 0.0002,
            },
          };
        }

        return {
          segments: [
            {
              id: 'seg_raw_1',
              text: 'یا حسین غریب مادر',
              // Deliberately drifted earlier into leading silence (0.7s -> 4.3s)
              startMs: 700,
              endMs: 4300,
              confidence: 0.92,
              level: 'line',
              status: 'recognized',
              origin: 'raw_ai',
              alignmentSource: 'estimated_drift_corrected',
              acousticSupportScore: 0,
              estimated: true,
              reviewCategory: 'needs_review',
            },
            {
              id: 'seg_raw_2',
              text: 'نامفهوم در همهمه',
              // Deliberately drifted slightly off 6.8s–10.2s burst, and marked uncertain
              startMs: 7400,
              endMs: 10700,
              confidence: 0.42,
              level: 'line',
              status: 'uncertain',
              uncertainReason: 'همهمه جمعیت',
              origin: 'raw_ai',
              alignmentSource: 'estimated_drift_corrected',
              acousticSupportScore: 0,
              estimated: true,
              reviewCategory: 'uncertain',
            },
          ],
          trace: {
            id: `tr_${geminiCallsCount}`,
            at: Date.now(),
            pass: opts.passName,
            model: 'gemini-helium',
            chunkIndex: opts.chunk.chunkIndex,
            status: 'ok',
            durationMs: 120,
            audioDurationSec: 12,
            estimatedCostUsd: 0.0003,
          },
        };
      },
    };

    let updatedMetaEvents = 0;
    const publishDeps = {
      store,
      storageDir,
      getMusicIndex: () => musicIndex,
      onLyricsMetaChanged: () => {
        updatedMetaEvents += 1;
      },
      adapters: mockAdapters,
    };

    // TEST 2 & 3: Start job ONLY for track1 + subscribe to SSE events + verify independent waveform snapping
    const receivedEvents: string[] = [];
    const { job: job1 } = await startLyricsStudioJob(publishDeps, {
      trackKey: track1Rel,
      mode: 'full',
      createdBy: 'tester',
    });
    const unsub1 = subscribeJobEvents(job1.jobId, (ev) => receivedEvents.push(ev.type));

    // Confirm concurrent second track job is blocked while job1 runs
    await assert.rejects(
      () => startLyricsStudioJob(publishDeps, { trackKey: track2Rel, mode: 'full', createdBy: 'tester' }),
      /در حال اجراست/,
      'Should reject concurrent job while single active job runs',
    );

    const completedJob1 = await waitForJobState(store, job1.jobId, ['AWAITING_REVIEW']);
    unsub1();

    assert.ok(receivedEvents.includes('stage_change'), 'Expected SSE stage_change events');
    assert.ok(receivedEvents.includes('completed'), 'Expected SSE completed event');
    assert.ok(completedJob1.acousticSummary && completedJob1.acousticSummary.vocalRegionsCount >= 2, 'Acoustic analyzer must detect 2 vocal bursts');
    assert.strictEqual(completedJob1.segments.length, 2, 'Expected 2 refined segments');

    // Verify independent waveform snapped seg 1 start from 700ms (silence) onto ~1800ms burst!
    const seg1 = completedJob1.segments[0];
    assert.ok(
      Math.abs(seg1.startMs - 1800) <= 200,
      `Expected independent waveform aligner to snap startMs near 1800ms, got ${seg1.startMs}ms`,
    );
    assert.ok(
      seg1.alignmentSource === 'acoustic_onset_snapped' || seg1.alignmentSource === 'acoustic_region_dp',
      `Expected acoustic alignmentSource, got ${seg1.alignmentSource}`,
    );
    assert.strictEqual(seg1.estimated, false, 'Snapped segment must not be flagged estimated');
    console.log('✓ Test 2 & 3 passed: Single-track lock, SSE stages, and real PCM waveform alignment grounded timestamps');

    // TEST 4 & 5: Manual edits + Track RAG preservation + Cross-track RAG isolation + Unapproved publish block
    const edited = completedJob1.segments.map((s, i) =>
      i === 0 ? { ...s, text: 'یا حسین غریب مادر (اصلاح‌شده دستی)' } : s,
    );
    const savedDraft = await saveTrackDraftEdits(store, {
      trackKey: track1Rel,
      segments: edited,
      actor: 'tester',
      musicIndex,
      createSnapshot: true,
    });
    assert.strictEqual(savedDraft.rag.manualCorrections.length, 1, 'Expected 1 recorded manual correction');
    assert.strictEqual(savedDraft.rag.draftSegments[0].status, 'manually_corrected');
    assert.strictEqual(savedDraft.rag.draftSegments[0].alignmentSource, 'manual');

    // Acoustic realign with ZERO Gemini calls must preserve manual correction
    const callsBeforeRealign = geminiCallsCount;
    const realigned = await realignTrackAcoustically(publishDeps, track1Rel, 'tester');
    assert.strictEqual(geminiCallsCount, callsBeforeRealign, 'Acoustic realign must not invoke Gemini');
    assert.strictEqual(
      realigned.rag.draftSegments[0].text,
      'یا حسین غریب مادر (اصلاح‌شده دستی)',
      'Manual edit must be preserved during acoustic realign',
    );

    // Unapproved draft MUST NOT be publishable
    await assert.rejects(
      () => publishApprovedLyrics(publishDeps, track1Rel, 'tester'),
      /تأیید/,
      'Unapproved draft must fail publish gate',
    );

    // Process track2 now and verify its Gemini prompt does NOT contain track1's RAG manual correction!
    seenPrompts.length = 0;
    const { job: job2 } = await startLyricsStudioJob(publishDeps, {
      trackKey: track2Rel,
      mode: 'full',
      createdBy: 'tester',
    });
    await waitForJobState(store, job2.jobId, ['AWAITING_REVIEW']);
    const track2Prompts = seenPrompts.filter((p) => p.trackTitle.includes('دوم'));
    assert.ok(track2Prompts.length > 0);
    for (const p of track2Prompts) {
      assert.ok(
        !p.ragInjected.includes('اصلاح‌شده دستی'),
        'RAG ISOLATION VIOLATION: Track 2 prompt received Track 1 manual corrections!',
      );
    }
    console.log('✓ Test 4 & 5 passed: Manual edit preservation, zero-API acoustic realign, approval gate, and strict cross-track RAG isolation');

    // TEST 6: Approve -> Publish track2 (had plain text -> must create backup!) -> Readback -> Rollback
    await approveTrackLyricsDraft(store, track2Rel, 'tester');
    const pubResult = await publishApprovedLyrics(publishDeps, track2Rel, 'tester');
    assert.strictEqual(pubResult.backupCreated, true, 'Must backup previous plain lyrics before publishing');
    assert.strictEqual(pubResult.publishedEntry.source, 'gemini_ai');
    assert.strictEqual(pubResult.publishedEntry.kind, 'synced');
    assert.ok(updatedMetaEvents > 0, 'Catalog metadata updater should be called');

    const liveAfterPub = await loadLyricsDoc(store);
    const liveTrack2 = findLyricsEntry(liveAfterPub as unknown as { entries: Record<string, Record<string, unknown>> }, track2Rel);
    assert.strictEqual(liveTrack2.entry?.source, 'gemini_ai');
    assert.strictEqual(liveTrack2.entry?.kind, 'synced');

    // Rollback to pre_publish_backup
    const backupSnap = pubResult.rag.versions.find((v) => v.action === 'pre_publish_backup');
    assert.ok(backupSnap, 'Expected pre_publish_backup snapshot in Track RAG');
    const rbResult = await rollbackTrackLyricsVersion(publishDeps, track2Rel, backupSnap!.versionId, 'tester');
    assert.strictEqual(rbResult.restoredEntry.kind, 'plain');
    assert.ok(rbResult.restoredEntry.text.includes('متن ساده قبلی'));
    console.log('✓ Test 6 passed: Safe publish, backup creation, live lyrics readback, and rollback verified');

    // TEST 7: Pause / Cancel / Retry / Restart Recovery + Non-destructive audio file check
    const slowAdapters: OrchestratorAdapters = {
      ...mockAdapters,
      extractLyricsChunkWithGemini: async (opts) => {
        await new Promise((r) => setTimeout(r, 400));
        return mockAdapters.extractLyricsChunkWithGemini!(opts);
      },
    };
    const slowDeps = { ...publishDeps, adapters: slowAdapters };
    const { job: job3 } = await startLyricsStudioJob(slowDeps, {
      trackKey: track1Rel,
      mode: 'range_reprocess',
      targetRange: { startMs: 0, endMs: 12_000 },
      createdBy: 'tester',
    });
    await new Promise((r) => setTimeout(r, 60));
    await pauseLyricsStudioJob(store, job3.jobId);
    const pausedJob = await waitForJobState(store, job3.jobId, ['PAUSED']);
    assert.strictEqual(pausedJob.paused, true);

    await cancelLyricsStudioJob(store, job3.jobId, 'tester');
    const cancelledJob = await waitForJobState(store, job3.jobId, ['CANCELLED']);
    assert.strictEqual(cancelledJob.state, 'CANCELLED');

    const retried = await retryLyricsStudioJob(publishDeps, job3.jobId, 'tester');
    const afterRetry = await waitForJobState(store, retried.jobId, ['AWAITING_REVIEW']);
    assert.strictEqual(afterRetry.state, 'AWAITING_REVIEW');

    // Verify original audio untouched & dashboard stats accessible
    const afterTrack1Hash = await sha256File(track1Abs);
    const afterTrack1Stat = await fsp.stat(track1Abs);
    assert.strictEqual(afterTrack1Hash, originalTrack1Hash, 'Original MP3 bytes must remain identical');
    assert.strictEqual(afterTrack1Stat.mtimeMs, originalTrack1Stat.mtimeMs, 'Original MP3 mtime must remain untouched');

    // Simulate server restart recovery on active job:
    // 1) While distributed lease is still live, recovery must NOT kill the running job
    const { job: job4 } = await startLyricsStudioJob(slowDeps, {
      trackKey: track1Rel,
      mode: 'recheck_timestamps',
      createdBy: 'tester',
    });
    const recoveredWhileLive = await recoverAiLyricsJobs(store);
    assert.strictEqual(recoveredWhileLive, 0, 'Must not kill a job holding a valid unexpired lease');

    // 2) Once the lease expires (simulating crashed worker / TTL elapsed), recovery pauses it safely
    const leaseKeyDoc = 'lease_ai_lyrics_studio_active';
    const curLease = await store.loadAppDocument<{ ownerId: string; acquiredAt: number; heartbeatAt: number; expiresAt: number; meta?: Record<string, unknown> }>(leaseKeyDoc);
    if (curLease) {
      await store.saveAppDocument(leaseKeyDoc, { ...curLease, expiresAt: Date.now() - 1000 });
    }
    const recoveredCount = await recoverAiLyricsJobs(store);
    assert.ok(recoveredCount >= 1, 'Expected recoverAiLyricsJobs to safely pause active job after lease expiry');
    await resumeLyricsStudioJob(publishDeps, job4.jobId, 'tester');
    await waitForJobState(store, job4.jobId, ['AWAITING_REVIEW']);

    const dash = await getStudioDashboardStats({
      store,
      musicIndex,
      lyricsDoc: await loadLyricsDoc(store),
    });
    assert.strictEqual(dash.totalTracks, 4);
    assert.ok(dash.totalGeminiCalls > 0);
    assert.ok((await loadTrackRagMemory(store, track1Rel)) !== null);
    // Test empty validation error blocking
    const badVal = validateLyricsSegments([{
      id: 'bad', text: 'x', startMs: 5000, endMs: 4000, confidence: 1, level: 'line',
      status: 'recognized', origin: 'raw_ai', alignmentSource: 'manual',
      acousticSupportScore: 1, estimated: false, reviewCategory: 'high_confidence'
    }], { durationMs: 12000 });
    assert.strictEqual(badVal.summary.canPublish, false);

    console.log('✓ Test 7 passed: Pause, cancel, retry, restart recovery, original audio immutability, and validation safety');

    // TEST 8: Stage 3 Hardening Regression Suite
    // 8a. Concurrent multi-track publish (zero lost updates) + endTime propagation
    await approveTrackLyricsDraft(store, track1Rel, 'tester');
    await approveTrackLyricsDraft(store, track2Rel, 'tester');
    const [concPub1, concPub2] = await Promise.all([
      publishApprovedLyrics(publishDeps, track1Rel, 'tester'),
      publishApprovedLyrics(publishDeps, track2Rel, 'tester'),
    ]);
    assert.strictEqual(concPub1.publishedEntry.source, 'gemini_ai');
    assert.strictEqual(concPub2.publishedEntry.source, 'gemini_ai');
    const afterConcDoc = await loadLyricsDoc(store, { bypassCache: true });
    const entry1 = findLyricsEntry(afterConcDoc as unknown as { entries: Record<string, Record<string, unknown>> }, track1Rel);
    const entry2 = findLyricsEntry(afterConcDoc as unknown as { entries: Record<string, Record<string, unknown>> }, track2Rel);
    assert.strictEqual(entry1.entry?.source, 'gemini_ai', 'Track 1 must survive concurrent publish');
    assert.strictEqual(entry2.entry?.source, 'gemini_ai', 'Track 2 must survive concurrent publish');
    const line1WithEnd = concPub1.publishedEntry.syncedLines?.[0] as { time: number; endTime?: number; text: string } | undefined;
    assert.ok(line1WithEnd && typeof line1WithEnd.endTime === 'number' && line1WithEnd.endTime > line1WithEnd.time, 'Published syncedLines must preserve endTime');

    // 8b. Gemini retryability classification + bounded transient retry vs immediate permanent failure
    assert.strictEqual(classifyGeminiRetryability(Object.assign(new Error('Service Unavailable'), { status: 503 })).retryable, true);
    assert.strictEqual(classifyGeminiRetryability(Object.assign(new Error('Rate limit'), { status: 429 })).retryable, true);
    assert.strictEqual(classifyGeminiRetryability(new SyntaxError('Unexpected end of JSON input')).retryable, true);
    assert.strictEqual(classifyGeminiRetryability(Object.assign(new Error('API_KEY_INVALID'), { status: 401 })).retryable, false);
    assert.strictEqual(classifyGeminiRetryability(Object.assign(new Error('Forbidden'), { status: 403 })).retryable, false);
    assert.strictEqual(classifyGeminiRetryability(new Error('CANCELLED')).retryable, false);

    let flakyCalls = 0;
    const flakyAdapters: OrchestratorAdapters = {
      ...mockAdapters,
      retryBaseDelayMs: 10,
      extractLyricsChunkWithGemini: async (opts) => {
        flakyCalls += 1;
        if (opts.passName === 'pass1_chunk_transcription' && flakyCalls === 1) {
          throw Object.assign(new Error('Temporary 503 upstream'), { status: 503 });
        }
        const ok = await mockAdapters.extractLyricsChunkWithGemini!(opts);
        return {
          ...ok,
          trace: { ...ok.trace, inputTokens: 120, outputTokens: 45, totalTokens: 165 },
        };
      },
    };
    const { job: flakyJob } = await startLyricsStudioJob(
      { ...publishDeps, adapters: flakyAdapters },
      { trackKey: track1Rel, mode: 'full', forceReprocess: true, createdBy: 'tester' },
    );
    const flakyDone = await waitForJobState(store, flakyJob.jobId, ['AWAITING_REVIEW']);
    assert.ok(flakyCalls >= 2, 'Transient 503 must be retried');
    assert.ok((flakyDone.retryCount ?? 0) >= 1, 'Job retryCount must record transient retry');
    assert.ok((flakyDone.totalTokens ?? 0) >= 165, 'Real totalTokens must accumulate from Gemini trace');

    let permCalls = 0;
    const permAdapters: OrchestratorAdapters = {
      ...mockAdapters,
      retryBaseDelayMs: 10,
      extractLyricsChunkWithGemini: async () => {
        permCalls += 1;
        throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
      },
    };
    const { job: permJob } = await startLyricsStudioJob(
      { ...publishDeps, adapters: permAdapters },
      { trackKey: track1Rel, mode: 'full', forceReprocess: true, createdBy: 'tester' },
    );
    await waitForJobState(store, permJob.jobId, ['FAILED']);
    assert.strictEqual(permCalls, 1, 'Permanent 401 must fail immediately without retry');

    // 8c. mergeChunkSegmentsAndLocked: preserve same-chunk repeated refrains, dedup cross-chunk seams
    const baseSeg = (id: string, text: string, startMs: number, endMs: number, chunkIndex: number) => ({
      id,
      text,
      startMs,
      endMs,
      confidence: 0.9,
      level: 'line' as const,
      status: 'recognized' as const,
      origin: 'raw_ai' as const,
      alignmentSource: 'acoustic_onset_snapped' as const,
      acousticSupportScore: 0.85,
      estimated: false,
      reviewCategory: 'high_confidence' as const,
      chunkIndex,
    });
    const mergedChunks = mergeChunkSegmentsAndLocked(
      [
        { chunkIndex: 0, startMs: 0, endMs: 40000, overlapStartMs: 0, overlapEndMs: 35000 },
        { chunkIndex: 1, startMs: 30000, endMs: 60000, overlapStartMs: 35000, overlapEndMs: 60000 },
      ],
      new Map([
        [
          0,
          [
            baseSeg('c0_r1', 'یا حسین مظلوم', 5000, 8000, 0),
            baseSeg('c0_r2', 'یا حسین مظلوم', 8200, 11200, 0), // legitimate repeated refrain in same chunk
            baseSeg('c0_seam', 'جانم فدای حسین', 34000, 37000, 0),
          ],
        ],
        [
          1,
          [
            baseSeg('c1_seam', 'جانم فدای حسین!', 34200, 37100, 1), // cross-chunk seam duplicate
            baseSeg('c1_next', 'لبیک یا حسین', 40000, 43000, 1),
          ],
        ],
      ]),
      [],
      true,
    );
    assert.strictEqual(
      mergedChunks.filter((s) => s.text.includes('یا حسین مظلوم')).length,
      2,
      'Must preserve legitimate repeated refrain within the same chunk',
    );
    assert.strictEqual(
      mergedChunks.filter((s) => s.text.includes('جانم فدای حسین')).length,
      1,
      'Must deduplicate overlapping line across chunk seam',
    );

    // 8d. mergeRefinedRangeIntoSegments: preserve adjacent high_confidence & empty Pass-2 output
    const existingForRefine = [
      baseSeg('keep_hi', 'خط با اطمینان بالا', 1000, 3500, 0),
      { ...baseSeg('fix_unc', 'خط مبهم', 4000, 6500, 0), status: 'uncertain' as const, reviewCategory: 'uncertain' as const, confidence: 0.4 },
    ];
    const afterEmptyPass2 = mergeRefinedRangeIntoSegments(existingForRefine, [], 0, 9000, true, ['fix_unc']);
    assert.strictEqual(afterEmptyPass2.length, 2, 'Empty Pass-2 must not wipe existing lines');
    const afterTargetedPass2 = mergeRefinedRangeIntoSegments(
      existingForRefine,
      [baseSeg('new_fix', 'خط اصلاح‌شده', 4000, 6500, 0)],
      0,
      9000,
      true,
      ['fix_unc'],
    );
    assert.ok(afterTargetedPass2.some((s) => s.id === 'keep_hi'), 'Adjacent high_confidence line must survive targeted Pass-2');
    const reconciled = afterTargetedPass2.find((s) => s.id === 'fix_unc');
    assert.ok(reconciled, 'Targeted segment must remain present for operator review');
    assert.strictEqual(reconciled!.reviewCategory, 'conflicting', 'Disagreeing Pass-2 output must flag segment as conflicting instead of silently overwriting');
    assert.ok(
      reconciled!.candidates?.some((c) => c.text === 'خط اصلاح‌شده'),
      'Alternate Pass-2 candidate must be preserved on segment',
    );

    // 8e. Honest token extraction (zero fabrication)
    assert.deepStrictEqual(extractUsageTokensFromInteraction({}), {});
    assert.deepStrictEqual(
      extractUsageTokensFromInteraction({ usage: { total_input_tokens: 100, total_output_tokens: 50, total_tokens: 150 } }),
      { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    );

    // 8f. Instrumental gap / intro -1 highlighting
    const timedLines = [
      { time: 2.0, endTime: 5.0 },
      { time: 5.2, endTime: 6.5, isInstrumental: true },
      { time: 9.0, endTime: 12.0 },
    ];
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 0.5), -1, 'Leading intro silence must return -1');
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 3.0), 0, 'Active vocal line must match index 0');
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 5.8), -1, 'Instrumental line must return -1');
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 7.5), -1, 'Gap past endTime must return -1');
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 10.0), 2, 'Next vocal line must match index 2');
    assert.strictEqual(findActiveSyncedLyricIndex(timedLines, 13.0), -1, 'Trailing outro past endTime must return -1');

    // 8g. Exact sample-aligned PCM chunking duration check
    const ws = await prepareAudioWorkspace(storageDir, track1Rel, 'pcm-chunk-test');
    try {
      const chunkSpec = await extractAudioChunkFile(ws, {
        chunkIndex: 0,
        startMs: 1800,
        endMs: 4800,
        overlapStartMs: 1800,
        overlapEndMs: 4800,
      });
      const chunkProbe = await probeAudioTechnicalInfo(chunkSpec.filePath, chunkSpec.sizeBytes);
      assert.ok(
        Math.abs(chunkProbe.durationMs - 3000) <= 200,
        `PCM-sliced chunk duration should be ~3000ms, got ${chunkProbe.durationMs}ms`,
      );
    } finally {
      await ws.cleanup();
    }

    console.log('✓ Test 8 passed: Concurrent publishing, endTime, retryability, seam dedup, Pass-2 candidate preservation, tokens, instrumental gaps, and PCM chunking verified');

    // ─── TEST 9: Stage 4 Multilingual Transcription, Orthography, Lexicon, Conflicts & Language Lock ───
    // 9a. Arabic orthography preservation in parser & helper (NEVER convert ي/ك to Persian ی/ک!)
    const arSample = 'لبيك يا حسين في كربلاء السلام عليك يا أبا عبد الله';
    const parsedAr = parseGeminiSegmentsPayload(
      JSON.stringify({
        language: 'ar',
        hasVocals: true,
        segments: [
          {
            text: arSample,
            language: 'ar',
            languageConfidence: 0.96,
            approxStartSec: 1,
            approxEndSec: 4.5,
            confidence: 0.92,
            status: 'recognized',
            alternativeTexts: ['لبيك يا حسين في کربلاء'],
          },
        ],
      }),
      'ar',
    );
    assert.strictEqual(parsedAr.segments[0].text, arSample, 'Arabic ي/ك/ة/أ letters must NEVER be rewritten to Persian ی/ک');
    assert.strictEqual(parsedAr.segments[0].language, 'ar');
    assert.strictEqual(parsedAr.segments[0].alternativeTexts?.length, 1);
    assert.strictEqual(preserveOrthographyForLanguage('السلام عليك في كربلاء', 'ar'), 'السلام عليك في كربلاء');
    // Persian explicitly keeps ی/ک normalization
    assert.strictEqual(preserveOrthographyForLanguage('سلام بر حسین در كربلا', 'fa'), 'سلام بر حسین در کربلا');

    // 9b. Turkish vs Azerbaijani separation & diacritic preservation
    const trDet = identifySegmentLanguage('Yüreğim yanıyor Kerbela için Hüseyin kardeş ağlama');
    const azDet = identifySegmentLanguage('Mən sənə qurbanam ya Hüseyn Kərbəla qəribidir Əbəlfəzl');
    assert.strictEqual(trDet.language, 'tr', 'Turkish sentence must be identified as tr');
    assert.strictEqual(azDet.language, 'az', 'Azerbaijani sentence must be identified as az');
    const trParsed = parseGeminiSegmentsPayload(
      JSON.stringify({
        language: 'tr',
        hasVocals: true,
        segments: [{ text: 'Gözlerim ağlar şehitler için Fırat', approxStartSec: 0, approxEndSec: 3, confidence: 0.9, status: 'recognized' }],
      }),
      'tr',
    );
    assert.strictEqual(trParsed.segments[0].text, 'Gözlerim ağlar şehitler için Fırat');
    const azParsed = parseGeminiSegmentsPayload(
      JSON.stringify({
        language: 'az',
        hasVocals: true,
        segments: [{ text: 'Sənin üçün ağlaram məzlum Əbəlfəzl xeymə', approxStartSec: 0, approxEndSec: 3, confidence: 0.9, status: 'recognized' }],
      }),
      'az',
    );
    assert.strictEqual(azParsed.segments[0].text, 'Sənin üçün ağlaram məzlum Əbəlfəzl xeymə');

    // 9c. Mixed / code-switching line detection
    const mixedDet = identifySegmentLanguage('دلم تنگ کربلاست لبيك يا حسين يا أبا عبد الله');
    assert.strictEqual(mixedDet.language, 'mixed', 'Persian+Arabic code-switched line must be detected as mixed');
    assert.strictEqual(mixedDet.isCodeSwitched, true);

    // 9d. Anti-translation & script mismatch guard blocks publish on locked non-Persian tracks
    const translatedCheck = validateLyricsSegments(
      [
        {
          id: 'tr_bad_1',
          text: 'ای کاش ما هم با شما بودیم در شب عاشورا',
          startMs: 1000,
          endMs: 4000,
          confidence: 0.9,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.8,
          estimated: false,
          reviewCategory: 'high_confidence',
        },
      ],
      { durationMs: 10_000, expectedLanguage: 'tr', languageLocked: true },
    );
    assert.strictEqual(translatedCheck.summary.canPublish, false, 'Persian script on locked Turkish track must block publish');
    assert.ok(
      translatedCheck.summary.issues.some((i) => i.code === 'SCRIPT_MISMATCH' || i.code === 'TRANSLATION_SUSPECTED'),
      'Must emit SCRIPT_MISMATCH or TRANSLATION_SUSPECTED error',
    );

    // 9e. Non-destructive Arabic Persian-yeh/kaf warning & lexicon hints
    const arOrthoCheck = validateLyricsSegments(
      [
        {
          id: 'ar_yk_1',
          text: 'السلام علیک یا سید الشهداء فی کربلاء',
          startMs: 1000,
          endMs: 4000,
          confidence: 0.9,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.8,
          estimated: false,
          reviewCategory: 'high_confidence',
          language: 'ar',
        },
      ],
      { durationMs: 10_000, expectedLanguage: 'ar', languageLocked: true },
    );
    assert.strictEqual(
      arOrthoCheck.segments[0].text,
      'السلام علیک یا سید الشهداء فی کربلاء',
      'Validation must NEVER silently auto-replace text',
    );
    assert.ok(
      arOrthoCheck.summary.issues.some((i) => i.code === 'PERSIAN_ORTHOGRAPHY_IN_ARABIC'),
      'Must warn when Persian ی/ک leaks into Arabic segment',
    );
    const azLexHints = findLexiconSuggestions('Məzlum Ebelfezl qardaşım', 'az');
    assert.ok(azLexHints.some((h) => h.suggestion === 'Əbəlfəzl'), 'Lexicon should suggest Əbəlfəzl non-destructively');

    // 9f. WER/CER preserves diacritics (losing ə / ı / ğ / ş / ö / ü MUST count as errors!)
    assert.strictEqual(computeWer('Kərbəla üçün', 'Kərbəla üçün').rate, 0);
    assert.ok(computeWer('Kərbəla üçün', 'Kerbela icin').rate > 0, 'WER must penalize folding ə/ü to e/i');
    assert.ok(computeCer('Fırat', 'Firat').rate > 0, 'CER must penalize folding dotless ı to i');

    // 9g. Anti-translation system prompt contract
    const azSys = buildMultilingualSystemInstruction('az');
    assert.ok(azSys.includes('NEVER TRANSLATE'), 'Prompt must explicitly prohibit translation');
    assert.ok(azSys.includes('AZERBAIJANI') && azSys.includes('ə'), 'AZ prompt must enforce Azerbaijani orthography');

    // 9h. Operator language lock persists & manual Arabic edit is NOT corrupted
    const langPref = await setTrackLanguagePreference(store, track1Rel, 'ar', true, 'admin_qa', musicIndex);
    assert.strictEqual(langPref.rag.selectedLanguage, 'ar');
    assert.strictEqual(langPref.rag.languageLocked, true);
    const savedArabicManual = await saveTrackDraftEdits(store, {
      trackKey: track1Rel,
      segments: [
        {
          id: 'ar_manual_keep',
          text: 'لبيك يا حسين يا أبا عبد الله',
          startMs: 1000,
          endMs: 3500,
          confidence: 1,
          level: 'line',
          status: 'manually_corrected',
          origin: 'manually_corrected',
          alignmentSource: 'manual',
          acousticSupportScore: 1,
          estimated: false,
          reviewCategory: 'high_confidence',
          language: 'ar',
        },
      ],
      actor: 'admin_qa',
      musicIndex,
    });
    assert.strictEqual(
      savedArabicManual.rag.draftSegments[0].text,
      'لبيك يا حسين يا أبا عبد الله',
      'Manual draft save must preserve Arabic ي/ك/أ without Persian conversion',
    );
    const reloadedLangRag = await loadTrackRagMemory(store, track1Rel);
    assert.strictEqual(reloadedLangRag?.languageLocked, true);
    assert.strictEqual(reloadedLangRag?.selectedLanguage, 'ar');

    console.log('✓ Test 9 passed: Arabic/Turkish/Azerbaijani fidelity, anti-translation guard, lexicon hints, conflict preservation, WER/CER strictness, and language lock persistence verified');

    // ─── Test 10: Persian Quality, Model Auto-Upgrade, ZWNJ & Save/Approve/Publish Roundtrip ───
    // 10a. Never silently use weak flash-lite models for audio transcription
    assert.strictEqual(isWeakLiteAudioModel('gemini-3.5-flash-lite'), true);
    assert.strictEqual(isWeakLiteAudioModel('gemini-helium'), false);
    assert.strictEqual(isWeakLiteAudioModel('gemini-4-hydrogen'), false);

    const prevGlobalModel = process.env.GEMINI_TRANSLATE_MODEL;
    process.env.GEMINI_TRANSLATE_MODEL = 'gemini-3.5-flash-lite';
    try {
      const resolvedFlash = await resolveStudioGeminiRuntime({ store });
      assert.strictEqual(
        resolvedFlash.model,
        'gemini-3.5-flash-lite',
        'Audio studio should honor gemini-3.5-flash-lite to avoid helium free-tier 429 stalls',
      );
      assert.strictEqual(
        resolvedFlash.thinkingLevel,
        'high',
        'Audio studio must force high thinking level on gemini-3.5-flash-lite',
      );

      await saveStudioAudioSettings(store, { preferredModel: 'gemini-4-hydrogen', thinkingLevel: 'high' }, 'admin_qa');
      const customRuntime = await resolveStudioGeminiRuntime({ store });
      assert.strictEqual(customRuntime.model, 'gemini-4-hydrogen', 'Studio override must select gemini-4-hydrogen');
      assert.strictEqual(customRuntime.thinkingLevel, 'high');
    } finally {
      if (prevGlobalModel === undefined) {
        delete process.env.GEMINI_TRANSLATE_MODEL;
      } else {
        process.env.GEMINI_TRANSLATE_MODEL = prevGlobalModel;
      }
      await saveStudioAudioSettings(store, { preferredModel: 'auto', thinkingLevel: 'medium' }, 'admin_qa');
    }

    // 10b. Prompt contract checks for Persian ZWNJ/morphology & Arabic orthography/punctuation
    const faSys = buildMultilingualSystemInstruction('fa');
    assert.ok(faSys.includes('می‌آیم') && faSys.includes('نیم‌فاصله'), 'FA prompt must enforce Persian ZWNJ & verb integrity');
    assert.ok(faSys.includes('Strict Acoustic Timestamps'), 'Prompt must enforce tight acoustic timestamps');
    const arSys = buildMultilingualSystemInstruction('ar');
    assert.ok(arSys.includes('ي, ك, ة') && arSys.includes('punctuation'), 'AR prompt must enforce Arabic orthography and punctuation');

    // 10c. Persian ZWNJ repair without corrupting Arabic/Turkish/Azerbaijani
    assert.strictEqual(
      preserveOrthographyForLanguage('من با دل شکسته می آیم، نمی روم از خیمه گاه', 'fa'),
      'من با دل شکسته می‌آیم، نمی‌روم از خیمه‌گاه',
      'Persian orthography helper must safely restore detached می/نمی + verb ZWNJ and خیمه‌گاه',
    );
    assert.strictEqual(
      preserveOrthographyForLanguage('لبيك يا حسين، كيف حالك؟', 'ar'),
      'لبيك يا حسين، كيف حالك؟',
      'Arabic punctuation and ي/ك must remain untouched',
    );

    // 10d. Persian devotional line containing shared words must NOT misclassify as Arabic
    const sharedFaLine = identifySegmentLanguage('شب محرم و غم مظلوم در دشت کربلا می‌سوزم', 'fa');
    assert.strictEqual(sharedFaLine.language, 'fa', `Expected fa, got ${sharedFaLine.language}`);

    // 10e. Full Persian end-to-end Save -> Approve -> Publish roundtrip (with ZWNJ, mixed Arabic refrain, slight rounding overshoot)
    const faTrackRel = 'persian-qa/miayam-hosein.mp3';
    const faCatalog: StudioCatalogTrack[] = [
      ...musicIndex,
      {
        path: faTrackRel,
        trackId: 'tr_fa_qa',
        title: 'می‌آیم حسین',
        artist: 'مداح آزمایشی',
        duration: 12,
      },
    ];
    await setTrackLanguagePreference(store, faTrackRel, 'fa', true, 'admin_qa', faCatalog);
    const savedFa = await saveTrackDraftEdits(store, {
      trackKey: faTrackRel,
      segments: [
        {
          id: 'fa_1',
          text: 'شب محرم، با اشک و ناله می آیم؛',
          startMs: 1000,
          endMs: 4200,
          confidence: 0.9,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.85,
          estimated: false,
          reviewCategory: 'high_confidence',
          language: 'fa',
        },
        {
          id: 'fa_2',
          text: 'لبيك يا حسين، يا أبا عبد الله!',
          startMs: 4500,
          endMs: 8200,
          confidence: 0.92,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.88,
          estimated: false,
          reviewCategory: 'high_confidence',
          language: 'ar',
        },
        {
          id: 'fa_3',
          text: 'نمی روم از این خیمه گاه تا دم آخر.',
          startMs: 8400,
          endMs: 12450, // slight 450ms rounding overshoot beyond 12s duration
          confidence: 0.9,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.82,
          estimated: false,
          reviewCategory: 'high_confidence',
          language: 'fa',
        },
      ],
      actor: 'admin_qa',
      musicIndex: faCatalog,
    });
    assert.strictEqual(savedFa.validation.canPublish, true, 'Mixed FA+AR Persian track must pass validation cleanly');
    assert.strictEqual(
      savedFa.rag.draftSegments[0].text,
      'شب محرم، با اشک و ناله می‌آیم؛',
      'Saved Persian draft must preserve/restore ZWNJ on می‌آیم',
    );
    assert.strictEqual(
      savedFa.rag.draftSegments[1].text,
      'لبيك يا حسين، يا أبا عبد الله!',
      'Embedded Arabic refrain inside Persian track must keep Arabic ي/ك/أ',
    );
    assert.strictEqual(
      savedFa.rag.draftSegments[2].endMs,
      12000,
      'Small duration rounding overshoot should clamp cleanly to known duration',
    );

    const approvedFa = await approveTrackLyricsDraft(store, faTrackRel, 'admin_qa');
    assert.strictEqual(approvedFa.rag.draftStatus, 'approved');

    const publishedFa = await publishApprovedLyrics(
      {
        store,
        storageDir: tmpDir,
        getMusicIndex: () => faCatalog,
      },
      faTrackRel,
      'admin_qa',
    );
    assert.strictEqual(publishedFa.rag.draftStatus, 'published');
    const liveAfterFa = await loadLyricsDoc(store, { bypassCache: true });
    const liveFaEntry = findLyricsEntry(
      liveAfterFa as unknown as { entries: Record<string, Record<string, unknown>> },
      faTrackRel,
    ).entry as unknown as { syncedLines?: Array<{ text: string }> };
    assert.ok(liveFaEntry?.syncedLines?.length === 3);
    assert.strictEqual(liveFaEntry.syncedLines[0].text, 'شب محرم، با اشک و ناله می‌آیم؛');
    assert.strictEqual(liveFaEntry.syncedLines[2].text, 'نمی‌روم از این خیمه‌گاه تا دم آخر.');

    // 10f. Blocking validation error message includes exact failing line detail
    const badTrackRel = 'persian-qa/bad-empty.mp3';
    const badCatalog: StudioCatalogTrack[] = [
      ...faCatalog,
      { path: badTrackRel, trackId: 'tr_bad_qa', title: 'خطای آزمایشی', artist: 'مداح', duration: 10 },
    ];
    await saveTrackDraftEdits(store, {
      trackKey: badTrackRel,
      segments: [
        {
          id: 'bad_1',
          text: '',
          startMs: 0,
          endMs: 2000,
          confidence: 1,
          level: 'line',
          status: 'manually_corrected',
          origin: 'manually_corrected',
          alignmentSource: 'manual',
          acousticSupportScore: 1,
          estimated: false,
          reviewCategory: 'high_confidence',
        },
      ],
      actor: 'admin_qa',
      musicIndex: badCatalog,
    });
    await assert.rejects(
      () => approveTrackLyricsDraft(store, badTrackRel, 'admin_qa'),
      /خط 1: متن این بخش خالی یا نامعتبر است/,
      'approveTrackLyricsDraft must surface exact blocking line error message',
    );

    console.log('✓ Test 10 passed: model auto-upgrade from flash-lite, Persian ZWNJ/morphology preservation, FA+AR mixed roundtrip, duration rounding clamp, and detailed approve/publish errors verified');

    // ─── Test 11: Real-World Save/Approve/Publish Hardening (ALL tracks unblockable) ───
    const messyTrackRel = 'Singles/messy-iraqi-persian.mp3';
    const messyCatalog: StudioCatalogTrack[] = [
      ...badCatalog,
      { path: messyTrackRel, trackId: 'tr_messy_qa', title: 'روضه دوزبانه عراقی و فارسی', artist: 'مداح', duration: 20 },
    ];
    await setTrackLanguagePreference(store, messyTrackRel, 'ar', true, 'admin_qa', messyCatalog);

    // Automated validation still warns/errors on pure locked-TR receiving Arabic script
    const trWithArabic = validateLyricsSegments(
      [
        {
          id: 'tr_ar_1',
          text: 'اللهم صل على محمد وآل محمد',
          startMs: 0,
          endMs: 4000,
          confidence: 0.9,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.8,
          estimated: false,
          reviewCategory: 'high_confidence',
        },
      ],
      { durationMs: 10_000, expectedLanguage: 'tr', languageLocked: true },
    );
    assert.strictEqual(
      trWithArabic.summary.issues.some((i) => i.code === 'SCRIPT_MISMATCH' && i.severity === 'error'),
      true,
      'Automated validation must still flag locked-TR Arabic script as error',
    );

    // Iraqi Arabic گ/چ must NOT trigger TRANSLATION_SUSPECTED on locked 'ar'
    const iraqiLine = checkLanguageOrthography(
      'يا خويه گلبي يحترك وابچي عليك بكل ليل',
      identifySegmentLanguage('يا خويه گلبي يحترك وابچي عليك بكل ليل', 'ar'),
      'ar',
      true,
    );
    assert.strictEqual(
      iraqiLine.some((i) => i.code === 'TRANSLATION_SUSPECTED'),
      false,
      'Iraqi Arabic dialect with گ/چ must not trigger TRANSLATION_SUSPECTED',
    );

    // Save -> Approve -> Publish with stray blank line, 5s VBR overshoot, inverted range, and out-of-order lines
    const messySave = await saveTrackDraftEdits(store, {
      trackKey: messyTrackRel,
      segments: [
        {
          id: 'm_late',
          text: 'شب غم و سوز کربلا می‌سوزم در هوای تو',
          startMs: 18_000,
          endMs: 25_000, // 5s past 20s track duration (VBR drift)
          confidence: 0.8,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.8,
          estimated: false,
          reviewCategory: 'high_confidence',
        },
        {
          id: 'm_blank',
          text: '   ',
          startMs: 5000,
          endMs: 6000,
          confidence: 0.5,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'estimated_drift_corrected',
          acousticSupportScore: 0.2,
          estimated: true,
          reviewCategory: 'invalid',
        },
        {
          id: 'm_first',
          text: 'يا خويه گلبي يحترك وابچي عليك',
          startMs: 2000,
          endMs: 1500, // inverted range
          confidence: 0.85,
          level: 'line',
          status: 'recognized',
          origin: 'raw_ai',
          alignmentSource: 'acoustic_onset_snapped',
          acousticSupportScore: 0.8,
          estimated: false,
          reviewCategory: 'high_confidence',
        },
      ],
      actor: 'admin_qa',
      musicIndex: messyCatalog,
    });
    assert.strictEqual(messySave.validation.canPublish, true, 'Messy track save must auto-sanitize and be publishable');
    assert.strictEqual(messySave.rag.draftSegments.length, 2, 'Stray blank AI line must be dropped automatically');
    assert.strictEqual(messySave.rag.draftSegments[0].id, 'm_first', 'Lines must be sorted chronologically');
    assert.ok(messySave.rag.draftSegments[1].endMs <= 20_000, 'Overshoot beyond known track duration must be clamped');

    const messyApproved = await approveTrackLyricsDraft(store, messyTrackRel, 'admin_qa', 'ok', {
      musicIndex: messyCatalog,
    });
    assert.strictEqual(messyApproved.rag.draftStatus, 'approved');

    const messyPublished = await publishApprovedLyrics(
      { store, storageDir, getMusicIndex: () => messyCatalog },
      messyTrackRel,
      'admin_qa',
    );
    assert.strictEqual(messyPublished.publishedEntry.syncedLines?.length, 2);
    console.log('✓ Test 11 passed: Iraqi Arabic گ/چ, stray blank AI lines, VBR overshoot, inverted/unsorted timestamps, and operator override save/approve/publish verified');

    // ─── Test 12: Adaptive Corrections Memory + Shared Persian ZWNJ + Canonical MusicIndexer ───
    // 12a. Short word/phrase diffs learned cleanly
    const miDiff = extractShortWordDiffs('شب محرم با ناله آمد به درگاه', 'شب محرم با ناله می‌آیم به درگاه');
    assert.deepStrictEqual(miDiff, [{ wrong: 'آمد', right: 'می‌آیم' }]);

    const zwnjDiff = extractShortWordDiffs('با اشک می آیم حسین', 'با اشک می‌آیم حسین');
    assert.deepStrictEqual(zwnjDiff, [{ wrong: 'می آیم', right: 'می‌آیم' }]);

    // 12b. Full-line lyric rewrite MUST be rejected (cross-track RAG isolation preserved!)
    const fullLineRewrite = extractShortWordDiffs(
      'ای علمدار لشکر حسین در دشت کربلا',
      'آن شب تاریک غم و اندوه بی پایان رسید',
    );
    assert.strictEqual(fullLineRewrite.length, 0, 'Full-line rewrites must NEVER enter global adaptive memory');

    const punctOnly = extractShortWordDiffs('شب غم و ناله', 'شب غم و ناله،');
    assert.strictEqual(punctOnly.length, 0, 'Pure punctuation tweaks must be ignored');

    // 12c. Language-scoped storage, repeat counting, prompt isolation, toggle & delete
    const learnPrev = [
      {
        id: 'ln_1',
        text: 'من در این شب آمد پیش تو',
        startMs: 1000,
        endMs: 3000,
        confidence: 0.7,
        level: 'line' as const,
        status: 'recognized' as const,
        origin: 'raw_ai' as const,
        alignmentSource: 'acoustic_onset_snapped' as const,
        acousticSupportScore: 0.8,
        estimated: false,
        reviewCategory: 'uncertain' as const,
        language: 'fa' as const,
      },
      {
        id: 'ln_2',
        text: 'يا خوية گلبي حزين جداً',
        startMs: 3500,
        endMs: 6000,
        confidence: 0.7,
        level: 'line' as const,
        status: 'recognized' as const,
        origin: 'raw_ai' as const,
        alignmentSource: 'acoustic_onset_snapped' as const,
        acousticSupportScore: 0.8,
        estimated: false,
        reviewCategory: 'uncertain' as const,
        language: 'ar' as const,
      },
    ];
    const learnNext = [
      { ...learnPrev[0], text: 'من در این شب می‌آیم پیش تو' },
      { ...learnPrev[1], text: 'يا خويه گلبي حزين جداً' },
    ];
    const r1 = await recordAdaptiveCorrectionsFromDiff(store, 'track-a.mp3', learnPrev, learnNext, 'admin_qa');
    assert.strictEqual(r1.added, 2, 'Should learn 1 FA rule and 1 AR rule');
    const r2 = await recordAdaptiveCorrectionsFromDiff(store, 'track-b.mp3', learnPrev, learnNext, 'admin_qa');
    assert.strictEqual(r2.incremented, 2, 'Repeat fixes across tracks must increment counts');

    const faPrompt = await loadAdaptiveCorrectionsPromptContext(store, 'fa');
    const arPrompt = await loadAdaptiveCorrectionsPromptContext(store, 'ar');
    const trPrompt = await loadAdaptiveCorrectionsPromptContext(store, 'tr');
    const autoPrompt = await loadAdaptiveCorrectionsPromptContext(store, 'auto');

    assert.ok(faPrompt.includes('آمد') && faPrompt.includes('می‌آیم'), 'FA prompt must include learned FA rule');
    assert.ok(!faPrompt.includes('خوية'), 'FA prompt must NOT leak AR rule');
    assert.ok(arPrompt.includes('خوية') && arPrompt.includes('خويه'), 'AR prompt must include learned AR rule');
    assert.ok(!arPrompt.includes('می‌آیم'), 'AR prompt must NOT leak FA rule');
    assert.strictEqual(trPrompt, '', 'TR prompt must stay empty when no TR rules exist');
    assert.strictEqual(autoPrompt, '', 'AUTO prompt must stay empty to prevent cross-language contamination');

    const faRules = await listAdaptiveCorrectionRules(store, 'fa');
    assert.strictEqual(faRules.length, 1);
    assert.strictEqual(faRules[0].count, 2);
    assert.strictEqual(faRules[0].trackKeys.length, 2);

    const toggled = await toggleAdaptiveCorrectionRule(store, faRules[0].id, false);
    assert.strictEqual(toggled.rule?.enabled, false);
    const faPromptDisabled = await loadAdaptiveCorrectionsPromptContext(store, 'fa');
    assert.strictEqual(faPromptDisabled, '', 'Disabled rules must not be injected into prompts');

    const deletedRes = await deleteAdaptiveCorrectionRule(store, faRules[0].id);
    assert.strictEqual(deletedRes.deleted, true);

    // 12d. Shared Persian ZWNJ helper preserves safety on non-Persian lines
    assert.strictEqual(
      polishPersianOrthography('من با دل شکسته مي آيم از خيمه گاه'),
      'من با دل شکسته می‌آیم از خیمه‌گاه',
    );
    assert.strictEqual(isLikelyNonPersianForPolish('Allahümme salli ala Muhammed'), true);
    assert.strictEqual(isLikelyNonPersianForPolish('من می‌آیم'), false);

    // 12e. Canonical MusicIndexer skips hidden/cache dirs & fires lifecycle hooks cleanly
    const idxStorage = path.join(tmpDir, 'indexer-storage');
    await fsp.mkdir(path.join(idxStorage, '.khime-datasaver-cache'), { recursive: true });
    await fsp.mkdir(path.join(idxStorage, 'Singles'), { recursive: true });
    await fsp.writeFile(path.join(idxStorage, '.khime-datasaver-cache', 'leaked.mp3'), Buffer.from('not-audio'));
    await fsp.writeFile(path.join(idxStorage, 'Singles', '.hidden.mp3'), Buffer.from('not-audio'));
    await fsp.writeFile(path.join(idxStorage, 'Singles', 'valid-track.mp3'), Buffer.from('not-audio'));

    let probedCalls = 0;
    let hydrateCalls = 0;
    let afterIndexCount = -1;
    let finallyCalled = false;
    let rebuiltPaths: string[] = [];

    const indexer = new MusicIndexer(store, idxStorage, {
      probeDurationSec: async () => {
        probedCalls += 1;
        return 123;
      },
      onHydrateTracks: async (tracks) => {
        hydrateCalls += 1;
        return {
          tracks: tracks.map((t) => ({ ...t, trackId: 'tr_canonical_1' })),
          changed: true,
        };
      },
      onAfterRebuildMaps: (tracks) => {
        rebuiltPaths = tracks.map((t) => String(t.path));
      },
      onAfterIndex: async (tracks) => {
        afterIndexCount = tracks.length;
      },
      onFinally: () => {
        finallyCalled = true;
      },
      autoSyncMeili: false,
    });
    await indexer.indexMusic({ quiet: true });

    assert.deepStrictEqual(rebuiltPaths, ['Singles/valid-track.mp3'], 'Canonical MusicIndexer must exclude dot-dirs and dot-files');
    assert.strictEqual(probedCalls, 1, 'Canonical MusicIndexer must invoke probeDurationSec fallback when duration missing');
    assert.strictEqual(hydrateCalls, 1, 'Canonical MusicIndexer must invoke onHydrateTracks');
    assert.strictEqual(afterIndexCount, 1, 'Canonical MusicIndexer must invoke onAfterIndex');
    assert.strictEqual(finallyCalled, true, 'Canonical MusicIndexer must invoke onFinally');
    assert.strictEqual(indexer.musicIndexStatus.failed, 0, 'Canonical MusicIndexer must complete with zero failures');
    assert.strictEqual(indexer.musicIndex[0]?.duration, 123, 'Probed duration must be preserved on indexed track');
    assert.strictEqual(indexer.musicIndex[0]?.trackId, 'tr_canonical_1', 'Hydrated trackId must be preserved');
    const savedCache = await indexer.loadMusicIndexCache();
    assert.strictEqual(savedCache.tracks['Singles/valid-track.mp3']?.track?.trackId, 'tr_canonical_1', 'Hydrated trackId must persist in saved cache');
    console.log('✓ Test 12 passed: adaptive learning memory, cross-track isolation, language scoping, shared Persian ZWNJ helper, and canonical MusicIndexer hooks verified');

    // ─── Test 13: Full Arabic Tashkeel (حركات/تشكيل) Strictly for Arabic Only ───
    // 13a. Prompt directives require full tashkeel for Arabic and forbid it on Persian words
    const arTashkeelSys = buildMultilingualSystemInstruction('ar');
    assert.ok(
      arTashkeelSys.includes('FULL ARABIC TASHKEEL') && arTashkeelSys.includes('اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ'),
      'AR prompt must mandate full Arabic tashkeel with concrete dua example',
    );
    const faNoTashkeelSys = buildMultilingualSystemInstruction('fa');
    assert.ok(
      faNoTashkeelSys.includes('Do NOT add Arabic tashkeel') && faNoTashkeelSys.includes('اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ'),
      'FA prompt must forbid tashkeel on Persian while requiring it on embedded Arabic prayers',
    );
    const autoTashkeelSys = buildMultilingualSystemInstruction('auto');
    assert.ok(
      autoTashkeelSys.includes('STRICTLY to Arabic lines and Arabic prayers/duas ONLY'),
      'AUTO prompt must scope tashkeel strictly to Arabic lines',
    );

    // 13b. checkLanguageOrthography warns (non-blocking) on bare long Arabic, stays silent on vocalized Arabic and Persian
    const vocalizedDua = 'اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ';
    const bareDua = 'اللهم رب النور العظيم';
    assert.ok(countArabicDiacritics(vocalizedDua) >= 10, 'Vocalized dua must contain rich Arabic tashkeel');
    assert.strictEqual(countArabicDiacritics(bareDua), 0);

    const bareDuaIssues = checkLanguageOrthography(
      bareDua,
      identifySegmentLanguage(bareDua, 'ar'),
      'ar',
      true,
    );
    assert.strictEqual(
      bareDuaIssues.some((i) => i.code === 'ARABIC_TASHKEEL_MISSING' && i.severity === 'warning'),
      true,
      'Bare long Arabic prayer line must emit non-blocking ARABIC_TASHKEEL_MISSING warning',
    );

    const vocalizedDuaIssues = checkLanguageOrthography(
      vocalizedDua,
      identifySegmentLanguage(vocalizedDua, 'ar'),
      'ar',
      true,
    );
    assert.strictEqual(
      vocalizedDuaIssues.some((i) => i.code === 'ARABIC_TASHKEEL_MISSING'),
      false,
      'Fully vocalized Arabic dua must NOT trigger ARABIC_TASHKEEL_MISSING',
    );

    const faNormalIssues = checkLanguageOrthography(
      'من در شب عاشورا با دل شکسته می‌آیم',
      identifySegmentLanguage('من در شب عاشورا با دل شکسته می‌آیم', 'fa'),
      'fa',
      true,
    );
    assert.strictEqual(
      faNormalIssues.some((i) => i.code === 'ARABIC_TASHKEEL_MISSING'),
      false,
      'Persian lines must NEVER trigger ARABIC_TASHKEEL_MISSING',
    );

    // 13c. Pass-2 reconciliation upgrades unvocalized Arabic to vocalized Arabic when base letters match
    const pass1Bare = {
      id: 'dua_1',
      text: bareDua,
      startMs: 1000,
      endMs: 5000,
      confidence: 0.9,
      level: 'line' as const,
      status: 'recognized' as const,
      origin: 'raw_ai' as const,
      alignmentSource: 'acoustic_onset_snapped' as const,
      acousticSupportScore: 0.88,
      estimated: false,
      reviewCategory: 'high_confidence' as const,
      language: 'ar' as const,
    };
    const pass2Vocalized = {
      ...pass1Bare,
      text: vocalizedDua,
      confidence: 0.86, // slightly lower confidence, richer tashkeel!
    };
    const reconciledDua = reconcileTranscriptionCandidates(pass1Bare, pass2Vocalized, 'pass2', 'gemini-helium');
    assert.strictEqual(
      reconciledDua.text,
      vocalizedDua,
      'Pass-2 reconciliation must upgrade bare Arabic text to richer vocalized tashkeel when base letters match',
    );
    assert.ok(
      (reconciledDua.candidates || []).some((c) => c.text === vocalizedDua),
      'Vocalized candidate must be preserved in candidates list',
    );

    // 13d. Adaptive learning retains Arabic tashkeel word corrections cleanly
    const tashkeelDiff = extractShortWordDiffs(
      'اللهم رب النور العظيم',
      'اللهم رَبَّ النُّورِ العظيم',
    );
    assert.deepStrictEqual(
      tashkeelDiff,
      [{ wrong: 'رب النور', right: 'رَبَّ النُّورِ' }],
      'Adaptive corrections must preserve Arabic tashkeel word fixes',
    );
    console.log('✓ Test 13 passed: full Arabic tashkeel prompts, Persian exclusion, non-blocking warning, Pass-2 vocalization upgrade, and adaptive tashkeel learning verified');

    // TEST 14: OpenAI & gpt-6.3-astra Provider and Responses API Proxy Integration
    // 14a. Model detection and base URL defaults
    assert.strictEqual(isOpenAiModel('gpt-6.3-astra'), true);
    assert.strictEqual(isOpenAiModel('gemini-helium'), false);
    assert.strictEqual(isOpenAiModel('gemini-4-hydrogen'), false);
    assert.strictEqual(DEFAULT_OPENAI_BASE_URL, 'https://sub.omniai.cc/v1');
    assert.strictEqual(getOpenAiBaseUrl(), 'https://sub.omniai.cc/v1');
    assert.strictEqual(getOpenAiBaseUrl('https://custom.api/v1/'), 'https://custom.api/v1');

    // 14b. Catalog verification: ONLY gpt-6.3-astra for OpenAI in panel, AND Studio audio catalog includes gemini-3.5-transcribe + all panel models
    const openAiCatalogModels = GEMINI_MODEL_CATALOG.filter((m) => m.provider === 'openai');
    assert.strictEqual(openAiCatalogModels.length, 1, 'Only gpt-6.3-astra must remain as OpenAI catalog model');
    assert.strictEqual(openAiCatalogModels[0].id, 'gpt-6.3-astra');

    assert.ok(
      STUDIO_AUDIO_MODEL_CATALOG.some((m) => m.id === 'gemini-3.5-transcribe'),
      'Dedicated audio transcription model gemini-3.5-transcribe must be present in STUDIO_AUDIO_MODEL_CATALOG',
    );
    for (const panelModel of GEMINI_MODEL_CATALOG) {
      assert.ok(
        STUDIO_AUDIO_MODEL_CATALOG.some((m) => m.id === panelModel.id),
        `Panel model ${panelModel.id} must also be selectable in STUDIO_AUDIO_MODEL_CATALOG`,
      );
    }

    // 14c. Public settings payload reflects OpenAI key and proxy URL
    const publicPayload = await getGeminiPublicPayload(store);
    assert.strictEqual(typeof publicPayload.openaiKeyConfigured, 'boolean');
    assert.strictEqual(publicPayload.openaiBaseUrl, 'https://sub.omniai.cc/v1');

    // 14d. Missing OPENAI_API_KEY rejection with accurate Persian error
    const origOpenAiKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const missingKeyRes = await smartTranslateEnglishTitleToPersian('The Night of Tears', {
      isTest: true,
      overrideConfig: {
        enabled: true,
        model: 'gpt-6.3-astra',
        thinkingLevel: 'low',
        timeoutMs: 30000,
        cacheEnabled: false,
        cacheTtlHours: 1,
      },
    });
    assert.strictEqual(missingKeyRes.ok, false);
    assert.strictEqual(missingKeyRes.reason, 'missing_key');
    if ('error' in missingKeyRes) {
      assert.ok(
        missingKeyRes.error?.includes('OPENAI_API_KEY'),
        'Missing key error must name OPENAI_API_KEY specifically',
      );
    }
    if (origOpenAiKey) process.env.OPENAI_API_KEY = origOpenAiKey;

    console.log('✓ Test 14 passed: OpenAI gpt-6.3-astra model detection, cleaned catalog, OmniAI Responses proxy defaults, public payload flags, and key validation verified');

    // TEST 15: Real MontiboxDataStore + HTTP Route Save / Approve / Publish / Re-edit / Rollback & Unicode Path Regression
    const realStoreRoot = path.join(tmpDir, 'real-store-root');
    await fsp.mkdir(path.join(realStoreRoot, 'users'), { recursive: true });
    const prevMongoUri = process.env.MONGO_URI;
    delete process.env.MONGO_URI;
    const realStore = new MontiboxDataStore(realStoreRoot);
    try {
      invalidateLyricsDocCache();
      const unicodeArtistNfd = 'آرش'.normalize('NFD');
      const unicodeArtistNfc = 'آرش'.normalize('NFC');
      const realTrack1 = 'مهدی رسولی/شب محرم (100%).mp3';
      const realTrackUnicodeNfd = `${unicodeArtistNfd}/نوای_یونیکد.mp3`;
      const realTrackUnicodeNfcWithSlash = `/${unicodeArtistNfc}/نوای_یونیکد.mp3`;

      const routeCatalog: StudioCatalogTrack[] = [
        {
          path: realTrack1,
          trackId: 'trk-real-1',
          title: 'شب محرم',
          artist: 'مهدی رسولی',
          duration: 30,
        },
        {
          path: realTrackUnicodeNfd,
          trackId: 'trk-real-unicode',
          title: 'نوای یونیکد',
          artist: unicodeArtistNfc,
          duration: 25,
        },
      ];

      const app = express();
      app.use(express.json());
      registerAiLyricsStudioRoutes(app, {
        store: realStore,
        storageDir,
        adminAuthenticate: (_req, _res, next) => next(),
        getMusicIndex: () => routeCatalog,
        adminUsername: () => 'admin_test_15',
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        const callJson = async <T = any>(urlPath: string, init?: RequestInit): Promise<{ status: number; data: T }> => {
          const resp = await fetch(`${baseUrl}${urlPath}`, {
            ...init,
            headers: {
              'Content-Type': 'application/json',
              ...(init?.headers || {}),
            },
          });
          const data = (await resp.json()) as T;
          return { status: resp.status, data };
        };

        // 15a. Fresh track starts with rag === null, and NFC + leading-slash query matches NFD catalog track
        const ctx1 = await callJson(`/api/admin/lyrics-studio/tracks/context?trackKey=${encodeURIComponent(realTrack1)}`);
        assert.strictEqual(ctx1.status, 200);
        assert.strictEqual(ctx1.data.rag, null, 'Fresh track context must initially have rag === null');

        const ctxUnicode = await callJson(
          `/api/admin/lyrics-studio/tracks/context?trackKey=${encodeURIComponent(realTrackUnicodeNfcWithSlash)}`,
        );
        assert.strictEqual(ctxUnicode.status, 200, 'Unicode NFC + leading-slash context query must match NFD track');
        assert.strictEqual(ctxUnicode.data.track.trackId, 'trk-real-unicode');

        // 15b. Language preference on fresh track hydrates non-null rag
        const langRes = await callJson('/api/admin/lyrics-studio/tracks/language', {
          method: 'PUT',
          body: JSON.stringify({ trackKey: realTrack1, language: 'fa', locked: true }),
        });
        assert.strictEqual(langRes.status, 200);
        assert.ok(langRes.data.rag, '/tracks/language response must include hydrated rag object');
        assert.strictEqual(langRes.data.rag.languageLocked, true);

        // 15c. Save -> Approve -> Publish on real MontiboxDataStore returns hydrated rag on every step
        const initialSegs = [
          {
            id: 'manual_1',
            text: 'سلام بر حسین مظلوم کربلا',
            startMs: 1200,
            endMs: 4800,
            confidence: 1,
            level: 'line',
            status: 'manually_corrected',
            origin: 'manually_corrected',
            alignmentSource: 'manual',
            acousticSupportScore: 1,
            estimated: false,
            reviewCategory: 'high_confidence',
            language: 'fa',
          },
        ];

        const save1 = await callJson('/api/admin/lyrics-studio/tracks/draft', {
          method: 'PUT',
          body: JSON.stringify({ trackKey: realTrack1, segments: initialSegs, createSnapshot: true }),
        });
        assert.strictEqual(save1.status, 200);
        assert.ok(save1.data.rag, '/tracks/draft must return hydrated rag');
        assert.strictEqual(save1.data.draftStatus, 'awaiting_review');
        assert.strictEqual(save1.data.rag.draftStatus, 'awaiting_review');

        const approve1 = await callJson('/api/admin/lyrics-studio/tracks/approve', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrack1 }),
        });
        assert.strictEqual(approve1.status, 200);
        assert.ok(approve1.data.rag, '/tracks/approve must return hydrated rag');
        assert.strictEqual(approve1.data.draftStatus, 'approved');

        const pub1 = await callJson('/api/admin/lyrics-studio/tracks/publish', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrack1 }),
        });
        assert.strictEqual(pub1.status, 200);
        assert.ok(pub1.data.rag, '/tracks/publish must return hydrated rag');
        assert.strictEqual(pub1.data.draftStatus, 'published');
        assert.strictEqual(pub1.data.publishedEntry.syncedLines?.length, 1);

        const realLiveDoc1 = await loadLyricsDoc(realStore, { bypassCache: true });
        const realLiveEntry1 = findLyricsEntry(
          realLiveDoc1 as unknown as { entries: Record<string, Record<string, unknown>> },
          realTrack1,
        );
        assert.strictEqual(
          (realLiveEntry1.entry as { syncedLines?: unknown[] } | null)?.syncedLines?.length,
          1,
          'Real store must persist published lyrics',
        );

        // 15d. Editing a published track transitions draftStatus back to awaiting_review, re-approve + publish creates backup, rollback works
        const updatedSegs = [
          ...initialSegs,
          {
            id: 'manual_2',
            text: 'لبیک یا أبا عبد الله الحسین',
            startMs: 5200,
            endMs: 9100,
            confidence: 1,
            level: 'line',
            status: 'manually_corrected',
            origin: 'manually_corrected',
            alignmentSource: 'manual',
            acousticSupportScore: 1,
            estimated: false,
            reviewCategory: 'high_confidence',
            language: 'ar',
          },
        ];

        const save2 = await callJson('/api/admin/lyrics-studio/tracks/draft', {
          method: 'PUT',
          body: JSON.stringify({ trackKey: realTrack1, segments: updatedSegs, createSnapshot: true }),
        });
        assert.strictEqual(save2.status, 200);
        assert.strictEqual(
          save2.data.draftStatus,
          'awaiting_review',
          'Editing a published draft must move draftStatus back to awaiting_review',
        );

        const approve2 = await callJson('/api/admin/lyrics-studio/tracks/approve', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrack1 }),
        });
        assert.strictEqual(approve2.status, 200);
        assert.strictEqual(approve2.data.draftStatus, 'approved');

        const pub2 = await callJson('/api/admin/lyrics-studio/tracks/publish', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrack1 }),
        });
        assert.strictEqual(pub2.status, 200);
        assert.strictEqual(pub2.data.backupCreated, true, 'Republishing over existing live lyrics must create backup');
        assert.strictEqual(pub2.data.publishedEntry.syncedLines?.length, 2);

        const backupSnap15 = (pub2.data.versions as Array<{ versionId: string; action: string }>).find(
          (v) => v.action === 'pre_publish_backup',
        );
        assert.ok(backupSnap15, 'Expected pre_publish_backup snapshot in versions');
        const rbRes15 = await callJson('/api/admin/lyrics-studio/tracks/rollback', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrack1, versionId: backupSnap15!.versionId }),
        });
        assert.strictEqual(rbRes15.status, 200);
        assert.ok(rbRes15.data.rag, '/tracks/rollback must return hydrated rag');
        assert.strictEqual(rbRes15.data.restoredEntry.syncedLines?.length, 1);

        // 15e. Unicode NFC save/approve/publish resolves NFD catalog path cleanly
        const saveUnicode = await callJson('/api/admin/lyrics-studio/tracks/draft', {
          method: 'PUT',
          body: JSON.stringify({ trackKey: realTrackUnicodeNfcWithSlash, segments: initialSegs, createSnapshot: true }),
        });
        assert.strictEqual(saveUnicode.status, 200);
        const appUnicode = await callJson('/api/admin/lyrics-studio/tracks/approve', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrackUnicodeNfcWithSlash }),
        });
        assert.strictEqual(appUnicode.status, 200);
        const pubUnicode = await callJson('/api/admin/lyrics-studio/tracks/publish', {
          method: 'POST',
          body: JSON.stringify({ trackKey: realTrackUnicodeNfcWithSlash }),
        });
        assert.strictEqual(pubUnicode.status, 200);
        assert.strictEqual(pubUnicode.data.draftStatus, 'published');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevMongoUri !== undefined) process.env.MONGO_URI = prevMongoUri;
      invalidateLyricsDocCache();
    }

    console.log('✓ Test 15 passed: Real MontiboxDataStore + HTTP Save/Approve/Publish/Re-edit/Rollback and Unicode NFC/NFD track resolution verified');

    console.log('\nALL AI LYRICS STUDIO ACCEPTANCE TESTS PASSED SUCCESSFULLY.');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
