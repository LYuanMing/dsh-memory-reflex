import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { select } from "../core/select/pipeline.mjs";
import { assessKnowledgeValidity } from "../core/select/validity.mjs";
import { assessGrounding } from "../core/select/grounding.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const scope = process.env.KSC_SCOPE ?? "viking://user/admin/memories/topics/openviking/";
const baseUrl = process.env.FACT_API_BASE_URL ?? "http://127.0.0.1:1946";
const apiKey = process.env.FACT_API_KEY ?? "";
const resultName = process.env.KSC_ATTRIBUTION_NAME ?? "ksc-attribution-20261201";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const keyOf = (f) => (f.sourceUri ?? f.scopeUri ?? "") + "|" + (f.nativeId ?? f.id);

const config = normalizeConfig({ mode: "active", scope: { project: "openviking" }, retrieval: { route: "find", maxTopics: 5 } });
config.scope.scopeUri = scope;

function makeNeed(task, suffix = "") {
  return createNeed({
    id: "n-" + task.id + suffix,
    kind: task.needKind,
    question: task.question,
    entities: task.entities,
    gap: { type: task.gapType, description: task.gapType },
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
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  return { need, selection, selected, decision: selection.decision === "inject" ? "inject" : "abstain" };
}
function worstValidity(task, resolved) {
  const out = [];
  const need = makeNeed(task, "-v");
  for (const fact of resolved) {
    const v = assessKnowledgeValidity({ fact, need, config, runtimeFacts: { platform: process.platform, scopeUri: scope, allowedScopes: [scope] } });
    out.push({ id: fact.id, lifecycle: fact.lifecycleStatus ?? null, eligibility: fact.eligibilityStatus ?? null, resolution: fact.resolutionStatus ?? null, status: v.status, reason: v.reason ?? null });
  }
  return out;
}

const client = new FactApiClient({ baseUrl, apiKey, scopeUri: scope, apiVersion: "v2", maxFacts: 200, timeoutMs: 15000, requireCurrentSnapshot: true });
await client.ensureReady();
const rows = [];
for (const [index, task] of tasks.entries()) {
  const expected = (task.expectedFacts ?? []).map((id) => byId.get(id)).filter(Boolean);
  const expectedKeys = expected.map(keyOf);
  const ideal = runSelect(task, expected, "-ideal");
  const row = {
    id: task.id, expectedDecision: task.expectedDecision, labelSource: task.labelSource ?? "unknown",
    question: task.question, needKind: task.needKind, gapType: task.gapType, expectedFacts: task.expectedFacts ?? [],
    ideal: { decision: ideal.decision, selected: ideal.selected, expectedHit: expected.every((f) => ideal.selected.includes(f.id)), reasons: ideal.selection.abstained?.map((a) => a.reason) ?? [] },
    exact: null,
    search: null
  };
  if (task.expectedDecision === "inject") {
    const resolved = [];
    const missing = [];
    for (const f of expected) {
      try {
        const result = await client.resolve(f.sourceUri, f.nativeId, { scopeUri: scope });
        const hit = result?.facts?.[0];
        if (hit) resolved.push(hit); else missing.push(keyOf(f));
      } catch (error) {
        missing.push(keyOf(f) + ":" + String(error?.message ?? error));
      }
    }
    const validity = worstValidity(task, resolved);
    const exact = resolved.length ? runSelect(task, resolved, "-exact") : null;
    const exactIds = new Set(resolved.map((f) => f.id));
    const grounding = resolved.map((fact) => ({ id: fact.id, ...assessGrounding({ need: makeNeed(task, "-ground"), fact }) }));
    row.exact = {
      expected: expected.length,
      resolved: resolved.length,
      missing,
      decision: exact?.decision ?? "abstain",
      selected: exact?.selected ?? [],
      expectedHit: exact ? [...exactIds].every((id) => exact.selected.includes(id)) : false,
      reasons: exact?.selection.abstained?.map((a) => a.reason) ?? [],
      rejected: exact?.selection.rejected?.map((r) => ({ reason: r.reason, facts: (r.facts ?? []).map((f) => f.id) })) ?? [],
      grounding,
      validity,
      resolvedFacts: resolved
    };
  }
  const query = buildQuery(makeNeed(task, "-q"));
  try {
    const result = await client.searchFacts({ query, limit: 64 });
    const returned = result.facts ?? [];
    const expectedIn = expected.filter((f) => returned.some((g) => keyOf(g) === keyOf(f)));
    const selectedResult = returned.length ? runSelect(task, returned, "-search") : null;
    const selected = selectedResult?.selected ?? [];
    const selectedKeys = new Set(returned.filter((f) => selected.includes(f.id)).map(keyOf));
    const expectedHit = expected.length > 0 && expected.every((f) => selectedKeys.has(keyOf(f)));
    const expectedKsc = returned.filter((f) => expected.some((e) => keyOf(e) === keyOf(f)));
    const expectedKscHit = expectedKsc.length > 0 && expectedKsc.every((f) => selected.includes(f.id));
    row.search = {
      returned: returned.length,
      expectedInCandidates: expectedIn.length,
      expectedCount: expected.length,
      decision: selectedResult?.decision ?? "abstain",
      selected,
      expectedHit,
      expectedKscHit,
      reasons: selectedResult?.selection.abstained?.map((a) => a.reason) ?? [],
      rejected: selectedResult?.selection.rejected?.map((r) => ({ reason: r.reason, facts: (r.facts ?? []).map((f) => f.id) })) ?? []
    };
  } catch (error) {
    row.search = { error: String(error?.message ?? error), returned: 0 };
  }
  if (row.search?.error) row.search.attribution = "backend_error";
  else if (task.expectedDecision === "inject") {
    if (!row.search.expectedInCandidates) row.search.attribution = "backend_retrieval_miss";
    else if (row.search.expectedKscHit) row.search.attribution = "correct_injection";
    else row.search.attribution = "reflex_selection_miss";
  } else {
    if (row.search.decision === "inject") row.search.attribution = "false_injection";
    else row.search.attribution = row.search.returned === 0 ? "abstain_backend_empty" : "correct_abstention_with_candidates";
  }
  rows.push(row);
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const positives = rows.filter((r) => r.expectedDecision === "inject");
const negatives = rows.filter((r) => r.expectedDecision === "abstain");
const exactRows = positives.filter((r) => r.exact);
const purpose = { currentState: {}, historical: {}, original: {} };
for (const r of exactRows) {
  for (const v of r.exact.validity) {
    const fact = r.exact.resolvedFacts?.find((f) => f.id === v.id);
    if (!fact) continue;
    const entity = (r.question.match(/[A-Za-z_][A-Za-z0-9_.-]{2,}|[\u4e00-\u9fa5]{2,}/) ?? [""])[0];
    for (const [key, question] of [["original", r.question], ["currentState", "当前 " + entity + " 的值或状态是什么？"], ["historical", "历史上 " + entity + " 的旧值是什么？"]]) {
      const need = makeNeed({ id: r.id, needKind: r.needKind, gapType: r.gapType, question, entities: [entity] }, "-purpose");
      const a = assessKnowledgeValidity({ fact, need, config, runtimeFacts: { platform: process.platform, scopeUri: scope, allowedScopes: [scope] } });
      purpose[key][a.status] = (purpose[key][a.status] ?? 0) + 1;
    }
  }
}
const lifecycle = {};
const eligibility = {};
const resolution = {};
for (const r of exactRows) for (const v of r.exact.validity) {
  lifecycle[v.lifecycle ?? "null"] = (lifecycle[v.lifecycle ?? "null"] ?? 0) + 1;
  eligibility[v.eligibility ?? "null"] = (eligibility[v.eligibility ?? "null"] ?? 0) + 1;
  resolution[v.resolution ?? "null"] = (resolution[v.resolution ?? "null"] ?? 0) + 1;
}
const exactFailures = {
  correctInjection: exactRows.filter((r) => r.exact.expectedHit).length,
  missingIdentity: exactRows.filter((r) => r.exact.missing.length > 0).length,
  groundingRejected: exactRows.filter((r) => r.exact.missing.length === 0 && !r.exact.expectedHit && r.exact.grounding.some((g) => !g.ok)).length,
  otherAbstain: exactRows.filter((r) => r.exact.missing.length === 0 && !r.exact.expectedHit && !r.exact.grounding.some((g) => !g.ok)).length
};
const summary = {
  schemaVersion: 1,
  kind: "ksc-attribution-v1",
  dataset: { tasks: tasks.length, positives: positives.length, negatives: negatives.length, facts: facts.length },
  scopeUri: scope,
  factApi: { baseUrl, apiVersion: "v2", health: client.lastHealth ?? null },
  ideal: {
    inject: positives.filter((r) => r.ideal.decision === "inject").length,
    expectedHit: positives.filter((r) => r.ideal.expectedHit).length
  },
  exact: {
    tasks: exactRows.length,
    allResolved: exactRows.filter((r) => r.exact.missing.length === 0).length,
    inject: exactRows.filter((r) => r.exact.decision === "inject").length,
    expectedHit: exactRows.filter((r) => r.exact.expectedHit).length,
    conditional: exactRows.filter((r) => r.exact.validity.some((v) => v.status === "conditional")).length,
    invalid: exactRows.filter((r) => r.exact.validity.some((v) => v.status === "invalid")).length
  },
  search: {
    tasks: positives.length,
    expectedInCandidates: positives.filter((r) => r.search.expectedInCandidates > 0).length,
    expectedAllInCandidates: positives.filter((r) => r.search.expectedInCandidates === r.search.expectedCount).length,
    correctInjection: positives.filter((r) => r.search.attribution === "correct_injection").length,
    backendMiss: positives.filter((r) => r.search.attribution === "backend_retrieval_miss").length,
    reflexMiss: positives.filter((r) => r.search.attribution === "reflex_selection_miss").length,
    negativesCorrectWithCandidates: negatives.filter((r) => r.search.attribution === "correct_abstention_with_candidates").length,
    negativesBackendEmpty: negatives.filter((r) => r.search.attribution === "abstain_backend_empty").length,
    falseInjection: negatives.filter((r) => r.search.attribution === "false_injection").length,
    errors: rows.filter((r) => r.search?.error).length
  },
  backendStates: { lifecycle, eligibility, resolution },
  purposeMatrix: purpose,
  exactFailures,
  generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify({ ...summary, rows }, null, 2));
const md = [
  "# KSC v2 backend vs Reflex attribution",
  "",
  "| path | tasks | inject | expected hit | notes |",
  "|---|---|---|---|---|",
  "| ideal frozen facts | " + positives.length + " | " + summary.ideal.inject + " | " + summary.ideal.expectedHit + " | oracle candidates |",
  "| exact KSC resolve | " + summary.exact.tasks + " | " + summary.exact.inject + " | " + summary.exact.expectedHit + " | " + summary.exact.allResolved + "/" + summary.exact.tasks + " fully resolved; " + summary.exact.conditional + " conditional; " + summary.exact.invalid + " invalid |",
  "| KSC search top64 | " + positives.length + " | " + summary.search.correctInjection + " | " + summary.search.expectedAllInCandidates + " in candidates | backend miss " + summary.search.backendMiss + ", reflex miss " + summary.search.reflexMiss + " |",
  "",
  "Negatives: " + negatives.length + " tasks; false injections " + summary.search.falseInjection + ", abstentions with candidates " + summary.search.negativesCorrectWithCandidates + ", backend-empty abstentions " + summary.search.negativesBackendEmpty + ".",
  "",
  "Backend states on exactly resolved positive facts: lifecycle " + JSON.stringify(lifecycle) + "; eligibility " + JSON.stringify(eligibility) + "; resolution " + JSON.stringify(resolution) + ".",
  "",
  "Limit: assistant_curated labels; isolated KSC snapshot; search is lexical; exact resolve is an oracle path, not retrieval quality."
].join("\n") + "\n";
writeFileSync(join(root, "eval", "results", resultName + ".md"), md);
console.log(JSON.stringify(summary, null, 2));
