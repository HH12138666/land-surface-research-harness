import fs from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

/**
 * Minimal, zero-dependency ZIP reader for official source archives (stored / deflate only).
 * Rejects path traversal and zip bombs before writing anything to disk.
 */
export interface ZipExtractResult {
  files: number;
  bytes: number;
  roots: string[];
}

interface CentralEntry {
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  name: string;
  localOffset: number;
}

const MAX_ENTRIES = 30_000;
const MAX_UNCOMPRESSED = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_SINGLE_FILE = 512 * 1024 * 1024; // 512 MiB

function readU16(buf: Buffer, off: number): number {
  return buf.readUInt16LE(off);
}

function readU32(buf: Buffer, off: number): number {
  return buf.readUInt32LE(off);
}

function findEOCD(buf: Buffer): number {
  const min = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (readU32(buf, i) === 0x06054b50) return i;
  }
  throw new Error("Not a valid ZIP archive (end of central directory not found)");
}

function parseCentralDirectory(buf: Buffer): CentralEntry[] {
  const eocd = findEOCD(buf);
  const count = readU16(buf, eocd + 10);
  let off = readU32(buf, eocd + 16);
  const entries: CentralEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || readU32(buf, off) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory");
    }
    const method = readU16(buf, off + 10);
    const compressedSize = readU32(buf, off + 20);
    const uncompressedSize = readU32(buf, off + 24);
    const nameLen = readU16(buf, off + 28);
    const extraLen = readU16(buf, off + 30);
    const commentLen = readU16(buf, off + 32);
    const localOffset = readU32(buf, off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString("utf8");
    entries.push({ method, compressedSize, uncompressedSize, name, localOffset });
    off += 46 + nameLen + extraLen + commentLen;
  }
  if (entries.length > MAX_ENTRIES) throw new Error(`ZIP has too many entries (${entries.length})`);
  const total = entries.reduce((sum, e) => sum + e.uncompressedSize, 0);
  if (total > MAX_UNCOMPRESSED) throw new Error("ZIP exceeds uncompressed size limit");
  return entries;
}

function normalizeEntryName(name: string): string | null {
  if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name)) return null;
  const parts = name.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

export async function extractZip(zipPath: string, destDir: string): Promise<ZipExtractResult> {
  const buf = await fs.readFile(zipPath);
  const entries = parseCentralDirectory(buf);
  await fs.mkdir(destDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  const roots = new Set<string>();

  for (const entry of entries) {
    const safe = normalizeEntryName(entry.name);
    if (safe === null) throw new Error(`Unsafe path in ZIP: ${entry.name}`);
    if (!safe) continue;
    if (entry.uncompressedSize > MAX_SINGLE_FILE) throw new Error(`ZIP entry too large: ${safe}`);
    if (entry.method !== 0 && entry.method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${safe}`);
    }
    const target = path.resolve(destDir, safe);
    const rel = path.relative(destDir, target);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error(`ZIP entry escapes destination: ${safe}`);
    }
    roots.add(safe.split("/")[0]!);
    if (entry.name.endsWith("/")) {
      await fs.mkdir(target, { recursive: true });
      continue;
    }
    const local = entry.localOffset;
    if (local + 30 > buf.length || readU32(buf, local) !== 0x04034b50) {
      throw new Error(`Corrupted local header for ${safe}`);
    }
    const dataStart = local + 30 + readU16(buf, local + 26) + readU16(buf, local + 28);
    const raw = buf.subarray(dataStart, dataStart + entry.compressedSize);
    const content = entry.method === 0 ? raw : inflateRawSync(raw);
    if (content.length !== entry.uncompressedSize) {
      throw new Error(`Size mismatch while extracting ${safe}`);
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    files++;
    bytes += content.length;
  }
  return { files, bytes, roots: [...roots].sort() };
}
