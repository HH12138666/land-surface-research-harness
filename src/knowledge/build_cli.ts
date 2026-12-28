import fs from "node:fs/promises";
import path from "node:path";
import { buildTagDB, type Manifest } from "./tagdb.ts";

const corpusRoot = path.resolve(process.argv[2] ?? path.join(process.cwd(), "corpus"));
const manifestPath = path.join(corpusRoot, "manifest.json");
const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as Manifest;
const db = buildTagDB(manifest);

await fs.writeFile(path.join(corpusRoot, "tagdb.json"), `${JSON.stringify(db, null, 2)}\n`, "utf8");

console.log(`tagdb built: ${db.stats.total} records -> ${path.join(corpusRoot, "tagdb.json")}`);
console.log("by category:", JSON.stringify(db.stats.by_category));
console.log("by module:", JSON.stringify(db.stats.by_module));
console.log("by model:", JSON.stringify(db.stats.by_model));
console.log("by license_class:", JSON.stringify(db.stats.by_license_class));
