import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const scope = process.env.KSC_SCOPE ?? "viking://user/admin/memories/topics/openviking/";
const baseUrl = process.env.FACT_API_BASE_URL ?? "http://127.0.0.1:1946";
const apiKey = process.env.FACT_API_KEY ?? "";
const resultName = process.env.KSC_RESULT_NAME ?? "ksc-v2-retrieval-20261130";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const keyOf = (f) => (f.sourceUri ?? f.scopeUri ?? "") + "|" + (f.nativeId ?? f.id);

function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
function summarize(rows, limit) {
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const hit = (r) => r.expectedRank[limit] != null && r.expectedRank[limit] <= limit;
  const mrr = (r) => (r.expectedRank[limit] ? 1 / r.expectedRank[limit] : 0);
  return {
    limit,
    tasks: rows.length,
    positives: positives.length,
    tasksWithAny: rows.filter((r) => r.returned[limit] > 0).length,
    avgReturned: +(rows.reduce((n, r) => n + r.returned[limit], 0) / rows.length).toFixed(2),
    retrievalRecall: positives.length ? +(positives.filter(hit).length / positives.length).toFixed(4) : null,
    mrr: positives.length ? +(positives.reduce((n, r) => n + mrr(r), 0) / positives.length).toFixed(4) : null,
    p50Ms: percentile(rows.map((r) => r.ms[limit]), 50),
    p95Ms: percentile(rows.map((r) => r.ms[limit]), 95),
    errors: rows.filter((r) => r.error[limit]).length
  };
}

const client = new FactApiClient({ baseUrl, apiKey, scopeUri: scope, apiVersion: "v2", maxFacts: 200, timeoutMs: 8000, requireCurrentSnapshot: true });
const rows = [];
for (const [index, task] of tasks.entries()) {
  const expected = Array.isArray(task.expectedFacts) ? task.expectedFacts.map((id) => byId.get(id)).filter(Boolean) : [];
  const expectedKeys = expected.map(keyOf);
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  const query = buildQuery(need);
  const row = { id: task.id, expectedDecision: task.expectedDecision, expectedKeys, returned: {}, expectedRank: {}, ms: {}, error: {} };
  for (const limit of [5, 64, 200]) {
    const started = Date.now();
    try {
      const result = await client.searchFacts({ query, limit });
      const returned = result.facts ?? [];
      row.returned[limit] = returned.length;
      row.ms[limit] = Date.now() - started;
      row.error[limit] = null;
      const ranks = expectedKeys.map((key) => {
        const at = returned.findIndex((f) => keyOf(f) === key);
        return at < 0 ? null : at + 1;
      }).filter((n) => n != null);
      row.expectedRank[limit] = ranks.length ? Math.min(...ranks) : null;
      if (limit === 200) row.sample = returned.slice(0, 5).map((f) => ({ nativeId: f.nativeId, sourceUri: f.sourceUri, statement: f.statement.slice(0, 120) }));
    } catch (error) {
      row.returned[limit] = 0;
      row.ms[limit] = Date.now() - started;
      row.error[limit] = String(error?.message ?? error);
      row.expectedRank[limit] = null;
    }
  }
  rows.push(row);
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const summary = {
  schemaVersion: 1,
  kind: "ksc-v2-retrieval-eval-v1",
  dataset: { tasks: "eval/snapshot-v2/tasks.jsonl", tasksCount: tasks.length, factsCount: facts.length },
  scopeUri: scope,
  factApi: { baseUrl, apiVersion: "v2", snapshot: client.lastHealth ?? null },
  modes: [5, 64, 200].map((limit) => summarize(rows, limit)),
  generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const out = join(root, "eval", "results", resultName + ".json");
writeFileSync(out, JSON.stringify({ ...summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
