import { readFileSync, writeFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";

const root = resolve(import.meta.dirname, "..");
const indexPath = resolve(root, process.env.EVAL_INDEX_PATH ?? join("eval", "index", "fact-index.json"));
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const facts = readFileSync(join(dataset, "facts.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", model: "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: "viking://user/admin/memories/topics/openviking/", embedder });
const loadStarted = Date.now();
const loaded = idx.load(indexPath);
const loadMs = Date.now() - loadStarted;
const before = { bytes: statSync(indexPath).size, stats: idx.stats() };
const probe = facts.slice(0, 10).map((f) => ({ ...f, statement: f.statement + "（探针更新）", revision: "probe-" + f.revision }));
const updateStarted = Date.now();
const updated = idx.upsert(probe);
const embedded = await idx.ensureVectors();
const updateMs = Date.now() - updateStarted;
const savePath = join(root, "eval", "index", "fact-index-update-probe.json");
const saved = idx.save(savePath);
const afterUpdate = { bytes: statSync(savePath).size, stats: idx.stats(), updated, embedded, updateMs };
const removeStarted = Date.now();
const remaining = facts.filter((f) => !probe.some((p) => p.id === f.id));
const removed = idx.sync(remaining);
const removeMs = Date.now() - removeStarted;
const finalStats = idx.stats();
const out = {
  schemaVersion: 1, kind: "fact-index-update-cost-v1", indexPath, facts: facts.length,
  load: { loadMs, ...loaded }, before,
  update: { facts: probe.length, updateMs, embedded, afterUpdate },
  remove: { facts: removed.removed.length, removeMs, finalStats },
  generatedAt: new Date().toISOString()
};
writeFileSync(join(root, "eval", "results", "fact-index-update-cost-20261201.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, before: { ...before, stats: { ...before.stats, bm25: before.stats.bm25 } }, update: { ...out.update, afterUpdate: { ...afterUpdate, stats: { ...afterUpdate.stats, bm25: afterUpdate.stats.bm25 } } } }, null, 2));