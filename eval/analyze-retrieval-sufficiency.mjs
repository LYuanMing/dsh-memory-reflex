import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FactGraph } from "../core/graph/index.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const result = JSON.parse(readFileSync(resolve(root, process.env.EVAL_FACT_RETRIEVAL ?? join("eval", "results", "fact-retrieval-v1.json")), "utf8"));
const facts = readFileSync(join(dataset, "facts.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const byId = new Map(facts.map((f) => [f.id, f]));
const graph = new FactGraph({ maxNodes: 4000, maxEdges: 50000 });
for (const f of facts) graph.addFact(f);
graph.relink();

function sufficientSet(expected, max = 8) {
  const out = new Set();
  const queue = expected.map((id) => ({ id, d: 0 }));
  while (queue.length && out.size < max) {
    const { id, d } = queue.shift();
    if (!id || out.has(id)) continue;
    if (!byId.has(id)) continue;
    out.add(id);
    if (d >= 2) continue;
    for (const req of graph.requirements(id)) queue.push({ id: req.id, d: d + 1 });
  }
  return [...out];
}

const modes = ["dense5", "dense64", "bm25_5", "bm25_64", "hybrid5", "hybrid64", "topic5+hybrid64"];
const out = { schemaVersion: 1, kind: "retrieval-sufficiency-v1", dataset: { factsSha256: result.dataset?.factsSha256 ?? null, tasksSha256: result.dataset?.tasksSha256 ?? null }, modes: [], generatedAt: new Date().toISOString() };
for (const mode of modes) {
  const rows = (result.rows?.[mode] ?? []).filter((r) => r.expectedDecision === "inject" && Array.isArray(r.expectedFacts) && r.expectedFacts.length);
  const at5 = [], at64 = [], full5 = [], full64 = [], sizes = [];
  for (const row of rows) {
    const set = sufficientSet(row.expectedFacts);
    sizes.push(set.length);
    const r5 = new Set(row.retrieved?.[5] ?? []);
    const r64 = new Set(row.retrieved?.[64] ?? []);
    const hit5 = set.filter((id) => r5.has(id)).length;
    const hit64 = set.filter((id) => r64.has(id)).length;
    at5.push(hit5 / set.length); at64.push(hit64 / set.length);
    full5.push(hit5 === set.length); full64.push(hit64 === set.length);
  }
  const avg = (a) => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(4) : null;
  out.modes.push({
    mode, positives: rows.length,
    sufficientSetRecallAt5: avg(at5), sufficientSetRecallAt64: avg(at64),
    sufficientSetCompleteAt5: full5.length ? +(full5.filter(Boolean).length / full5.length).toFixed(4) : null,
    sufficientSetCompleteAt64: full64.length ? +(full64.filter(Boolean).length / full64.length).toFixed(4) : null,
    avgSufficientSetSize: avg(sizes),
    withDependencies: sizes.filter((n) => n > 1).length
  });
}
const outPath = resolve(root, process.env.EVAL_SUFFICIENCY_OUT ?? join("eval", "results", "retrieval-sufficiency-20261201.json"));
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
