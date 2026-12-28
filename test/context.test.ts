import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estimateTokens, messageTokens, trimMessages } from "../src/context.ts";
import type { ChatMessage } from "../src/types.ts";

function toolTurn(id: string, text: string): ChatMessage[] {
  return [
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id, type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } }],
    },
    { role: "tool", tool_call_id: id, content: text },
  ];
}

describe("context trimming", () => {
  it("estimates CJK and ASCII tokens differently", () => {
    assert.ok(estimateTokens("你好世界") >= 4);
    assert.ok(estimateTokens("abcd") < estimateTokens("你好"));
  });

  it("keeps system prompt and latest user message within budget", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "SYS" },
      ...Array.from({ length: 10 }, (_, i) => ({ role: "user" as const, content: `old message ${i}` })),
      { role: "user", content: "latest question" },
    ];
    const trimmed = trimMessages(messages, { budget: 60 });
    assert.equal(trimmed[0]!.content, "SYS");
    assert.equal(trimmed.at(-1)!.content, "latest question");
    assert.ok(trimmed.length < messages.length);
  });

  it("never splits an assistant tool_calls message from its tool result", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "SYS" },
      ...toolTurn("c1", "first output"),
      ...toolTurn("c2", "second output"),
      { role: "user", content: "final" },
    ];
    // Budget allows only one tool turn + system + final
    const budget = messageTokens(messages[0]!) + messageTokens(messages.at(-1)!) + 40;
    const trimmed = trimMessages(messages, { budget });

    const assistantCalls = trimmed.filter((m) => m.role === "assistant" && m.tool_calls?.length);
    const toolIds = trimmed.filter((m) => m.role === "tool").map((m) => m.tool_call_id);
    assert.equal(assistantCalls.length, 1);
    assert.deepEqual(toolIds, assistantCalls[0]!.tool_calls!.map((c) => c.id));
    assert.equal(trimmed.at(-1)!.content, "final");
  });

  it("caps oversized tool outputs", () => {
    const messages: ChatMessage[] = [
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "A".repeat(500) },
    ];
    const trimmed = trimMessages(messages, { budget: 100_000, maxToolOutputChars: 100 });
    assert.match(trimmed[1]!.content ?? "", /truncated 400 chars/);
  });
});
