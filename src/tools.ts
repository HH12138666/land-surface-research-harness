import type { JsonSchema, Tool, ToolCall, ToolContext, ToolExecutionResult, ToolSpec } from "./types.ts";

export const ERROR_PREFIX = "[tool error]";

export function toToolMessage(call: ToolCall, result: ToolExecutionResult): {
  role: "tool";
  tool_call_id: string;
  content: string;
} {
  const body = result.content.trim() || "(no output)";
  return {
    role: "tool",
    tool_call_id: call.id,
    content: result.isError ? `${ERROR_PREFIX} ${body}` : body,
  };
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  register(tool: Tool): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`Duplicate tool name: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  toSpecs(): ToolSpec[] {
    return this.list().map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  async execute(call: ToolCall, ctx: ToolContext): Promise<ToolExecutionResult> {
    const name = call.function.name;
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch (err) {
      return fail(`Invalid JSON arguments for ${name}: ${errMsg(err)}`);
    }
    if (args === null || typeof args !== "object" || Array.isArray(args)) {
      return fail(`Arguments for ${name} must be a JSON object`);
    }
    const record = args as Record<string, unknown>;

    const tool = this.tools.get(name);
    if (!tool) {
      return fail(`Unknown tool "${name}". Available tools: ${this.list().map((t) => t.name).join(", ") || "(none)"}`);
    }

    const validationError = validateArgs(tool.parameters, record);
    if (validationError) return fail(`Invalid arguments for ${name}: ${validationError}`);

    const timeout = tool.timeoutMs ? AbortSignal.timeout(tool.timeoutMs) : undefined;
    const execCtx: ToolContext = timeout
      ? { ...ctx, signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout }
      : ctx;

    try {
      const result = await tool.execute(record, execCtx);
      return {
        content: String(result.content ?? ""),
        isError: Boolean(result.isError),
      };
    } catch (err) {
      return fail(`${String(err)}`);
    }
  }
}

function fail(message: string): ToolExecutionResult {
  return { content: message, isError: true };
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Lightweight JSON Schema check: required fields + primitive types + enum. */
export function validateArgs(schema: JsonSchema, args: Record<string, unknown>): string | null {
  for (const key of schema.required ?? []) {
    if (!(key in args) || args[key] === undefined || args[key] === null) {
      return `missing required field "${key}"`;
    }
  }
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    if (!(key in args) || args[key] === undefined) continue;
    const value = args[key];
    const actual = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    if (prop.type && prop.type !== actual && !(prop.type === "integer" && actual === "number" && Number.isInteger(value))) {
      return `field "${key}" should be ${prop.type}, got ${actual}`;
    }
    if (prop.enum && !prop.enum.includes(value)) {
      return `field "${key}" must be one of ${JSON.stringify(prop.enum)}`;
    }
  }
  return null;
}
