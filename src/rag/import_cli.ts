import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import readline from "node:readline";
import { extractZip } from "../models/zip.ts";
import { RAG_KINDS, corpusDir } from "./corpus.ts";

/**
 * Import channel for the HydroClean RAG corpus:
 *   npm run rag:import -- <HydroClean_v1.zip> [--force]
 *
 * The archive is extracted with the same zero-dependency, path-traversal-safe ZIP
 * reader used for model sources. counts.json is verified against real line counts
 * before the staged corpus replaces the previous one, and import.json records the
 * archive hash for provenance.
 */

const args = process.argv.slice(2);
const zipPath = path.resolve(args.find((a) => !a.startsWith("--")) ?? "");
const force = args.includes("--force");
const ragRoot = path.resolve(process.cwd(), "rag");

async function countLines(file: string): Promise<number> {
  let n = 0;
  const lines = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) n++;
  return n;
}

async function main(): Promise<void> {
  const zipStat = await fs.stat(zipPath).catch(() => null);
  if (!args.length || !zipStat?.isFile()) {
    throw new Error("Usage: npm run rag:import -- <path-to-HydroClean_v1.zip> [--force]");
  }
  const dest = corpusDir(ragRoot);
  if ((await fs.stat(dest).catch(() => null)) && !force) {
    throw new Error(`Corpus already exists at ${dest}. Re-run with --force to replace it.`);
  }

  const zipBuf = await fs.readFile(zipPath);
  const sha256 = createHash("sha256").update(zipBuf).digest("hex");
  const staging = path.join(ragRoot, `.staging-${sha256.slice(0, 8)}`);
  await fs.rm(staging, { recursive: true, force: true });
  const result = await extractZip(zipPath, staging);
  const stagedCorpus = path.join(staging, "HydroClean");
  const counts = JSON.parse(await fs.readFile(path.join(stagedCorpus, "counts.json"), "utf8")) as Record<string, number>;

  const verified: Record<string, number> = {};
  for (const kind of RAG_KINDS) {
    const n = await countLines(path.join(stagedCorpus, `${kind}.jsonl`));
    verified[kind] = n;
    if (counts[kind] !== n) {
      throw new Error(`counts.json mismatch for ${kind}: expected ${counts[kind]}, found ${n}`);
    }
  }

  await fs.mkdir(ragRoot, { recursive: true });
  await fs.rm(dest, { recursive: true, force: true });
  await fs.rename(stagedCorpus, dest);
  await fs.rm(staging, { recursive: true, force: true });

  const meta = {
    imported_at: new Date().toISOString(),
    archive: path.basename(zipPath),
    archive_bytes: zipBuf.length,
    sha256,
    extracted_files: result.files,
    extracted_bytes: result.bytes,
    counts,
    verified,
    layout: "rag/HydroClean/{documents,code,examples,bibliography,auxiliary}.jsonl + counts.json",
  };
  await fs.writeFile(path.join(ragRoot, "import.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  const total = Object.values(verified).reduce((a, b) => a + b, 0);
  console.log(`rag corpus imported: ${dest}`);
  console.log(`archive: ${meta.archive} | sha256 ${sha256}`);
  console.log(`files: ${result.files} | uncompressed ${(result.bytes / 1024 / 1024).toFixed(1)} MiB`);
  console.log(`chunks: ${total} | by kind: ${JSON.stringify(verified)}`);
  console.log(`provenance: ${path.join(ragRoot, "import.json")}`);
}

main().catch((err) => {
  console.error(`[rag:import] ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
