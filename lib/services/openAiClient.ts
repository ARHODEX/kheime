export const DEFAULT_OPENAI_BASE_URL = 'https://sub.omniai.cc/v1';

export function isOpenAiModel(model: string | null | undefined): boolean {
  const m = String(model || '').trim().toLowerCase();
  if (!m) return false;
  return (
    m.startsWith('gpt-') ||
    m.startsWith('codex-') ||
    m.startsWith('chatgpt-') ||
    m.startsWith('o1') ||
    m.startsWith('o3') ||
    m.includes('openai')
  );
}

export function getOpenAiApiKey(): string {
  return String(process.env.OPENAI_API_KEY || '').trim();
}

export function getOpenAiBaseUrl(customUrl?: string): string {
  const raw = String(customUrl || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL).trim();
  return raw.replace(/\/+$/, '');
}

export function isOpenAiConfigured(): boolean {
  return Boolean(getOpenAiApiKey());
}

export interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
}

export interface OpenAiCompletionOptions {
  model: string;
  messages: OpenAiChatMessage[];
  temperature?: number;
  response_format?: { type: 'json_object' | 'text' };
  reasoningEffort?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
  signal?: AbortSignal;
  customBaseUrl?: string;
  customApiKey?: string;
}

export interface OpenAiCompletionResult {
  content: string;
  model: string;
  durationMs: number;
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

function toResponsesInputItems(messages: OpenAiChatMessage[]): {
  instructions?: string;
  input: Array<Record<string, unknown>>;
} {
  const systemParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (typeof msg.content === 'string') {
        const trimmed = msg.content.trim();
        if (trimmed) systemParts.push(trimmed);
      } else if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part && typeof part.text === 'string' && part.text.trim()) {
            systemParts.push(part.text.trim());
          }
        }
      }
      continue;
    }

    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    const textPartType = role === 'assistant' ? 'output_text' : 'input_text';

    if (typeof msg.content === 'string') {
      input.push({
        role,
        content: [{ type: textPartType, text: msg.content }],
      });
      continue;
    }

    if (Array.isArray(msg.content)) {
      const convertedParts: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (!part || typeof part !== 'object') continue;
        const pType = String(part.type || '');
        if (pType === 'text' || pType === 'input_text' || pType === 'output_text') {
          convertedParts.push({ type: textPartType, text: String(part.text || '') });
        } else if (pType === 'image_url') {
          const img = part.image_url as { url?: string } | string | undefined;
          const url = typeof img === 'string' ? img : img?.url;
          if (url) {
            convertedParts.push({ type: 'input_image', image_url: url });
          }
        } else {
          convertedParts.push(part);
        }
      }
      input.push({ role, content: convertedParts });
    }
  }

  return {
    ...(systemParts.length > 0 ? { instructions: systemParts.join('\n\n') } : {}),
    input,
  };
}

function extractResponsesOutputText(data: Record<string, unknown>): string {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }

  const output = Array.isArray(data.output) ? data.output : [];
  const textChunks: string[] = [];

  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === 'message' && Array.isArray(obj.content)) {
      for (const part of obj.content) {
        if (!part || typeof part !== 'object') continue;
        const p = part as Record<string, unknown>;
        if ((p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string') {
          textChunks.push(p.text);
        }
      }
    } else if (typeof obj.text === 'string') {
      textChunks.push(obj.text);
    }
  }

  if (textChunks.length > 0) {
    return textChunks.join('\n').trim();
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const legacyContent = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
  return typeof legacyContent === 'string' ? legacyContent.trim() : '';
}

export async function callOpenAiChatCompletion(
  opts: OpenAiCompletionOptions,
): Promise<OpenAiCompletionResult> {
  const apiKey = opts.customApiKey || getOpenAiApiKey();
  if (!apiKey) {
    throw new Error('کلید OPENAI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.');
  }

  const baseUrl = getOpenAiBaseUrl(opts.customBaseUrl);
  const endpoint = `${baseUrl}/responses`;
  const timeoutMs = Math.max(10_000, Math.min(180_000, Math.round(opts.timeoutMs || 60_000)));

  const abortCtrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onParentAbort = () => {
    abortCtrl.abort(opts.signal?.reason || 'CANCELLED');
  };

  if (opts.signal) {
    opts.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const started = Date.now();

  try {
    const { instructions, input } = toResponsesInputItems(opts.messages);
    const payload: Record<string, unknown> = {
      model: opts.model,
      ...(instructions ? { instructions } : {}),
      input,
      store: false,
    };

    if (opts.temperature !== undefined) {
      payload.temperature = opts.temperature;
    }

    if (opts.response_format?.type === 'json_object') {
      payload.text = { format: { type: 'json_object' } };
    }

    if (opts.reasoningEffort) {
      payload.reasoning = { effort: opts.reasoningEffort };
    }

    const fetchPromise = fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': 'Khime-AI-Studio/1.0',
      },
      body: JSON.stringify(payload),
      signal: abortCtrl.signal,
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abortCtrl.abort('TIMEOUT');
        reject(new Error(`مهلت انتظار پاسخ OpenAI (${Math.round(timeoutMs / 1000)} ثانیه) به پایان رسید.`));
      }, timeoutMs);
      timer.unref?.();
    });

    const res = await Promise.race([fetchPromise, timeoutPromise]);
    const durationMs = Date.now() - started;

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const apiMsg =
        (errBody as { error?: { message?: string }; message?: string })?.error?.message ||
        (errBody as { message?: string })?.message ||
        `خطای HTTP ${res.status} از سرویس OpenAI`;
      throw new Error(apiMsg);
    }

    const data = (await res.json()) as Record<string, unknown> & {
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        total_tokens?: number;
        prompt_tokens?: number;
        completion_tokens?: number;
      };
      model?: string;
    };

    const content = extractResponsesOutputText(data);
    const inputTokens = data?.usage?.input_tokens ?? data?.usage?.prompt_tokens;
    const outputTokens = data?.usage?.output_tokens ?? data?.usage?.completion_tokens;
    const totalTokens = data?.usage?.total_tokens;

    return {
      content,
      model: data?.model || opts.model,
      durationMs,
      usage: {
        ...(typeof inputTokens === 'number' ? { inputTokens } : {}),
        ...(typeof outputTokens === 'number' ? { outputTokens } : {}),
        ...(typeof totalTokens === 'number' ? { totalTokens } : {}),
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
