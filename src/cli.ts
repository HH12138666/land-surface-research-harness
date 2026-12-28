#!/usr/bin/env node
import readline from "node:readline/promises";
import path from "node:path";
import { Agent, buildSystemPrompt } from "./agent.ts";
import { createRuntime } from "./plugins.ts";
import { OpenAICompatibleProvider } from "./provider.ts";
import { SessionLog } from "./session-log.ts";
import type { AgentEvent } from "./types.ts";

interface CliArgs {
  model: string;
  baseUrl: string;
  apiKey: string;
  maxTurns: number;
  contextBudget: number;
  cwd: string;
  prompt?: string;
  profile?: string;
  stream: boolean;
  verbose: boolean;
  help: boolean;
}

const HELP = `land-surface-research-harness — plugin-based agent loop

Usage:
  npm start -- [options]
  npm start -- -p "List the files in this project"

Options:
  -m, --model <name>         Model name (env: OPENAI_MODEL, default: gpt-4o-mini)
      --base-url <url>       OpenAI-compatible base URL (env: OPENAI_BASE_URL)
      --api-key <key>        API key (env: OPENAI_API_KEY)
      --max-turns <n>        Max agent loop iterations (default: 12)
      --context-budget <n>   Approximate token budget for visible history (default: 24000)
      --cwd <dir>            Workspace root for tools (default: current directory)
      --profile <name>       Plugin profile: core, research, full (env: RUNTIME_PROFILE)
  -p, --prompt <text>        Run one prompt non-interactively
      --no-stream            Disable SSE streaming
      --verbose              Print full tool arguments and outputs
  -h, --help                 Show this help

Interactive commands: /help, /tools, /log, /clear, /exit
`;

function parseArgs(argv: string[]): CliArgs {
  const parsed: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    let key = argv[i]!;
    if (!key.startsWith("-")) throw new Error(`Unexpected argument: ${key}`);
    let inlineValue: string | undefined;
    const eq = key.indexOf("=");
    if (eq !== -1) {
      inlineValue = key.slice(eq + 1);
      key = key.slice(0, eq);
    }
    const aliases: Record<string, string> = { "-m": "--model", "-p": "--prompt", "-h": "--help" };
    key = aliases[key] ?? key;
    if (key === "--no-stream" || key === "--verbose" || key === "--help") {
      parsed[key] = true;
      continue;
    }
    const value = inlineValue ?? argv[++i];
    if (value === undefined) throw new Error(`Missing value for ${key}`);
    parsed[key] = value;
  }

  const num = (key: string, fallback: number): number => {
    const v = parsed[key];
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`${key} must be a positive integer`);
    return n;
  };

  return {
    model: String(parsed["--model"] ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini"),
    baseUrl: String(parsed["--base-url"] ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"),
    apiKey: String(parsed["--api-key"] ?? process.env.OPENAI_API_KEY ?? "not-required"),
    maxTurns: num("--max-turns", 12),
    contextBudget: num("--context-budget", 24_000),
    cwd: path.resolve(String(parsed["--cwd"] ?? process.cwd())),
    prompt: typeof parsed["--prompt"] === "string" ? parsed["--prompt"] : undefined,
    profile: typeof parsed["--profile"] === "string" ? parsed["--profile"] : undefined,
    stream: parsed["--no-stream"] !== true,
    verbose: parsed["--verbose"] === true,
    help: parsed["--help"] === true,
  };
}

function makeEventHandler(opts: CliArgs): (event: AgentEvent) => void {
  return (event) => {
    switch (event.type) {
      case "text_delta":
        process.stdout.write(event.delta);
        break;
      case "tool_start": {
        const args = event.call.function.arguments;
        const preview = opts.verbose ? args : args.length > 120 ? `${args.slice(0, 120)}...` : args;
        process.stdout.write(`\n  [tool] ${event.call.function.name}(${preview})\n`);
        break;
      }
      case "tool_end": {
        const mark = event.result.isError ? "!" : "ok";
        process.stdout.write(`  [${mark}] ${event.call.function.name} (${event.durationMs}ms)\n`);
        if (event.result.isError || opts.verbose) {
          const out = event.result.content.slice(0, opts.verbose ? 2000 : 400);
          process.stdout.write(`         ${out.replace(/\n/g, "\n         ")}\n`);
        }
        break;
      }
      case "done":
        process.stdout.write("\n");
        break;
      default:
        break;
    }
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }

  const runtime = createRuntime(opts.profile, { cwd: opts.cwd });
  const tools = runtime.tools;
  const provider = new OpenAICompatibleProvider({
    apiKey: opts.apiKey,
    baseUrl: opts.baseUrl,
    model: opts.model,
    stream: opts.stream,
  });
  const agent = new Agent({
    provider,
    tools,
    hooks: runtime.hooks,
    systemPrompt: buildSystemPrompt(opts.model, opts.cwd),
    maxTurns: opts.maxTurns,
    contextBudget: opts.contextBudget,
    cwd: opts.cwd,
  });

  const newLog = (): SessionLog => {
    const log = new SessionLog();
    log.append({ type: "session/create", profile: runtime.profile.name, model: opts.model });
    log.append({ type: "system/prompt", content: agent.systemPrompt });
    return log;
  };
  let log = newLog();
  const onEvent = makeEventHandler(opts);
  let activeController: AbortController | undefined;

  const runOnce = async (input: string): Promise<void> => {
    log.append({ type: "user/message", content: input });
    activeController = new AbortController();
    let streamed = "";
    try {
      const result = await agent.runWithSession(log, {
        signal: activeController.signal,
        onEvent: (event) => {
          if (event.type === "text_delta") streamed += event.delta;
          onEvent(event);
        },
      });
      if (!opts.stream || result.text !== streamed || result.reason === "max_turns") {
        process.stdout.write(`${result.text}\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.append({ type: "error", message });
      process.stdout.write(`\n[error] ${message}\n`);
    } finally {
      activeController = undefined;
    }
  };

  if (opts.prompt !== undefined) {
    await runOnce(opts.prompt);
    return;
  }

  process.stdout.write(
    `land-surface-research-harness  |  profile=${runtime.profile.name}  |  model=${opts.model}  |  tools=${tools.list().length}  |  cwd=${opts.cwd}\n` +
    `Type /help for commands, /exit to quit.\n`,
  );

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.on("SIGINT", () => {
    if (activeController) activeController.abort();
    else rl.close();
  });

  while (true) {
    let input: string;
    try {
      input = (await rl.question("\n> ")).trim();
    } catch {
      break; // EOF / closed
    }
    if (!input) continue;
    if (input === "/exit" || input === "/quit") break;
    if (input === "/clear") {
      log = newLog();
      process.stdout.write("Context cleared (new append-only session log).\n");
      continue;
    }
    if (input === "/tools") {
      for (const t of tools.list()) process.stdout.write(`  ${t.name}: ${t.description}\n`);
      continue;
    }
    if (input === "/log") {
      const trace = log.deriveTrace();
      process.stdout.write(`Session log: ${log.all().length} events, ${trace.length} trace entries\n`);
      for (const e of trace) {
        process.stdout.write(`  #${e.seq} [turn ${e.turn}] ${e.kind}${e.name ? `:${e.name}` : ""}${e.status ? ` (${e.status})` : ""}${e.durationMs !== undefined ? ` ${e.durationMs}ms` : ""}\n`);
      }
      continue;
    }
    if (input === "/help") {
      process.stdout.write("  /tools  list tools\n  /log    show append-only execution trace\n  /clear  clear conversation history\n  /exit   quit\n");
      continue;
    }
    await runOnce(input);
  }
  rl.close();
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n${HELP}`);
  process.exitCode = 1;
});
