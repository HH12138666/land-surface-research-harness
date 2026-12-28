import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { ToolRegistry } from "../tools.ts";
import type { Tool, ToolContext, ToolExecutionResult } from "../types.ts";

const execFileAsync = promisify(execFile);
const IGNORED_DIRS = new Set([".git", "node_modules", "dist", ".next", ".workbuddy"]);
const MAX_OUTPUT_CHARS = 12_000;

export function resolveSafePath(cwd: string, input?: string): string {
  const root = path.resolve(cwd);
  const target = input ? path.resolve(root, input) : root;
  const rel = path.relative(root, target);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Path escapes workspace root (${root}): ${input}`);
  }
  return target;
}

function displayPath(cwd: string, target: string): string {
  return path.relative(cwd, target).split(path.sep).join("/");
}

function clip(text: string, max = MAX_OUTPUT_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}\n...[truncated ${text.length - max} chars]` : text;
}

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`Expected string for "${key}"`);
  return value;
}

function int(args: Record<string, unknown>, key: string, fallback: number): number {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`Expected integer for "${key}"`);
  return value;
}

export function createBuiltinTools(): ToolRegistry {
  const registry = new ToolRegistry();

  registry.register({
    name: "read_file",
    description: "Read a UTF-8 text file inside the workspace, optionally by line range.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" },
        offset: { type: "integer", description: "1-based starting line (default 1)" },
        limit: { type: "integer", description: "Maximum number of lines (default 300)" },
      },
      required: ["path"],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const target = resolveSafePath(ctx.cwd, str(args, "path"));
      const text = await fs.readFile(target, "utf8");
      const lines = text.split(/\r?\n/);
      const offset = Math.max(1, int(args, "offset", 1));
      const limit = Math.min(1000, Math.max(1, int(args, "limit", 300)));
      const slice = lines.slice(offset - 1, offset - 1 + limit);
      const header = lines.length > slice.length || offset > 1
        ? `[lines ${offset}-${offset + slice.length - 1} of ${lines.length}]\n`
        : "";
      return { content: clip(header + slice.join("\n")) };
    },
  });

  registry.register({
    name: "write_file",
    description: "Create or overwrite a file inside the workspace (parent directories are created automatically).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" },
        content: { type: "string", description: "Full file content to write" },
      },
      required: ["path", "content"],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const target = resolveSafePath(ctx.cwd, str(args, "path"));
      const content = str(args, "content");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, "utf8");
      return { content: `Wrote ${Buffer.byteLength(content, "utf8")} bytes to ${displayPath(ctx.cwd, target)}` };
    },
  });

  registry.register({
    name: "edit_file",
    description: "Replace an exact, unique substring in a file. Include surrounding context to disambiguate.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path from workspace root" },
        old_string: { type: "string", description: "Exact text to replace" },
        new_string: { type: "string", description: "Replacement text" },
      },
      required: ["path", "old_string", "new_string"],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const target = resolveSafePath(ctx.cwd, str(args, "path"));
      const oldString = str(args, "old_string");
      const newString = str(args, "new_string");
      if (!oldString) return { content: "old_string must not be empty", isError: true };
      const text = await fs.readFile(target, "utf8");
      const first = text.indexOf(oldString);
      if (first === -1) return { content: `old_string not found in ${str(args, "path")}`, isError: true };
      if (text.indexOf(oldString, first + 1) !== -1) {
        return { content: "old_string is not unique; include more surrounding context", isError: true };
      }
      await fs.writeFile(target, text.replace(oldString, newString), "utf8");
      return { content: `Edited ${displayPath(ctx.cwd, target)}` };
    },
  });

  registry.register({
    name: "list_dir",
    description: "List immediate entries of a directory inside the workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative directory path (default: workspace root)" },
      },
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const target = resolveSafePath(ctx.cwd, typeof args.path === "string" ? args.path : ".");
      const entries = await fs.readdir(target, { withFileTypes: true });
      const visible = entries
        .filter((e) => !IGNORED_DIRS.has(e.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 200)
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      return { content: visible.join("\n") || "(empty directory)" };
    },
  });

  registry.register({
    name: "search_files",
    description: "Search file contents recursively for a literal string or regex.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text or pattern to search for" },
        path: { type: "string", description: "Relative file or directory to search (default: root)" },
        regex: { type: "boolean", description: "Treat query as a regular expression (default false)" },
        max_results: { type: "integer", description: "Maximum matching lines (default 50)" },
      },
      required: ["query"],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const query = str(args, "query");
      const useRegex = args.regex === true;
      const maxResults = Math.min(200, Math.max(1, int(args, "max_results", 50)));
      const pattern = useRegex ? new RegExp(query, "i") : query.toLowerCase();
      const start = resolveSafePath(ctx.cwd, typeof args.path === "string" ? args.path : ".");
      const hits: string[] = [];

      const walk = async (dir: string): Promise<void> => {
        if (hits.length >= maxResults) return;
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (hits.length >= maxResults) return;
          if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name)) continue;
            await walk(path.join(dir, entry.name));
          } else if (entry.isFile()) {
            const full = path.join(dir, entry.name);
            const text = await fs.readFile(full, "utf8").catch(() => null);
            if (text === null) continue;
            const lines = text.split(/\r?\n/);
            for (let i = 0; i < lines.length && hits.length < maxResults; i++) {
              const line = lines[i]!;
              const matched = useRegex
                ? (pattern as RegExp).test(line)
                : line.toLowerCase().includes(pattern as string);
              if (matched) hits.push(`${displayPath(ctx.cwd, full)}:${i + 1}: ${line.trim()}`);
            }
          }
        }
      };

      const stat = await fs.stat(start).catch(() => null);
      if (stat?.isFile()) {
        const text = await fs.readFile(start, "utf8");
        text.split(/\r?\n/).forEach((line, i) => {
          if (hits.length >= maxResults) return;
          const matched = useRegex ? (pattern as RegExp).test(line) : line.toLowerCase().includes(pattern as string);
          if (matched) hits.push(`${displayPath(ctx.cwd, start)}:${i + 1}: ${line.trim()}`);
        });
      } else {
        await walk(start);
      }
      return { content: clip(hits.join("\n")) || "No matches" };
    },
  });

  registry.register({
    name: "run_command",
    description: "Execute a shell command in the workspace and return stdout/stderr and exit code.",
    timeoutMs: 125_000,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run" },
        timeout_ms: { type: "integer", description: "Timeout in milliseconds (default 30000, max 120000)" },
      },
      required: ["command"],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const command = str(args, "command");
      const timeoutMs = Math.min(120_000, Math.max(1000, int(args, "timeout_ms", 30_000)));
      const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
      const shellArgs = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command];
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;

      try {
        const { stdout, stderr } = await execFileAsync(shell, shellArgs, {
          cwd: ctx.cwd,
          maxBuffer: 4 * 1024 * 1024,
          signal,
          windowsHide: true,
        });
        return { content: clip(`exit 0\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ""}`) || "exit 0" };
      } catch (err) {
        const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
        const code = typeof e.code === "number" ? e.code : "non-zero";
        const out = `${e.stdout ?? ""}${e.stderr ? `\n[stderr]\n${e.stderr}` : ""}`;
        return {
          content: clip(`exit ${code}\n${out || e.message || "Command failed"}`),
          isError: true,
        };
      }
    },
  });

  return registry;
}
