import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import readline from "node:readline";

/**
 * Zero-dependency content-level retrieval over the HydroClean v1 chunk corpus.
 *
 * The corpus is already cleaned and chunked (~2000 chars per record) with provenance
 * fields on every line. We keep the chunks in memory and build a compact inverted
 * index on first use. This is deliberately lexical (BM25-flavoured), not vector based:
 * no embeddings, no external service, no API key required.
 */

export const RAG_KINDS = ["documents", "code", "examples", "bibliography", "auxiliary"] as const;
export type RagKind = (typeof RAG_KINDS)[number];

export interface RagChunk {
  id: string;
  kind: RagKind;
  text: string;
  title: string;
  section?: string;
  source: string;
  url?: string;
  revision?: string;
  archive?: string;
  page?: number;
  part?: number;
  line_start?: number;
  line_end?: number;
  format?: string;
}

export interface RagIndexStats {
  chunks: number;
  tokens: number;
  postings: number;
  sources: number;
  by_kind: Record<string, number>;
  build_ms: number;
}

export interface RagIndex {
  root: string;
  chunks: RagChunk[];
  byId: Map<string, RagChunk>;
  postings: Map<string, number[]>;
  stats: RagIndexStats;
}

export interface RagSearchOptions {
  q: string;
  kind?: RagKind;
  source?: string;
  title?: string;
  limit?: number;
  snippetChars?: number;
}

export interface RagHit {
  chunk: RagChunk;
  score: number;
  snippet: string;
}

export class RagCorpusMissingError extends Error {
  constructor(dir: string) {
    super(
      `RAG corpus not found at ${dir}. Import the prepared archive first: npm run rag:import -- <path-to-HydroClean_v1.zip>`,
    );
    this.name = "RagCorpusMissingError";
  }
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "not", "but",
  "you", "your", "its", "it's", "can", "be", "is", "in", "of", "to", "a", "an", "on", "as",
  "at", "by", "or", "if", "we", "our", "have", "has", "had", "will", "would", "should",
  "which", "what", "when", "where", "how", "all", "any", "each", "these", "those", "then",
  "than", "also", "such", "into", "out", "up", "down", "about", "only", "more", "most",
  "using", "used", "use", "see", "set", "get", "one", "two", "end", "def", "return",
  "的", "了", "和", "与", "在", "是", "为", "中", "对", "及",
]);

/** Latin/digit tokens (incl. dotted ParFlow keys) + CJK bigrams, with stop-word removal. */
export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const out: string[] = [];
  for (const m of lower.matchAll(/[a-z][a-z0-9_.-]{1,}|[0-9]+(?:\.[0-9]+)?/g)) {
    const raw = m[0].replace(/^[.\-_]+|[.\-_]+$/g, "");
    if (raw.length < 2 || raw.length > 40 || STOP_WORDS.has(raw)) continue;
    out.push(raw);
    if (raw.includes(".")) {
      for (const part of raw.split(".")) {
        if (part.length >= 3 && !STOP_WORDS.has(part)) out.push(part);
      }
    }
  }
  for (const m of lower.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = m[0];
    for (let i = 0; i < seg.length - 1; i++) {
      const bigram = seg.slice(i, i + 2);
      if (!STOP_WORDS.has(bigram)) out.push(bigram);
    }
  }
  return out;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

async function readJsonl(kind: RagKind, file: string): Promise<RagChunk[]> {
  const chunks: RagChunk[] = [];
  const lines = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as Record<string, unknown>;
    const text = str(r.text);
    if (!text) continue;
    chunks.push({
      id: str(r.id) ?? `${kind}:${chunks.length}`,
      kind,
      text,
      title: str(r.title) ?? str(r.source) ?? "(untitled)",
      section: str(r.section),
      source: str(r.source) ?? "(unknown)",
      url: str(r.url),
      revision: str(r.revision),
      archive: str(r.archive),
      page: num(r.page),
      part: num(r.part),
      line_start: num(r.line_start),
      line_end: num(r.line_end),
      format: str(r.format),
    });
  }
  return chunks;
}

/** Root is the `rag/` directory; the prepared corpus lives in `rag/HydroClean/`. */
export function corpusDir(root: string): string {
  return path.join(root, "HydroClean");
}

export async function describeCorpus(root: string): Promise<{
  present: boolean;
  dir: string;
  counts?: Record<string, number>;
  import?: Record<string, unknown>;
}> {
  const dir = corpusDir(root);
  let counts: Record<string, number> | undefined;
  let importMeta: Record<string, unknown> | undefined;
  try {
    counts = JSON.parse(await fs.readFile(path.join(dir, "counts.json"), "utf8")) as Record<string, number>;
  } catch {
    return { present: false, dir };
  }
  try {
    importMeta = JSON.parse(await fs.readFile(path.join(root, "import.json"), "utf8")) as Record<string, unknown>;
  } catch {
    /* provenance file is optional */
  }
  return { present: true, dir, counts, import: importMeta };
}

const MAX_TOKENS_PER_CHUNK = 220;

export async function buildRagIndex(root: string): Promise<RagIndex> {
  const started = Date.now();
  const dir = corpusDir(root);
  const desc = await describeCorpus(root);
  if (!desc.present) throw new RagCorpusMissingError(dir);

  const chunks: RagChunk[] = [];
  for (const kind of RAG_KINDS) {
    const file = path.join(dir, `${kind}.jsonl`);
    try {
      chunks.push(...(await readJsonl(kind, file)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }

  const postings = new Map<string, number[]>();
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    // Longer tokens are usually more discriminative (e.g. "solver.maxiter").
    const uniq = [...new Set(tokenize(`${c.title} ${c.section ?? ""} ${c.text}`))]
      .sort((a, b) => b.length - a.length)
      .slice(0, MAX_TOKENS_PER_CHUNK);
    for (const token of uniq) {
      let list = postings.get(token);
      if (!list) {
        list = [];
        postings.set(token, list);
      }
      list.push(i);
    }
  }

  const byId = new Map<string, RagChunk>();
  const byKind: Record<string, number> = {};
  const sources = new Set<string>();
  for (const c of chunks) {
    byId.set(c.id, c);
    byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    sources.add(c.source.split("!")[0]!);
  }
  let postingCount = 0;
  for (const list of postings.values()) postingCount += list.length;

  return {
    root,
    chunks,
    byId,
    postings,
    stats: {
      chunks: chunks.length,
      tokens: postings.size,
      postings: postingCount,
      sources: sources.size,
      by_kind: byKind,
      build_ms: Date.now() - started,
    },
  };
}

/** Lazy, single-flight index: the 116 MB corpus is parsed only on the first retrieval. */
export class RagStore {
  private index: RagIndex | null = null;
  private loading: Promise<RagIndex> | null = null;

  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async ensure(): Promise<RagIndex> {
    if (this.index) return this.index;
    if (!this.loading) {
      this.loading = buildRagIndex(this.root).then((idx) => {
        this.index = idx;
        return idx;
      });
    }
    return this.loading;
  }

  peek(): RagIndex | null {
    return this.index;
  }
}

function snippet(text: string, q: string, maxChars: number): string {
  const lowerText = text.toLowerCase();
  const needle = q.toLowerCase().trim().split(/\s+/)[0] ?? "";
  const at = needle.length >= 2 ? lowerText.indexOf(needle) : -1;
  const start = at > 120 ? at - 100 : 0;
  const body = text.slice(start, start + maxChars).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${start + maxChars < text.length ? "…" : ""}`;
}

/** BM25-flavoured lexical ranking; filters are applied before scoring. */
export function searchRag(index: RagIndex, opts: RagSearchOptions): RagHit[] {
  const q = opts.q.trim();
  if (!q) return [];
  const limit = Math.min(Math.max(opts.limit ?? 5, 1), 20);
  const maxChars = Math.min(Math.max(opts.snippetChars ?? 700, 100), 4000);
  const source = opts.source?.toLowerCase();
  const title = opts.title?.toLowerCase();
  const accept = (c: RagChunk): boolean =>
    (!opts.kind || c.kind === opts.kind) &&
    (!source || c.source.toLowerCase().includes(source) || c.title.toLowerCase().includes(source)) &&
    (!title || c.title.toLowerCase().includes(title));

  const terms = [...new Set(tokenize(q))].slice(0, 24);
  const n = index.chunks.length;
  const scores = new Map<number, number>();
  let weightSum = 0;
  for (const term of terms) {
    const list = index.postings.get(term);
    // Drop corpus-wide noise only for realistically sized corpora; on a small or
    // heavily filtered subset a term in half the chunks is still meaningful.
    if (!list || (n >= 1000 && list.length > n * 0.45)) continue;
    const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
    weightSum += idf;
    for (const i of list) {
      if (!accept(index.chunks[i]!)) continue;
      scores.set(i, (scores.get(i) ?? 0) + idf);
    }
  }
  if (scores.size === 0) return [];

  // Exact phrase / substring bonus on a shortlist keeps the full-text pass cheap.
  const shortlist = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(limit * 10, 100));
  const phrase = q.toLowerCase();
  const ranked = shortlist.map(([i, score]) => {
    const chunk = index.chunks[i]!;
    const bonus = chunk.text.toLowerCase().includes(phrase) ? Math.max(weightSum, 1) * 0.6 : 0;
    return { chunk, score: Number((score + bonus).toFixed(4)), snippet: snippet(chunk.text, q, maxChars) };
  });
  ranked.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
  return ranked.slice(0, limit);
}

export function formatHit(hit: RagHit): string {
  const c = hit.chunk;
  const loc = [
    c.page !== undefined ? `page ${c.page}${c.part !== undefined ? `/part ${c.part}` : ""}` : undefined,
    c.line_start !== undefined ? `lines ${c.line_start}-${c.line_end ?? c.line_start}` : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  return [
    `[${c.kind}] ${c.title}  (score ${hit.score}, id ${c.id})`,
    `  source: ${c.source}${loc ? ` | ${loc}` : ""}${c.format ? ` | ${c.format}` : ""}`,
    c.url ? `  url: ${c.url}${c.revision ? ` | revision: ${c.revision}` : ""}` : undefined,
    `  text: ${hit.snippet}`,
  ]
    .filter(Boolean)
    .join("\n");
}
