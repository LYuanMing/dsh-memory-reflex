import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot"));
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const byId = new Map(facts.map((f) => [f.id, f]));
const scope = manifest.scopeUri;
const baseConfig = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find" },
  audit: { dir: "state/eval-policy-audit" }
});
baseConfig.scope.scopeUri = scope;

function split(list) {
  const sorted = [...list].sort((a, b) => a.id.localeCompare(b.id));
  const train = [], validation = [], test = [];
  for (const [i, task] of sorted.entries()) {
    const bucket = i % 5;
    if (bucket === 0) test.push(task);
    else if (bucket === 2) validation.push(task);
    else train.push(task);
  }
  return { train, validation, test };
}
const splits = split(tasks);

function evaluate(config, subset) {
  const rows = [];
  for (const [index, task] of subset.entries()) {
    const expected = task.expectedFacts.map((id) => byId.get(id)).filter(Boolean);
    const pool = facts.filter((f) => !task.expectedFacts.includes(f.id));
    const distractors = Array.from({ length: Math.min(20, pool.length) }, (_, k) => pool[(index * 20 + k) % pool.length]);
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
    const decided = selection.decision === "inject" ? "inject" : "abstain";
    const decisionOk = decided === task.expectedDecision;
    const factOk = task.expectedDecision === "abstain" ? selected.length === 0 : task.expectedFacts.every((id) => selected.includes(id));
    rows.push({ decisionOk, factOk, decided, expected: task.expectedDecision, selected, tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0) });
  }
  const injected = rows.filter((r) => r.decided === "inject");
  const negatives = rows.filter((r) => r.expected === "abstain");
  const decisionAccuracy = rows.filter((r) => r.decisionOk).length / rows.length;
  const expectedFactAccuracy = rows.filter((r) => r.factOk).length / rows.length;
  const falseInjections = rows.filter((r) => r.expected === "abstain" && r.decided === "inject").length;
  const tokens = rows.reduce((n, r) => n + r.tokens, 0);
  const utility = decisionAccuracy + expectedFactAccuracy - 0.5 * (rows.length ? falseInjections / rows.length : 0) - 0.00002 * tokens / rows.length;
  return {
    tasks: rows.length,
    decisionAccuracy: +decisionAccuracy.toFixed(4),
    expectedFactAccuracy: +expectedFactAccuracy.toFixed(4),
    injectionPrecision: injected.length ? +(injected.filter((r) => r.expected === "inject").length / injected.length).toFixed(4) : null,
    abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
    falseInjections,
    injectedTokens: tokens,
    utility: +utility.toFixed(4)
  };
}

function applyWeights(base, weights) {
  const cfg = structuredClone(base);
  const total = Object.values(weights).reduce((n, v) => n + v, 0);
  for (const [k, v] of Object.entries(weights)) cfg.select[k] = v / total;
  return cfg;
}

const weightGrid = [];
for (const blocking of [0.25, 0.3, 0.35])
  for (const evidence of [0.2, 0.25, 0.3])
    for (const uniqueness of [0.1, 0.15, 0.2])
      for (const gap of [0.2, 0.25, 0.3])
        weightGrid.push({ blockingWeight: blocking, evidenceWeight: evidence, uniquenessWeight: uniqueness, gapWeight: gap });
const grid = [];
for (const weights of weightGrid) for (const maxTokens of [400, 500, 600]) for (const seedCap of [1]) {
  const cfg = applyWeights(baseConfig, weights);
  cfg.budgets.maxTokensPerInjection = maxTokens;
  cfg.select.seedCap = seedCap;
  const metrics = evaluate(cfg, splits.validation);
  grid.push({ weights, maxTokens, seedCap, metrics });
}
grid.sort((a, b) => b.metrics.utility - a.metrics.utility || b.metrics.expectedFactAccuracy - a.metrics.expectedFactAccuracy || a.metrics.injectedTokens - b.metrics.injectedTokens);
const best = grid[0];
const bestConfig = applyWeights(baseConfig, best.weights);
bestConfig.budgets.maxTokensPerInjection = best.maxTokens;
bestConfig.select.seedCap = best.seedCap;
const testMetrics = evaluate(bestConfig, splits.test);
const trainMetrics = evaluate(bestConfig, splits.train);
const total = Object.values(best.weights).reduce((n, x) => n + x, 0);
const policy = {
  schemaVersion: 1,
  id: "policy-v1-real-snapshot",
  createdAt: new Date().toISOString(),
  select: Object.fromEntries(Object.entries(best.weights).map(([k, v]) => [k, +(v / total).toFixed(4)])),
  budgets: { maxTokensPerInjection: best.maxTokens },
  knobs: { syncBudgetMs: 800, counterexampleGroups: 1, needOpenCap: 4, tier2Enabled: false },
  calibration: {
    dataset: "eval/snapshot",
    datasetKind: manifest.kind,
    split: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length },
    gridSize: grid.length,
    objective: "decisionAcc + expectedFactAcc - 0.5*falseInjectionRate - 0.00002*meanTokens (proxy; not Task Success)",
    validation: best.metrics,
    test: testMetrics,
    train: trainMetrics,
    disclaimer: "Machine-labelled snapshot; proxy objective, not human Task Success. Test set reported once; no production online update."
  }
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "policy-v1.json"), JSON.stringify(policy, null, 2) + "\n");
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  splits: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length },
  gridSize: grid.length,
  objective: policy.calibration.objective,
  best: { weights: best.weights, maxTokens: best.maxTokens, seedCap: best.seedCap, validation: best.metrics },
  test: testMetrics,
  train: trainMetrics,
  top10: grid.slice(0, 10)
};
writeFileSync(join(root, "eval", "results", "policy-calibration.json"), JSON.stringify(report, null, 2) + "\n");
const md = [
  "# Offline Policy Calibration (real snapshot)",
  "",
  "> " + policy.calibration.disclaimer,
  "",
  "| split | tasks | decision | expected-fact | precision | abstain | false injections | tokens | utility |",
  "|---|---|---|---|---|---|---|---|---|",
  "| train | " + splits.train.length + " | " + trainMetrics.decisionAccuracy + " | " + trainMetrics.expectedFactAccuracy + " | " + trainMetrics.injectionPrecision + " | " + trainMetrics.abstainAccuracy + " | " + trainMetrics.falseInjections + " | " + trainMetrics.injectedTokens + " | " + trainMetrics.utility + " |",
  "| validation | " + splits.validation.length + " | " + best.metrics.decisionAccuracy + " | " + best.metrics.expectedFactAccuracy + " | " + best.metrics.injectionPrecision + " | " + best.metrics.abstainAccuracy + " | " + best.metrics.falseInjections + " | " + best.metrics.injectedTokens + " | " + best.metrics.utility + " |",
  "| test | " + splits.test.length + " | " + testMetrics.decisionAccuracy + " | " + testMetrics.expectedFactAccuracy + " | " + testMetrics.injectionPrecision + " | " + testMetrics.abstainAccuracy + " | " + testMetrics.falseInjections + " | " + testMetrics.injectedTokens + " | " + testMetrics.utility + " |",
  "",
  "Selected weights: " + JSON.stringify(policy.select) + "; maxTokensPerInjection=" + best.maxTokens + "; seedCap=" + best.seedCap + ". Grid size " + grid.length + ". Test set reported once."
].join("\n");
writeFileSync(join(root, "eval", "results", "policy-calibration.md"), md);
console.log(JSON.stringify({ splits: report.splits, best: report.best, test: testMetrics }, null, 2));
