import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createAppServer } from "../src/server.ts";
import type { ModelProvider, ModelRequest, ModelResponse } from "../src/types.ts";

class ScriptedProvider implements ModelProvider {
  private callCount = 0;
  async chat(req: ModelRequest): Promise<ModelResponse> {
    this.callCount++;
    const hasToolResult = req.messages.some((m) => m.role === "tool");
    if (!hasToolResult) {
      return {
        content: "",
        toolCalls: [
          {
            id: "call_web_1",
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "hi.txt" }) },
          },
        ],
      };
    }
    const text = "Answer: hello";
    req.onTextDelta?.(text);
    return { content: text, toolCalls: [] };
  }
}

describe("Web UI server", () => {
  let root: string;
  let baseUrl: string;
  let close: () => Promise<void>;

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "harness-ui-test-"));
    await fs.writeFile(path.join(root, "hi.txt"), "hello", "utf8");
    const server = createAppServer({
      cwd: root,
      config: { apiKey: "secret-key", model: "fake-model", maxTurns: 5 },
      providerFactory: () => new ScriptedProvider(),
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;
    close = () => new Promise<void>((r) => server.close(() => r()));
  });

  after(async () => {
    await close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("serves the single-page UI", async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    const html = await res.text();
    assert.match(html, /Land Surface Research Harness/);
    assert.match(html, /执行轨迹/);
    assert.match(html, /text_delta/);
  });

  it("exposes state without leaking the API key", async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    const data = (await res.json()) as {
      config: Record<string, unknown>;
      tools: unknown[];
      profile: { name: string };
      plugins: unknown[];
      bundles: string[];
      hooks: string[];
    };
    assert.equal(data.config.model, "fake-model");
    assert.equal(data.config.hasApiKey, true);
    assert.equal("apiKey" in data.config, false);
    assert.equal(data.tools.length, 12);
    assert.equal(data.profile.name, "research");
    assert.deepEqual(data.bundles, ["base", "knowledge", "rag"]);
    assert.equal(data.plugins.length, 3);
    assert.ok(data.hooks.includes("tool:before"));
  });

  it("updates config dynamically", async () => {
    const res = await fetch(`${baseUrl}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "new-model", maxTurns: 9 }),
    });
    const data = (await res.json()) as { config: { model: string; maxTurns: number } };
    assert.equal(data.config.model, "new-model");
    assert.equal(data.config.maxTurns, 9);
  });

  it("streams agent events and persists the tool round-trip in the session", async () => {
    const created = await fetch(`${baseUrl}/api/sessions`, { method: "POST", body: "{}" });
    const { session } = (await created.json()) as { session: { id: string } };

    const res = await fetch(`${baseUrl}/api/sessions/${session.id}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "read hi.txt" }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const sse = await res.text();
    const events = [...sse.matchAll(/^event: (.+)$/gm)].map((m) => m[1]);
    assert.deepEqual(events, ["start", "turn", "tool_start", "tool_end", "turn", "text_delta", "done"]);
    assert.match(sse, /"name":"read_file"/);
    assert.match(sse, /Answer: hello/);

    const detail = await fetch(`${baseUrl}/api/sessions/${session.id}`);
    const { session: full } = (await detail.json()) as {
      session: { title: string; messages: Array<{ role: string; content: string | null }>; uiEvents: unknown[] };
    };
    assert.equal(full.title, "read hi.txt");
    assert.equal(full.messages.length, 5); // system, user, assistant(tool_calls), tool, assistant(text)
    assert.equal(full.messages.filter((m) => m.role === "tool").length, 1);
    assert.equal(full.messages.at(-1)?.content, "Answer: hello");
    assert.equal(full.uiEvents.length, 3);
  });

  it("exposes append-only session log and execution trace", async () => {
    const created = await fetch(`${baseUrl}/api/sessions`, { method: "POST", body: "{}" });
    const { session } = (await created.json()) as { session: { id: string } };
    const chatRes = await fetch(`${baseUrl}/api/sessions/${session.id}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "read hi.txt" }),
    });
    await chatRes.text(); // drain SSE to completion before inspecting the log

    const res = await fetch(`${baseUrl}/api/sessions/${session.id}/log`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      profile: string;
      log: {
        id: string;
        events: Array<{ seq: number; type: string }>;
        messages: unknown[];
        trace: Array<{ kind: string; name?: string; status?: string }>;
      };
    };
    assert.equal(data.profile, "research");
    assert.equal(data.log.id, session.id);
    assert.deepEqual(data.log.events.map((e) => e.seq), data.log.events.map((_, i) => i + 1));
    assert.ok(data.log.events.some((e) => e.type === "system/prompt"));
    assert.ok(data.log.events.some((e) => e.type === "tool/end"));
    assert.equal(data.log.messages.length, 5);
    const toolTrace = data.log.trace.find((t) => t.kind === "tool");
    assert.equal(toolTrace?.name, "read_file");
    assert.equal(toolTrace?.status, "ok");
  });

  it("returns 404 for unknown sessions", async () => {
    const res = await fetch(`${baseUrl}/api/sessions/does-not-exist`);
    assert.equal(res.status, 404);
  });

  it("allows CORS from local preview origins", async () => {
    const origin = "http://127.0.0.1:5513";
    const res = await fetch(`${baseUrl}/api/state`, { headers: { Origin: origin } });
    assert.equal(res.headers.get("access-control-allow-origin"), origin);
    const preflight = await fetch(`${baseUrl}/api/sessions`, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);

    const opaque = await fetch(`${baseUrl}/api/state`, { headers: { Origin: "null" } });
    assert.equal(opaque.headers.get("access-control-allow-origin"), "null");
    assert.equal(opaque.headers.get("access-control-allow-private-network"), "true");
  });
});
