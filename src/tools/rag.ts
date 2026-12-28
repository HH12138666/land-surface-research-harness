import type { ToolRegistry } from "../tools.ts";
import {
  RagCorpusMissingError,
  RagStore,
  RAG_KINDS,
  describeCorpus,
  formatHit,
  searchRag,
  type RagKind,
} from "../rag/corpus.ts";

function message(err: unknown): string {
  if (err instanceof RagCorpusMissingError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

/** Content-level retrieval tools over the HydroClean v1 chunk corpus. */
export function registerRagTools(registry: ToolRegistry, ragRoot: string, store: RagStore = new RagStore(ragRoot)): ToolRegistry {
  registry.register({
    name: "rag_search",
    description:
      "Search the cleaned HydroClean v1 RAG corpus (PDF pages, LaTeX/Markdown, source code, examples, BibTeX) at chunk level. Returns ranked snippets with source, page/line, URL and chunk id. Use rag_get_chunk to read a full chunk. Answers must cite these provenance fields.",
    timeoutMs: 300_000,
    parameters: {
      type: "object",
      properties: {
        q: { type: "string", description: "Query keywords or phrase (English keys like Solver.MaxIter and Chinese text both work)" },
        kind: { type: "string", enum: [...RAG_KINDS], description: "Restrict to a corpus split" },
        source: { type: "string", description: "Filter by source path / archive substring" },
        title: { type: "string", description: "Filter by document title substring" },
        limit: { type: "integer", description: "Max hits (default 5, max 20)" },
        snippet_chars: { type: "integer", description: "Snippet length per hit (default 700, max 4000)" },
      },
      required: ["q"],
    },
    execute: async (args): Promise<{ content: string; isError?: boolean }> => {
      try {
        const index = await store.ensure();
        const hits = searchRag(index, {
          q: String(args.q),
          kind: typeof args.kind === "string" ? (args.kind as RagKind) : undefined,
          source: typeof args.source === "string" ? args.source : undefined,
          title: typeof args.title === "string" ? args.title : undefined,
          limit: typeof args.limit === "number" ? args.limit : 5,
          snippetChars: typeof args.snippet_chars === "number" ? args.snippet_chars : 700,
        });
        if (hits.length === 0) {
          return { content: `No chunks matched "${args.q}". Try broader keywords, another kind, or check rag_status.` };
        }
        return {
          content: `[${hits.length} hit(s) over ${index.stats.chunks} chunks]\n${hits.map(formatHit).join("\n\n")}`,
        };
      } catch (err) {
        return { content: message(err), isError: true };
      }
    },
  });

  registry.register({
    name: "rag_get_chunk",
    description: "Read the full text and provenance of one HydroClean chunk by its id (from rag_search).",
    timeoutMs: 300_000,
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Chunk id, or a unique id prefix" },
      },
      required: ["id"],
    },
    execute: async (args): Promise<{ content: string; isError?: boolean }> => {
      try {
        const index = await store.ensure();
        const id = String(args.id);
        const exact = index.byId.get(id);
        const chunk = exact ?? index.chunks.find((c) => c.id.startsWith(id));
        if (!chunk) return { content: `Chunk not found: ${id}`, isError: true };
        return {
          content: [
            `id: ${chunk.id} | kind: ${chunk.kind} | title: ${chunk.title}`,
            `source: ${chunk.source}`,
            `section: ${chunk.section ?? "(none)"}`,
            `page: ${chunk.page ?? "-"} | part: ${chunk.part ?? "-"} | lines: ${chunk.line_start ?? "-"}-${chunk.line_end ?? "-"}`,
            `url: ${chunk.url ?? "-"} | revision: ${chunk.revision ?? "-"} | archive: ${chunk.archive ?? "-"}`,
            "",
            chunk.text,
          ].join("\n"),
        };
      } catch (err) {
        return { content: message(err), isError: true };
      }
    },
  });

  registry.register({
    name: "rag_status",
    description: "Report HydroClean corpus provenance, expected counts and whether the in-memory index has been built.",
    parameters: { type: "object", properties: {} },
    execute: async (): Promise<{ content: string; isError?: boolean }> => {
      try {
        const desc = await describeCorpus(ragRoot);
        if (!desc.present) return { content: message(new RagCorpusMissingError(desc.dir)), isError: true };
        const loaded = store.peek();
        return {
          content: [
            `corpus: ${desc.dir}`,
            `expected counts: ${JSON.stringify(desc.counts)}`,
            desc.import ? `import: ${JSON.stringify(desc.import)}` : "import: (no import.json provenance)",
            loaded
              ? `index: ready | chunks ${loaded.stats.chunks} | tokens ${loaded.stats.tokens} | postings ${loaded.stats.postings} | sources ${loaded.stats.sources} | build ${loaded.stats.build_ms}ms`
              : "index: not built yet (built lazily on the first rag_search / rag_get_chunk)",
            loaded ? `by kind: ${JSON.stringify(loaded.stats.by_kind)}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      } catch (err) {
        return { content: message(err), isError: true };
      }
    },
  });

  return registry;
}
