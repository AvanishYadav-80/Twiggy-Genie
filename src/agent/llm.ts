export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type LlmMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: "tool"; tool_call_id: string; name?: string; content: string };

export interface LlmUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface LlmResponse {
  content: string | null;
  tool_calls: LlmToolCall[];
  usage: LlmUsage;
  model: string;
  provider: string;
}

interface ProviderConfig {
  provider: "groq" | "openai" | "openrouter" | "gemini";
  baseUrl: string;
  apiKey: string;
  model: string;
  inputPer1M: number;
  outputPer1M: number;
}

export function resolveLlmProvider(): ProviderConfig | null {
  const pref = (process.env.LLM_PROVIDER || "auto").toLowerCase();

  const candidates: Array<ProviderConfig | null> = [
    process.env.GROQ_API_KEY
      ? {
          provider: "groq",
          baseUrl: "https://api.groq.com/openai/v1",
          apiKey: process.env.GROQ_API_KEY,
          model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
          inputPer1M: 0.15,
          outputPer1M: 0.6,
        }
      : null,
    process.env.OPENAI_API_KEY
      ? {
          provider: "openai",
          baseUrl: "https://api.openai.com/v1",
          apiKey: process.env.OPENAI_API_KEY,
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          inputPer1M: 0.15,
          outputPer1M: 0.6,
        }
      : null,
    process.env.OPENROUTER_API_KEY
      ? {
          provider: "openrouter",
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: process.env.OPENROUTER_API_KEY,
          model: process.env.OPENROUTER_MODEL || "google/gemini-2.5-flash",
          inputPer1M: 0.15,
          outputPer1M: 0.6,
        }
      : null,
    process.env.GEMINI_API_KEY
      ? {
          provider: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: process.env.GEMINI_API_KEY,
          model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
          inputPer1M: 0.15,
          outputPer1M: 0.6,
        }
      : null,
  ];

  const available = candidates.filter((c): c is ProviderConfig => c !== null);
  if (available.length === 0) return null;

  if (pref !== "auto") {
    const match = available.find((c) => c.provider === pref);
    if (match) return match;
  }
  return available[0];
}

export async function callLlmChat(
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
  options?: { temperature?: number; maxTokens?: number; configOverride?: ProviderConfig },
): Promise<LlmResponse> {
  const config = options?.configOverride ?? resolveLlmProvider();
  if (!config) {
    throw new Error(
      "No LLM API key configured. Set GROQ_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY.",
    );
  }

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options?.temperature ?? 0.2,
    max_tokens: options?.maxTokens ?? 512,
  };
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      const resp = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (resp.status === 429 || resp.status >= 500) {
        const text = await resp.text();
        lastErr = new Error(`${config.provider} HTTP ${resp.status}: ${text.slice(0, 300)}`);
        const retryHeader = Number(resp.headers.get("retry-after"));
        const matchSec = text.match(/try again in\s+([0-9.]+)s/i);
        const suggestedMs = Number.isFinite(retryHeader) && retryHeader > 0
          ? retryHeader * 1000
          : matchSec
            ? Math.ceil(Number(matchSec[1]) * 1000)
            : 2000 * Math.pow(2, attempt);
        const waitMs = Math.min(35000, Math.max(1000, suggestedMs + 400));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`${config.provider} HTTP ${resp.status}: ${text.slice(0, 400)}`);
      }

      const json = (await resp.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: LlmToolCall[];
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const msg = json.choices?.[0]?.message;
      const promptTokens = json.usage?.prompt_tokens ?? 0;
      const completionTokens = json.usage?.completion_tokens ?? 0;
      const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
      const cost =
        (promptTokens / 1_000_000) * config.inputPer1M +
        (completionTokens / 1_000_000) * config.outputPer1M;

      return {
        content: msg?.content ?? null,
        tool_calls: msg?.tool_calls ?? [],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens,
          estimated_cost_usd: Number(cost.toFixed(6)),
        },
        model: config.model,
        provider: config.provider,
      };
    } catch (err) {
      clearTimeout(timeout);
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
  }

  throw lastErr ?? new Error("LLM call failed after retries.");
}
