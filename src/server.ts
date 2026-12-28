import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Agent, buildSystemPrompt } from "./agent.ts";
import { createRuntime } from "./plugins.ts";
import { OpenAICompatibleProvider } from "./provider.ts";
import { SessionLog } from "./session-log.ts";
import type { AgentEvent, ModelProvider } from "./types.ts";

export interface ServerConfig {
  model: string;
  baseUrl: string;
  apiKey: string;
  maxTurns: number;
  contextBudget: number;
  cwd: string;
  stream: boolean;
}

interface Session {
  id: string;
  title: string;
  createdAt: number;
  log: SessionLog;
  uiEvents: AgentEvent[];
}

const latestSystemPrompt = (log: SessionLog): string | undefined => {
  for (let i = log.all().length - 1; i >= 0; i--) {
    const e = log.all()[i]!;
    if (e.type === "system/prompt") return e.content;
  }
  return undefined;
};

export interface CreateServerOptions {
  config?: Partial<ServerConfig>;
  providerFactory?: (config: ServerConfig) => ModelProvider;
  cwd?: string;
}

const MAX_SESSIONS = 50;
const MAX_BODY_BYTES = 1024 * 1024;

export function createAppServer(options: CreateServerOptions = {}): http.Server {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const config: ServerConfig = {
    model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    baseUrl: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
    apiKey: process.env.OPENAI_API_KEY ?? "not-required",
    maxTurns: 12,
    contextBudget: 24_000,
    cwd,
    stream: true,
    ...options.config,
  };
  const runtime = createRuntime(process.env.RUNTIME_PROFILE, { cwd });
  const tools = runtime.tools;
  const providerFactory = options.providerFactory ?? ((c: ServerConfig) =>
    new OpenAICompatibleProvider({
      apiKey: c.apiKey,
      baseUrl: c.baseUrl,
      model: c.model,
      stream: c.stream,
    })
  );
  const sessions = new Map<string, Session>();
  const activeRuns = new Set<string>();
  const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

  const publicConfig = () => ({
    model: config.model,
    baseUrl: config.baseUrl,
    hasApiKey: Boolean(config.apiKey) && config.apiKey !== "not-required",
    maxTurns: config.maxTurns,
    contextBudget: config.contextBudget,
    cwd: config.cwd,
    stream: config.stream,
  });

  const summaries = () =>
    [...sessions.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ id: s.id, title: s.title, createdAt: s.createdAt, messageCount: s.log.deriveMessages().length - 1 }));

  const corsHeaders = (req: http.IncomingMessage): Record<string, string> => {
    const origin = req.headers.origin;
    const allowed = origin === "null" || (origin !== undefined && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
    if (allowed) {
      return {
        "Access-Control-Allow-Origin": origin!,
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Private-Network": "true",
        Vary: "Origin",
      };
    }
    return {};
  };

  const sendJSON = (req: http.IncomingMessage, res: http.ServerResponse, status: number, data: unknown): void => {
    const body = JSON.stringify(data);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(req) });
    res.end(body);
  };

  const readBody = async (req: http.IncomingMessage): Promise<unknown> => {
    let raw = "";
    for await (const chunk of req) {
      raw += chunk as string | Buffer;
      if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) throw new Error("Request body too large");
    }
    return raw.trim() ? JSON.parse(raw) : {};
  };

  const sendSSE = (res: http.ServerResponse, event: string, data: unknown): void => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const p = url.pathname;
    const method = req.method ?? "GET";

    try {
      if (method === "OPTIONS") {
        res.writeHead(204, corsHeaders(req));
        res.end();
        return;
      }

      if ((p === "/" || p === "/index.html") && method === "GET") {
        const html = await fs.readFile(path.join(publicDir, "index.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...corsHeaders(req) });
        res.end(html);
        return;
      }

      if (p === "/api/state" && method === "GET") {
        sendJSON(req, res, 200, {
          config: publicConfig(),
          profile: runtime.profile,
          bundles: runtime.bundles,
          plugins: runtime.plugins.map((p) => ({ name: p.name, bundle: p.bundle, description: p.description })),
          hooks: runtime.hooks.names(),
          tools: tools.toSpecs(),
          sessions: summaries(),
        });
        return;
      }

      if (p === "/api/config" && method === "POST") {
        const body = (await readBody(req)) as Record<string, unknown>;
        if (typeof body.model === "string" && body.model.trim()) config.model = body.model.trim();
        if (typeof body.baseUrl === "string" && body.baseUrl.trim()) config.baseUrl = body.baseUrl.trim();
        if (typeof body.apiKey === "string" && body.apiKey.trim()) config.apiKey = body.apiKey.trim();
        if (typeof body.cwd === "string" && body.cwd.trim()) config.cwd = path.resolve(body.cwd.trim());
        if (typeof body.stream === "boolean") config.stream = body.stream;
        for (const key of ["maxTurns", "contextBudget"] as const) {
          if (body[key] !== undefined) {
            const n = Number(body[key]);
            if (!Number.isInteger(n) || n <= 0) throw new Error(`${key} must be a positive integer`);
            config[key] = n;
          }
        }
        sendJSON(req, res, 200, { config: publicConfig() });
        return;
      }

      if (p === "/api/sessions" && method === "GET") {
        sendJSON(req, res, 200, { sessions: summaries() });
        return;
      }

      if (p === "/api/sessions" && method === "POST") {
        const id = randomUUID();
        const log = new SessionLog(id);
        log.append({ type: "session/create", profile: runtime.profile.name, model: config.model });
        log.append({ type: "system/prompt", content: buildSystemPrompt(config.model, config.cwd) });
        const session: Session = {
          id,
          title: "New conversation",
          createdAt: Date.now(),
          log,
          uiEvents: [],
        };
        sessions.set(session.id, session);
        while (sessions.size > MAX_SESSIONS) {
          const oldest = [...sessions.keys()].sort((a, b) => sessions.get(a)!.createdAt - sessions.get(b)!.createdAt)[0];
          if (oldest) sessions.delete(oldest);
          else break;
        }
        sendJSON(req, res, 201, {
          session: { id: session.id, title: session.title, createdAt: session.createdAt, messages: [], uiEvents: [] },
        });
        return;
      }

      const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(p);
      if (sessionMatch) {
        const id = sessionMatch[1]!;
        const session = sessions.get(id);
        if (!session) {
          sendJSON(req, res, 404, { error: "Session not found" });
          return;
        }
        if (method === "GET") {
          sendJSON(req, res, 200, {
            session: {
              id: session.id,
              title: session.title,
              createdAt: session.createdAt,
              messages: session.log.deriveMessages(),
              uiEvents: session.uiEvents,
            },
          });
          return;
        }
        if (method === "DELETE") {
          sessions.delete(id);
          sendJSON(req, res, 200, { ok: true });
          return;
        }
      }

      const logMatch = /^\/api\/sessions\/([^/]+)\/log$/.exec(p);
      if (logMatch && method === "GET") {
        const session = sessions.get(logMatch[1]!);
        if (!session) {
          sendJSON(req, res, 404, { error: "Session not found" });
          return;
        }
        sendJSON(req, res, 200, { profile: runtime.profile.name, log: session.log.toJSON() });
        return;
      }

      const chatMatch = /^\/api\/sessions\/([^/]+)\/chat$/.exec(p);
      if (chatMatch && method === "POST") {
        const id = chatMatch[1]!;
        const session = sessions.get(id);
        if (!session) {
          sendJSON(req, res, 404, { error: "Session not found" });
          return;
        }
        if (activeRuns.has(id)) {
          sendJSON(req, res, 409, { error: "A run is already active for this session" });
          return;
        }
        const body = (await readBody(req)) as { content?: unknown };
        const content = typeof body.content === "string" ? body.content.trim() : "";
        if (!content) {
          sendJSON(req, res, 400, { error: "content is required" });
          return;
        }

        activeRuns.add(id);
        const controller = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) controller.abort();
        });
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          ...corsHeaders(req),
        });
        sendSSE(res, "start", { sessionId: id });

        const prompt = buildSystemPrompt(config.model, config.cwd);
        if (latestSystemPrompt(session.log) !== prompt) {
          session.log.append({ type: "system/prompt", content: prompt });
        }
        if (session.log.deriveMessages().filter((m) => m.role === "user").length === 0) {
          session.title = content.length > 36 ? `${content.slice(0, 36)}...` : content;
        }
        session.log.append({ type: "user/message", content });

        const agent = new Agent({
          provider: providerFactory(config),
          tools,
          hooks: runtime.hooks,
          systemPrompt: prompt,
          maxTurns: config.maxTurns,
          contextBudget: config.contextBudget,
          cwd: config.cwd,
        });

        try {
          const result = await agent.runWithSession(session.log, {
            signal: controller.signal,
            onEvent: (event: AgentEvent) => {
              if (event.type !== "text_delta" && event.type !== "turn") session.uiEvents.push(event);
              if (config.stream || event.type !== "text_delta") sendSSE(res, event.type, event);
            },
          });
          if (!config.stream) sendSSE(res, "text_delta", { delta: result.text });
          if (!session.uiEvents.some((e) => e.type === "done")) {
            session.uiEvents.push({ type: "done", reason: result.reason, turns: result.turns });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          session.log.append({ type: "error", message });
          session.uiEvents.push({ type: "error", message });
          sendSSE(res, "error", { message });
        } finally {
          activeRuns.delete(id);
          res.end();
        }
        return;
      }

      sendJSON(req, res, 404, { error: "Not found" });
    } catch (err) {
      if (!res.headersSent) {
        sendJSON(req, res, 400, { error: err instanceof Error ? err.message : String(err) });
      } else {
        sendSSE(res, "error", { message: err instanceof Error ? err.message : String(err) });
        res.end();
      }
    }
  };

  return http.createServer((req, res) => {
    void handler(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJSON(req, res, 500, { error: err instanceof Error ? err.message : String(err) });
      } else {
        res.end();
      }
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createAppServer();
  server.listen(port, "127.0.0.1", () => {
    const addr = server.address() as { port: number };
    process.stdout.write(`land-surface-research-harness UI: http://127.0.0.1:${addr.port} (profile=${process.env.RUNTIME_PROFILE ?? "research"})\n`);
  });
}
