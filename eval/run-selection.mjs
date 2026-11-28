import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "dataset"));
const resultName = process.env.EVAL_RESULT_NAME ?? "selection-baseline";
const distractorCount = Number(process.env.EVAL_DISTRACTORS ?? 5);
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
let manifest = null;
try { manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")); } catch { /* optional */ }
const byId = new Map(facts.map((f) => [f.id, f]));
const scope = manifest?.scopeUri ?? "viking://user/admin/memories/topics/eval/";
const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find" },
  select: { coverageMode: process.env.EVAL_COVERAGE_MODE ?? "inferred" },
  audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;

const results = [];
for (const [index, task] of tasks.entries()) {
  const expected = task.expectedFacts.map((id) => byId.get(id)).filter(Boolean);
  const explicit = Array.isArray(task.candidateIds) ? task.candidateIds.map((id) => byId.get(id)).filter(Boolean) : [];
  const pool = facts.filter((f) => !task.expectedFacts.includes(f.id) && !explicit.some((c) => c.id === f.id));
  const distractors = Array.from({ length: Math.min(distractorCount, pool.length) }, (_, k) => pool[(index * Math.max(1, distractorCount) + k) % pool.length]);
  const candidates = explicit.length ? [...expected.filter((f) => !explicit.some((c) => c.id === f.id)), ...explicit] : [...expected, ...distractors];
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind,
    question: task.question, entities: task.entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const selection = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() },
    config
  });
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  const candidateCount = candidates.length;
  const decided = selection.decision === "inject" ? "inject" : "abstain";
  const decisionOk = decided === task.expectedDecision;
  const factOk = task.expectedDecision === "abstain"
    ? selected.length === 0
    : task.expectedFacts.every((id) => selected.includes(id));
  const expectedInCandidates = task.expectedDecision !== "inject" || task.expectedFacts.every((id) => candidates.some((f) => f.id === id));
  let failureKind = null;
  let outcome = null;
  if (decisionOk && factOk) {
    outcome = decided === "inject" ? "correct_injection" : "correct_abstention";
  } else if (task.expectedDecision === "inject" && !expectedInCandidates) {
    failureKind = "retrieval_miss";
    outcome = "retrieval_miss";
  } else if (task.expectedDecision === "inject" && decided === "abstain") {
    failureKind = "selection_miss";
    outcome = "selection_miss";
  } else if (task.expectedDecision === "abstain") {
    failureKind = "false_injection";
    outcome = "false_injection";
  } else {
    failureKind = "partial_selection";
    outcome = "partial_selection";
  }
  results.push({
    id: task.id, labelSource: task.labelSource ?? "unknown", expectedDecision: task.expectedDecision, decided,
    expectedFacts: task.expectedFacts, selected, decisionOk, factOk,
    expectedInCandidates, failureKind, outcome,
    candidates: candidateCount,
    tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0),
    reason: selection.abstained?.[0]?.reason ?? selection.rejected?.[0]?.reason ?? null
  });
}

const positives = results.filter((r) => r.expectedDecision === "inject");
const negatives = results.filter((r) => r.expectedDecision === "abstain");
const injected = results.filter((r) => r.decided === "inject");
const bySource = {};
for (const r of results) {
  const s = bySource[r.labelSource] ?? { tasks: 0, positives: 0, negatives: 0, correct: 0, injected: 0 };
  s.tasks++;
  if (r.expectedDecision === "inject") s.positives++; else s.negatives++;
  if (r.decisionOk && r.factOk) s.correct++;
  if (r.decided === "inject") s.injected++;
  bySource[r.labelSource] = s;
}
const summary = {
  schemaVersion: 1,
  dataset: relative(process.cwd(), join(dataset, "tasks.jsonl")),
  datasetKind: manifest?.kind ?? "synthetic-frozen-v1",
  disclaimer: manifest?.limitation ?? (manifest?.kind === "real-snapshot-machine-labelled-v1"
    ? "Real OpenViking snapshot; task labels are machine-generated from each fact's entity/gap, not human-reviewed."
    : "Synthetic tasks generated from a frozen fact snapshot; not human-labelled production data."),
  tasks: results.length,
  positives: positives.length,
  negatives: negatives.length,
  decisionAccuracy: +(results.filter((r) => r.decisionOk).length / results.length).toFixed(4),
  expectedFactAccuracy: +(results.filter((r) => r.factOk).length / results.length).toFixed(4),
  injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
  abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
  injectedTokens: results.reduce((n, r) => n + r.tokens, 0),
  avgCandidates: +(results.reduce((n, r) => n + r.candidates, 0) / results.length).toFixed(2),
  bySource,
  failureKinds: results.filter((r) => r.failureKind).reduce((acc, r) => { acc[r.failureKind] = (acc[r.failureKind] ?? 0) + 1; return acc; }, {}),
  outcomes: results.reduce((acc, r) => { acc[r.outcome] = (acc[r.outcome] ?? 0) + 1; return acc; }, {}),
  failures: results.filter((r) => !r.decisionOk || !r.factOk)
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify({ summary, results }, null, 2) + "\n");
const md = [
  "# Selection Evaluation (" + summary.datasetKind + ")",
  "",
  "> " + summary.disclaimer,
  "",
  "| 指标 | 值 |",
  "|---|---|",
  "| tasks | " + summary.tasks + " (" + summary.positives + " positive / " + summary.negatives + " negative) |",
  "| decision accuracy | " + summary.decisionAccuracy + " |",
  "| expected-fact accuracy | " + summary.expectedFactAccuracy + " |",
  "| injection precision | " + summary.injectionPrecision + " |",
  "| abstain accuracy | " + summary.abstainAccuracy + " |",
  "| injected tokens | " + summary.injectedTokens + " |",
  "| failures | " + summary.failures.length + " |",
  "| outcomes | " + JSON.stringify(summary.outcomes) + " |",
  ""
].join("\n");
writeFileSync(join(root, "eval", "results", resultName + ".md"), md);
console.log(JSON.stringify(summary, null, 2));
