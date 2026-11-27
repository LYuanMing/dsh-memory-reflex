import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? "eval/snapshot");
const resultName = process.env.EVAL_RESULT_NAME ?? "arms-real-snapshot";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const byId = new Map(facts.map((f) => [f.id, f]));
const config = normalizeConfig({
  mode: "active", scope: { project: "openviking" },
  retrieval: { route: "find" }, audit: { dir: "state/eval-arms" }
});
config.scope.scopeUri = manifest.scopeUri;

const tokenOf = (f) => estimateText(f.statement ?? "");
const sortByRelevance = (task, candidates) => candidates
  .map((f) => ({ f, rel: bigramContainment(task.question ?? "", f.statement ?? "") }))
  .sort((a, b) => b.rel - a.rel || tokenOf(a.f) - tokenOf(b.f))
  .filter((x) => x.rel >= 0.25);

function reflex(task, candidates, overrides = {}) {
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question,
    entities: task.entities, gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: manifest.scopeUri
  });
  const s = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: manifest.scopeUri, knownFactIds: new Set() },
    config: overrides.config ? normalizeConfig({ ...config, ...overrides.config }) : config
  });
  return { selected: [...new Set(s.groups.flatMap((g) => g.facts.map((f) => f.id)))], decision: s.decision, reason: s.abstained?.[0]?.reason ?? null };
}

function runArm(task, candidates) {
  switch (task.arm) {
    case "A_none": return { selected: [], decision: "abstain", reason: "no_memory" };
    case "B_native_top1": {
      const top = sortByRelevance(task, candidates).slice(0, 1).map((x) => x.f.id);
      return { selected: top, decision: top.length ? "inject" : "abstain", reason: null };
    }
    case "C_native_top3": {
      const top = sortByRelevance(task, candidates).slice(0, 3).map((x) => x.f.id);
      return { selected: top, decision: top.length ? "inject" : "abstain", reason: null };
    }
    case "D_indiscriminate": return { selected: candidates.map((f) => f.id), decision: "inject", reason: null };
    case "F_reflex_no_gap": {
      const r = reflex(task, candidates);
      if (r.decision === "inject") return r;
      const top = sortByRelevance(task, candidates).slice(0, 1).map((x) => x.f.id);
      return { selected: top, decision: top.length ? "inject" : "abstain", reason: "gap_gate_bypassed" };
    }
    case "G_seed4": {
      const r = reflex(task, candidates, { config: { select: { ...config.select, seedCap: 4 } } });
      return { selected: r.selected, decision: r.decision === "inject" ? "inject" : "abstain", reason: r.reason };
    }
    case "H_no_rent": {
      const r = reflex(task, candidates, { config: { select: { ...config.select, lambdaToken: 0 } } });
      return { selected: r.selected, decision: r.decision === "inject" ? "inject" : "abstain", reason: r.reason };
    }
    default: {
      const r = reflex(task, candidates);
      return { selected: r.selected, decision: r.decision === "inject" ? "inject" : "abstain", reason: r.reason };
    }
  }
}

const arms = ["A_none", "B_native_top1", "C_native_top3", "D_indiscriminate", "E_reflex", "F_reflex_no_gap", "G_seed4", "H_no_rent"];
const results = [];
for (const arm of arms) {
  for (const [index, task] of tasks.entries()) {
    const expected = task.expectedFacts.map((id) => byId.get(id)).filter(Boolean);
    const pool = facts.filter((f) => !task.expectedFacts.includes(f.id));
    const distractors = Array.from({ length: Math.min(20, pool.length) }, (_, k) => pool[(index * 20 + k) % pool.length]);
    const candidates = [...expected, ...distractors];
    const out = runArm({ ...task, arm }, candidates);
    const selected = out.selected;
    const hit = task.expectedFacts.filter((id) => selected.includes(id));
    results.push({
      arm, id: task.id, expectedDecision: task.expectedDecision, decided: out.decision,
      expectedFacts: task.expectedFacts, selected, reason: out.reason,
      decisionOk: out.decision === task.expectedDecision,
      factHit: task.expectedDecision === "abstain" ? selected.length === 0 : hit.length === task.expectedFacts.length,
      precision: selected.length ? hit.length / selected.length : null,
      recall: task.expectedFacts.length ? hit.length / task.expectedFacts.length : null,
      tokens: selected.reduce((n, id) => n + (byId.get(id)?.tokens ?? tokenOf(byId.get(id) ?? {})), 0)
    });
  }
}
const summary = { schemaVersion: 1, dataset: "eval/snapshot", datasetKind: manifest.kind, tasks: tasks.length, arms: {} };
for (const arm of arms) {
  const rows = results.filter((r) => r.arm === arm);
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const negatives = rows.filter((r) => r.expectedDecision === "abstain");
  const injected = rows.filter((r) => r.decided === "inject");
  const selectedFacts = rows.reduce((n, r) => n + r.selected.length, 0);
  const hitFacts = rows.reduce((n, r) => n + r.expectedFacts.filter((id) => r.selected.includes(id)).length, 0);
  summary.arms[arm] = {
    decisionAccuracy: +(rows.filter((r) => r.decisionOk).length / rows.length).toFixed(4),
    expectedFactAccuracy: +(rows.filter((r) => r.factHit).length / rows.length).toFixed(4),
    factPrecision: selectedFacts ? +(hitFacts / selectedFacts).toFixed(4) : null,
    factRecall: +(hitFacts / positives.reduce((n, r) => n + r.expectedFacts.length, 0)).toFixed(4),
    injectionRate: +(injected.length / rows.length).toFixed(4),
    abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
    injectedFacts: selectedFacts,
    injectedTokens: rows.reduce((n, r) => n + r.tokens, 0)
  };
}
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify({ summary, results }, null, 2) + "\n");
const md = ["# Arm Comparison (real snapshot)", "", "> Offline selection-level comparison; not Task Success and not human-labelled.", "",
  "| arm | decision | expected-fact | fact precision | fact recall | injection rate | tokens |", "|---|---|---|---|---|---|---|"];
for (const arm of arms) {
  const s = summary.arms[arm];
  md.push("| " + arm + " | " + s.decisionAccuracy + " | " + s.expectedFactAccuracy + " | " + s.factPrecision + " | " + s.factRecall + " | " + s.injectionRate + " | " + s.injectedTokens + " |");
}
writeFileSync(join(root, "eval", "results", resultName + ".md"), md.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
