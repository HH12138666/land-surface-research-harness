import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ToolRegistry } from "../src/tools.ts";
import { registerKnowledgeTools } from "../src/tools/knowledge.ts";
import {
  VOCABULARY,
  buildTagDB,
  loadTagDB,
  queryTagDB,
  tagSource,
  type Manifest,
} from "../src/knowledge/tagdb.ts";
import type { ToolCall } from "../src/types.ts";

const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `call_${name}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

const corpusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "corpus");
const manifest = JSON.parse(
  await import("node:fs/promises").then((fs) => fs.readFile(path.join(corpusRoot, "manifest.json"), "utf8"))
) as Manifest;
const db = buildTagDB(manifest, "2026-12-28T00:00:00Z");
const ctx = { cwd: path.resolve(corpusRoot, "..") };

describe("Tag DB", () => {
  it("tags ParFlow manual with model, doctype and license", () => {
    const tags = tagSource({
      relpath: "01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      url: "https://parflow.readthedocs.io/_/downloads/en/latest/pdf/",
      section: "ParFlow + PF-CLM",
      item: "ParFlow User Manual",
      version: "v3.15.0",
      note: "GNU FDL；含用户手册、模型方程、输入键、Python API、安装指南、CLM 驱动与算例",
    });
    assert.ok(tags.model.includes("ParFlow"));
    assert.ok(tags.doctype.includes("user_manual"));
    assert.ok(tags.doctype.includes("input_keys"));
    assert.ok(tags.doctype.includes("python_api"));
    assert.deepEqual(tags.module, ["core_lsp"]);
    assert.ok(tags.process.includes("陆面过程"));
    assert.deepEqual(tags.license, ["GNU FDL"]);
    assert.deepEqual(tags.license_class, ["open"]);
  });

  it("marks restricted HydroGeoSphere manuals as groundwater extension", () => {
    const rec = db.records.find((r) => r.relpath.includes("HGS_Theory_Manual"));
    assert.ok(rec);
    assert.deepEqual(rec.tags.license_class, ["restricted"]);
    assert.deepEqual(rec.tags.model, ["HydroGeoSphere"]);
    assert.deepEqual(rec.tags.module, ["groundwater_extension"]);
  });

  it("keeps every generated tag inside the controlled vocabulary", () => {
    for (const rec of db.records) {
      for (const [dim, values] of Object.entries(rec.tags)) {
        const allowed = VOCABULARY[dim as keyof typeof VOCABULARY] as readonly string[];
        for (const value of values) assert.ok(allowed.includes(value), `${dim}=${value}`);
      }
    }
  });

  it("supports combined tag filters and keyword search", () => {
    const theory = queryTagDB(db, { model: "MODFLOW 6", doctype: "theory_manual" });
    assert.ok(theory.length >= 3);
    assert.ok(theory.every((r) => r.tags.model.includes("MODFLOW 6") && r.tags.doctype.includes("theory_manual")));

    const predformer = queryTagDB(db, { q: "PredFormer" });
    assert.equal(predformer.length, 1);
    assert.match(predformer[0]!.relpath, /PredFormer/);

    const openOnly = queryTagDB(db, { license_class: "open", limit: 3 });
    assert.equal(openOnly.length, 3);
    assert.ok(openOnly.every((r) => r.tags.license_class.includes("open")));

    const lsp = queryTagDB(db, { module: "core_lsp" });
    const gw = queryTagDB(db, { module: "groundwater_extension" });
    assert.equal(lsp.length + gw.length, db.stats.total);
    assert.ok(gw.every((r) => r.tags.category.includes("地下水扩展模块")));
    assert.ok(queryTagDB(db, { process: "地表-地下水耦合" }).length > 0);
  });

  it("loads the generated tagdb.json consistently with manifest.json", async () => {
    const loaded = await loadTagDB(corpusRoot);
    assert.equal(loaded.stats.total, db.stats.total);
    assert.equal(loaded.records.length, manifest.sources.length);
  });
});

describe("Knowledge tools", () => {
  const tools = registerKnowledgeTools(new ToolRegistry(), corpusRoot);

  it("search_library returns provenance URLs", async () => {
    const res = await tools.execute(call("search_library", { model: "ParFlow", doctype: "release_notes" }), ctx);
    assert.equal(res.isError, false);
    assert.match(res.content, /ParFlow_RELEASE-NOTES.md/);
    assert.match(res.content, /https:\/\/raw\.githubusercontent\.com\/parflow\/parflow/);
  });

  it("get_source_detail returns sha256 and rejects unknown sources", async () => {
    const ok = await tools.execute(call("get_source_detail", { relpath: "PredFormer_2410.04733.pdf" }), ctx);
    assert.equal(ok.isError, false);
    assert.match(ok.content, /sha256: [0-9a-f]{64}/);

    const missing = await tools.execute(call("get_source_detail", { relpath: "does-not-exist.pdf" }), ctx);
    assert.equal(missing.isError, true);
  });

  it("list_vocabulary exposes dimension values and stats", async () => {
    const res = await tools.execute(call("list_vocabulary", {}), ctx);
    assert.match(res.content, /records: 41/);
    assert.match(res.content, /by module:/);
    assert.match(res.content, /license_class \(3\)/);

    const dim = await tools.execute(call("list_vocabulary", { dimension: "model" }), ctx);
    assert.match(dim.content, /MODFLOW 6/);
  });
});
