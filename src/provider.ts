import type { ChatMessage, ModelProvider, ModelRequest, ModelResponse, ToolCall, ToolSpec } from "./types.ts";

export interface OpenAIProviderOptions {
  apiKey: string;
  baseUrl?: string;
  model: string;
  temperature?: number;
  timeoutMs?: number;
  stream?: boolean;
}

export class ProviderError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

export function resolveChatEndpoint(baseUrl: string): string {
  const url = baseUrl.replace(/\/+$/, "");
  if (url.endsWith("/chat/completions")) return url;
  if (url.endsWith("/v1")) return `${url}/chat/completions`;
  return `${url}/v1/chat/completions`;
}

interface RawToolCall {
  index?: number;
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface RawChoice {
  message?: {
    content?: string | null;
    tool_calls?: RawToolCall[];
  };
  delta?: {
    content?: string | null;
    tool_calls?: RawToolCall[];
  };
  finish_reason?: string;
}

interface RawResponse {
  choices?: RawChoice[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

type RawChunk = RawResponse;

/**
 * Minimal OpenAI-compatible Chat Completions provider.
 * Works with OpenAI, DeepSeek, Moonshot, Qwen, OpenRouter, vLLM, Ollama /v1, etc.
 */
export class OpenAICompatibleProvider implements ModelProvider {
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly temperature: number;
  private readonly timeoutMs: number;
  private readonly stream: boolean;

  constructor(opts: OpenAIProviderOptions) {
    this.apiKey = opts.apiKey;
    this.endpoint = resolveChatEndpoint(opts.baseUrl ?? "https://api.openai.com/v1");
    this.model = opts.model;
    this.temperature = opts.temperature ?? 0.2;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.stream = opts.stream ?? true;
  }

  private baseHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  async chat(req: ModelRequest): Promise<ModelResponse> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;

    const body: Record<string, unknown> = {
      model: this.model,
      messages: this.formatMessages(req.messages),
      temperature: this.temperature,
      stream: this.stream,
    };
    if (req.tools.length > 0) {
      body.tools = req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      body.tool_choice = "auto";
    }
    if (this.stream) body.stream_options = { include_usage: true };

    let res: Response;
    try {
      res = await fetch(this.endpoint, {
        method: "POST",
        headers: this.baseHeaders(),
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new ProviderError(`Network error calling ${this.endpoint}: ${String(err)}`);
    }

    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 1000);
      throw new ProviderError(`HTTP ${res.status} from ${this.endpoint}: ${detail}`, res.status);
    }

    return this.stream ? this.readSSE(res, req.onTextDelta) : this.readJSON(res);
  }

  private formatMessages(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => {
      const out: ChatMessage = { role: m.role, content: m.content };
      if (m.tool_calls?.length) out.tool_calls = m.tool_calls;
      if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
      if (m.name) out.name = m.name;
      return out;
    });
  }

  private async readJSON(res: Response): Promise<ModelResponse> {
    const data = (await res.json()) as RawResponse;
    const choice = data.choices?.[0];
    return {
      content: choice?.message?.content ?? "",
      toolCalls: normalizeToolCalls(choice?.message?.tool_calls ?? []),
      finishReason: choice?.finish_reason,
      usage: {
        promptTokens: data.usage?.prompt_tokens,
        completionTokens: data.usage?.completion_tokens,
      },
    };
  }

  private async readSSE(res: Response, onTextDelta?: (delta: string) => void): Promise<ModelResponse> {
    const reader = res.body?.getReader();
    if (!reader) throw new ProviderError("Streaming response has no body");

    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let finishReason: string | undefined;
    let usage: ModelResponse["usage"];
    const accCalls = new Map<number, { id: string; name: string; args: string }>();

    const handleLine = (rawLine: string): void => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") return;

      let chunk: RawChunk;
      try {
        chunk = JSON.parse(payload) as RawChunk;
      } catch {
        return; // ignore malformed/keepalive frames
      }

      if (chunk.usage) {
        usage = {
          promptTokens: chunk.usage.prompt_tokens,
          completionTokens: chunk.usage.completion_tokens,
        };
      }

      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;

      const delta = choice.delta;
      if (delta?.content) {
        content += delta.content;
        onTextDelta?.(delta.content);
      }
      for (const tc of delta?.tool_calls ?? []) {
        const index = tc.index ?? 0;
        const cur = accCalls.get(index) ?? { id: "", name: "", args: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        accCalls.set(index, cur);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);

    const toolCalls: ToolCall[] = [...accCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, c], order) => ({
        id: c.id || `call_${index}_${order}`,
        type: "function",
        function: { name: c.name, arguments: c.args || "{}" },
      }));

    return { content, toolCalls, finishReason, usage };
  }
}

function normalizeToolCalls(raw: RawToolCall[]): ToolCall[] {
  return raw.map((tc, i) => ({
    id: tc.id || `call_${i}`,
    type: "function",
    function: { name: tc.function?.name ?? "", arguments: tc.function?.arguments ?? "{}" },
  }));
}

export type { ToolSpec };
