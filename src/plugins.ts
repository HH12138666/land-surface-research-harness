import path from "node:path";
import { ToolRegistry } from "./tools.ts";
import { createBuiltinTools } from "./tools/builtins.ts";
import { registerKnowledgeTools } from "./tools/knowledge.ts";
import { registerRagTools } from "./tools/rag.ts";
import { createModelRegistry, registerModelTools } from "./models/adapter.ts";

export type HookName = "turn:before" | "turn:after" | "tool:before" | "tool:after";
export type HookHandler = (payload: Record<string, unknown>) => void;

/** Documented extension points: new behaviours subscribe here instead of forking the agent loop. */
export class HookBus {
  private readonly handlers = new Map<HookName, HookHandler[]>();

  on(name: HookName, handler: HookHandler): () => void {
    const list = this.handlers.get(name) ?? [];
    list.push(handler);
    this.handlers.set(name, list);
    return () => {
      const current = this.handlers.get(name) ?? [];
      this.handlers.set(name, current.filter((h) => h !== handler));
    };
  }

  emit(name: HookName, payload: Record<string, unknown>): void {
    for (const handler of this.handlers.get(name) ?? []) handler(payload);
  }

  names(): HookName[] {
    return ["turn:before", "turn:after", "tool:before", "tool:after"];
  }
}

export interface PluginContext {
  tools: ToolRegistry;
  hooks: HookBus;
  profile: string;
  cwd: string;
  corpusRoot: string;
  ragRoot: string;
  state: Map<string, unknown>;
}

export interface HarnessPlugin {
  name: string;
  bundle: string;
  description: string;
  setup(ctx: PluginContext): void;
}

export interface Profile {
  name: string;
  bundles: string[];
  description: string;
}

export interface Runtime {
  profile: Profile;
  bundles: string[];
  plugins: HarnessPlugin[];
  tools: ToolRegistry;
  hooks: HookBus;
  context: PluginContext;
}

export const PROFILES: Record<string, Profile> = {
  core: {
    name: "core",
    bundles: ["base"],
    description: "Minimal loop with built-in workspace tools",
  },
  research: {
    name: "research",
    bundles: ["base", "knowledge", "rag"],
    description: "Land-surface tag DB + HydroClean chunk-level RAG retrieval on top of core",
  },
  full: {
    name: "full",
    bundles: ["base", "knowledge", "rag", "model-slot"],
    description: "Research profile plus ParFlow/PF-CLM compile & run adapters",
  },
};

export const DEFAULT_PROFILE = "research";

const builtinPlugins: HarnessPlugin[] = [
  {
    name: "builtin-tools",
    bundle: "base",
    description: "File read/write/edit, list_dir, search_files, run_command (workspace sandbox)",
    setup(ctx) {
      for (const tool of createBuiltinTools().list()) ctx.tools.register(tool);
    },
  },
  {
    name: "knowledge-tools",
    bundle: "knowledge",
    description: "Land-surface corpus tag DB: search_library, get_source_detail, list_vocabulary",
    setup(ctx) {
      registerKnowledgeTools(ctx.tools, ctx.corpusRoot);
    },
  },
  {
    name: "rag-tools",
    bundle: "rag",
    description: "HydroClean v1 chunk corpus: rag_search, rag_get_chunk, rag_status",
    setup(ctx) {
      registerRagTools(ctx.tools, ctx.ragRoot);
    },
  },
  {
    name: "model-adapter-slot",
    bundle: "model-slot",
    description: "ModelAdapter registry slot (stage 2)",
    setup(ctx) {
      ctx.state.set("modelAdapters", createModelRegistry({ cwd: ctx.cwd, corpusRoot: ctx.corpusRoot }));
    },
  },
  {
    name: "parflow-adapter",
    bundle: "model-slot",
    description: "ParFlow/PF-CLM preflight, source prepare, compile, run and status tools",
    setup(ctx) {
      const registry = ctx.state.get("modelAdapters") as ReturnType<typeof createModelRegistry>;
      registerModelTools(ctx.tools, registry);
    },
  },
];

const extraPlugins: HarnessPlugin[] = [];

/** Register an additional plugin (e.g. a future ModelAdapter) into every profile whose bundles include it. */
export function registerPlugin(plugin: HarnessPlugin): void {
  if (builtinPlugins.some((p) => p.name === plugin.name) || extraPlugins.some((p) => p.name === plugin.name)) {
    throw new Error(`Duplicate plugin name: ${plugin.name}`);
  }
  extraPlugins.push(plugin);
}

/** Assemble a runtime by profile -> bundle -> plugin, the DSH-style composable core. */
export function createRuntime(
  profileName: string = process.env.RUNTIME_PROFILE ?? DEFAULT_PROFILE,
  opts: { cwd?: string; corpusRoot?: string; ragRoot?: string } = {},
): Runtime {
  const profile = PROFILES[profileName];
  if (!profile) {
    throw new Error(`Unknown profile "${profileName}". Available: ${Object.keys(PROFILES).join(", ")}`);
  }
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const corpusRoot = path.resolve(opts.corpusRoot ?? path.join(cwd, "corpus"));
  const ragRoot = path.resolve(opts.ragRoot ?? path.join(cwd, "rag"));
  const tools = new ToolRegistry();
  const hooks = new HookBus();
  const context: PluginContext = {
    tools,
    hooks,
    profile: profile.name,
    cwd,
    corpusRoot,
    ragRoot,
    state: new Map<string, unknown>(),
  };
  const plugins = [...builtinPlugins, ...extraPlugins].filter((p) => profile.bundles.includes(p.bundle));
  for (const plugin of plugins) plugin.setup(context);
  return { profile, bundles: [...profile.bundles], plugins, tools, hooks, context };
}
