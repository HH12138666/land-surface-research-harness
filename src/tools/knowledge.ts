import type { ToolRegistry } from "../tools.ts";
import {
  VOCABULARY,
  formatRecord,
  loadTagDB,
  queryTagDB,
  type TagDB,
  type TagDimension,
} from "../knowledge/tagdb.ts";

/** Register corpus tag-DB tools onto an existing registry (no changes to the Agent loop). */
export function registerKnowledgeTools(
  registry: ToolRegistry,
  corpusRoot: string,
  dbLoader: (root: string) => Promise<TagDB> = loadTagDB
): ToolRegistry {
  registry.register({
    name: "search_library",
    description:
      "Search the land-surface process research corpus by controlled tags and keywords (groundwater models live under the groundwater_extension module). Returns source paths, versions, tags and official URLs with provenance.",
    parameters: {
      type: "object",
      properties: {
        q: { type: "string", description: "Free-text keyword (path, title, note, tags)" },
        category: { type: "string", enum: [...VOCABULARY.category] },
        module: { type: "string", enum: [...VOCABULARY.module], description: "core_lsp | groundwater_extension | personal" },
        process: { type: "string", enum: [...VOCABULARY.process] },
        model: { type: "string", enum: [...VOCABULARY.model] },
        doctype: { type: "string", enum: [...VOCABULARY.doctype] },
        topic: { type: "string", enum: [...VOCABULARY.topic] },
        variable: { type: "string", enum: [...VOCABULARY.variable] },
        license: { type: "string", enum: [...VOCABULARY.license] },
        license_class: { type: "string", enum: [...VOCABULARY.license_class] },
        limit: { type: "integer", description: "Max results (default 20, max 100)" },
      },
    },
    execute: async (args): Promise<{ content: string }> => {
      const db = await dbLoader(corpusRoot);
      const hits = queryTagDB(db, {
        q: typeof args.q === "string" ? args.q : undefined,
        category: typeof args.category === "string" ? args.category : undefined,
        module: typeof args.module === "string" ? args.module : undefined,
        process: typeof args.process === "string" ? args.process : undefined,
        model: typeof args.model === "string" ? args.model : undefined,
        doctype: typeof args.doctype === "string" ? args.doctype : undefined,
        topic: typeof args.topic === "string" ? args.topic : undefined,
        variable: typeof args.variable === "string" ? args.variable : undefined,
        license: typeof args.license === "string" ? args.license : undefined,
        license_class: typeof args.license_class === "string" ? args.license_class : undefined,
        limit: typeof args.limit === "number" ? args.limit : 20,
      });
      if (hits.length === 0) return { content: "No matching sources in the corpus." };
      const head = `[${hits.length} match(es) of ${db.stats.total} records]\n`;
      return { content: head + hits.map(formatRecord).join("\n\n") };
    },
  });

  registry.register({
    name: "get_source_detail",
    description:
      "Get full provenance metadata for a corpus item by its relative path (or a unique substring): URL, version, SHA-256, license, tags and checklist item.",
    parameters: {
      type: "object",
      properties: {
        relpath: { type: "string", description: "Relative path under corpus/, or a distinguishing substring" },
      },
      required: ["relpath"],
    },
    execute: async (args): Promise<{ content: string; isError?: boolean }> => {
      const needle = String(args.relpath).replace(/\\/g, "/").toLowerCase();
      const db = await dbLoader(corpusRoot);
      const exact = db.records.filter((r) => r.relpath.toLowerCase() === needle);
      const matches = exact.length
        ? exact
        : db.records.filter((r) => r.relpath.toLowerCase().includes(needle) || r.item.toLowerCase().includes(needle));
      if (matches.length === 0) return { content: `Source not found: ${args.relpath}`, isError: true };
      if (matches.length > 1) {
        return {
          content: `Ambiguous query (${matches.length} matches), narrow it down:\n${matches.map((r) => r.relpath).join("\n")}`,
        };
      }
      const rec = matches[0]!;
      return {
        content: [
          formatRecord(rec),
          `  checklist: ${rec.item}`,
          `  note: ${rec.note}`,
          `  bytes: ${rec.bytes ?? "unknown"} | sha256: ${rec.sha256 ?? "unknown"}`,
          `  local: corpus/${rec.relpath} (binary PDF/ZIP cannot be read as text; use read_file for .md/.html)`,
        ].join("\n"),
      };
    },
  });

  registry.register({
    name: "list_vocabulary",
    description:
      "List controlled vocabulary dimensions, allowed tag values and corpus statistics (useful before composing a search_library query).",
    parameters: {
      type: "object",
      properties: {
        dimension: {
          type: "string",
          enum: Object.keys(VOCABULARY) as TagDimension[],
          description: "Optional dimension to inspect; omit for all dimensions + stats",
        },
      },
    },
    execute: async (args): Promise<{ content: string }> => {
      const db = await dbLoader(corpusRoot);
      if (typeof args.dimension === "string") {
        const dim = args.dimension as TagDimension;
        return { content: `${dim}: ${VOCABULARY[dim].join(", ")}` };
      }
      const lines = Object.entries(VOCABULARY).map(
        ([dim, values]) => `${dim} (${values.length}): ${values.join(", ")}`
      );
      lines.push("", `records: ${db.stats.total}`, `by category: ${JSON.stringify(db.stats.by_category)}`);
      lines.push(`by module: ${JSON.stringify(db.stats.by_module)}`);
      lines.push(`by process: ${JSON.stringify(db.stats.by_process)}`);
      lines.push(`by model: ${JSON.stringify(db.stats.by_model)}`);
      lines.push(`by license_class: ${JSON.stringify(db.stats.by_license_class)}`);
      return { content: lines.join("\n") };
    },
  });

  return registry;
}
