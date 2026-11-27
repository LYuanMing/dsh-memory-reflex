import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = join(root, "eval", "dataset");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const scope = "viking://user/admin/memories/topics/eval/";
const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find" },
  audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;

const results = [];
for (const [index, task] of tasks.entries()) {
  const expected = task.expectedFacts.map((id) => byId.get(id)).filter(Boolean);
  const pool = facts.filter((f) => !task.expectedFacts.includes(f.id));
  const distractors = Array.from({ length: Math.min(5, pool.length) }, (_, k) => pool[(index * 5 + k) % pool.length]);
  const candidates = [...expected, ...distractors];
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
  results.push({
    id: task.id, expectedDecision: task.expectedDecision, decided,
    expectedFacts: task.expectedFacts, selected, decisionOk, factOk,
    candidates: candidateCount,
    tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0),
    reason: selection.abstained?.[0]?.reason ?? selection.rejected?.[0]?.reason ?? null
  });
}

const positives = results.filter((r) => r.expectedDecision === "inject");
const negatives = results.filter((r) => r.expectedDecision === "abstain");
const injected = results.filter((r) => r.decided === "inject");
const summary = {
  schemaVersion: 1,
  dataset: "eval/dataset/tasks.jsonl",
  datasetKind: "synthetic-frozen-v1",
  disclaimer: "Synthetic tasks generated from a frozen fact snapshot; not human-labelled production data.",
  tasks: results.length,
  positives: positives.length,
  negatives: negatives.length,
  decisionAccuracy: +(results.filter((r) => r.decisionOk).length / results.length).toFixed(4),
  expectedFactAccuracy: +(results.filter((r) => r.factOk).length / results.length).toFixed(4),
  injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
  abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
  injectedTokens: results.reduce((n, r) => n + r.tokens, 0),
  avgCandidates: +(results.reduce((n, r) => n + r.candidates, 0) / results.length).toFixed(2),
  failures: results.filter((r) => !r.decisionOk || !r.factOk)
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", "selection-baseline.json"), JSON.stringify({ summary, results }, null, 2) + "\n");
const md = [
  "# Selection Evaluation (synthetic-frozen-v1)",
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
  ""
].join("\n");
writeFileSync(join(root, "eval", "results", "selection-baseline.md"), md);
console.log(JSON.stringify(summary, null, 2));
