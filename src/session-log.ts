import { randomUUID } from "node:crypto";
import { toToolMessage } from "./tools.ts";
import type { ChatMessage, ToolCall, ToolExecutionResult } from "./types.ts";

/** Append-only event body. `seq` and `ts` are assigned by SessionLog.append(). */
export type SessionEventBody =
  | { type: "session/create"; profile: string; model?: string }
  | { type: "system/prompt"; content: string }
  | { type: "user/message"; content: string }
  | { type: "turn/start"; turn: number }
  | { type: "assistant/message"; content: string | null; tool_calls?: ToolCall[] }
  | { type: "tool/start"; call: ToolCall }
  | { type: "tool/end"; call: ToolCall; result: ToolExecutionResult; durationMs: number }
  | { type: "turn/end"; turn: number; reason: "stop" | "max_turns" }
  | { type: "error"; message: string };

export type SessionEvent = SessionEventBody & { seq: number; ts: number };

export interface TraceEntry {
  seq: number;
  ts: number;
  turn: number;
  kind: "user" | "assistant" | "tool" | "error";
  name?: string;
  content?: string;
  status?: "ok" | "error" | "running";
  durationMs?: number;
  args?: string;
  result?: string;
}

/**
 * DSH-style invariant: what the model sees is exactly what is in the log.
 * No event is ever mutated or removed; a changed system prompt is appended as a
 * new `system/prompt` snapshot and `deriveMessages()` projects the latest one.
 */
export class SessionLog {
  readonly id: string;
  private readonly events: SessionEvent[] = [];

  constructor(id?: string) {
    this.id = id ?? randomUUID();
  }

  append(body: SessionEventBody): SessionEvent {
    const event = { ...body, seq: this.events.length + 1, ts: Date.now() } as SessionEvent;
    this.events.push(event);
    return event;
  }

  all(): readonly SessionEvent[] {
    return this.events;
  }

  deriveMessages(): ChatMessage[] {
    const messages: ChatMessage[] = [];
    let system: string | undefined;
    for (const e of this.events) {
      switch (e.type) {
        case "system/prompt":
          system = e.content;
          break;
        case "user/message":
          messages.push({ role: "user", content: e.content });
          break;
        case "assistant/message":
          messages.push({
            role: "assistant",
            content: e.content,
            ...(e.tool_calls?.length ? { tool_calls: e.tool_calls } : {}),
          });
          break;
        case "tool/end":
          messages.push(toToolMessage(e.call, e.result));
          break;
        default:
          break;
      }
    }
    return system === undefined ? messages : [{ role: "system", content: system }, ...messages];
  }

  deriveTrace(): TraceEntry[] {
    const trace: TraceEntry[] = [];
    let turn = 0;
    for (const e of this.events) {
      switch (e.type) {
        case "turn/start":
          turn = e.turn;
          break;
        case "user/message":
          trace.push({ seq: e.seq, ts: e.ts, turn, kind: "user", content: e.content });
          break;
        case "assistant/message":
          trace.push({
            seq: e.seq,
            ts: e.ts,
            turn,
            kind: "assistant",
            name: e.tool_calls?.length ? e.tool_calls.map((c) => c.function.name).join(", ") : undefined,
            content: e.content ?? "",
          });
          break;
        case "tool/end":
          trace.push({
            seq: e.seq,
            ts: e.ts,
            turn,
            kind: "tool",
            name: e.call.function.name,
            status: e.result.isError ? "error" : "ok",
            durationMs: e.durationMs,
            args: e.call.function.arguments,
            result: e.result.content,
          });
          break;
        case "error":
          trace.push({ seq: e.seq, ts: e.ts, turn, kind: "error", status: "error", content: e.message });
          break;
        default:
          break;
      }
    }
    return trace;
  }

  toJSON(): { id: string; events: SessionEvent[]; messages: ChatMessage[]; trace: TraceEntry[] } {
    return {
      id: this.id,
      events: [...this.events],
      messages: this.deriveMessages(),
      trace: this.deriveTrace(),
    };
  }

  /** Import pre-existing ChatMessage[] into a fresh append-only log (migration / tests). */
  static fromMessages(messages: ChatMessage[], id?: string): SessionLog {
    const log = new SessionLog(id);
    for (const m of messages) {
      if (m.role === "system") log.append({ type: "system/prompt", content: m.content ?? "" });
      else if (m.role === "user") log.append({ type: "user/message", content: m.content ?? "" });
      else if (m.role === "assistant") {
        log.append({
          type: "assistant/message",
          content: m.content,
          ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}),
        });
      } else if (m.role === "tool") {
        log.append({
          type: "tool/end",
          call: {
            id: m.tool_call_id ?? "",
            type: "function",
            function: { name: "", arguments: "{}" },
          },
          result: { content: m.content ?? "", isError: false },
          durationMs: 0,
        });
      }
    }
    return log;
  }
}
