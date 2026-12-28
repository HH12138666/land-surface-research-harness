import assert from "node:assert/strict";
import os from "node:os";
import { describe, it } from "node:test";
import { Agent } from "../src/agent.ts";
import { HookBus, PROFILES, createRuntime, registerPlugin } from "../src/plugins.ts";
import { SessionLog } from "../src/session-log.ts";
import { ToolRegistry } from "../src/tools.ts";
import type { ModelProvider, ModelRequest, ModelResponse } from "../src/types.ts";

describe("Plugin runtime (DSH-style composition)", () => {
  it("assembles profile -> bundle -> plugin", () => {
    const core = createRuntime("core", { cwd: os.tmpdir() });
    const research = createRuntime("research", { cwd: os.tmpdir() });
    const full = createRuntime("full", { cwd: os.tmpdir() });
    assert.deepEqual(core.bundles, ["base"]);
    assert.equal(core.tools.list().length, 6);
    assert.deepEqual(research.bundles, ["base", "knowledge", "rag"]);
    assert.equal(research.tools.list().length, 12);
    assert.equal(full.plugins.length, 5);
    assert.equal(full.tools.list().length, 17);
    assert.ok(Object.keys(PROFILES).includes("full"));
  });

  it("rejects unknown profiles", () => {
    assert.throws(() => createRuntime("does-not-exist", { cwd: os.tmpdir() }), /Unknown profile/);
  });

  it("supports subscribing and unsubscribing hooks", () => {
    const bus = new HookBus();
    const seen: number[] = [];
    const handler = (p: Record<string, unknown>) => seen.push(Number(p.turn));
    const off = bus.on("turn:before", handler);
    bus.emit("turn:before", { turn: 1 });
    bus.emit("turn:after", { turn: 2 });
    off();
    bus.emit("turn:before", { turn: 3 });
    assert.deepEqual(seen, [1]);
    assert.ok(bus.names().includes("tool:after"));
  });

  it("allows external plugins to register and rejects duplicates", () => {
    registerPlugin({
      name: "test-slot-probe",
      bundle: "model-slot",
      description: "test-only probe",
      setup(ctx) {
        ctx.state.set("probe", "ok");
      },
    });
    const full = createRuntime("full", { cwd: os.tmpdir() });
    assert.equal(full.context.state.get("probe"), "ok");
    assert.equal(createRuntime("core", { cwd: os.tmpdir() }).context.state.has("probe"), false);
    assert.throws(
      () =>
        registerPlugin({
          name: "test-slot-probe",
          bundle: "model-slot",
          description: "duplicate",
          setup() {},
        }),
      /Duplicate plugin name/,
    );
  });
});

describe("Agent hooks & log-backed run", () => {
  it("emits documented hooks and keeps log visible history in sync", async () => {
    const hooks = new HookBus();
    const calls: string[] = [];
    hooks.on("turn:before", () => calls.push("turn:before"));
    hooks.on("turn:after", () => calls.push("turn:after"));
    hooks.on("tool:before", () => calls.push("tool:before"));
    hooks.on("tool:after", () => calls.push("tool:after"));

    let firstRequestMessages: ModelRequest["messages"] | undefined;
    const provider: ModelProvider = {
      async chat(req: ModelRequest): Promise<ModelResponse> {
        if (!firstRequestMessages) firstRequestMessages = req.messages.map((m) => ({ ...m }));
        if (!req.messages.some((m) => m.role === "tool")) {
          return {
            content: "",
            toolCalls: [
              {
                id: "c1",
                type: "function",
                function: { name: "echo", arguments: JSON.stringify({ text: "hi" }) },
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };
    const tools = new ToolRegistry();
    tools.register({
      name: "echo",
      description: "echo text",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
      execute: (args) => ({ content: String(args.text) }),
    });
    const agent = new Agent({ provider, tools, hooks });
    const log = new SessionLog();
    log.append({ type: "session/create", profile: "core" });
    log.append({ type: "system/prompt", content: agent.systemPrompt });
    log.append({ type: "user/message", content: "say hi" });

    const before = log.deriveMessages();
    const result = await agent.runWithSession(log);
    assert.equal(result.text, "done");
    assert.deepEqual(calls, [
      "turn:before",
      "turn:after",
      "tool:before",
      "tool:after",
      "turn:before",
      "turn:after",
    ]);
    // Invariant: what the model saw is exactly what was in the log before the turn.
    assert.equal(log.all().at(-1)?.type, "turn/end");
    assert.deepEqual(firstRequestMessages, before);
    const messages = log.deriveMessages();
    assert.equal(messages[0]?.role, "system");
    assert.equal(messages.filter((m) => m.role === "tool").length, 1);
    assert.equal(messages.at(-1)?.content, "done");
  });
});
