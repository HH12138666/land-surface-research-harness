export interface JsonSchema {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string; // JSON-encoded string, as required by the Chat Completions API
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface ToolContext {
  cwd: string;
  signal?: AbortSignal;
}

export interface ToolExecutionResult {
  content: string;
  isError?: boolean;
}

export interface Tool extends ToolSpec {
  execute(
    args: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> | ToolExecutionResult;
  timeoutMs?: number;
}

export interface ModelRequest {
  messages: ChatMessage[];
  tools: ToolSpec[];
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
}

export interface ModelResponse {
  content: string;
  toolCalls: ToolCall[];
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
}

export interface ModelProvider {
  chat(req: ModelRequest): Promise<ModelResponse>;
}

export type AgentEvent =
  | { type: "turn"; turn: number }
  | { type: "text_delta"; delta: string }
  | { type: "tool_start"; call: ToolCall }
  | { type: "tool_end"; call: ToolCall; result: ToolExecutionResult; durationMs: number }
  | { type: "done"; reason: "stop" | "max_turns"; turns: number }
  | { type: "error"; message: string };

export interface AgentRunOptions {
  maxTurns?: number;
  cwd?: string;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
}

export interface AgentRunResult {
  text: string;
  turns: number;
  reason: "stop" | "max_turns";
  messages: ChatMessage[];
}
