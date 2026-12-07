import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const base = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/semantic_index";
const vectors = JSON.parse(readFileSync(base + "/vectors.json", "utf8"));
const qv = Object.fromEntries(vectors.vectors.map((v) => [v.id, v.vector]));
const out = { schema: "j2-semantic-precheck-v1", generatedAt: new Date().toISOString(), results: {} };
for (const [name, modPath] of [["D", "file:///D:/OpenVikingData/dsh-memory-reflex/core/retrieval/fact-index.mjs"], ["C", "file:///D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e/core/retrieval/fact-index.mjs"]]) {
  const { FactIndex } = await import(modPath);
  const scopeUri = "viking://user/joint/memories/topics/j2/";
  const idx = new FactIndex({ scopeUri });
  const loaded = idx.load(base + "/fact-index.json");
  const rows = {};
  for (const q of ["QJ2-001", "QJ2-002"]) {
    const text = vectors.vectors.find((v) => v.id === q).text;
    const r = await idx.search({ query: text, mode: "hybrid", limit: 3, queryVector: qv[q], useEmbedding: false });
    rows[q] = { query: text, ok: r.ok, ids: r.facts.map((f) => f.id), counts: r.counts, denseUnavailable: r.denseUnavailable, rows: r.rows };
  }
  out.results[name] = { loaded, queries: rows };
}
writeFileSync(base + "/precheck.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
