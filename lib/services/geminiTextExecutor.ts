import { GoogleGenAI } from '@google/genai';
import {
  isRateLimitError,
  recordGeminiRateLimitHit,
  recordGeminiRateLimitSuccess,
  scheduleGeminiSlot,
} from './aiLyrics/geminiRateLimiter';
import {
  normalizeThinkingLevelForModel,
  type GeminiThinkingLevel,
} from './geminiSettings';

export const GEMINI_FREE_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export type GeminiTextTaskKind = 'translation' | 'bilingual_audit' | 'assistant';

/**
 * Safely extracts text from a @google/genai Interactions API response,
 * supporting both `interaction.output_text` and nested `steps[].content[]` text blocks.
 */
export function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const rec = interaction as {
    output_text?: string | null;
    text?: string | null;
    steps?: Array<{
      role?: string;
      type?: string;
      content?: string | Array<{ type?: string; text?: string | null }>;
      output?: Array<{ type?: string; text?: string | null }>;
    }>;
    outputs?: Array<{ type?: string; text?: string | null }>;
    candidates?: Array<{ content?: { parts?: Array<{ text?: string | null }> } }>;
  };

  if (typeof rec.output_text === 'string' && rec.output_text.trim()) {
    return rec.output_text.trim();
  }
  if (typeof rec.text === 'string' && rec.text.trim()) {
    return rec.text.trim();
  }

  const collected: string[] = [];
  if (Array.isArray(rec.outputs)) {
    for (const out of rec.outputs) {
      if (out && typeof out.text === 'string' && out.text.trim()) {
        collected.push(out.text.trim());
      }
    }
  }
  if (collected.length > 0) return collected.join('\n').trim();

  if (Array.isArray(rec.steps)) {
    for (const step of rec.steps) {
      if (!step) continue;
      if (step.role && step.role !== 'model' && step.type !== 'model_output') continue;
      if (typeof step.content === 'string' && step.content.trim()) {
        collected.push(step.content.trim());
      } else if (Array.isArray(step.content)) {
        for (const blk of step.content) {
          if (blk && (blk.type === 'text' || !blk.type) && typeof blk.text === 'string' && blk.text.trim()) {
            collected.push(blk.text.trim());
          }
        }
      }
      if (Array.isArray(step.output)) {
        for (const blk of step.output) {
          if (blk && typeof blk.text === 'string' && blk.text.trim()) {
            collected.push(blk.text.trim());
          }
        }
      }
    }
  }
  if (collected.length > 0) return collected.join('\n').trim();

  if (Array.isArray(rec.candidates)) {
    for (const c of rec.candidates) {
      const parts = c?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const p of parts) {
        if (p && typeof p.text === 'string' && p.text.trim()) {
          collected.push(p.text.trim());
        }
      }
    }
  }
  return collected.join('\n').trim();
}

/**
 * Strips optional markdown code fences and parses the first JSON object/array from model output.
 */
export function extractInteractionJson<T = Record<string, unknown>>(interactionOrText: unknown): T {
  const raw = typeof interactionOrText === 'string'
    ? interactionOrText.trim()
    : extractInteractionText(interactionOrText);
  if (!raw) {
    throw new Error('پاسخ خالی از مدل هوش مصنوعی دریافت شد.');
  }

  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : raw;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      return JSON.parse(candidate.slice(objStart, objEnd + 1)) as T;
    }
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      return JSON.parse(candidate.slice(arrStart, arrEnd + 1)) as T;
    }
    throw new Error('ساختار JSON دریافتی از مدل نامعتبر است.');
  }
}

let heliumCooldownUntilMs = 0;
let heliumConsecutive429s = 0;

/**
 * Concise, high-signal multilingual precision overlay specifically tuned for
 * `gemini-3.5-flash-lite` so it achieves flagship-level accuracy across
 * Persian (fa), Arabic (ar), Turkish (tr), Azerbaijani (az), and English (en)
 * without rushing, hallucinating, or breaking script rules.
 */
export function buildFlashLiteTextPrecisionOverlay(task: GeminiTextTaskKind): string {
  const sharedRules = [
    '',
    'FLASH-LITE MULTILINGUAL PRECISION PROTOCOL (USE FULL INTERNAL REASONING — DO NOT RUSH):',
    '1. LANGUAGE DETECTION ORDER: First check if the text is Persian (fa), Arabic (ar), Azerbaijani (az), Turkish (tr), or Finglish/romanized form of those languages — ONLY treat Latin text as English if it is unmistakably genuine English.',
    '2. PERSIAN (`fa`): Use Persian letters `ی` and `ک` ONLY (never Arabic `ي`/`ك`). Apply standard ZWNJ half-space (`می‌آیم`, `می‌شود`, `نمی‌دانم`, `شب‌های`, `اشک‌های`, `بی‌قرار`, `عاشقانهٔ`). NEVER place Arabic harakat/tashkeel on Persian words. Keep phrasing dignified, natural, and idiomatic — never literal word-for-word.',
    '3. ARABIC (`ar`) & DUAS/PRAYERS: When preserving or restoring distinctly Arabic verses, prayers, or duas, use Arabic script (`ي ك ة ى أ إ ؤ ئ ء`) with COMPLETE accurate tashkeel (`َ ِ ُ ْ ّ ً ٍ ٌ ٰ` and combined shadda+vowel `َّ ِّ ُّ ّٰ`), e.g. `اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ`, `بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ`, `السَّلَامُ عَلَيْكَ يَا أَبَا عَبْدِ اللَّهِ`. Do NOT apply Arabic tashkeel to ordinary Persian titles or sentences.',
    '4. AZERBAIJANI (`az`) vs TURKISH (`tr`): Distinguish Azerbaijani (`ə/q/x`: `mən, sən, deyil, üçün, qədər, ürək, ağlaram, qardaş, Hüseyn`) from Turkish (`e/k/h`: `ben, sen, değil, için, kadar, yürek, ağlarım`). When restoring romanized TR/AZ into Persian script for Khime titles, map diacritics accurately (`ş→ش، ç→چ، ğ→غ/گ، ı→ی، ö/ü→و/ؤ، ə→ا/ه، x→خ، q→ق، c→ج`) and keep the original poetic words instead of paraphrasing them away.',
    '5. PROPER RELIGIOUS NAMES: Keep canonical spellings consistent (`حسین / Imam Hussain`, `ابوالفضل العباس / Abolfazl`, `زینب / Zainab`, `کربلا / Karbala`, `عاشورا / Ashura`, `اربعین / Arbaeen`, `مهدی / Mahdi`, `فاطمه / Fatimah`, `علی / Ali`, `شام / Sham`).',
  ];

  if (task === 'translation') {
    sharedRules.push(
      '6. FINAL CHECK: Output ONLY the single clean Persian-script title line (or properly vocalized Arabic dua if the entire source is unmistakably an Arabic prayer/dua title). Zero quotes, zero labels, zero explanations.',
    );
  } else if (task === 'bilingual_audit') {
    sharedRules.push(
      '6. FINAL CHECK: Verify every JSON item id matches input exactly, flag unrelated filename/channel/noise English titles as `fake_or_mismatch` (`isExistingEnFake: true`), and keep `reason` concise in Persian (under 15 words).',
    );
  } else {
    sharedRules.push(
      '6. FINAL CHECK: Return strictly valid JSON matching the schema with factual, non-fabricated Persian analysis.',
    );
  }

  return sharedRules.join('\n');
}

export function isHeliumModel(model: string): boolean {
  return String(model || '').trim().toLowerCase().includes('helium');
}

export function isHeliumInCooldown(): boolean {
  return Date.now() < heliumCooldownUntilMs;
}

export function getHeliumCooldownRemainingMs(): number {
  return Math.max(0, heliumCooldownUntilMs - Date.now());
}

export function resetHeliumCooldownForTests(): void {
  heliumCooldownUntilMs = 0;
  heliumConsecutive429s = 0;
}

function recordHelium429(): number {
  heliumConsecutive429s += 1;
  // Progressive cooldown: 60s -> 120s -> 240s -> max 5 minutes so free-tier quota resets cleanly
  const cooldownMs = Math.min(300_000, 60_000 * Math.pow(2, Math.min(2, heliumConsecutive429s - 1)));
  heliumCooldownUntilMs = Date.now() + cooldownMs;
  return cooldownMs;
}

function recordHeliumSuccess(): void {
  heliumConsecutive429s = 0;
  heliumCooldownUntilMs = 0;
}

/**
 * Selects the optimal primary model & thinking level for a Gemini text task,
 * bypassing Helium automatically while it is in a 429 cooldown window.
 */
export function resolveEffectiveTextModelAndThinking(
  requestedModel: string,
  requestedThinking: GeminiThinkingLevel,
): { model: string; thinkingLevel: GeminiThinkingLevel; bypassedHeliumCooldown: boolean } {
  const clean = String(requestedModel || '').trim() || GEMINI_FREE_FALLBACK_MODEL;
  let model = clean;
  let bypassedHeliumCooldown = false;

  if (isHeliumModel(clean) && isHeliumInCooldown()) {
    model = GEMINI_FREE_FALLBACK_MODEL;
    bypassedHeliumCooldown = true;
  }

  const isFlashLite = model.toLowerCase().includes('flash-lite');
  const rawThinking: GeminiThinkingLevel = isFlashLite
    ? requestedThinking === 'minimal' || requestedThinking === 'low'
      ? 'high'
      : requestedThinking
    : requestedThinking;

  return {
    model,
    thinkingLevel: normalizeThinkingLevelForModel(model, rawThinking),
    bypassedHeliumCooldown,
  };
}

export async function executeGeminiInteractionWithFallback(opts: {
  apiKey: string;
  requestedModel: string;
  requestedThinking: GeminiThinkingLevel;
  timeoutMs: number;
  systemInstruction: string;
  input: string | Array<Record<string, unknown>>;
  responseFormat?: Record<string, unknown>;
  taskKind: GeminiTextTaskKind;
  signal?: AbortSignal;
}): Promise<{
  interaction: unknown;
  modelUsed: string;
  thinkingLevelUsed: GeminiThinkingLevel;
  fallbackFrom?: string;
  durationMs: number;
}> {
  const started = Date.now();
  const ai = new GoogleGenAI({
    apiKey: opts.apiKey,
    httpOptions: {
      timeout: opts.timeoutMs,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });

  const initial = resolveEffectiveTextModelAndThinking(opts.requestedModel, opts.requestedThinking);
  let activeModel = initial.model;
  let activeThinking = initial.thinkingLevel;
  let fallbackFrom: string | undefined = initial.bypassedHeliumCooldown ? opts.requestedModel : undefined;

  const maxAttempts = 3;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await scheduleGeminiSlot({ signal: opts.signal });

    const isFlashLite = activeModel.toLowerCase().includes('flash-lite');
    const sysInst = isFlashLite
      ? `${opts.systemInstruction}\n${buildFlashLiteTextPrecisionOverlay(opts.taskKind)}`
      : opts.systemInstruction;

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const interactionPromise = ai.interactions.create({
        model: activeModel,
        system_instruction: sysInst,
        input: opts.input as string,
        generation_config: { thinking_level: activeThinking },
        store: false,
        ...(opts.responseFormat ? { response_format: opts.responseFormat as never } : {}),
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout after ${opts.timeoutMs}ms`)), opts.timeoutMs + 2_000);
        if (typeof (timer as NodeJS.Timeout).unref === 'function') (timer as NodeJS.Timeout).unref();
      });

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      if (isHeliumModel(activeModel)) {
        recordHeliumSuccess();
      }
      recordGeminiRateLimitSuccess();
      return {
        interaction,
        modelUsed: activeModel,
        thinkingLevelUsed: activeThinking,
        ...(fallbackFrom ? { fallbackFrom } : {}),
        durationMs: Date.now() - started,
      };
    } catch (err) {
      if (!isRateLimitError(err)) {
        throw err;
      }

      if (isHeliumModel(activeModel)) {
        const cooldownMs = recordHelium429();
        console.warn(
          `[geminiTextExecutor] ${activeModel} hit 429 — cooling down ${Math.round(cooldownMs / 1000)}s and falling back to ${GEMINI_FREE_FALLBACK_MODEL} (high thinking)`,
        );
        fallbackFrom = activeModel;
        activeModel = GEMINI_FREE_FALLBACK_MODEL;
        activeThinking = normalizeThinkingLevelForModel(activeModel, 'high');
        continue;
      }

      // Flash Lite (or other model) hit 429: honor Retry-After & adaptive backoff before final attempts
      const waitMs = recordGeminiRateLimitHit(err, 3_500);
      if (attempt >= maxAttempts - 1) {
        throw err;
      }
      console.warn(
        `[geminiTextExecutor] ${activeModel} hit 429 — waiting ${Math.ceil(waitMs / 1000)}s before retry ${attempt + 1}/${maxAttempts - 1}`,
      );
      await new Promise<void>((resolve, reject) => {
        if (opts.signal?.aborted) {
          reject(new Error('CANCELLED'));
          return;
        }
        const t = setTimeout(() => {
          if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
          resolve();
        }, Math.min(waitMs, 45_000));
        t.unref?.();
        const onAbort = () => {
          clearTimeout(t);
          reject(new Error('CANCELLED'));
        };
        if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw new Error('خطای محدودیت نرخ درخواست (429) در Gemini — لطفاً چند لحظه دیگر دوباره تلاش کنید.');
}
