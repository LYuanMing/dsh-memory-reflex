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
const headers = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || conf.api_key) };
const embedBase = process.env.OLLAMA_BASE ?? "http://127.0.0.1:11434";
const PREFIX = Number(process.env.TOPIC_PREFIX_CHARS ?? 4120);
const DOT = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const cos = (a, b) => DOT(a, b) / Math.max(1e-12, Math.sqrt(DOT(a, a) * DOT(b, b)));
async function embed(model, input) {
  const out = [];
  for (let i = 0; i < input.length; i += 32) {
    const batch = input.slice(i, i + 32);
    const response = await fetch(embedBase + "/api/embed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, input: batch }) });
    if (!response.ok) throw new Error(model + " " + response.status + " " + (await response.text()).slice(0, 200));
    const json = await response.json();
    if (!Array.isArray(json.embeddings) || json.embeddings.length !== batch.length) throw new Error("embedding count " + model);
    out.push(...json.embeddings);
    if ((i + batch.length) % 256 === 0) console.error(model, i + batch.length, "/", input.length);
  }
  return out;
}
const topicUris = [...new Set(facts.map((f) => f.sourceUri))];
const topicDocs = [];
for (const uri of topicUris) {
  const response = await fetch(ovBase + "/api/v1/content/read?uri=" + encodeURIComponent(uri), { headers });
  const json = await response.json();
  const text = typeof json.result === "string" ? json.result : json.result?.content ?? "";
  topicDocs.push(text);
}
const topicTexts = topicDocs.map((text) => text.slice(0, PREFIX));
const queries = tasks.map((task) => buildQuery(createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [], gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope })));
const [topicBge, topicQwen, queryBge, queryQwen] = await Promise.all([
  embed("bge-m3-8k", topicTexts),
  embed("qwen3-embedding:0.6b", topicTexts),
  embed("bge-m3-8k", queries),
  embed("qwen3-embedding:0.6b", queries)
]);
const rankOf = (scores, accept) => { const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s); const p = order.findIndex((x) => accept(x.i)); return p < 0 ? null : p + 1; };
const summarize = (ranks) => { const found = ranks.filter((r) => r != null); return { n: ranks.length, recallAt5: +(ranks.filter((r) => r != null && r <= 5).length / ranks.length).toFixed(4), mrr: +(found.reduce((n, r) => n + 1 / r, 0) / ranks.length).toFixed(4), meanRank: +(ranks.reduce((n, r) => n + (r ?? 999), 0) / ranks.length).toFixed(2) }; };
const rows = tasks.map((task, i) => {
  const targetUris = [...new Set(task.expectedFacts.map((id) => byId.get(id).sourceUri))];
  const accept = (j) => targetUris.includes(topicUris[j]);
  return { id: task.id, targetUris, rank: { bgeCurrent: rankOf(topicUris.map((_, j) => cos(queryBge[i], topicBge[j])), accept), qwenCurrent: rankOf(topicUris.map((_, j) => cos(queryQwen[i], topicQwen[j])), accept) } };
});
const output = { schemaVersion: 1, kind: "topic-embedding-current-text", generatedAt: new Date().toISOString(), prefixChars: PREFIX, summaries: { bgeCurrent: summarize(rows.map((r) => r.rank.bgeCurrent)), qwenCurrent: summarize(rows.map((r) => r.rank.qwenCurrent)) }, rows };
writeFileSync(join(root, "eval", "results", "embedding-topic-current.json"), JSON.stringify(output, null, 2));
console.log(JSON.stringify(output.summaries, null, 2));
