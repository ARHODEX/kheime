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

export async function callOpenAiChatCompletion(
  opts: OpenAiCompletionOptions,
): Promise<OpenAiCompletionResult> {
  const apiKey = opts.customApiKey || getOpenAiApiKey();
  if (!apiKey) {
    throw new Error('کلید OPENAI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.');
  }

  const baseUrl = getOpenAiBaseUrl(opts.customBaseUrl);
  const endpoint = `${baseUrl}/chat/completions`;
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
    const payload: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
      store: false,
    };

    if (opts.temperature !== undefined) {
      payload.temperature = opts.temperature;
    }

    if (opts.response_format) {
      payload.response_format = opts.response_format;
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

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
      model?: string;
    };

    const content = String(data?.choices?.[0]?.message?.content || '').trim();
    return {
      content,
      model: data?.model || opts.model,
      durationMs,
      usage: {
        inputTokens: data?.usage?.prompt_tokens,
        outputTokens: data?.usage?.completion_tokens,
        totalTokens: data?.usage?.total_tokens,
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
