import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";

// Measure only the real KSC v2 search path. Exact resolve is skipped on
// purpose: it is an oracle identity lookup, not retrieval quality.
const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const scope = process.env.KSC_SCOPE ?? "viking://user/admin/memories/topics/openviking/";
const baseUrl = process.env.FACT_API_BASE_URL ?? "http://127.0.0.1:1946";
const apiKey = process.env.FACT_API_KEY ?? "";
const limit = Number(process.env.KSC_SEARCH_LIMIT ?? 64);
const name = process.env.KSC_SEARCH_NAME ?? "ksc-search";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const allTasks = lines(join(dataset, "tasks.jsonl"));
const onlyIds = (process.env.KSC_ONLY_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const only = process.env.KSC_ONLY ?? "";
const tasks = (only === "inject" ? allTasks.filter((t) => t.expectedDecision === "inject")
  : only === "abstain" ? allTasks.filter((t) => t.expectedDecision === "abstain")
  : allTasks).filter((t) => !onlyIds.length || onlyIds.includes(t.id));
const byId = new Map(facts.map((f) => [f.id, f]));
const keyOf = (f) => (f.sourceUri ?? f.scopeUri ?? "") + "|" + (f.nativeId ?? f.id);
const config = normalizeConfig({ mode: "active", scope: { project: "openviking" }, retrieval: { route: "find", maxTopics: 5 } });
config.scope.scopeUri = scope;
function makeNeed(task, suffix = "") {
  return createNeed({
    id: "n-" + task.id + suffix, kind: task.needKind, question: task.question,
    entities: task.entities, gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope,
    structure: { focus: task.entities?.[0] ?? null, goal: task.question }
  });
}
function runSelect(task, candidates, suffix = "") {
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const need = makeNeed(task, suffix);
  const selection = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set(), allowedScopes: [scope] },
    config
  });
  return {
    decision: selection.decision === "inject" ? "inject" : "abstain",
    selected: [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))]
  };
}
const client = new FactApiClient({ baseUrl, apiKey, scopeUri: scope, apiVersion: "v2", maxFacts: Math.max(limit, 200), timeoutMs: 15000, requireCurrentSnapshot: true });
await client.ensureReady();
const rows = [];
for (const [index, task] of tasks.entries()) {
  const expected = (task.expectedFacts ?? []).map((id) => byId.get(id)).filter(Boolean);
  const query = buildQuery(makeNeed(task, "-q"));
  try {
    const result = await client.searchFacts({ query, limit });
    const returned = result.facts ?? [];
    const expectedIn = expected.filter((f) => returned.some((g) => keyOf(g) === keyOf(f)));
    const selection = returned.length ? runSelect(task, returned, "-search") : null;
    const selected = selection?.selected ?? [];
    const selectedKeys = new Set(returned.filter((f) => selected.includes(f.id)).map(keyOf));
    rows.push({
      id: task.id, expectedDecision: task.expectedDecision, expectedCount: expected.length,
      returned: returned.length, expectedInCandidates: expectedIn.length,
      decision: selection?.decision ?? "abstain", selected,
      expectedHit: expected.length > 0 && expected.every((f) => selectedKeys.has(keyOf(f)))
    });
  } catch (error) {
    rows.push({ id: task.id, error: String(error?.message ?? error), returned: 0 });
  }
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}
const positives = rows.filter((r) => r.expectedDecision === "inject");
const negatives = rows.filter((r) => r.expectedDecision === "abstain");
const summary = {
  schemaVersion: 1, kind: "ksc-search-recall-v1", limit,
  factApi: { baseUrl, apiVersion: "v2", health: client.lastHealth ?? null, statusFilter: "none" },
  positives: positives.length, negatives: negatives.length,
  expectedInCandidates: positives.filter((r) => !r.error && r.expectedInCandidates > 0).length,
  expectedAllInCandidates: positives.filter((r) => !r.error && r.expectedInCandidates === r.expectedCount).length,
  correctInjection: positives.filter((r) => r.expectedHit).length,
  backendRetrievalMiss: positives.filter((r) => !r.error && r.expectedInCandidates === 0).length,
  reflexSelectionMiss: positives.filter((r) => !r.error && r.expectedInCandidates > 0 && !r.expectedHit).length,
  errors: rows.filter((r) => r.error).length,
  falseInjection: negatives.filter((r) => r.decision === "inject").length,
  rows, generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", name + ".json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
