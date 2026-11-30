import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";

const root = resolve(import.meta.dirname, "..");
const cases = JSON.parse(readFileSync(join(root, "eval", "binding-cases.json"), "utf8")).items;
const facts = [];
const seen = new Set();
for (const item of cases) for (const f of item.facts ?? []) if (!seen.has(f.id)) { seen.add(f.id); facts.push(f); }
const scope = "viking://user/admin/memories/topics/binding-benchmark/";
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", model: process.env.EVAL_EMBED_MODEL ?? "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: scope, embedder });
const started = Date.now();
const inserted = idx.sync(facts.map((f) => ({ ...f, scopeUri: scope })));
const embedded = await idx.ensureVectors();
const buildMs = Date.now() - started;
const modes = ["dense", "bm25", "hybrid"];
const rows = Object.fromEntries(modes.map((m) => [m, []]));
for (const item of cases) {
  if (item.expectedDecision !== "inject" || !item.expectedFactIds?.length) continue;
  const need = createNeed({ id: "n-" + item.id, kind: "knowledge", question: item.question, entities: [item.entity, item.attribute].filter(Boolean), gap: { type: item.gap, description: item.gap }, blocking: true, step: 1, scopeUri: scope });
  const query = buildQuery(need);
  for (const mode of modes) {
    const t = Date.now();
    const hit = await idx.search({ query, mode, limit: 5 });
    const ids = hit.rows.map((r) => r.id);
    const rank = ids.findIndex((id) => item.expectedFactIds.includes(id)) + 1;
    const distractorRank = ids.findIndex((id) => !item.expectedFactIds.includes(id) && facts.find((f) => f.id === id)?.entities?.includes(item.attribute)) + 1;
    rows[mode].push({ id: item.id, category: item.category, rank, distractorRank, ids, ms: Date.now() - t });
  }
}
const avg = (a) => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(4) : null;
const summary = modes.map((mode) => {
  const rs = rows[mode];
  const ranks = rs.map((r) => r.rank).filter((n) => n > 0);
  return {
    mode, cases: rs.length,
    recallAt1: +(rs.filter((r) => r.rank === 1).length / rs.length).toFixed(4),
    recallAt3: +(rs.filter((r) => r.rank > 0 && r.rank <= 3).length / rs.length).toFixed(4),
    recallAt5: +(rs.filter((r) => r.rank > 0).length / rs.length).toFixed(4),
    mrr: avg(ranks.map((n) => 1 / n)),
    missed: rs.filter((r) => !r.rank).length,
    distractorAboveExpected: rs.filter((r) => r.distractorRank > 0 && (!r.rank || r.distractorRank < r.rank)).length,
    p50SearchMs: (() => { const s = rs.map((r) => r.ms).sort((a,b)=>a-b); return s.length ? s[Math.floor(s.length/2)] : null; })()
  };
});
const out = { schemaVersion: 1, kind: "binding-retrieval-v1", pool: { facts: facts.length, categories: cases.length }, index: { buildMs, embedded, stats: idx.stats() }, modes: summary, rows, generatedAt: new Date().toISOString() };
const outPath = join(root, "eval", "results", "binding-retrieval-20261201.json");
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, rows: undefined }, null, 2));
