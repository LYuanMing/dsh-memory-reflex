import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl")).filter((t) => t.expectedDecision === "inject");
const facts = lines(join(dataset, "facts.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const byId = new Map(facts.map((f) => [f.id, f]));
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const ovBase = process.env.OPENVIKING_BASE ?? "http://127.0.0.1:1934";
const ovHeaders = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || conf.api_key) };
const embedBase = process.env.OLLAMA_BASE ?? "http://127.0.0.1:11434";
const PREFIX = Number(process.env.TOPIC_PREFIX_CHARS ?? 4120);
const DOT = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const norm = (a) => Math.sqrt(DOT(a, a));
const cos = (a, b) => DOT(a, b) / Math.max(1e-12, norm(a) * norm(b));
async function embed(model, input) {
  const out = [];
  for (let i = 0; i < input.length; i += 32) {
    const batch = input.slice(i, i + 32);
    let last = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(embedBase + "/api/embed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, input: batch }) });
        if (!response.ok) throw new Error(response.status + " " + (await response.text()).slice(0, 160));
        const json = await response.json();
        if (!Array.isArray(json.embeddings) || json.embeddings.length !== batch.length) throw new Error("embedding count");
        out.push(...json.embeddings); last = null; break;
      } catch (error) { last = error; await new Promise((r) => setTimeout(r, 500 * (attempt + 1))); }
    }
    if (last) throw last;
    if ((i + batch.length) % 256 === 0) console.error(model, i + batch.length, "/", input.length);
  }
  return out;
}
const topicUris = [...new Set(facts.map((f) => f.sourceUri))];
const topicDocs = new Map();
for (const uri of topicUris) {
  const response = await fetch(ovBase + "/api/v1/content/read?uri=" + encodeURIComponent(uri), { headers: ovHeaders });
  const json = await response.json();
  topicDocs.set(uri, typeof json.result === "string" ? json.result : json.result?.content ?? "");
}
const topicTexts = topicUris.map((uri) => topicDocs.get(uri).slice(0, PREFIX));
const queries = tasks.map((task) => buildQuery(createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [], gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope })));
const factTexts = facts.map((f) => f.statement ?? "");
const [topicQwen, queryQwen, factQwen, queryBge, factBge] = await Promise.all([
  embed("qwen3-embedding:0.6b", topicTexts),
  embed("qwen3-embedding:0.6b", queries),
  embed("qwen3-embedding:0.6b", factTexts),
  embed("bge-m3-8k", queries),
  embed("bge-m3-8k", factTexts)
]);
function rankOf(scores, predicate) { const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s); const p = order.findIndex((x) => predicate(x.i)); return p < 0 ? null : p + 1; }
function summarize(ranks, ks) { const found = ranks.filter((r) => r != null); const out = { n: ranks.length, mrr: +(found.reduce((n, r) => n + 1 / r, 0) / ranks.length).toFixed(4), meanRank: +(ranks.reduce((n, r) => n + (r ?? 999), 0) / ranks.length).toFixed(2) }; for (const k of ks) out["recallAt" + k] = +(ranks.filter((r) => r != null && r <= k).length / ranks.length).toFixed(4); return out; }
const rows = [];
for (const [i, task] of tasks.entries()) {
  const targetUris = [...new Set(task.expectedFacts.map((id) => byId.get(id).sourceUri))];
  const expectedIndex = facts.findIndex((f) => f.id === task.expectedFacts[0]);
  const topicRanks = {
    bgeStored: (() => { const order = topicUris.map((uri, j) => ({ j, s: 0 })); return null; })(),
    qwen: rankOf(topicUris.map((uri, j) => cos(queryQwen[i], topicQwen[j])), (j) => targetUris.includes(topicUris[j])),
    bge: null
  };
  // BGE topic rank comes from the stored vectors captured from OpenViking, not re-embedded here.
  const factRanks = {
    bge: rankOf(facts.map((f, j) => cos(queryBge[i], factBge[j])), (j) => j === expectedIndex),
    qwen: rankOf(facts.map((f, j) => cos(queryQwen[i], factQwen[j])), (j) => j === expectedIndex)
  };
  rows.push({ id: task.id, question: task.question, gapType: task.gapType, targetUris, topicRanks, factRanks });
}
// Pull authoritative BGE topic rank from the earlier query-variant run.
const qv = JSON.parse(readFileSync(join(root, "eval", "results", "query-variants.json"), "utf8"));
const qvById = new Map(qv.rows.map((r) => [r.id, r]));
for (const row of rows) row.topicRanks.bge = qvById.get(row.id)?.measures?.build?.rank ?? null;
const output = {
  schemaVersion: 1, kind: "embedding-model-vs-granularity", generatedAt: new Date().toISOString(), topicPrefixChars: PREFIX,
  models: { bge: "bge-m3-8k", qwen: "qwen3-embedding:0.6b" },
  topic: { bge: summarize(rows.map((r) => r.topicRanks.bge), [5]), qwen: summarize(rows.map((r) => r.topicRanks.qwen), [5]) },
  fact: { bge: summarize(rows.map((r) => r.factRanks.bge), [5, 64]), qwen: summarize(rows.map((r) => r.factRanks.qwen), [5, 64]) },
  rows
};
writeFileSync(join(root, "eval", "results", "embedding-model-comparison.json"), JSON.stringify(output, null, 2));
console.log(JSON.stringify({ topic: output.topic, fact: output.fact }, null, 2));
