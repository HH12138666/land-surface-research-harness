import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { OpenAICompatibleProvider, ProviderError, resolveChatEndpoint } from "../src/provider.ts";

describe("resolveChatEndpoint", () => {
  it("normalizes common base URL shapes", () => {
    assert.equal(resolveChatEndpoint("https://api.openai.com/v1"), "https://api.openai.com/v1/chat/completions");
    assert.equal(resolveChatEndpoint("https://api.openai.com/v1/"), "https://api.openai.com/v1/chat/completions");
    assert.equal(resolveChatEndpoint("http://localhost:11434"), "http://localhost:11434/v1/chat/completions");
    assert.equal(
      resolveChatEndpoint("https://example.com/custom/chat/completions"),
      "https://example.com/custom/chat/completions",
    );
  });
});

describe("OpenAICompatibleProvider against a local fake server", () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/v1/error/chat/completions") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end('{"error":{"message":"bad key"}}');
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const payload = JSON.parse(body || "{}") as { stream?: boolean };
      if (payload.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const frames = [
          { choices: [{ delta: { content: "Hi " } }] },
          { choices: [{ delta: { content: "there" } }] },
          {
            choices: [{
              delta: {
                tool_calls: [{ index: 0, id: "call_abc", type: "function", function: { name: "read", arguments: '{"pa' } }],
              },
            }],
          },
          {
            choices: [{
              delta: {
                tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }],
              },
            }],
          },
          { choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
        ];
        for (const frame of frames) res.write(`data: ${JSON.stringify(frame)}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: "plain", tool_calls: [] }, finish_reason: "stop" }],
            usage: { prompt_tokens: 3, completion_tokens: 1 },
          }),
        );
      }
    });
  });

  let baseUrl = "";

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}/v1`;
  });

  after(() => server.close());

  it("assembles streamed text and fragmented tool-call deltas", async () => {
    const provider = new OpenAICompatibleProvider({ apiKey: "test", baseUrl, model: "fake", stream: true });
    let deltaText = "";
    const result = await provider.chat({
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "read", description: "read", parameters: { type: "object" } }],
      onTextDelta: (d) => (deltaText += d),
    });
    assert.equal(result.content, "Hi there");
    assert.equal(deltaText, "Hi there");
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0]!.id, "call_abc");
    assert.equal(result.toolCalls[0]!.function.name, "read");
    assert.equal(result.toolCalls[0]!.function.arguments, '{"path":"a.ts"}');
    assert.equal(result.usage?.promptTokens, 10);
  });

  it("handles non-streaming responses", async () => {
    const provider = new OpenAICompatibleProvider({ apiKey: "test", baseUrl, model: "fake", stream: false });
    const result = await provider.chat({ messages: [{ role: "user", content: "hi" }], tools: [] });
    assert.equal(result.content, "plain");
    assert.equal(result.finishReason, "stop");
  });

  it("surfaces HTTP errors with status", async () => {
    const provider = new OpenAICompatibleProvider({
      apiKey: "bad",
      baseUrl: `${baseUrl}/error/chat/completions`,
      model: "fake",
      stream: false,
    });
    await assert.rejects(provider.chat({ messages: [], tools: [] }), (err: unknown) => {
      assert.ok(err instanceof ProviderError);
      assert.equal(err.status, 401);
      assert.match(err.message, /bad key/);
      return true;
    });
  });
});
