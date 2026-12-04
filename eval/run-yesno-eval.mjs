import fs from "node:fs";
import path from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";

const root = process.cwd();
const datasetPath = path.join(root, "eval/yesno-proposal-cases.json");
const outName = process.argv[2] ?? "yesno-proposal-eval";
const outJson = path.join(root, "eval/results", outName + ".json");
const outMd = path.join(root, "eval/results", outName + ".md");
const payload = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
const scope = payload.scope;

const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics: 5 },
  select: { coverageMode: "inferred" },
});
config.scope.scopeUri = scope;

function factRow(item, fact) {
  return {
    id: fact.id,
    nativeId: fact.id,
    revision: "rev-" + fact.id,
    statement: fact.statement,
    tags: fact.tags ?? ["结论", "未独立核验"],
    evidenceLevel: "observation",
    evidenceLevels: ["observation"],
    evidenceStatus: fact.evidenceStatus ?? "observation",
    conditions: fact.conditions ?? [],
    exceptions: fact.exceptions ?? [],
    answersGap: fact.answersGap ?? ["parameter"],
    entities: fact.entities ?? [item.entity, item.attribute],
    relations: fact.relations ?? [],
    requires: fact.requires ?? [],
    sourceUri: scope + "yesno-proposal-benchmark.md",
    scopeUri: scope,
    docRevision: "doc-" + fact.id,
    span: null,
    negation: Boolean(fact.negation),
    hedge: Boolean(fact.hedge),
    assertionType: fact.assertionType ?? "assertion",
    lifecycleStatus: "current",
    sourceOrder: 1,
  };
}

const rows = [];
for (const item of payload.items) {
  const facts = item.facts.map((fact) => factRow(item, fact));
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
      requiredAttribute: item.attribute,
      conditions: [],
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

const summary = {
  cases: rows.length,
  correct: rows.filter((row) => row.correct).length,
  accuracy: rows.filter((row) => row.correct).length / rows.length,
  inject: rows.filter((row) => row.decision === "inject").length,
  abstain: rows.filter((row) => row.decision === "abstain").length,
  expectedHit: rows.filter((row) => row.expectedHit).length,
  distractorHit: rows.filter((row) => row.distractorHit).length,
};
const result = {
  schemaVersion: 1,
  kind: "yesno-proposal-result-v1",
  generatedAt: new Date().toISOString(),
  dataset: "eval/yesno-proposal-cases.json",
  labelSource: payload.labelSource,
  summary,
  rows,
};
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");
const lines = [
  "# Yes/no proposal benchmark",
  "",
  "- Cases: " + summary.cases + ", correct: " + summary.correct + " (" + (summary.accuracy * 100).toFixed(2) + "%)",
  "- Inject: " + summary.inject + ", abstain: " + summary.abstain + ", expected-fact hit: " + summary.expectedHit + ", distractor hit: " + summary.distractorHit,
  "",
  "| case | decision | expected | selected | correct |",
  "|---|---|---|---|---|",
  ...rows.map((row) => "| " + row.id + " | " + row.decision + " | " + row.expectedFactIds.join(",") + " | " + (row.selected.join(",") || "-") + " | " + row.correct + " |"),
  "",
  "Labels are assistant_curated synthetic cases, frozen before the deontic rule; not human review.",
];
fs.writeFileSync(outMd, lines.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
