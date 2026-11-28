import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const resultName = process.env.EVAL_RESULT_NAME ?? "arms-retrieval-top5";
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
let manifest = null;
try { manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")); } catch { /* optional */ }
const scope = manifest?.scopeUri ?? "viking://user/admin/memories/topics/openviking/";

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try {
    const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
    return conf.api_key || "";
  } catch { return ""; }
}

const baseConfig = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics },
  select: { coverageMode: process.env.EVAL_COVERAGE_MODE ?? "inferred" },
  openviking: { apiKey: credential(), timeoutMs: 15000 },
  audit: { dir: "state/eval-arms-retrieval" }
});
baseConfig.scope.scopeUri = scope;
const client = new OpenVikingClient(baseConfig, { redactor: null });

function listItems(payload) {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
}
const tokenOf = (f) => Number(f?.tokens) || estimateText(String(f?.statement ?? ""));
const clone = (v) => structuredClone(v);

function lexical(task, candidates, k) {
  return candidates
    .map((f) => ({ f, rel: bigramContainment(String(task.question ?? ""), String(f.statement ?? "")) }))
    .filter((x) => x.rel >= 0.25)
    .sort((a, b) => b.rel - a.rel || tokenOf(a.f) - tokenOf(b.f))
    .slice(0, k)
    .map((x) => x.f);
}

function runSelect(task, candidates, config) {
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const entities = Array.isArray(task.entities) && task.entities.length
    ? task.entities
    : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind,
    question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const s = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() },
    config
  });
  const selected = [...new Set(s.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  return { selected, decision: s.decision === "inject" ? "inject" : "abstain" };
}

function armRun(task, arm, candidates) {
  if (arm === "A_none") return { selected: [], decision: "abstain" };
  if (arm === "B_native_top1") {
    const hit = lexical(task, candidates, 1);
    return { selected: hit.map((f) => f.id), decision: hit.length ? "inject" : "abstain" };
  }
  if (arm === "C_native_top3") {
    const hit = lexical(task, candidates, 3);
    return { selected: hit.map((f) => f.id), decision: hit.length ? "inject" : "abstain" };
  }
  if (arm === "D_indiscriminate") return { selected: candidates.map((f) => f.id), decision: "inject" };
  if (arm === "E_reflex") return runSelect(task, clone(candidates), baseConfig);
  if (arm === "F_reflex_no_gap") {
    const first = runSelect(task, clone(candidates), baseConfig);
    if (first.decision === "inject") return first;
    const hit = lexical(task, candidates, 1);
    return { selected: hit.map((f) => f.id), decision: hit.length ? "inject" : "abstain" };
  }
  if (arm === "G_seed4") {
    const cfg = structuredClone(baseConfig);
    cfg.select.seedCap = 4;
    return runSelect(task, clone(candidates), cfg);
  }
  if (arm === "H_no_rent") {
    const cfg = structuredClone(baseConfig);
    cfg.select.lambdaToken = 0;
    return runSelect(task, clone(candidates), cfg);
  }
  throw new Error("unknown arm " + arm);
}

const arms = ["A_none", "B_native_top1", "C_native_top3", "D_indiscriminate", "E_reflex", "F_reflex_no_gap", "G_seed4", "H_no_rent"];
const results = [];
let retrievalErrors = 0;
let retrievalTopics = 0;
let retrievalCandidates = 0;
for (const [index, task] of tasks.entries()) {
  const started = Date.now();
  const entities = Array.isArray(task.entities) && task.entities.length
    ? task.entities
    : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind,
    question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const query = buildQuery(need);
  let payload = null;
  let error = null;
  try {
    payload = await client.find(query, { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 });
  } catch (e) {
    error = String(e?.message ?? e);
    retrievalErrors++;
  }
  const items = error ? [] : listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = [];
  const seen = new Set();
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      candidates.push(fact);
    }
  }
  retrievalTopics += items.length;
  retrievalCandidates += candidates.length;
  const expected = Array.isArray(task.expectedFacts) ? task.expectedFacts : [];
  const expectedInCandidates = expected.every((id) => seen.has(id));
  for (const arm of arms) {
    const out = armRun(task, arm, candidates);
    const selected = out.selected;
    const hit = expected.filter((id) => selected.includes(id));
    const decisionOk = out.decision === task.expectedDecision;
    const factOk = task.expectedDecision === "abstain" ? selected.length === 0 : expected.every((id) => selected.includes(id));
    results.push({
      arm, id: task.id, expectedDecision: task.expectedDecision, decided: out.decision,
      expected, selected, expectedInCandidates,
      decisionOk, factOk,
      hit: hit.length,
      precision: selected.length ? hit.length / selected.length : null,
      recall: expected.length ? hit.length / expected.length : null,
      tokens: selected.reduce((n, id) => n + tokenOf(candidates.find((f) => f.id === id) ?? {}), 0)
    });
  }
  if ((index + 1) % 10 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const summary = {
  schemaVersion: 1,
  kind: "real-retrieval-arms-v1",
  dataset: relative(root, join(dataset, "tasks.jsonl")),
  retrieval: {
    route: "find", scope, maxTopics, readContent: true,
    avgTopics: +(retrievalTopics / tasks.length).toFixed(2),
    avgCandidates: +(retrievalCandidates / tasks.length).toFixed(2),
    errors: retrievalErrors
  },
  tasks: tasks.length,
  positives: tasks.filter((t) => t.expectedDecision === "inject").length,
  negatives: tasks.filter((t) => t.expectedDecision === "abstain").length,
  retrievalRecall: +(tasks.filter((t) => t.expectedDecision === "inject").filter((t) => {
    const row = results.find((r) => r.arm === "E_reflex" && r.id === t.id);
    return row?.expectedInCandidates;
  }).length / tasks.filter((t) => t.expectedDecision === "inject").length).toFixed(4),
  arms: {}
};
for (const arm of arms) {
  const rows = results.filter((r) => r.arm === arm);
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const negatives = rows.filter((r) => r.expectedDecision === "abstain");
  const injected = rows.filter((r) => r.decided === "inject");
  const selectedFacts = rows.reduce((n, r) => n + r.selected.length, 0);
  const hitFacts = rows.reduce((n, r) => n + r.hit, 0);
  summary.arms[arm] = {
    decisionAccuracy: +(rows.filter((r) => r.decisionOk).length / rows.length).toFixed(4),
    expectedFactAccuracy: +(rows.filter((r) => r.factOk).length / rows.length).toFixed(4),
    factPrecision: selectedFacts ? +(hitFacts / selectedFacts).toFixed(4) : null,
    factRecall: +(hitFacts / positives.reduce((n, r) => n + r.expected.length, 0)).toFixed(4),
    injectionRate: +(injected.length / rows.length).toFixed(4),
    injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
    falseInjections: negatives.filter((r) => r.decided === "inject").length,
    abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
    injectedFacts: selectedFacts,
    injectedTokens: rows.reduce((n, r) => n + r.tokens, 0)
  };
}
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify({ summary, results }, null, 2) + "\n");
const md = [
  "# Real Retrieval A-F Arm Comparison", "",
  "> Each arm uses the same real OpenViking 0.5.3 candidate pool per task; the pool is not seeded with expected facts. Offline selection-level comparison; labels are v2 machine/assistant labels, not Task Success.", "",
  "| arm | decision | expected-fact | task injection precision | fact precision | fact recall | injection rate | false inject | abstain | facts | tokens |",
  "|---|---|---|---|---|---|---|---|---|---|---|"
];
for (const arm of arms) {
  const s = summary.arms[arm];
  md.push("| " + arm + " | " + s.decisionAccuracy + " | " + s.expectedFactAccuracy + " | " + s.injectionPrecision + " | " + s.factPrecision + " | " + s.factRecall + " | " + s.injectionRate + " | " + s.falseInjections + " | " + s.abstainAccuracy + " | " + s.injectedFacts + " | " + s.injectedTokens + " |");
}
writeFileSync(join(root, "eval", "results", resultName + ".md"), md.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
