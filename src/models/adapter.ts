import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { resolveSafePath } from "../tools/builtins.ts";
import { extractZip } from "./zip.ts";
import type { Tool, ToolContext, ToolExecutionResult } from "../types.ts";

const execFileAsync = promisify(execFile);
const MAX_LOG_CHARS = 6_000;

export interface PreflightCheck {
  name: string;
  found: boolean;
  version?: string;
  required: boolean;
}

export interface PreflightReport {
  adapter: string;
  ready: boolean;
  source_prepared: boolean;
  checks: PreflightCheck[];
  blockers: string[];
  guidance: string[];
}

export interface PrepareResult {
  adapter: string;
  version: string;
  archive: string;
  source_dir: string;
  files: number;
  bytes: number;
  reused: boolean;
}

export interface BuildRecord {
  id: string;
  adapter: string;
  created_at: string;
  status: "ok" | "failed";
  source_dir: string;
  build_dir: string;
  command: string;
  exit_code: number | string;
  duration_ms: number;
  log_file: string;
  executable?: string;
  error?: string;
}

export interface JobRecord {
  id: string;
  adapter: string;
  created_at: string;
  status: "ok" | "failed";
  input: string;
  label?: string;
  build_id?: string;
  command: string;
  workdir: string;
  exit_code: number | string;
  duration_ms: number;
  stdout_file: string;
  stderr_file: string;
  outputs: string[];
  error?: string;
}

export interface ModelAdapter {
  readonly name: string;
  readonly version: string;
  preflight(): Promise<PreflightReport>;
  prepare(): Promise<PrepareResult>;
  compile(opts: { jobs?: number; clean?: boolean }): Promise<BuildRecord>;
  run(opts: { input: string; timeout_ms?: number; label?: string }): Promise<JobRecord>;
  status(): Promise<Record<string, unknown>>;
}

/** Unified registry so future MODFLOW 6 / PFLOTRAN adapters plug in identically. */
export class ModelAdapterRegistry {
  private readonly adapters = new Map<string, ModelAdapter>();

  register(adapter: ModelAdapter): this {
    if (this.adapters.has(adapter.name)) throw new Error(`Duplicate model adapter: ${adapter.name}`);
    this.adapters.set(adapter.name, adapter);
    return this;
  }

  get(name: string): ModelAdapter | undefined {
    return this.adapters.get(name);
  }

  list(): ModelAdapter[] {
    return [...this.adapters.values()];
  }
}

interface ProcessRun {
  code: number | string;
  stdout: string;
  stderr: string;
  durationMs: number;
}

async function runShell(
  command: string,
  opts: { cwd: string; signal?: AbortSignal; timeoutMs: number; env?: Record<string, string> },
): Promise<ProcessRun> {
  const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
  const args = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command];
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(shell, args, {
      cwd: opts.cwd,
      maxBuffer: 8 * 1024 * 1024,
      signal,
      windowsHide: true,
      windowsVerbatimArguments: process.platform === "win32",
      env: { ...process.env, ...opts.env },
    });
    return { code: 0, stdout, stderr, durationMs: Date.now() - started };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string; name?: string };
    return {
      code: typeof e.code === "number" ? e.code : e.name === "AbortError" ? "aborted" : "non-zero",
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? String(err),
      durationMs: Date.now() - started,
    };
  }
}

async function probeVersion(cmd: string): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, ["--version"], {
      timeout: 5_000,
      windowsHide: true,
    });
    return (stdout || stderr).trim().split(/\r?\n/)[0]?.slice(0, 120) ?? "ok";
  } catch {
    return undefined;
  }
}

async function firstFound(candidates: string[]): Promise<{ cmd: string; version: string } | undefined> {
  for (const cmd of candidates) {
    const version = await probeVersion(cmd);
    if (version) return { cmd, version };
  }
  return undefined;
}

function rel(cwd: string, target: string): string {
  return path.relative(cwd, target).split(path.sep).join("/");
}

function clip(text: string, max = MAX_LOG_CHARS): string {
  return text.length > max ? `...[truncated ${text.length - max} chars]\n${text.slice(-max)}` : text;
}

function q(value: string): string {
  // Windows accepts forward slashes for paths; avoiding backslashes also keeps
  // paths safe when embedded inside command strings (e.g. node -e "..." / JSON).
  return process.platform === "win32" ? `"${value.replace(/\\/g, "/")}"` : `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Optional host -> container path mapping for a Docker-based toolchain.
 * When PARFLOW_DOCKER_WORKSPACE=/workspace is set, every path placeholder in
 * PARFLOW_BUILD_COMMAND / PARFLOW_RUN_COMMAND becomes a container path, while
 * {workspace} stays the host path used for `-v {workspace}:/workspace`.
 */
/**
 * The container workspace root must stay a POSIX path. Git Bash/MSYS2 rewrites
 * env values starting with "/" into Windows paths (e.g. /workspace becomes
 * D:/.../PortableGit/workspace), which silently produces unusable commands.
 */
export function dockerWorkspaceRoot(): string | undefined {
  const root = process.env.PARFLOW_DOCKER_WORKSPACE;
  if (!root) return undefined;
  if (!root.startsWith("/")) {
    throw new Error(
      `PARFLOW_DOCKER_WORKSPACE must be a POSIX path inside the container (e.g. /workspace), got "${root}". ` +
      "Git Bash/MSYS2 converts env values starting with '/': start the service from PowerShell/cmd, " +
      "or set MSYS2_ENV_CONV_EXCL=PARFLOW_DOCKER_WORKSPACE.",
    );
  }
  return root.replace(/\/+$/, "");
}

function mappedPath(cwd: string, absolute: string): string {
  const normalized = absolute.replace(/\\/g, "/");
  const root = dockerWorkspaceRoot();
  if (!root || !absolute) return normalized;
  const relative = path.relative(cwd, absolute).split(path.sep).join("/");
  return `${root}/${relative}`.replace(/\/{2,}/g, "/");
}

function qPath(cwd: string, absolute: string): string {
  return q(mappedPath(cwd, absolute));
}

/** Wall-clock budget for a real (containerized) build; default 30 minutes. */
function compileTimeoutMs(): number {
  const raw = Number(process.env.PARFLOW_BUILD_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0
    ? Math.min(3_600_000, Math.max(60_000, Math.floor(raw)))
    : 1_800_000;
}

function dockerMode(): boolean {
  const templates = [process.env.PARFLOW_BUILD_COMMAND, process.env.PARFLOW_RUN_COMMAND]
    .filter((v): v is string => Boolean(v))
    .join(" ");
  return Boolean(process.env.PARFLOW_DOCKER_WORKSPACE) || /\bdocker\b/i.test(templates);
}

async function findExecutable(dir: string, names: string[], maxDepth = 4): Promise<string | undefined> {
  const walk = async (current: string, depth: number): Promise<string | undefined> => {
    if (depth > maxDepth) return undefined;
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const name of names) {
      if (entries.some((e) => e.isFile() && e.name === name)) return path.join(current, name);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || ["CMakeFiles", ".git", "node_modules"].includes(entry.name)) continue;
      const hit = await walk(path.join(current, entry.name), depth + 1);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(dir, 0);
}

async function listRecords<T>(dir: string, filename: string, limit = 10): Promise<T[]> {
  const dirs = (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse()
    .slice(0, limit);
  const out: T[] = [];
  for (const d of dirs) {
    const rec = await fs.readFile(path.join(dir, d, filename), "utf8")
      .then((s) => JSON.parse(s) as T)
      .catch(() => null);
    if (rec) out.push(rec);
  }
  return out;
}

export class ParFlowAdapter implements ModelAdapter {
  readonly name = "parflow";
  readonly version = "master";
  private readonly cwd: string;
  private readonly corpusRoot: string;
  private readonly baseDir: string;
  private readonly srcDir: string;
  private readonly buildsDir: string;
  private readonly jobsDir: string;

  constructor(opts: { cwd: string; corpusRoot?: string }) {
    this.cwd = path.resolve(opts.cwd);
    this.corpusRoot = path.resolve(opts.corpusRoot ?? path.join(this.cwd, "corpus"));
    this.baseDir = path.join(this.cwd, "models", "parflow");
    this.srcDir = path.join(this.baseDir, "src");
    this.buildsDir = path.join(this.baseDir, "builds");
    this.jobsDir = path.join(this.baseDir, "jobs");
  }

  get sourceRoot(): string {
    return path.join(this.srcDir, "parflow-master");
  }

  async preflight(): Promise<PreflightReport> {
    // Note: do not probe wsl.exe here — Windows sandboxes frequently blacklist it,
    // and simply launching it for a version check can terminate the host process.
    const [cmake, cc, mpi, buildTool, python, docker] = await Promise.all([
      firstFound(process.env.PARFLOW_CMAKE ? [process.env.PARFLOW_CMAKE] : ["cmake"]),
      firstFound(["gcc", "clang", "cl", "mpicc", "cc"]),
      firstFound(["mpicc", "mpiexec", "mpirun"]),
      firstFound(["ninja", "make", "nmake"]),
      firstFound(["python", "python3"]),
      firstFound(["docker"]),
    ]);
    const customBuild = Boolean(process.env.PARFLOW_BUILD_COMMAND);
    const customRun = Boolean(process.env.PARFLOW_RUN_COMMAND || process.env.PARFLOW_EXECUTABLE);
    const containerBuild = dockerMode();
    const checks: PreflightCheck[] = [
      { name: "cmake", found: Boolean(cmake), version: cmake?.version, required: !customBuild },
      { name: "C compiler", found: Boolean(cc), version: cc?.version, required: !customBuild },
      { name: "MPI", found: Boolean(mpi), version: mpi?.version, required: !customBuild },
      { name: "make/ninja", found: Boolean(buildTool), version: buildTool?.version, required: false },
      { name: "python", found: Boolean(python), version: python?.version, required: false },
      { name: "docker", found: Boolean(docker), version: docker?.version, required: containerBuild },
    ];
    const blockers = checks.filter((c) => c.required && !c.found).map((c) => `missing required tool: ${c.name}`);
    const guidance: string[] = [];
    const workspaceRoot = process.env.PARFLOW_DOCKER_WORKSPACE;
    if (workspaceRoot && !workspaceRoot.startsWith("/")) {
      blockers.push("invalid PARFLOW_DOCKER_WORKSPACE: expected a container POSIX path such as /workspace");
      guidance.push(
        `PARFLOW_DOCKER_WORKSPACE="${workspaceRoot}" 不是容器内路径。Git Bash/MSYS2 会把以 / 开头的环境变量值转成 Windows 路径；` +
        "请用 PowerShell/cmd 启动服务，或设置 MSYS2_ENV_CONV_EXCL=PARFLOW_DOCKER_WORKSPACE。",
      );
    }
    if (containerBuild && !docker) {
      guidance.push("已配置 Docker 命令模板但宿主找不到 docker：请安装并启动 Docker Desktop（WSL2 后端），或改用远程 Docker 主机。");
    }
    if (containerBuild && docker) {
      guidance.push(`Docker 通道已就绪（${docker.version}）。若镜像尚未构建，先执行 docker build -f docker/Dockerfile -t lsp-harness/parflow-toolchain:3.15 docker`);
    }
    if (blockers.length) {
      guidance.push(
        "本机缺少 ParFlow 编译工具链。推荐用 Docker 提供可复现环境（如 ghcr.io/parflow/parflow 或自编镜像），",
      );
      guidance.push("或配置 PARFLOW_BUILD_COMMAND / PARFLOW_RUN_COMMAND 指向已有编译机；不要把编译依赖强行装到 Windows 宿主。");
    }
    if (process.platform === "win32") {
      guidance.push("Windows 宿主通常缺少原生 MPI/编译工具链，且部分沙箱会拦截 wsl.exe；建议使用 Docker 或远程编译机。");
    }
    if (!customRun) guidance.push("运行阶段可用 PARFLOW_EXECUTABLE 指定 parflow 可执行文件，或由 model_compile 自动记录。");
    const sourceReady = await fs.access(path.join(this.sourceRoot, "CMakeLists.txt")).then(() => true).catch(() => false);
    return {
      adapter: this.name,
      ready: blockers.length === 0,
      source_prepared: sourceReady,
      checks,
      blockers,
      guidance,
    };
  }

  async prepare(): Promise<PrepareResult> {
    if (await fs.access(path.join(this.sourceRoot, "CMakeLists.txt")).then(() => true).catch(() => false)) {
      return {
        adapter: this.name,
        version: this.version,
        archive: rel(this.cwd, path.join(this.corpusRoot, "01_ParFlow_PF-CLM", "ParFlow_GitHub_master.zip")),
        source_dir: rel(this.cwd, this.sourceRoot),
        files: 0,
        bytes: 0,
        reused: true,
      };
    }
    const archive = path.join(this.corpusRoot, "01_ParFlow_PF-CLM", "ParFlow_GitHub_master.zip");
    try {
      await fs.access(archive);
    } catch {
      throw new Error(
        `ParFlow source archive not found: ${rel(this.cwd, archive)}. Run "python corpus/scripts/fetch_sources.py" first.`,
      );
    }
    const res = await extractZip(archive, this.srcDir);
    if (!res.roots.includes("parflow-master")) {
      throw new Error(`Unexpected source root in archive: ${res.roots.join(", ")}`);
    }
    for (const required of ["CMakeLists.txt", "pfsimulator", "examples"]) {
      if (!await fs.access(path.join(this.sourceRoot, required)).then(() => true).catch(() => false)) {
        throw new Error(`ParFlow source is incomplete: missing ${required}`);
      }
    }
    return {
      adapter: this.name,
      version: this.version,
      archive: rel(this.cwd, archive),
      source_dir: rel(this.cwd, this.sourceRoot),
      files: res.files,
      bytes: res.bytes,
      reused: false,
    };
  }

  async compile(opts: { jobs?: number; clean?: boolean } = {}): Promise<BuildRecord> {
    const prepared = await this.prepare();
    const sourceDir = path.resolve(this.cwd, prepared.source_dir);
    const jobs = Math.min(32, Math.max(1, opts.jobs ?? 2));
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`;
    const buildDir = path.join(this.buildsDir, id);
    await fs.mkdir(buildDir, { recursive: true });

    const template = process.env.PARFLOW_BUILD_COMMAND ??
      `${q(process.env.PARFLOW_CMAKE ?? "cmake")} -S {source} -B {build} -DCMAKE_INSTALL_PREFIX={install} && ` +
      `${q(process.env.PARFLOW_CMAKE ?? "cmake")} --build {build} -j{jobs}`;
    const installDir = path.join(buildDir, "install");
    const command = template
      .replaceAll("{source}", qPath(this.cwd, sourceDir))
      .replaceAll("{build}", qPath(this.cwd, buildDir))
      .replaceAll("{install}", qPath(this.cwd, installDir))
      // Bare host path: templates quote the whole -v argument themselves.
      .replaceAll("{workspace}", this.cwd.replace(/\\/g, "/"))
      .replaceAll("{jobs}", String(jobs));
    if (opts.clean) await fs.rm(buildDir, { recursive: true, force: true }).catch(() => undefined);

    const result = await runShell(command, {
      cwd: this.cwd,
      timeoutMs: compileTimeoutMs(),
      env: {
        PF_SOURCE_DIR: mappedPath(this.cwd, sourceDir),
        PF_BUILD_DIR: mappedPath(this.cwd, buildDir),
        PF_INSTALL_DIR: mappedPath(this.cwd, installDir),
        PF_JOBS: String(jobs),
      },
    });
    const logFile = path.join(buildDir, "build.log");
    await fs.writeFile(logFile, `> ${command}\n\n${result.stdout}\n${result.stderr ? `[stderr]\n${result.stderr}` : ""}`, "utf8");
    let executable: string | undefined;
    if (result.code === 0) {
      const hit = await findExecutable(buildDir, process.platform === "win32" ? ["parflow.exe", "parflow"] : ["parflow"]);
      if (hit) executable = rel(this.cwd, hit);
    }
    const record: BuildRecord = {
      id,
      adapter: this.name,
      created_at: new Date().toISOString(),
      status: result.code === 0 ? "ok" : "failed",
      source_dir: prepared.source_dir,
      build_dir: rel(this.cwd, buildDir),
      command,
      exit_code: result.code,
      duration_ms: result.durationMs,
      log_file: rel(this.cwd, logFile),
      ...(executable ? { executable } : {}),
      ...(result.code !== 0 ? { error: clip(result.stderr || result.stdout, 1_500) } : {}),
    };
    await fs.writeFile(path.join(buildDir, "build.json"), JSON.stringify(record, null, 2), "utf8");
    return record;
  }

  async run(opts: { input: string; timeout_ms?: number; label?: string }): Promise<JobRecord> {
    const inputAbs = resolveSafePath(this.cwd, opts.input);
    let stat;
    try {
      stat = await fs.stat(inputAbs);
    } catch {
      throw new Error(`ParFlow input not found: ${opts.input}`);
    }
    if (!stat.isFile()) throw new Error(`ParFlow input must be a file: ${opts.input}`);

    const builds = await listRecords<BuildRecord>(this.buildsDir, "build.json", 20);
    const latestOk = builds.find((b) => b.status === "ok" && b.executable);
    const executable = process.env.PARFLOW_EXECUTABLE
      ? resolveSafePath(this.cwd, process.env.PARFLOW_EXECUTABLE)
      : latestOk?.executable
        ? path.resolve(this.cwd, latestOk.executable)
        : undefined;

    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`;
    const jobDir = path.join(this.jobsDir, id);
    await fs.mkdir(jobDir, { recursive: true });
    const workdir = path.dirname(inputAbs);
    const prefix = path.basename(inputAbs).replace(/\.pf$/i, "");
    const before = new Set(await fs.readdir(workdir).catch(() => []));

    const installDir = latestOk?.build_dir
      ? path.join(path.resolve(this.cwd, latestOk.build_dir), "install")
      : "";

    let command: string;
    if (process.env.PARFLOW_RUN_COMMAND) {
      command = process.env.PARFLOW_RUN_COMMAND
        .replaceAll("{executable}", qPath(this.cwd, executable ?? ""))
        .replaceAll("{prefix}", q(prefix))
        .replaceAll("{input}", q(rel(this.cwd, inputAbs)))
        .replaceAll("{script}", qPath(this.cwd, inputAbs))
        .replaceAll("{workdir}", qPath(this.cwd, workdir))
        .replaceAll("{jobdir}", qPath(this.cwd, jobDir))
        .replaceAll("{install}", qPath(this.cwd, installDir))
        .replaceAll("{workspace}", this.cwd.replace(/\\/g, "/"));
    } else if (executable) {
      command = `${q(executable)} ${q(prefix)}`;
    } else {
      throw new Error(
        "No compiled ParFlow executable. Run model_compile first, or set PARFLOW_EXECUTABLE / PARFLOW_RUN_COMMAND.",
      );
    }

    const timeoutMs = Math.min(3_600_000, Math.max(1_000, opts.timeout_ms ?? 600_000));
    const result = await runShell(command, {
      cwd: workdir,
      timeoutMs,
      env: {
        PF_EXE: mappedPath(this.cwd, executable ?? ""),
        PF_PREFIX: prefix,
        PF_INPUT: mappedPath(this.cwd, inputAbs),
        PF_WORKDIR: mappedPath(this.cwd, workdir),
        PF_JOBDIR: mappedPath(this.cwd, jobDir),
        PF_INSTALL_DIR: mappedPath(this.cwd, installDir),
      },
    });
    const stdoutFile = path.join(jobDir, "stdout.log");
    const stderrFile = path.join(jobDir, "stderr.log");
    await fs.writeFile(stdoutFile, result.stdout, "utf8");
    await fs.writeFile(stderrFile, result.stderr, "utf8");
    const after = await fs.readdir(workdir).catch(() => []);
    const outputs = after.filter((f) => !before.has(f)).map((f) => rel(this.cwd, path.join(workdir, f)));

    const record: JobRecord = {
      id,
      adapter: this.name,
      created_at: new Date().toISOString(),
      status: result.code === 0 ? "ok" : "failed",
      input: rel(this.cwd, inputAbs),
      ...(opts.label ? { label: opts.label } : {}),
      ...(latestOk ? { build_id: latestOk.id } : {}),
      command,
      workdir: rel(this.cwd, workdir),
      exit_code: result.code,
      duration_ms: result.durationMs,
      stdout_file: rel(this.cwd, stdoutFile),
      stderr_file: rel(this.cwd, stderrFile),
      outputs,
      ...(result.code !== 0 ? { error: clip(result.stderr || result.stdout, 1_500) } : {}),
    };
    await fs.writeFile(path.join(jobDir, "job.json"), JSON.stringify(record, null, 2), "utf8");
    return record;
  }

  async status(): Promise<Record<string, unknown>> {
    const [builds, jobs] = await Promise.all([
      listRecords<BuildRecord>(this.buildsDir, "build.json", 10),
      listRecords<JobRecord>(this.jobsDir, "job.json", 10),
    ]);
    const prepared = await fs.access(path.join(this.sourceRoot, "CMakeLists.txt")).then(() => true).catch(() => false);
    return {
      adapter: this.name,
      version: this.version,
      source_prepared: prepared,
      builds: builds.map((b) => ({ id: b.id, status: b.status, executable: b.executable, duration_ms: b.duration_ms })),
      jobs: jobs.map((j) => ({ id: j.id, status: j.status, input: j.input, outputs: j.outputs.length })),
      env_overrides: {
        PARFLOW_BUILD_COMMAND: Boolean(process.env.PARFLOW_BUILD_COMMAND),
        PARFLOW_RUN_COMMAND: Boolean(process.env.PARFLOW_RUN_COMMAND),
        PARFLOW_EXECUTABLE: Boolean(process.env.PARFLOW_EXECUTABLE),
        PARFLOW_DOCKER_WORKSPACE: process.env.PARFLOW_DOCKER_WORKSPACE ?? null,
      },
    };
  }
}

function asAdapter(registry: ModelAdapterRegistry, args: Record<string, unknown>): ModelAdapter {
  const name = typeof args.model === "string" ? args.model : "parflow";
  const adapter = registry.get(name);
  if (!adapter) {
    throw new Error(`Unknown model adapter "${name}". Available: ${registry.list().map((a) => a.name).join(", ")}`);
  }
  return adapter;
}

/** Register the 5 model-adapter tools on a ToolRegistry (model-slot bundle). */
export function registerModelTools(
  tools: { register(tool: Tool): unknown },
  registry: ModelAdapterRegistry,
): void {
  tools.register({
    name: "model_preflight",
    description: "Check compiler/MPI/Docker prerequisites, the Docker workspace mapping and environment overrides for a numerical model adapter.",
    parameters: {
      type: "object",
      properties: { model: { type: "string", description: "Adapter name (default: parflow)" } },
    },
    execute: async (args): Promise<ToolExecutionResult> => {
      const adapter = asAdapter(registry, args);
      const report = await adapter.preflight();
      return {
        content: JSON.stringify(report, null, 2),
        isError: !report.ready,
      };
    },
  });

  tools.register({
    name: "model_prepare",
    description: "Extract and verify the official ParFlow source archive into the workspace build area.",
    parameters: {
      type: "object",
      properties: { model: { type: "string", description: "Adapter name (default: parflow)" } },
    },
    execute: async (args): Promise<ToolExecutionResult> => ({ content: JSON.stringify(await asAdapter(registry, args).prepare(), null, 2) }),
  });

  tools.register({
    name: "model_compile",
    description: "Compile ParFlow from prepared source, archiving the command, log and executable path. Use only when prerequisites pass model_preflight.",
    timeoutMs: compileTimeoutMs() + 10_000,
    parameters: {
      type: "object",
      properties: {
        model: { type: "string", description: "Adapter name (default: parflow)" },
        jobs: { type: "integer", description: "Parallel build jobs (1-32, default 2)" },
        clean: { type: "boolean", description: "Remove the target build directory first" },
      },
    },
    execute: async (args): Promise<ToolExecutionResult> => {
      const rec = await asAdapter(registry, args).compile({
        jobs: typeof args.jobs === "number" ? args.jobs : undefined,
        clean: args.clean === true,
      });
      return { content: JSON.stringify(rec, null, 2), isError: rec.status !== "ok" };
    },
  });

  tools.register({
    name: "model_run",
    description: "Run a compiled ParFlow simulation from a .py/.tcl driver script or legacy .pf input, and archive stdout/stderr and generated outputs.",
    timeoutMs: 610_000,
    parameters: {
      type: "object",
      properties: {
        model: { type: "string", description: "Adapter name (default: parflow)" },
        input: { type: "string", description: "Relative path to a ParFlow .py/.tcl driver script or .pf input inside the workspace" },
        label: { type: "string", description: "Optional scenario label" },
        timeout_ms: { type: "integer", description: "Run timeout in ms (default 600000, max 3600000)" },
      },
      required: ["input"],
    },
    execute: async (args): Promise<ToolExecutionResult> => {
      const input = args.input;
      if (typeof input !== "string") throw new Error("Expected string for \"input\"");
      const rec = await asAdapter(registry, args).run({
        input,
        label: typeof args.label === "string" ? args.label : undefined,
        timeout_ms: typeof args.timeout_ms === "number" ? args.timeout_ms : undefined,
      });
      return { content: JSON.stringify(rec, null, 2), isError: rec.status !== "ok" };
    },
  });

  tools.register({
    name: "model_status",
    description: "List prepared sources, build records and simulation jobs for a numerical model adapter.",
    parameters: {
      type: "object",
      properties: { model: { type: "string", description: "Adapter name (default: parflow)" } },
    },
    execute: async (args): Promise<ToolExecutionResult> => ({
      content: JSON.stringify(await asAdapter(registry, args).status(), null, 2),
    }),
  });
}

/** Create a ready-to-register ParFlow adapter registry for the current workspace. */
export function createModelRegistry(opts: { cwd: string; corpusRoot?: string }): ModelAdapterRegistry {
  return new ModelAdapterRegistry().register(new ParFlowAdapter(opts));
}

export type { ToolContext };
