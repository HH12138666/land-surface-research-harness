import { trimMessages } from "./context.ts";
import { toToolMessage, type ToolRegistry } from "./tools.ts";
import type { HookBus } from "./plugins.ts";
import type { SessionLog } from "./session-log.ts";
import type { AgentEvent, AgentRunOptions, AgentRunResult, ChatMessage, ModelProvider } from "./types.ts";

export const DEFAULT_SYSTEM_PROMPT = `You are a concise, capable research assistant running inside a plugin-based land-surface process harness.
Use the available tools to inspect the workspace and query the tagged research corpus when useful.
When a tool returns an error, read it and adapt instead of repeating the same failing call.
Report what you did and what you found clearly, with official source links when citing corpus material.`;

/** Pin the model's identity so generic coding-assistant phrasing cannot trigger persona hallucination. */
export function buildSystemPrompt(model: string, cwd: string): string {
  return `${DEFAULT_SYSTEM_PROMPT}
Identity: You are the model "${model}" served through this harness's OpenAI-compatible endpoint.
If asked what model or assistant you are, answer with "${model}" and its real vendor. Never claim to be Claude, GPT, Gemini, or any other model.
Scope: land-surface processes (ParFlow / PF-CLM, soil water, evapotranspiration, runoff, forcing data); groundwater models are an optional extension module.
Workspace root: ${cwd}`;
}

export interface AgentConfig {
  provider: ModelProvider;
  tools: ToolRegistry;
  hooks?: HookBus;
  systemPrompt?: string;
  maxTurns?: number;
  contextBudget?: number; // approximate tokens
  maxToolOutputChars?: number;
  cwd?: string;
}

export class Agent {
  readonly systemPrompt: string;
  private readonly maxTurns: number;
  private readonly contextBudget: number;
  private readonly maxToolOutputChars: number;
  private readonly cwd: string;
  private readonly config: AgentConfig;

  constructor(config: AgentConfig) {
    this.config = config;
    this.systemPrompt = config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
    this.maxTurns = config.maxTurns ?? 12;
    this.contextBudget = config.contextBudget ?? 24_000;
    this.maxToolOutputChars = config.maxToolOutputChars ?? 12_000;
    this.cwd = config.cwd ?? process.cwd();
  }

  /** Appends assistant/tool messages to `history` in place and returns the run result. */
  async run(history: ChatMessage[], options: AgentRunOptions = {}): Promise<AgentRunResult> {
    return this.runCore(history, undefined, options);
  }

  /** Log-backed run: history is projected from the append-only log, and every model-visible message is appended to it. */
  async runWithSession(log: SessionLog, options: AgentRunOptions = {}): Promise<AgentRunResult> {
    return this.runCore(log.deriveMessages(), log, options);
  }

  private async runCore(
    history: ChatMessage[],
    log: SessionLog | undefined,
    options: AgentRunOptions,
  ): Promise<AgentRunResult> {
    const maxTurns = options.maxTurns ?? this.maxTurns;
    const cwd = options.cwd ?? this.cwd;
    const emit = options.onEvent ?? (() => {});
    const hooks = this.config.hooks;
    const toolSpecs = this.config.tools.toSpecs();

    for (let turn = 1; turn <= maxTurns; turn++) {
      if (options.signal?.aborted) throw new Error("Run aborted");
      hooks?.emit("turn:before", { turn });
      log?.append({ type: "turn/start", turn });
      emit({ type: "turn", turn });

      const visible = trimMessages(history, {
        budget: this.contextBudget,
        maxToolOutputChars: this.maxToolOutputChars,
      });

      const response = await this.config.provider.chat({
        messages: visible,
        tools: toolSpecs,
        signal: options.signal,
        onTextDelta: (delta) => emit({ type: "text_delta", delta }),
      });

      const assistantMessage: ChatMessage = {
        role: "assistant",
        content: response.content || null,
        ...(response.toolCalls.length ? { tool_calls: response.toolCalls } : {}),
      };
      history.push(assistantMessage);
      log?.append({
        type: "assistant/message",
        content: assistantMessage.content,
        ...(assistantMessage.tool_calls ? { tool_calls: assistantMessage.tool_calls } : {}),
      });
      hooks?.emit("turn:after", { turn, toolCalls: response.toolCalls.length });

      if (response.toolCalls.length === 0) {
        log?.append({ type: "turn/end", turn, reason: "stop" });
        emit({ type: "done", reason: "stop", turns: turn });
        return { text: response.content, turns: turn, reason: "stop", messages: history };
      }

      for (const call of response.toolCalls) {
        if (options.signal?.aborted) throw new Error("Run aborted");
        log?.append({ type: "tool/start", call });
        hooks?.emit("tool:before", { call });
        emit({ type: "tool_start", call });

        const started = Date.now();
        const result = await this.config.tools.execute(call, { cwd, signal: options.signal });
        const durationMs = Date.now() - started;

        log?.append({ type: "tool/end", call, result, durationMs });
        hooks?.emit("tool:after", { call, result, durationMs });
        emit({ type: "tool_end", call, result, durationMs });
        history.push(toToolMessage(call, result));
      }
    }

    const text = `Stopped: reached max turns (${maxTurns}) without a final answer.`;
    log?.append({ type: "turn/end", turn: maxTurns, reason: "max_turns" });
    emit({ type: "done", reason: "max_turns", turns: maxTurns });
    return { text, turns: maxTurns, reason: "max_turns", messages: history };
  }
}
