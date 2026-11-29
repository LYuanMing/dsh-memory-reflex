import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { sha256 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const out = resolve(root, process.env.EVAL_INDEX_PATH ?? join("eval", "index", "fact-index.json"));
const model = process.env.EVAL_EMBED_MODEL ?? "bge-m3:latest";
const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl, model, dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: scope, embedder, k1: 1.2, b: 0.75, rrfK: 60 });
const started = Date.now();
const inserted = idx.sync(facts);
const embedded = await idx.ensureVectors();
const buildMs = Date.now() - started;
const saved = idx.save(out);
const stats = {
  schemaVersion: 1,
  kind: "fact-index-build-v1",
  dataset: relative(root, join(dataset, "facts.jsonl")),
  factsSha256: sha256(readFileSync(join(dataset, "facts.jsonl"), "utf8")),
  scopeUri: scope,
  model,
  provider: "ollama",
  buildMs,
  inserted,
  embedded,
  index: idx.stats(),
  saved: { ...saved, sha256: sha256(readFileSync(out)) },
  builtAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "index"), { recursive: true });
writeFileSync(join(root, "eval", "index", "manifest.json"), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats, null, 2));
