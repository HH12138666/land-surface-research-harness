import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ModelAdapterRegistry, ParFlowAdapter, registerModelTools } from "../src/models/adapter.ts";
import { extractZip } from "../src/models/zip.ts";
import { createRuntime } from "../src/plugins.ts";
import { ToolRegistry } from "../src/tools.ts";
import type { ToolContext } from "../src/types.ts";

/** Build a tiny valid ZIP (stored entries) without any external dependency. */
function makeZip(entries: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const dataBuf = Buffer.from(e.content, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(0, 14); // CRC (reader does not verify for stored)
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

const SAMPLE_ZIP = makeZip([
  { name: "parflow-master/", content: "" },
  { name: "parflow-master/CMakeLists.txt", content: "cmake_minimum_required(VERSION 3.18)\n" },
  { name: "parflow-master/pfsimulator/", content: "" },
  { name: "parflow-master/examples/", content: "" },
]);

let root: string;
let corpusRoot: string;
let ctx: ToolContext;
const savedEnv: Record<string, string | undefined> = {};

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "pf-adapter-"));
  corpusRoot = path.join(root, "corpus");
  await fs.mkdir(path.join(corpusRoot, "01_ParFlow_PF-CLM"), { recursive: true });
  await fs.writeFile(path.join(corpusRoot, "01_ParFlow_PF-CLM", "ParFlow_GitHub_master.zip"), SAMPLE_ZIP);
  await fs.writeFile(path.join(root, "outside.pf"), "outside");
  await fs.mkdir(path.join(root, "cases"), { recursive: true });
  await fs.writeFile(path.join(root, "cases", "toy.pf"), "# ParFlow input\n");
  await fs.writeFile(
    path.join(root, "fake-build.cjs"),
    "const fs = require('fs'); fs.writeFileSync(process.env.PF_BUILD_DIR + '/parflow', 'placeholder');\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(root, "fake-run.cjs"),
    "const fs = require('fs'); fs.writeFileSync(process.env.PF_WORKDIR + '/' + process.env.PF_PREFIX + '.out', 'done');\n",
    "utf8",
  );
  ctx = { cwd: root };
  for (const k of ["PARFLOW_BUILD_COMMAND", "PARFLOW_RUN_COMMAND", "PARFLOW_EXECUTABLE", "PARFLOW_DOCKER_WORKSPACE", "CAPTURE_FILE"]) {
    savedEnv[k] = process.env[k];
  }
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await fs.rm(root, { recursive: true, force: true });
});

const makeTools = (): { registry: ModelAdapterRegistry; tools: ToolRegistry } => {
  const registry = new ModelAdapterRegistry().register(new ParFlowAdapter({ cwd: root, corpusRoot }));
  const tools = new ToolRegistry();
  registerModelTools(tools, registry);
  return { registry, tools };
};

describe("ZIP extraction", () => {
  it("extracts stored entries and rejects traversal", async () => {
    const dir = path.join(root, "zip-ok");
    const res = await extractZip(path.join(corpusRoot, "01_ParFlow_PF-CLM", "ParFlow_GitHub_master.zip"), dir);
    assert.equal(res.files, 1);
    assert.deepEqual(res.roots, ["parflow-master"]);
    assert.match(await fs.readFile(path.join(dir, "parflow-master", "CMakeLists.txt"), "utf8"), /cmake_minimum/);

    const bad = path.join(root, "evil.zip");
    await fs.writeFile(bad, makeZip([{ name: "../escape.txt", content: "bad" }]));
    await assert.rejects(() => extractZip(bad, path.join(root, "zip-bad")), /Unsafe path/);
  });
});

describe("ParFlow ModelAdapter", () => {
  it("prepares source once and reports ready=false without a toolchain", async () => {
    const adapter = new ParFlowAdapter({ cwd: root, corpusRoot });
    const report = await adapter.preflight();
    assert.equal(report.adapter, "parflow");
    assert.equal(report.source_prepared, false);
    assert.ok(Array.isArray(report.checks));
    assert.ok(report.checks.some((c) => c.name === "cmake" && c.required));
    assert.ok(report.guidance.length > 0);

    const first = await adapter.prepare();
    assert.equal(first.reused, false);
    assert.equal(first.source_dir, "models/parflow/src/parflow-master");
    assert.equal(first.files, 1);
    const second = await adapter.prepare();
    assert.equal(second.reused, true);
    assert.equal((await adapter.preflight()).source_prepared, true);
  });

  it("registers 5 model tools and blocks path escape", async () => {
    const { tools } = makeTools();
    assert.deepEqual(
      tools.list().map((t) => t.name),
      ["model_preflight", "model_prepare", "model_compile", "model_run", "model_status"],
    );
    const call = (name: string, args: Record<string, unknown>) =>
      tools.execute({ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } }, ctx);
    const pre = await call("model_preflight", {});
    assert.equal(pre.isError, true); // no cmake on this Windows host
    assert.match(pre.content, /"adapter": "parflow"/);
    const prep = await call("model_prepare", {});
    assert.equal(prep.isError, false);
    assert.match(prep.content, /reused/);
    const bad = await call("model_run", { input: "../outside.pf" });
    assert.equal(bad.isError, true);
    assert.match(bad.content, /escapes workspace/);
    assert.throws(() => new ModelAdapterRegistry().register(new ParFlowAdapter({ cwd: root, corpusRoot })).register(new ParFlowAdapter({ cwd: root, corpusRoot })), /Duplicate/);
  });

  it("compiles and runs through configured command templates, archiving records and outputs", async () => {
    process.env.PARFLOW_BUILD_COMMAND = `node "${path.join(root, "fake-build.cjs").replace(/\\/g, "/")}"`;
    process.env.PARFLOW_RUN_COMMAND = `node "${path.join(root, "fake-run.cjs").replace(/\\/g, "/")}"`;
    delete process.env.PARFLOW_EXECUTABLE;
    const { registry, tools } = makeTools();
    const adapter = registry.get("parflow")!;
    const report = (await adapter.preflight());
    assert.equal(report.ready, true); // custom commands satisfy prerequisites

    const call = (name: string, args: Record<string, unknown>) =>
      tools.execute({ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } }, ctx);

    const built = JSON.parse((await call("model_compile", { jobs: 2 })).content);
    assert.equal(built.status, "ok");
    assert.ok(built.executable && built.executable.endsWith("parflow"));
    const log = await fs.readFile(path.join(root, built.log_file), "utf8");
    assert.match(log, /> node/);

    const ran = JSON.parse((await call("model_run", { input: "cases/toy.pf", label: "toy" })).content);
    assert.equal(ran.status, "ok");
    assert.equal(ran.label, "toy");
    assert.equal(ran.build_id, built.id);
    assert.ok(ran.outputs.includes("cases/toy.out"));
    assert.equal(await fs.readFile(path.join(root, "cases", "toy.out"), "utf8"), "done");

    const status = JSON.parse((await call("model_status", {})).content);
    assert.equal(status.source_prepared, true);
    assert.equal(status.builds.length, 1);
    assert.equal(status.jobs.length, 1);
  });

  it("maps host paths into the Docker workspace for build and run templates", async () => {
    const captureBuild = path.join(root, "capture-build.cjs").replace(/\\/g, "/");
    const captureRun = path.join(root, "capture-run.cjs").replace(/\\/g, "/");
    const buildFile = path.join(root, "captured-build.json");
    const runFile = path.join(root, "captured-run.json");
    await fs.writeFile(captureBuild,
      "require('fs').writeFileSync(process.env.CAPTURE_FILE, JSON.stringify(process.argv.slice(2)));\n");
    await fs.writeFile(captureRun,
      `const fs=require('fs');fs.writeFileSync(process.env.CAPTURE_FILE,JSON.stringify({args:process.argv.slice(2),env:{PF_EXE:process.env.PF_EXE,PF_INPUT:process.env.PF_INPUT,PF_WORKDIR:process.env.PF_WORKDIR,PF_INSTALL_DIR:process.env.PF_INSTALL_DIR}}));\n`);
    await fs.mkdir(path.join(root, "cases"), { recursive: true });
    await fs.writeFile(path.join(root, "cases", "toy.py"), "# driver script\n");

    process.env.PARFLOW_DOCKER_WORKSPACE = "/workspace";
    process.env.CAPTURE_FILE = buildFile;
    process.env.PARFLOW_BUILD_COMMAND = `node "${captureBuild}" docker {workspace} {source} {build} {install} {jobs}`;
    process.env.PARFLOW_RUN_COMMAND = `node "${captureRun}" {executable} {script} {workdir} {install}`;
    delete process.env.PARFLOW_EXECUTABLE;
    try {
      const { registry, tools } = makeTools();
      const report = await registry.get("parflow")!.preflight();
      assert.ok(report.checks.some((c) => c.name === "docker" && c.required));
      assert.ok(report.guidance.some((g) => g.includes("Docker")));

      const call = (name: string, args: Record<string, unknown>) =>
        tools.execute({ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } }, ctx);

      const built = JSON.parse((await call("model_compile", { jobs: 2 })).content);
      assert.equal(built.status, "ok");
      const argv = JSON.parse(await fs.readFile(buildFile, "utf8")) as string[];
      assert.equal(argv[0], "docker");
      assert.equal(argv[1], root.replace(/\\/g, "/")); // {workspace} stays a host path
      assert.equal(argv[2], "/workspace/models/parflow/src/parflow-master");
      assert.equal(argv[3], `/workspace/models/parflow/builds/${built.id}`);
      assert.equal(argv[4], `${argv[3]}/install`);
      assert.equal(argv[5], "2");

      process.env.CAPTURE_FILE = runFile;
      const ran = JSON.parse((await call("model_run", { input: "cases/toy.py" })).content);
      assert.equal(ran.status, "ok");
      const captured = JSON.parse(await fs.readFile(runFile, "utf8")) as {
        args: string[]; env: Record<string, string>;
      };
      assert.equal(captured.args[1], "/workspace/cases/toy.py");
      assert.equal(captured.args[2], "/workspace/cases");
      assert.match(String(captured.args[3]), /^\/workspace\/models\/parflow\/builds\/.+\/install$/);
      assert.equal(captured.env.PF_WORKDIR, "/workspace/cases");
      assert.equal(captured.env.PF_INPUT, "/workspace/cases/toy.py");

      const status = JSON.parse((await call("model_status", {})).content);
      assert.equal(status.env_overrides.PARFLOW_DOCKER_WORKSPACE, "/workspace");
    } finally {
      delete process.env.PARFLOW_DOCKER_WORKSPACE;
      delete process.env.CAPTURE_FILE;
    }
  });

  it("rejects a Windows-shaped Docker workspace root from MSYS2 path conversion", async () => {
    process.env.PARFLOW_DOCKER_WORKSPACE = "D:/portable-git/workspace";
    process.env.PARFLOW_BUILD_COMMAND = "docker run --rm img {source}";
    delete process.env.PARFLOW_RUN_COMMAND;
    try {
      const adapter = new ParFlowAdapter({ cwd: root, corpusRoot });
      const report = await adapter.preflight();
      assert.equal(report.ready, false);
      assert.ok(report.blockers.some((b) => b.includes("PARFLOW_DOCKER_WORKSPACE")));
      assert.ok(report.guidance.some((g) => g.includes("MSYS2_ENV_CONV_EXCL")));
      await assert.rejects(() => adapter.compile(), /POSIX path/);
    } finally {
      delete process.env.PARFLOW_DOCKER_WORKSPACE;
      delete process.env.PARFLOW_BUILD_COMMAND;
    }
  });

  it("exposes model tools only in the full profile", () => {
    const research = createRuntime("research", { cwd: root, corpusRoot });
    const full = createRuntime("full", { cwd: root, corpusRoot });
    assert.equal(research.tools.get("model_preflight"), undefined);
    assert.ok(full.tools.get("model_preflight"));
    assert.ok(full.context.state.get("modelAdapters") instanceof ModelAdapterRegistry);
  });
});
