import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { sha256 } from "../core/util/hash.mjs";
const root = resolve(import.meta.dirname, "..");
const suite = join(root, "eval", "decision-suite");
const suiteJson = JSON.parse(readFileSync(join(suite, "suite.json"), "utf8"));
const scope = suiteJson.scopeUri;
const dir = join(suite, "kb", "topics", "decision-ops");
const facts = [];
const docs = [];
for (const name of readdirSync(dir).sort()) {
  if (!name.endsWith(".md")) continue;
  const uri = scope + name;
  const text = readFileSync(join(dir, name), "utf8");
  const doc = parseTopicsDocument(text, { uri, docRevision: "rev-1", scopeUri: scope });
  facts.push(...doc.facts);
  docs.push({ uri, name, bytes: Buffer.byteLength(text), facts: doc.facts.length, sha256: sha256(text) });
}
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: "http://127.0.0.1:11434", model: "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: scope, embedder, k1: 1.2, b: 0.75, rrfK: 60 });
const started = Date.now();
const inserted = idx.sync(facts);
const embedded = await idx.ensureVectors();
const out = join(root, "eval", "index", "decision-suite.json");
mkdirSync(join(root, "eval", "index"), { recursive: true });
const saved = idx.save(out);
const manifest = {
  schemaVersion: 1,
  kind: "decision-suite-index-v1",
  suite: "eval/decision-suite/suite.json",
  suiteSha256: sha256(readFileSync(join(suite, "suite.json"), "utf8")),
  scopeUri: scope,
  facts: facts.length,
  docs,
  factsSha256: sha256(facts.map((f) => f.id + "\t" + f.statement).join("\n")),
  index: idx.stats(),
  inserted,
  embedded,
  buildMs: Date.now() - started,
  saved: { ...saved, sha256: sha256(readFileSync(out)) },
  builtAt: new Date().toISOString()
};
writeFileSync(join(root, "eval", "index", "decision-suite.manifest.json"), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
