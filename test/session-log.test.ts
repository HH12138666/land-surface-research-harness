import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SessionLog } from "../src/session-log.ts";
import type { ChatMessage } from "../src/types.ts";

describe("SessionLog (append-only)", () => {
  it("assigns monotonic seq numbers and never mutates prior events", () => {
    const log = new SessionLog("s1");
    log.append({ type: "session/create", profile: "research" });
    log.append({ type: "system/prompt", content: "v1" });
    log.append({ type: "system/prompt", content: "v2" });
    log.append({ type: "user/message", content: "hello" });
    assert.deepEqual(log.all().map((e) => e.seq), [1, 2, 3, 4]);
    const second = log.all()[1];
    assert.equal(second?.type === "system/prompt" ? second.content : undefined, "v1");
    assert.equal(log.deriveMessages()[0]?.content, "v2"); // latest system snapshot wins
  });

  it("projects paired tool_calls / tool messages and a trace", () => {
    const log = new SessionLog("s2");
    log.append({ type: "system/prompt", content: "sys" });
    log.append({ type: "user/message", content: "read file" });
    log.append({ type: "turn/start", turn: 1 });
    const call = { id: "c1", type: "function" as const, function: { name: "read_file", arguments: '{"path":"a.txt"}' } };
    log.append({ type: "assistant/message", content: null, tool_calls: [call] });
    log.append({ type: "tool/start", call });
    log.append({ type: "tool/end", call, result: { content: "hello" }, durationMs: 12 });
    log.append({ type: "assistant/message", content: "done" });
    log.append({ type: "turn/end", turn: 1, reason: "stop" });

    const messages = log.deriveMessages();
    assert.equal(messages.length, 5);
    assert.equal(messages[2]?.tool_calls?.[0]?.id, "c1");
    assert.equal(messages[3]?.role, "tool");
    assert.equal(messages[3]?.tool_call_id, "c1");
    assert.equal(messages[3]?.content, "hello");

    const trace = log.deriveTrace();
    assert.equal(trace.length, 4);
    assert.equal(trace[2]?.kind, "tool");
    assert.equal(trace[2]?.name, "read_file");
    assert.equal(trace[2]?.durationMs, 12);
    assert.equal(trace[2]?.status, "ok");
    assert.equal(log.toJSON().events.length, 8);
  });

  it("imports legacy ChatMessage[] consistently", () => {
    const history: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "assistant", content: null, tool_calls: [{ id: "x", type: "function", function: { name: "f", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "x", content: "ok" },
      { role: "assistant", content: "final" },
    ];
    const log = SessionLog.fromMessages(history, "legacy-1");
    assert.equal(log.id, "legacy-1");
    assert.deepEqual(log.deriveMessages(), history);
  });
});
