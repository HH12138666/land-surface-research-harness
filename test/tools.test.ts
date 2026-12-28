import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createBuiltinTools, resolveSafePath } from "../src/tools/builtins.ts";
import { ToolRegistry, validateArgs } from "../src/tools.ts";
import type { ToolCall, ToolContext } from "../src/types.ts";

function call(name: string, args: Record<string, unknown>, id = "c1"): ToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

describe("ToolRegistry", () => {
  const tools = new ToolRegistry().register({
    name: "add",
    description: "add two numbers",
    parameters: {
      type: "object",
      properties: { a: { type: "integer" }, b: { type: "integer" } },
      required: ["a", "b"],
    },
    execute: (args) => ({ content: String(Number(args.a) + Number(args.b)) }),
  });
  const ctx: ToolContext = { cwd: process.cwd() };

  it("validates required fields and primitive types", async () => {
    assert.equal((await tools.execute(call("add", { a: 1, b: 2 }), ctx)).content, "3");
    const missing = await tools.execute(call("add", { a: 1 }), ctx);
    assert.equal(missing.isError, true);
    assert.match(missing.content, /missing required field "b"/);
    const badType = await tools.execute(call("add", { a: "x", b: 2 }), ctx);
    assert.equal(badType.isError, true);
    assert.match(badType.content, /should be integer/);
  });

  it("reports unknown tools and malformed JSON as errors", async () => {
    const unknown = await tools.execute(call("nope", {}), ctx);
    assert.equal(unknown.isError, true);
    assert.match(unknown.content, /Unknown tool/);
    const badJson: ToolCall = { id: "c", type: "function", function: { name: "add", arguments: "{bad" } };
    const result = await tools.execute(badJson, ctx);
    assert.equal(result.isError, true);
    assert.match(result.content, /Invalid JSON/);
  });

  it("validates enums directly", () => {
    const schema = { type: "object", properties: { mode: { type: "string", enum: ["fast", "slow"] } } };
    assert.equal(validateArgs(schema, { mode: "fast" }), null);
    assert.match(validateArgs(schema, { mode: "medium" }) ?? "", /must be one of/);
  });
});

describe("builtin tools", () => {
  let root: string;
  let tools: ToolRegistry;
  let ctx: ToolContext;

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "harness-test-"));
    tools = createBuiltinTools();
    ctx = { cwd: root };
  });

  after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("writes, reads, edits, lists and searches files", async () => {
    const written = await tools.execute(call("write_file", { path: "src/hello.ts", content: "const x = 1;\n" }), ctx);
    assert.ok(!written.isError);
    assert.match(written.content, /Wrote/);

    const read = await tools.execute(call("read_file", { path: "src/hello.ts" }), ctx);
    assert.equal(read.content, "const x = 1;\n");

    const edited = await tools.execute(
      call("edit_file", { path: "src/hello.ts", old_string: "const x = 1;", new_string: "const x = 2;" }),
      ctx,
    );
    assert.ok(!edited.isError);
    assert.equal((await tools.execute(call("read_file", { path: "src/hello.ts" }), ctx)).content, "const x = 2;\n");

    const listed = await tools.execute(call("list_dir", { path: "src" }), ctx);
    assert.match(listed.content, /hello\.ts/);

    const found = await tools.execute(call("search_files", { query: "const x" }), ctx);
    assert.match(found.content, /src\/hello\.ts:1:/);
  });

  it("rejects ambiguous edit_file replacements", async () => {
    await tools.execute(call("write_file", { path: "dup.txt", content: "same\nsame\n" }), ctx);
    const res = await tools.execute(call("edit_file", { path: "dup.txt", old_string: "same", new_string: "diff" }), ctx);
    assert.equal(res.isError, true);
    assert.match(res.content, /not unique/);
  });

  it("blocks paths escaping the workspace root", () => {
    assert.throws(() => resolveSafePath(root, "../outside.txt"), /escapes workspace root/);
    assert.throws(() => resolveSafePath(root, "/etc/passwd"), /escapes workspace root/);
  });

  it("runs shell commands and captures output", async () => {
    const res = await tools.execute(call("run_command", { command: "echo hello-harness" }), ctx);
    assert.ok(!res.isError);
    assert.match(res.content, /hello-harness/);
  });
});
