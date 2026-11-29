import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
const facts = lines(join(dataset, "facts.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const queryVariants = JSON.parse(readFileSync(join(root, "eval", "results", "query-variants.json"), "utf8"));
const attribution = JSON.parse(readFileSync(join(root, "eval", "results", "retrieval-attribution.json"), "utf8"));
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const headers = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || conf.api_key) };
const base = process.env.OPENVIKING_BASE ?? "http://127.0.0.1:1934";
const scope = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")).scopeUri;
const cutoffChars = Number(process.env.INDEX_CUTOFF_CHARS ?? 4120);
const topicCache = new Map();
async function docFor(uri) {
  if (!topicCache.has(uri)) {
    const response = await fetch(base + "/api/v1/content/read?uri=" + encodeURIComponent(uri), { headers });
    const json = await response.json();
    topicCache.set(uri, typeof json.result === "string" ? json.result : json.result?.content ?? "");
  }
  return topicCache.get(uri);
}
const qv = new Map(queryVariants.rows.map((r) => [r.id, r]));
const factRank = new Map(attribution.facts.rows.filter((r) => !r.error).map((r) => [r.id, r]));
const rows = [];
for (const task of tasks.filter((t) => t.expectedDecision === "inject")) {
  const fact = byId.get(task.expectedFacts[0]);
  const doc = await docFor(fact.sourceUri);
  let position = doc.indexOf(fact.statement);
  if (position < 0) position = doc.indexOf(fact.statement.slice(0, 50));
  const measure = qv.get(task.id)?.measures ?? {};
  const buildRank = measure.build?.rank ?? null;
  const factBuildRank = factRank.get(task.id)?.ranks?.build ?? null;
  rows.push({
    id: task.id, question: task.question, gapType: task.gapType,
    targetUri: fact.sourceUri, targetTopic: fact.sourceUri.split("/").pop(),
    documentChars: doc.length, targetPosition: position,
    beforeCutoff: position >= 0 && position < cutoffChars,
    topicRanks: Object.fromEntries(["raw", "build", "structured", "entity"].map((k) => [k, measure[k]?.rank ?? null])),
    topicScores: Object.fromEntries(["raw", "build", "structured", "entity"].map((k) => [k, measure[k]?.score ?? null])),
    factRanks: Object.fromEntries(["raw", "build", "structured", "entity"].map((k) => [k, factRank.get(task.id)?.ranks?.[k] ?? null])),
    factBm25: factRank.get(task.id)?.bm25?.build ?? null,
    factHybrid: factRank.get(task.id)?.hybrid?.build ?? null
  });
}
const rate = (subset, getter, k) => +(subset.filter((r) => (getter(r) ?? 999) <= k).length / Math.max(1, subset.length)).toFixed(4);
const groups = {
  beforeCutoff: rows.filter((r) => r.beforeCutoff),
  afterCutoff: rows.filter((r) => !r.beforeCutoff)
};
const summary = {};
for (const [name, subset] of Object.entries(groups)) {
  summary[name] = {
    n: subset.length,
    topicRecallAt5: rate(subset, (r) => r.topicRanks.build, 5),
    factRecallAt5: rate(subset, (r) => r.factRanks.build, 5),
    factRecallAt64: rate(subset, (r) => r.factRanks.build, 64),
    bm25RecallAt5: rate(subset, (r) => r.factBm25, 5),
    hybridRecallAt5: rate(subset, (r) => r.factHybrid, 5)
  };
}
writeFileSync(join(root, "eval", "results", "index-granularity.json"), JSON.stringify({
  schemaVersion: 1, kind: "index-granularity", generatedAt: new Date().toISOString(), scope,
  cutoffChars, cutoffNote: "empirical: stored vector of memory-reflex-plugin.md is unchanged for prefixes >= ~4130 chars and differs at 4096; consistent with 4096-token embedding budget",
  summary, groups, rows
}, null, 2));
console.log(JSON.stringify({ cutoffChars, summary, afterCutoff: groups.afterCutoff.map((r) => r.id + ":" + r.targetTopic + ":" + r.targetPosition + ":topic" + (r.topicRanks.build ?? "x") + ":fact" + (r.factRanks.build ?? "x")).join("\n") }, null, 2));
