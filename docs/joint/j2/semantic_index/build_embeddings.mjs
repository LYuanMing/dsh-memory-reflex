import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const root = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2";
const out = root + "/semantic_index";
const corpus = JSON.parse(readFileSync(root + "/frozen_corpus/corpus.json", "utf8"));
const endpoint = "http://127.0.0.1:11434";
const model = "bge-m3:latest";
const queries = [
  { id: "QJ2-001", text: "DAO-ACK Status=127 是接受还是拒绝？" },
  { id: "QJ2-002", text: "DAOSequence 是否用于关联 DAO 与 DAO-ACK？" }
];
const sha = (x) => createHash("sha256").update(x).digest("hex");
const show = await (await fetch(endpoint + "/api/show", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }) })).json();
const calls = [];
for (const fact of corpus.facts) calls.push({ id: fact.id, kind: "fact", text: fact.statement });
for (const q of queries) calls.push({ id: q.id, kind: "precheck_query", text: q.text });
const rows = [];
for (const item of calls) {
  const started = Date.now();
  const body = JSON.stringify({ model, input: [item.text], truncate: true });
  const res = await fetch(endpoint + "/api/embed", { method: "POST", headers: { "content-type": "application/json" }, body });
  const raw = await res.text();
  if (!res.ok) throw new Error("embed HTTP " + res.status + ": " + raw.slice(0, 300));
  const payload = JSON.parse(raw);
  const vec = payload.embeddings?.[0] ?? payload.embedding;
  if (!Array.isArray(vec) || !vec.length) throw new Error("empty embedding for " + item.id);
  rows.push({ ...item, requestSha256: sha(body), responseSha256: sha(raw), dimension: vec.length, vector: vec, vectorSha256: sha(JSON.stringify(vec)), latencyMs: Date.now() - started, promptEvalCount: payload.prompt_eval_count ?? null, totalDurationNs: payload.total_duration ?? null });
  console.error("EMBED", item.id, vec.length, Date.now() - started + "ms");
}
const ledger = {
  schema: "j2-semantic-index-build-v1",
  corpusId: corpus.corpusId,
  corpusSha256: sha(readFileSync(root + "/frozen_corpus/corpus.json")),
  createdAt: new Date().toISOString(),
  endpoint,
  model,
  modelInfo: { digest: show.digest ?? null, details: show.details ?? null, modifiedAt: show.modified_at ?? null },
  callCount: rows.length,
  calls: rows.map(({ vector, ...r }) => r)
};
writeFileSync(out + "/embedding_ledger.json", JSON.stringify(ledger, null, 2) + "\n");
writeFileSync(out + "/vectors.json", JSON.stringify({ model, dimension: rows[0].dimension, vectors: rows.map((r) => ({ id: r.id, kind: r.kind, text: r.text, vector: r.vector })) }, null, 2) + "\n");
console.log("J2_EMBEDDING_BUILD_OK", rows.length, rows[0].dimension);
