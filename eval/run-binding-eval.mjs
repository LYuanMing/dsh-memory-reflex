import fs from "node:fs";
import path from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";

const root = process.cwd();
const casesPath = path.join(root, "eval/binding-cases.json");
const outJson = path.join(root, "eval/results/binding-benchmark.json");
const outMd = path.join(root, "eval/results/binding-benchmark.md");
const payload = JSON.parse(fs.readFileSync(casesPath, "utf8"));
const scope = payload.scope;

const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics: 5 },
  select: { coverageMode: "inferred" },
});
config.scope.scopeUri = scope;

const rows = [];
for (const item of payload.items) {
  const facts = item.facts.map((fact) => ({ ...fact, scopeUri: scope, sourceUri: fact.sourceUri ?? scope + "binding-benchmark.md" }));
  const graph = new FactGraph();
  for (const fact of facts) graph.addFact(fact);
  const need = createNeed({
    id: "n-" + item.id,
    kind: "knowledge",
    question: item.question,
    entities: [item.entity],
    gap: { type: item.gap, description: item.gap },
    blocking: true,
    step: 1,
    scopeUri: scope,
    structure: {
      focus: item.entity,
      requiredAttribute: item.attribute ?? item.entity,
      conditions: item.category === "condition_missing" || item.category === "condition_abstain" ? ["VLM enabled"] : [],
      goal: item.question,
    },
  });
  const selectedResult = select({
    needs: [need],
    candidatesFor: () => facts,
    graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set(), allowedScopes: [scope] },
    config,
  });
  const selected = [...new Set(selectedResult.groups.flatMap((group) => group.facts.map((fact) => fact.id)))];
  const expectedHit = item.expectedFactIds.every((id) => selected.includes(id));
  const distractorHit = selected.some((id) => !item.expectedFactIds.includes(id));
  const decision = selectedResult.decision === "inject" ? "inject" : "abstain";
  const correct = item.expectedDecision === "inject"
    ? decision === "inject" && expectedHit && !distractorHit
    : decision === "abstain";
  rows.push({
    id: item.id,
    category: item.category,
    question: item.question,
    decision,
    expectedDecision: item.expectedDecision,
    expectedFactIds: item.expectedFactIds,
    selected,
    expectedHit,
    distractorHit,
    correct,
    reasons: selectedResult.abstained.map((a) => a.reason),
    rejected: selectedResult.rejected.map((r) => ({ reason: r.reason, facts: (r.facts ?? []).map((f) => f.id) })),
  });
}

const categories = {};
for (const row of rows) {
  const bucket = categories[row.category] ?? { total: 0, correct: 0, inject: 0, abstain: 0, expectedHit: 0, distractorHit: 0 };
  bucket.total += 1;
  if (row.correct) bucket.correct += 1;
  if (row.decision === "inject") bucket.inject += 1;
  if (row.decision === "abstain") bucket.abstain += 1;
  if (row.expectedHit) bucket.expectedHit += 1;
  if (row.distractorHit) bucket.distractorHit += 1;
  categories[row.category] = bucket;
}
const summary = {
  cases: rows.length,
  correct: rows.filter((row) => row.correct).length,
  accuracy: rows.filter((row) => row.correct).length / rows.length,
  inject: rows.filter((row) => row.decision === "inject").length,
  abstain: rows.filter((row) => row.decision === "abstain").length,
  expectedHit: rows.filter((row) => row.expectedHit).length,
  distractorHit: rows.filter((row) => row.distractorHit).length,
  categories,
};
const result = {
  schemaVersion: 1,
  kind: "binding-benchmark-result-v1",
  generatedAt: new Date().toISOString(),
  dataset: "eval/binding-cases.json",
  labelSource: payload.labelSource,
  summary,
  rows,
};
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");

const lines = [
  "# Binding benchmark (E3)",
  "",
  "- Cases: " + summary.cases + ", correct: " + summary.correct + " (" + (summary.accuracy * 100).toFixed(2) + "%)",
  "- Inject: " + summary.inject + ", abstain: " + summary.abstain + ", expected-fact hit: " + summary.expectedHit + ", distractor hit: " + summary.distractorHit,
  "",
  "| category | total | correct | inject | expected hit | distractor hit |",
  "|---|---|---|---|---|---|",
  ...Object.entries(categories).map(([name, bucket]) => "| " + name + " | " + bucket.total + " | " + bucket.correct + " | " + bucket.inject + " | " + bucket.expectedHit + " | " + bucket.distractorHit + " |"),
  "",
  "Labels are assistant_curated synthetic cases, not human review.",
];
fs.writeFileSync(outMd, lines.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
