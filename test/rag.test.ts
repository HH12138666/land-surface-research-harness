import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  RagCorpusMissingError,
  RagStore,
  buildRagIndex,
  describeCorpus,
  formatHit,
  searchRag,
  tokenize,
} from "../src/rag/corpus.ts";
import { registerRagTools } from "../src/tools/rag.ts";
import { ToolRegistry } from "../src/tools.ts";
import type { ToolCall } from "../src/types.ts";

const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `call_${name}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

const SAMPLE: Record<string, Record<string, unknown>[]> = {
  documents: [
    {
      id: "doc1", text: "陆面过程模型中的地下水的变化对土壤水运动有显著影响。ParFlow uses Solver.MaxIter to control the nonlinear solver.",
      title: "ParFlow User Manual", section: "Solver", source: "manual.pdf", url: "https://example.org/manual",
      page: 12, part: 1, format: "pdf", revision: "v3.15.0",
    },
    {
      id: "doc2", text: "蒸散发与地表能量平衡是陆面过程的核心变量，ERA5-Land 提供气象驱动。",
      title: "LSM Theory", section: "Energy balance", source: "theory.tex", line_start: 40, line_end: 48,
    },
  ],
  code: [
    {
      id: "code1", text: "subroutine pf_solver()\n  integer :: Solver.MaxIter\nend subroutine",
      title: "ParFlow Source", source: "parflow.zip!pfsimulator/parflow.F90", line_start: 1, line_end: 3, format: "f90",
    },
  ],
  examples: [
    { id: "ex1", text: "Solver.MaxIter = 10  # example configuration", title: "ParFlow Examples", source: "examples/default.py" },
  ],
  bibliography: [
    { id: "bib1", text: "@article{parflow2020, title={ParFlow}}", title: "Bibliography", source: "refs.bib" },
  ],
  auxiliary: [{ id: "aux1", text: "3.15.0 2020 2021 2022", title: "Aux", source: "misc.txt" }],
};

async function makeCorpus(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rag-test-"));
  const dir = path.join(root, "HydroClean");
  await fs.mkdir(dir, { recursive: true });
  const counts: Record<string, number> = {};
  for (const [kind, rows] of Object.entries(SAMPLE)) {
    counts[kind] = rows.length;
    await fs.writeFile(path.join(dir, `${kind}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  }
  await fs.writeFile(path.join(dir, "counts.json"), JSON.stringify(counts), "utf8");
  return root;
}

describe("RAG corpus", () => {
  it("tokenizes dotted keys, English words and CJK bigrams", () => {
    const tokens = tokenize("Solver.MaxIter 地下水的变化 and the solver");
    assert.ok(tokens.includes("solver.maxiter"));
    assert.ok(tokens.includes("solver"));
    assert.ok(tokens.includes("maxiter"));
    assert.ok(tokens.includes("地下"));
    assert.ok(tokens.includes("变化"));
    assert.ok(!tokens.includes("the"));
    assert.ok(!tokens.includes("and"));
  });

  it("loads chunks with provenance and builds an inverted index", async () => {
    const root = await makeCorpus();
    const desc = await describeCorpus(root);
    assert.equal(desc.present, true);
    const idx = await buildRagIndex(root);
    assert.equal(idx.stats.chunks, 6);
    assert.equal(idx.stats.by_kind.code, 1);
    assert.equal(idx.stats.sources, 6);
    assert.ok(idx.postings.size > 20);
    assert.ok(idx.stats.postings > idx.stats.chunks);
    assert.equal(idx.byId.get("doc1")?.page, 12);
    assert.equal(idx.byId.get("code1")?.line_end, 3);
  });

  it("ranks Chinese, dotted-key and code queries with provenance", async () => {
    const root = await makeCorpus();
    const idx = await buildRagIndex(root);
    const zh = searchRag(idx, { q: "地下水的变化" });
    assert.equal(zh[0]?.chunk.id, "doc1");
    assert.match(formatHit(zh[0]!), /page 12/);
    assert.match(formatHit(zh[0]!), /https:\/\/example.org\/manual/);

    const key = searchRag(idx, { q: "Solver.MaxIter" });
    assert.ok(key.length >= 2);
    assert.ok(key.every((h) => h.snippet.length > 0));

    const code = searchRag(idx, { q: "subroutine", kind: "code" });
    assert.equal(code.length, 1);
    assert.equal(code[0]?.chunk.source, "parflow.zip!pfsimulator/parflow.F90");
    assert.match(formatHit(code[0]!), /lines 1-3/);
  });

  it("applies kind/source/title filters and limit", async () => {
    const root = await makeCorpus();
    const idx = await buildRagIndex(root);
    assert.equal(searchRag(idx, { q: "ParFlow", kind: "bibliography" }).length, 1);
    assert.equal(searchRag(idx, { q: "ParFlow", title: "user manual" }).length, 1);
    assert.equal(searchRag(idx, { q: "ParFlow", source: "theory.tex" }).length, 0);
    assert.equal(searchRag(idx, { q: "ParFlow", limit: 2 }).length, 2);
    assert.deepEqual(searchRag(idx, { q: "完全不存在的词" }), []);
    assert.deepEqual(searchRag(idx, { q: "" }), []);
  });

  it("lazy store builds once and reports missing corpus clearly", async () => {
    const root = await makeCorpus();
    const store = new RagStore(root);
    assert.equal(store.peek(), null);
    const a = await store.ensure();
    const b = await store.ensure();
    assert.equal(a, b);
    assert.equal(store.peek(), a);
    const missing = await describeCorpus(path.join(os.tmpdir(), "rag-test-does-not-exist"));
    assert.equal(missing.present, false);
    await assert.rejects(() => buildRagIndex(missing.dir), RagCorpusMissingError);
  });
});

describe("RAG tools", () => {
  it("registers rag_search / rag_get_chunk / rag_status and returns cited hits", async () => {
    const root = await makeCorpus();
    const registry = registerRagTools(new ToolRegistry(), root);
    assert.deepEqual(
      registry.list().map((t) => t.name),
      ["rag_search", "rag_get_chunk", "rag_status"],
    );
    const ctx = { cwd: root };
    const status = await registry.execute(call("rag_status", {}), ctx);
    assert.equal(status.isError, false);
    assert.match(status.content, /index: not built yet/);

    const hit = await registry.execute(call("rag_search", { q: "地下水的变化", limit: 3 }), ctx);
    assert.equal(hit.isError, false);
    assert.match(hit.content, /doc1/);
    assert.match(hit.content, /page 12/);

    const full = await registry.execute(call("rag_get_chunk", { id: "doc1" }), ctx);
    assert.match(full.content, /revision: v3.15.0/);
    assert.match(full.content, /陆面过程模型中的地下水的变化/);

    const after = await registry.execute(call("rag_status", {}), ctx);
    assert.match(after.content, /index: ready \| chunks 6/);

    const filtered = await registry.execute(call("rag_search", { q: "ParFlow", kind: "code" }), ctx);
    assert.match(filtered.content, /code1/);
    assert.doesNotMatch(filtered.content, /doc1/);

    const missing = await registry.execute(call("rag_get_chunk", { id: "nope" }), ctx);
    assert.equal(missing.isError, true);
  });

  it("fails gracefully when the corpus has not been imported", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rag-empty-"));
    const registry = registerRagTools(new ToolRegistry(), root);
    const ctx = { cwd: root };
    const res = await registry.execute(call("rag_search", { q: "ParFlow" }), ctx);
    assert.equal(res.isError, true);
    assert.match(res.content, /npm run rag:import/);
    const status = await registry.execute(call("rag_status", {}), ctx);
    assert.equal(status.isError, true);
    assert.match(status.content, /RAG corpus not found/);
  });
});
