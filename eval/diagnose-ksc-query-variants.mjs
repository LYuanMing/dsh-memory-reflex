import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { attributeTokens } from "../core/select/grounding.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const scope = process.env.KSC_SCOPE ?? "viking://user/admin/memories/topics/openviking/";
const baseUrl = process.env.FACT_API_BASE_URL ?? "http://127.0.0.1:1946";
const apiKey = process.env.FACT_API_KEY ?? "";
const resultName = process.env.KSC_DIAG_NAME ?? "ksc-v2-query-variants-20261130";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl")).filter((t) => t.expectedDecision === "inject");
const byId = new Map(facts.map((f) => [f.id, f]));
const keyOf = (f) => (f.sourceUri ?? f.scopeUri ?? "") + "|" + (f.nativeId ?? f.id);
const needOf = (task) => createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
const variants = {
  full: (task) => buildQuery(needOf(task)),
  raw: (task) => task.question,
  focus: (task) => (task.entities?.[0] ?? ""),
  entities: (task) => (task.entities ?? []).slice(0, 4).join(" "),
  attributes: (task) => attributeTokens(task.question).join(" "),
  attribute_entities: (task) => [...attributeTokens(task.question), ...(task.entities ?? []).slice(0, 2)].join(" ")
};
const client = new FactApiClient({ baseUrl, apiKey, scopeUri: scope, apiVersion: "v2", maxFacts: 64, timeoutMs: 8000 });
const stats = Object.fromEntries(Object.keys(variants).map((name) => [name, { tasks: 0, withAny: 0, hit: 0, returned: 0, samples: [] }]));
const rows = [];
for (const task of tasks) {
  const expected = (task.expectedFacts ?? []).map((id) => byId.get(id)).filter(Boolean);
  const expectedKeys = expected.map(keyOf);
  const row = { id: task.id, expectedKeys, variants: {} };
  for (const [name, fn] of Object.entries(variants)) {
    const query = String(fn(task) ?? "");
    const result = await client.searchFacts({ query, limit: 64 });
    const returned = result.facts ?? [];
    const ranks = expectedKeys.map((key) => {
      const at = returned.findIndex((f) => keyOf(f) === key);
      return at < 0 ? null : at + 1;
    }).filter((n) => n != null);
    const best = ranks.length ? Math.min(...ranks) : null;
    const entry = { query, returned: returned.length, expectedRank: best, expectedHits: ranks.length };
    row.variants[name] = entry;
    const s = stats[name];
    s.tasks++;
    s.returned += returned.length;
    if (returned.length) s.withAny++;
    if (best != null) {
      s.hit++;
      if (s.samples.length < 5) s.samples.push({ task: task.id, query: query.slice(0, 100), rank: best, returned: returned.length });
    }
  }
  rows.push(row);
}
for (const s of Object.values(stats)) {
  s.recall = +(s.hit / s.tasks).toFixed(4);
  s.avgReturned = +(s.returned / s.tasks).toFixed(2);
}
const summary = {
  schemaVersion: 1,
  kind: "ksc-v2-query-variant-diagnostic-v1",
  dataset: { tasks: "eval/snapshot-v2/tasks.jsonl", positives: tasks.length, facts: facts.length },
  scopeUri: scope,
  factApi: { baseUrl, apiVersion: "v2", snapshot: client.lastHealth ?? null },
  variants: stats,
  note: "v2 lexical search indexes assertion claim/key text, not source_fact.original_text; natural-language questions are expected to miss. This diagnostic measures query formulations, not semantic retrieval.",
  rows,
  generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
