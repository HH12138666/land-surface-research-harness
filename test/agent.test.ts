import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Agent, buildSystemPrompt } from "../src/agent.ts";
import { ERROR_PREFIX, ToolRegistry } from "../src/tools.ts";
import type { ChatMessage, ModelProvider, ModelRequest, ModelResponse, ToolCall } from "../src/types.ts";

class ScriptedProvider implements ModelProvider {
  readonly requests: ModelRequest[] = [];
  private readonly script: ModelResponse[];

  constructor(script: ModelResponse[]) {
    this.script = script;
  }

  async chat(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(req);
    return this.script.shift() ?? { content: "fallback", toolCalls: [] };
  }
}

function call(name: string, args: Record<string, unknown>, id = "call_1"): ToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

describe("buildSystemPrompt", () => {
  it("pins the configured model identity and workspace", () => {
    const prompt = buildSystemPrompt("deepseek-chat", "/tmp/work");
    assert.match(prompt, /deepseek-chat/);
    assert.match(prompt, /Never claim to be Claude/);
    assert.match(prompt, /Workspace root: \/tmp\/work/);
  });
});

describe("Agent loop", () => {
  it("finishes in one turn when the model returns plain text", async () => {
    const provider = new ScriptedProvider([{ content: "Hello!", toolCalls: [] }]);
    const tools = new ToolRegistry();
    const agent = new Agent({ provider, tools, systemPrompt: "SYS" });
    const history: ChatMessage[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "hi" },
    ];

    const result = await agent.run(history);
    assert.equal(result.reason, "stop");
    assert.equal(result.turns, 1);
    assert.equal(result.text, "Hello!");
    assert.equal(provider.requests.length, 1);
    assert.deepEqual(provider.requests[0]!.tools, []);
  });

  it("executes tools and feeds results back to the model", async () => {
    const provider = new ScriptedProvider([
      { content: "", toolCalls: [call("echo", { text: "ping" }, "call_1")] },
      { content: "Got ping", toolCalls: [] },
    ]);
    const tools = new ToolRegistry().register({
      name: "echo",
      description: "echo text",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
      execute: (args) => ({ content: `echo:${String(args.text)}` }),
    });
    const agent = new Agent({ provider, tools });
    const history: ChatMessage[] = [{ role: "user", content: "say ping" }];

    const result = await agent.run(history);
    assert.equal(result.reason, "stop");
    assert.equal(result.turns, 2);
    assert.equal(result.text, "Got ping");
    assert.equal(history[1]!.role, "assistant");
    assert.equal(history[1]!.tool_calls?.[0]!.id, "call_1");
    assert.deepEqual(history[2], {
      role: "tool",
      tool_call_id: "call_1",
      content: "echo:ping",
    });
    assert.equal(provider.requests[1]!.tools.length, 1);
    assert.equal(provider.requests[1]!.tools[0]!.name, "echo");
  });

  it("converts tool failures into context instead of crashing the loop", async () => {
    const provider = new ScriptedProvider([
      { content: "", toolCalls: [call("does_not_exist", {}, "call_bad")] },
      { content: "I will avoid that tool", toolCalls: [] },
    ]);
    const agent = new Agent({ provider, tools: new ToolRegistry() });
    const history: ChatMessage[] = [{ role: "user", content: "try" }];

    const result = await agent.run(history);
    assert.equal(result.reason, "stop");
    assert.match(history[2]!.content ?? "", new RegExp(ERROR_PREFIX));
    assert.match(history[2]!.content ?? "", /Unknown tool/);
    assert.equal(result.text, "I will avoid that tool");
  });

  it("stops at maxTurns when tools never end", async () => {
    const provider = new ScriptedProvider(
      Array.from({ length: 10 }, () => ({ content: "", toolCalls: [call("noop", {}, "c")] })),
    );
    const tools = new ToolRegistry().register({
      name: "noop",
      description: "noop",
      parameters: { type: "object" },
      execute: () => ({ content: "ok" }),
    });
    const agent = new Agent({ provider, tools, maxTurns: 3 });
    const history: ChatMessage[] = [{ role: "user", content: "loop" }];

    const result = await agent.run(history);
    assert.equal(result.reason, "max_turns");
    assert.equal(result.turns, 3);
    assert.match(result.text, /max turns/);
    assert.equal(provider.requests.length, 3);
  });

  it("emits tool lifecycle events", async () => {
    const provider = new ScriptedProvider([
      { content: "", toolCalls: [call("echo", { text: "x" }, "c1")] },
      { content: "done", toolCalls: [] },
    ]);
    const tools = new ToolRegistry().register({
      name: "echo",
      description: "echo",
      parameters: { type: "object", properties: { text: { type: "string" } } },
      execute: (args) => ({ content: String(args.text) }),
    });
    const events: string[] = [];
    const agent = new Agent({ provider, tools });
    await agent.run([{ role: "user", content: "go" }], {
      onEvent: (e) => events.push(e.type),
    });
    assert.deepEqual(events, ["turn", "tool_start", "tool_end", "turn", "done"]);
  });
});
