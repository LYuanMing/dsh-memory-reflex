import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const byId = new Map(facts.map((f) => [f.id, f]));
const depths = (process.env.EVAL_TOPIC_DEPTHS ?? "5,8,14").split(",").map(Number);
function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}
const config = normalizeConfig({ mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: credential(), timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });
const listItems = (payload) => {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
};
const rows = Object.fromEntries(depths.map((d) => [d, []]));
for (const [i, task] of tasks.entries()) {
  const expected = Array.isArray(task.expectedFacts) ? task.expectedFacts : [];
  const expectedTopics = [...new Set(expected.map((id) => byId.get(id)?.sourceUri).filter(Boolean))];
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [], gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  const query = buildQuery(need);
  for (const depth of depths) {
    const started = Date.now();
    let items = [], error = null, payloadChars = 0;
    try {
      const payload = await client.find(query, { targetUri: scope, limit: depth, readContent: true, timeoutMs: 15000 });
      items = listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
      payloadChars = items.reduce((n, it) => n + String(it?.content ?? it?.abstract ?? "").length, 0);
    } catch (e) { error = String(e?.message ?? e); }
    const uris = items.map((it) => String(it.uri));
    const parsed = new Set();
    for (const item of items) {
      const text = String(item?.content ?? item?.abstract ?? "");
      const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
      for (const f of doc.facts ?? []) parsed.add(f.id);
    }
    const topicRank = expectedTopics.length ? Math.min(...expectedTopics.map((u) => { const n = uris.indexOf(u); return n < 0 ? Infinity : n + 1; })) : null;
    rows[depth].push({ id: task.id, expectedDecision: task.expectedDecision, expectedFacts: expected, expectedTopics, topics: items.length, topicRank, topicFound: expectedTopics.every((u) => uris.includes(u)), factsFound: expected.every((id) => parsed.has(id)), parsed: parsed.size, payloadChars, ms: Date.now() - started, error });
  }
  if ((i + 1) % 20 === 0) console.error("progress", i + 1, "/", tasks.length);
}
const percentile = (values, p) => { if (!values.length) return null; const s = [...values].sort((a,b)=>a-b); return s[Math.min(s.length-1, Math.max(0, Math.ceil(p/100*s.length)-1))]; };
const summary = depths.map((depth) => {
  const rs = rows[depth];
  const pos = rs.filter((r) => r.expectedDecision === "inject");
  return {
    depth, tasks: rs.length, positives: pos.length, errors: rs.filter((r) => r.error).length,
    topicRecall: pos.length ? +(pos.filter((r) => r.topicFound).length / pos.length).toFixed(4) : null,
    factRecall: pos.length ? +(pos.filter((r) => r.factsFound).length / pos.length).toFixed(4) : null,
    topicMrr: pos.length ? +(pos.reduce((n, r) => n + (r.topicRank && Number.isFinite(r.topicRank) ? 1 / r.topicRank : 0), 0) / pos.length).toFixed(4) : null,
    avgTopics: +(rs.reduce((n, r) => n + r.topics, 0) / rs.length).toFixed(2),
    avgParsedFacts: +(rs.reduce((n, r) => n + r.parsed, 0) / rs.length).toFixed(1),
    avgPayloadChars: Math.round(rs.reduce((n, r) => n + r.payloadChars, 0) / rs.length),
    p50Ms: percentile(rs.map((r) => r.ms), 50), p95Ms: percentile(rs.map((r) => r.ms), 95)
  };
});
const out = { schemaVersion: 1, kind: "topic-depth-v1", dataset: { factsSha256: manifest.factsFileSha256 ?? manifest.factsSha256, tasksSha256: manifest.tasksFileSha256 ?? manifest.tasksSha256 }, scopeUri: scope, depths: summary, rows, generatedAt: new Date().toISOString() };
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", "topic-depth-20261201.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, rows: undefined }, null, 2));
